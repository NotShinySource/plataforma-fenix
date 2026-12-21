"use server";

import { FieldValue, type WithFieldValue } from "firebase-admin/firestore";
import { authAdmin, dbAdmin } from "@/lib/firebase/admin";
import { timestampADate } from "@/lib/firebase/converters";
import { crearCuentaPendiente } from "@/lib/auth/crear-cuenta";
import { generarEnlaceEstablecerContrasena } from "@/lib/auth/enlace-acceso";
import { rutEsValido } from "@/lib/auth/rut";
import { verificarAdmin, verificarAdminReciente } from "@/lib/auth/verificar-admin";
import { egresoVencido } from "@/lib/egreso";
import { formatearRutInput } from "@/lib/format";
import { identificadorDesdeRut } from "@/lib/seguridad/cifrado";
import {
  cifrarDatosPrivados,
  descifrarDatosPrivados,
  type DatosPrivadosParaGuardar,
} from "@/lib/seguridad/datos-privados";
import { enmascararEmail, enmascararRut } from "@/lib/seguridad/enmascarar";
import {
  datosPersonalesBienFormados,
  esTexto,
  validarDatosPersonales,
  validarNombres,
  type DatosPersonalesInput,
} from "@/lib/validacion";
import { reservarCupoAdministrador } from "@/lib/auth/cupo-administradores";
import type { DatosPrivados, RolUsuario, UsuarioAdmin } from "@/types";

export type RolCreable = "alumno" | "profesor" | "administrador";

function esErrorConCodigo(error: unknown, codigo: string): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error as { code: unknown }).code === codigo
  );
}

function documentoPrivado(datos: DatosPrivados): WithFieldValue<DatosPrivadosParaGuardar & { fechaActualizacion: Date }> {
  return { ...cifrarDatosPrivados(datos), fechaActualizacion: FieldValue.serverTimestamp() };
}

export interface CrearUsuarioInput extends DatosPersonalesInput {
  nombres: string;
  apellidos: string;
  rut: string;
  rol: RolCreable;
  idTokenAdmin: string;
}

export interface ResultadoAccion {
  ok: boolean;
  error?: string;
}

/**
 * Crea un usuario alumno, profesor o administrador. Una cuenta de
 * administrador (otra persona de la Dirección, o quien la reemplaza) exige
 * que quien la crea haya confirmado su contraseña recién, y no se permiten
 * más de MAXIMO_ADMINISTRADORES activas. El primer administrador se crea con
 * el script seed:admin. La cuenta de Firebase Auth usa el identificador derivado del
 * RUT, sin nombre, con una contraseña aleatoria que nadie conoce: queda
 * "pendiente" hasta que el usuario cree la suya desde el enlace de
 * activación. RUT, correos y fecha de nacimiento se guardan cifrados en
 * datos_privados/{uid}.
 */
export async function crearUsuarioAction(input: CrearUsuarioInput): Promise<ResultadoAccion> {
  // Primero quién llama: un Server Action es un endpoint público.
  const verificacion = await verificarAdmin(input.idTokenAdmin);
  if (!verificacion.ok) {
    return { ok: false, error: verificacion.error };
  }
  if (!esTexto(input.nombres) || !esTexto(input.apellidos) || !esTexto(input.rut) || !datosPersonalesBienFormados(input)) {
    return { ok: false, error: "Solicitud inválida." };
  }

  const nombres = input.nombres.trim();
  const apellidos = input.apellidos.trim();
  const rol = input.rol;

  const errorNombres = validarNombres(nombres, apellidos);
  if (errorNombres) return { ok: false, error: errorNombres };
  if (rol !== "alumno" && rol !== "profesor" && rol !== "administrador") {
    return { ok: false, error: "Rol inválido." };
  }
  if (rol === "administrador") {
    const reciente = await verificarAdminReciente(input.idTokenAdmin);
    if (!reciente.ok) return { ok: false, error: reciente.error };
  }
  if (!rutEsValido(input.rut)) {
    return { ok: false, error: "El RUT ingresado no es válido (dígito verificador incorrecto)." };
  }
  const validacion = validarDatosPersonales(rol, input);
  if (!validacion.ok) return { ok: false, error: validacion.error };

  // El tope de administradores se revisa con una reserva, para que dos altas
  // simultáneas no lo pasen.
  const reserva = rol === "administrador" ? await reservarCupoAdministrador() : null;
  if (reserva && !reserva.ok) return { ok: false, error: reserva.error };

  try {
    const rut = formatearRutInput(input.rut);
    const resultado = await crearCuentaPendiente({ rol, nombres, apellidos, rut, datos: validacion.datos });
    return resultado.ok ? { ok: true } : { ok: false, error: resultado.error };
  } finally {
    if (reserva?.ok) await reserva.liberar();
  }
}

export interface ListarUsuariosResultado extends ResultadoAccion {
  usuarios?: UsuarioAdmin[];
}

/**
 * Listado para el panel de Administración. Descifra en el servidor, pero
 * envía al navegador solo versiones enmascaradas del RUT y del correo: una
 * lista con todos los RUT de menores no debe quedar a la vista ni viajar
 * completa. Los datos completos se piden de a un usuario con
 * obtenerDatosPrivadosAction.
 */
export async function listarUsuariosAction(idTokenAdmin: string): Promise<ListarUsuariosResultado> {
  const verificacion = await verificarAdmin(idTokenAdmin);
  if (!verificacion.ok) {
    return { ok: false, error: verificacion.error };
  }

  try {
    const [usuariosSnap, privadosSnap] = await Promise.all([
      dbAdmin.collection("usuarios").get(),
      dbAdmin.collection("datos_privados").get(),
    ]);

    const privadosPorUid = new Map(privadosSnap.docs.map((d) => [d.id, d.data()]));

    const usuarios = usuariosSnap.docs.map((usuarioDoc): UsuarioAdmin => {
      const data = usuarioDoc.data();
      const privado = privadosPorUid.get(usuarioDoc.id);

      let datos: DatosPrivados | null = null;
      if (privado) {
        try {
          datos = descifrarDatosPrivados(privado);
        } catch (error) {
          console.error(`No se pudieron descifrar los datos privados de ${usuarioDoc.id}:`, error);
        }
      }

      const correo = datos?.emailApoderado ?? datos?.email;

      return {
        id: usuarioDoc.id,
        nombres: data.nombres,
        apellidos: data.apellidos,
        rol: data.rol,
        activo: data.activo,
        ...(data.fechaEgreso ? { fechaEgreso: timestampADate(data.fechaEgreso) } : {}),
        estadoActivacion: data.estadoActivacion ?? "pendiente",
        fechaCreacion: timestampADate(data.fechaCreacion),
        rutEnmascarado: datos ? enmascararRut(datos.rut) : null,
        correoEnmascarado: correo ? enmascararEmail(correo) : null,
        tieneDatosPrivados: datos !== null,
      };
    });

    return { ok: true, usuarios };
  } catch (error) {
    console.error("Error listando usuarios desde Admin:", error);
    return { ok: false, error: "No se pudo cargar la lista de usuarios." };
  }
}

export interface ConsultaUsuarioInput {
  uid: string;
  idTokenAdmin: string;
}

export interface DatosPrivadosResultado extends ResultadoAccion {
  datos?: DatosPrivados;
}

/**
 * RUT, correos y fecha de nacimiento completos de UN usuario, para cuando el
 * Administrador los necesita de verdad (ver el RUT, editar la ficha).
 */
export async function obtenerDatosPrivadosAction(
  input: ConsultaUsuarioInput
): Promise<DatosPrivadosResultado> {
  const verificacion = await verificarAdmin(input.idTokenAdmin);
  if (!verificacion.ok) {
    return { ok: false, error: verificacion.error };
  }
  if (!input.uid) return { ok: false, error: "Solicitud inválida." };

  try {
    const privadoDoc = await dbAdmin.collection("datos_privados").doc(input.uid).get();
    if (!privadoDoc.exists) {
      return { ok: false, error: "Este usuario no tiene datos privados registrados." };
    }
    return { ok: true, datos: descifrarDatosPrivados(privadoDoc.data()!) };
  } catch (error) {
    console.error(`Error obteniendo los datos privados de ${input.uid}:`, error);
    return { ok: false, error: "No se pudieron cargar los datos del usuario." };
  }
}

export interface BuscarPorRutInput {
  rut: string;
  idTokenAdmin: string;
}

export interface BuscarPorRutResultado extends ResultadoAccion {
  /** uid de la cuenta con ese RUT, o `null` si no hay ninguna. */
  uid?: string | null;
}

/**
 * Búsqueda por RUT completo. Como los listados ya no traen los RUT, no se
 * puede filtrar en el navegador: el servidor deriva el identificador de la
 * cuenta a partir del RUT y dice a qué usuario corresponde, sin revelar
 * ningún otro.
 */
export async function buscarUsuarioPorRutAction(
  input: BuscarPorRutInput
): Promise<BuscarPorRutResultado> {
  const verificacion = await verificarAdmin(input.idTokenAdmin);
  if (!verificacion.ok) {
    return { ok: false, error: verificacion.error };
  }
  if (typeof input.rut !== "string" || !rutEsValido(input.rut)) {
    return { ok: true, uid: null };
  }

  try {
    const cuenta = await authAdmin.getUserByEmail(identificadorDesdeRut(input.rut));
    return { ok: true, uid: cuenta.uid };
  } catch (error) {
    if (esErrorConCodigo(error, "auth/user-not-found")) {
      return { ok: true, uid: null };
    }
    console.error("Error buscando un usuario por RUT desde Admin:", error);
    return { ok: false, error: "No se pudo completar la búsqueda." };
  }
}

export interface EditarUsuarioInput extends DatosPersonalesInput {
  uid: string;
  nombres: string;
  apellidos: string;
  idTokenAdmin: string;
}

/**
 * Edita nombres, apellidos, correos y fecha de nacimiento. El RUT no es
 * editable a propósito: define el identificador de la cuenta de Auth, y
 * cambiarlo implicaría recrearla. El rol tampoco se edita aquí.
 */
export async function editarUsuarioAction(input: EditarUsuarioInput): Promise<ResultadoAccion> {
  const verificacion = await verificarAdmin(input.idTokenAdmin);
  if (!verificacion.ok) {
    return { ok: false, error: verificacion.error };
  }
  if (!esTexto(input.uid) || !esTexto(input.nombres) || !esTexto(input.apellidos) || !datosPersonalesBienFormados(input)) {
    return { ok: false, error: "Solicitud inválida." };
  }

  const nombres = input.nombres.trim();
  const apellidos = input.apellidos.trim();
  const { uid } = input;

  if (!uid) return { ok: false, error: "Solicitud inválida." };
  const errorNombres = validarNombres(nombres, apellidos);
  if (errorNombres) return { ok: false, error: errorNombres };

  try {
    // El rol sale del custom claim (fuente de verdad), no del documento.
    const usuarioAuth = await authAdmin.getUser(uid);
    const rol = usuarioAuth.customClaims?.rol as RolUsuario | undefined;
    if (!rol) {
      return { ok: false, error: "El usuario no tiene un rol asignado." };
    }

    const validacion = validarDatosPersonales(rol, input);
    if (!validacion.ok) return { ok: false, error: validacion.error };

    const usuarioRef = dbAdmin.collection("usuarios").doc(uid);
    const privadoRef = dbAdmin.collection("datos_privados").doc(uid);
    const [usuarioDoc, privadoDoc] = await Promise.all([usuarioRef.get(), privadoRef.get()]);

    if (!usuarioDoc.exists) {
      return { ok: false, error: "El usuario ya no existe." };
    }
    if (!privadoDoc.exists) {
      return {
        ok: false,
        error: "Este usuario no tiene datos privados registrados (cuenta antigua). Debe recrearse.",
      };
    }

    const actuales = descifrarDatosPrivados(privadoDoc.data()!);
    const { rut } = actuales;

    // El enlace para recuperar la contraseña llega a ese correo: si un
    // administrador pudiera cambiar el de otro, podría quedarse con su cuenta.
    if (rol === "administrador" && uid !== verificacion.uid && validacion.datos.email !== actuales.email) {
      return { ok: false, error: "El correo de otro administrador solo puede cambiarlo esa persona." };
    }

    const batch = dbAdmin.batch();
    batch.update(usuarioRef, { nombres, apellidos });
    // set (no merge): si se borró un correo opcional, desaparece del documento.
    batch.set(privadoRef, documentoPrivado({ rut, ...validacion.datos }));
    await batch.commit();

    // Por si es una cuenta creada antes de este cambio: los nombres ya no
    // deben quedar visibles en la consola de Firebase Authentication.
    if (usuarioAuth.displayName) {
      await authAdmin.updateUser(uid, { displayName: null });
    }

    return { ok: true };
  } catch (error) {
    if (esErrorConCodigo(error, "auth/user-not-found")) {
      return { ok: false, error: "El usuario ya no existe." };
    }
    console.error("Error editando usuario desde Admin:", error);
    return { ok: false, error: "No se pudo editar el usuario. Intenta de nuevo." };
  }
}

export interface GenerarEnlaceAccesoInput {
  uid: string;
  idTokenAdmin: string;
}

export interface GenerarEnlaceAccesoResultado extends ResultadoAccion {
  enlace?: string;
  /** true si la cuenta todavía no fue activada (el enlace sirve para crear la primera contraseña). */
  esActivacion?: boolean;
}

/**
 * Alternativa al correo: genera el mismo enlace de un solo uso para crear o
 * restablecer la contraseña y lo devuelve al Administrador, que lo entrega
 * en persona (por ejemplo, si el apoderado perdió acceso a su correo).
 *
 * No se permite para cuentas de administrador: quien tenga el enlace puede
 * fijar la contraseña, y eso dejaría a un administrador tomar la cuenta de
 * otro. Un administrador recupera la suya por el flujo normal con su correo.
 */
export async function generarEnlaceAccesoAction(
  input: GenerarEnlaceAccesoInput
): Promise<GenerarEnlaceAccesoResultado> {
  const verificacion = await verificarAdmin(input.idTokenAdmin);
  if (!verificacion.ok) {
    return { ok: false, error: verificacion.error };
  }
  if (!input.uid) return { ok: false, error: "Solicitud inválida." };

  try {
    const usuarioAuth = await authAdmin.getUser(input.uid);
    if (usuarioAuth.customClaims?.rol === "administrador") {
      return { ok: false, error: "No se puede generar un enlace para un administrador." };
    }
    if (!usuarioAuth.email) {
      return { ok: false, error: "La cuenta no tiene un identificador válido." };
    }

    const usuarioDoc = await dbAdmin.collection("usuarios").doc(input.uid).get();
    if (!usuarioDoc.exists) {
      return { ok: false, error: "El usuario ya no existe." };
    }

    const enlace = await generarEnlaceEstablecerContrasena(usuarioAuth.email);
    return {
      ok: true,
      enlace,
      esActivacion: usuarioDoc.data()?.estadoActivacion !== "activada",
    };
  } catch (error) {
    if (esErrorConCodigo(error, "auth/user-not-found")) {
      return { ok: false, error: "El usuario ya no existe." };
    }
    console.error("Error generando el enlace de acceso desde Admin:", error);
    return { ok: false, error: "No se pudo generar el enlace. Intenta de nuevo." };
  }
}

/**
 * Borra la cuenta de Auth (con sus custom claims), usuarios/{uid},
 * datos_privados/{uid}, solicitudes_acceso/{uid}, sus membresías y sus lecturas de tareas. NO borra
 * asistencias ni archivos: quedan como registro histórico. Quien la llama ya
 * verificó que el que pide es administrador y que el objetivo no lo es.
 */
async function borrarCuenta(uid: string): Promise<void> {
  const usuarioRef = dbAdmin.collection("usuarios").doc(uid);
  await dbAdmin.recursiveDelete(usuarioRef.collection("tareas_vistas"));
  // Revocar antes de borrar: una vez borrada la cuenta, revokeRefreshTokens
  // fallaría con auth/user-not-found.
  await authAdmin.revokeRefreshTokens(uid);
  await authAdmin.deleteUser(uid);

  const membresiasSnap = await dbAdmin
    .collection("miembros_elenco")
    .where("usuarioId", "==", uid)
    .get();

  const batch = dbAdmin.batch();
  batch.delete(usuarioRef);
  batch.delete(dbAdmin.collection("datos_privados").doc(uid));
  batch.delete(dbAdmin.collection("solicitudes_acceso").doc(uid));
  membresiasSnap.docs.forEach((membresiaDoc) => batch.delete(membresiaDoc.ref));
  await batch.commit();
}

export interface EliminarUsuarioInput {
  uid: string;
  /** ID token del administrador que ejecuta la acción. */
  idTokenAdmin: string;
}

/**
 * Elimina un usuario: cuenta de Auth (con sus custom claims), usuarios/{uid},
 * datos_privados/{uid}, solicitudes_acceso/{uid} y sus membresías en
 * miembros_elenco. NO borra asistencias ni archivos: quedan como registro
 * histórico (pedido explícito).
 */
export async function eliminarUsuarioAction(input: EliminarUsuarioInput): Promise<ResultadoAccion> {
  const { uid, idTokenAdmin } = input;

  if (!uid || !idTokenAdmin) {
    return { ok: false, error: "Solicitud inválida." };
  }

  const verificacion = await verificarAdmin(idTokenAdmin);
  if (!verificacion.ok) {
    return { ok: false, error: verificacion.error };
  }

  // Guard explícito e independiente contra la auto-eliminación: aunque ya
  // quedaría cubierto indirectamente (todo administrador cae en el bloqueo
  // de abajo), se verifica a propósito para que no sea un efecto colateral.
  if (verificacion.uid === uid) {
    return { ok: false, error: "No puedes eliminar tu propia cuenta." };
  }

  // Misma fuente de verdad que se usó para verificar a quien llama (custom
  // claim vía Admin SDK, no el documento de Firestore).
  let usuarioObjetivo;
  try {
    usuarioObjetivo = await authAdmin.getUser(uid);
  } catch {
    return { ok: false, error: "El usuario ya no existe." };
  }
  if (usuarioObjetivo.customClaims?.rol === "administrador") {
    return { ok: false, error: "No se puede eliminar a un administrador." };
  }

  try {
    await borrarCuenta(uid);
    return { ok: true };
  } catch (error) {
    if (esErrorConCodigo(error, "auth/user-not-found")) {
      return { ok: false, error: "El usuario ya no existe." };
    }
    console.error("Error eliminando usuario desde Admin:", error);
    return { ok: false, error: "No se pudo eliminar el usuario. Intenta de nuevo." };
  }
}

/* ------------------------------------------------------------------ */
/* Egreso                                                               */
/* ------------------------------------------------------------------ */

export interface EgresoInput {
  uid: string;
  idTokenAdmin: string;
}

/**
 * Comprobaciones comunes a egresar y reactivar: quien llama es
 * administrador, no actúa sobre sí mismo y el objetivo existe. Si el objetivo
 * es administrador (según su custom claim, la fuente de verdad del rol), se
 * exige además una confirmación reciente de contraseña.
 */
async function validarObjetivoEgreso(
  input: EgresoInput
): Promise<{ ok: true; esAdministrador: boolean } | { ok: false; error: string }> {
  if (!input.uid || !input.idTokenAdmin) return { ok: false, error: "Solicitud inválida." };

  const verificacion = await verificarAdmin(input.idTokenAdmin);
  if (!verificacion.ok) return { ok: false, error: verificacion.error };
  if (verificacion.uid === input.uid) {
    return { ok: false, error: "No puedes cambiar el estado de tu propia cuenta." };
  }

  let esAdministrador: boolean;
  try {
    const usuarioAuth = await authAdmin.getUser(input.uid);
    esAdministrador = usuarioAuth.customClaims?.rol === "administrador";
  } catch {
    return { ok: false, error: "El usuario ya no existe." };
  }
  // Quitar o devolver el acceso a otro administrador (traspaso del cargo)
  // exige haber confirmado la contraseña recién. Quien lo hace sigue activo,
  // así que la escuela nunca queda sin administrador.
  if (esAdministrador) {
    const reciente = await verificarAdminReciente(input.idTokenAdmin);
    if (!reciente.ok) return { ok: false, error: reciente.error };
  }
  // El tope de administradores al reactivar lo revisa reactivarUsuarioAction
  // con una reserva (reservarCupoAdministrador).
  return { ok: true, esAdministrador };
}

/**
 * Egresa una cuenta (o da de baja a un docente): bloquea el inicio de sesión
 * en Firebase Auth, cierra sus sesiones y la saca de sus elencos. Su
 * historial (asistencia, clases) se conserva. Las membresías no se borran:
 * quedan inactivas y marcadas, para devolverla a sus elencos si se reactiva.
 */
export async function egresarUsuarioAction(input: EgresoInput): Promise<ResultadoAccion> {
  const validacion = await validarObjetivoEgreso(input);
  if (!validacion.ok) return validacion;

  const { uid } = input;
  const usuarioRef = dbAdmin.collection("usuarios").doc(uid);

  try {
    const usuarioDoc = await usuarioRef.get();
    if (!usuarioDoc.exists) return { ok: false, error: "El usuario ya no existe." };
    if (usuarioDoc.data()?.activo === false) {
      return { ok: false, error: "La cuenta ya está egresada." };
    }

    // Primero el bloqueo de acceso, que es lo importante: si lo demás falla,
    // reintentar es seguro (la cuenta sigue figurando activa en Firestore).
    await authAdmin.updateUser(uid, { disabled: true });
    await authAdmin.revokeRefreshTokens(uid);

    const membresiasSnap = await dbAdmin
      .collection("miembros_elenco")
      .where("usuarioId", "==", uid)
      .where("activo", "==", true)
      .get();

    const elencos = await Promise.all(
      membresiasSnap.docs.map((membresiaDoc) =>
        dbAdmin.collection("elencos").doc(membresiaDoc.data().elencoId as string).get()
      )
    );

    const batch = dbAdmin.batch();
    batch.update(usuarioRef, { activo: false, fechaEgreso: FieldValue.serverTimestamp() });
    membresiasSnap.docs.forEach((membresiaDoc) =>
      batch.update(membresiaDoc.ref, { activo: false, bajaPorEgreso: true })
    );
    // Un docente titular que se va deja el elenco sin responsable.
    elencos.forEach((elencoDoc) => {
      if (elencoDoc.exists && elencoDoc.data()?.docenteResponsableId === uid) {
        batch.update(elencoDoc.ref, { docenteResponsableId: "" });
      }
    });
    await batch.commit();

    return { ok: true };
  } catch (error) {
    console.error("Error egresando un usuario desde Admin:", error);
    return { ok: false, error: "No se pudo egresar la cuenta. Intenta de nuevo." };
  }
}

/**
 * Reactiva una cuenta egresada (por ejemplo, si el alumno vuelve a
 * matricularse): desbloquea el acceso y la devuelve a los elencos de los que
 * salió por el egreso, si esos elencos todavía existen.
 */
export async function reactivarUsuarioAction(input: EgresoInput): Promise<ResultadoAccion> {
  const validacion = await validarObjetivoEgreso(input);
  if (!validacion.ok) return validacion;

  // Devolver el acceso a un administrador respeta el tope, con la misma
  // reserva que el alta para que dos reactivaciones simultáneas no lo pasen.
  const reserva = validacion.esAdministrador ? await reservarCupoAdministrador() : null;
  if (reserva && !reserva.ok) return { ok: false, error: reserva.error };
  try {
    return await reactivarCuenta(input.uid);
  } finally {
    if (reserva?.ok) await reserva.liberar();
  }
}

async function reactivarCuenta(uid: string): Promise<ResultadoAccion> {
  const usuarioRef = dbAdmin.collection("usuarios").doc(uid);

  try {
    const usuarioDoc = await usuarioRef.get();
    if (!usuarioDoc.exists) return { ok: false, error: "El usuario ya no existe." };
    if (usuarioDoc.data()?.activo !== false) {
      return { ok: false, error: "La cuenta ya está activa." };
    }

    await authAdmin.updateUser(uid, { disabled: false });

    const membresiasSnap = await dbAdmin
      .collection("miembros_elenco")
      .where("usuarioId", "==", uid)
      .where("bajaPorEgreso", "==", true)
      .get();

    const elencos = await Promise.all(
      membresiasSnap.docs.map((membresiaDoc) =>
        dbAdmin.collection("elencos").doc(membresiaDoc.data().elencoId as string).get()
      )
    );

    const batch = dbAdmin.batch();
    batch.update(usuarioRef, { activo: true, fechaEgreso: FieldValue.delete() });
    membresiasSnap.docs.forEach((membresiaDoc, indice) => {
      const elencoDoc = elencos.at(indice);
      if (!elencoDoc?.exists) {
        batch.delete(membresiaDoc.ref); // el elenco se eliminó mientras estaba egresado
        return;
      }
      batch.update(membresiaDoc.ref, { activo: true, bajaPorEgreso: FieldValue.delete() });
      if (membresiaDoc.data().cargoDocente === "titular" && !elencoDoc.data()?.docenteResponsableId) {
        batch.update(elencoDoc.ref, { docenteResponsableId: uid });
      }
    });
    await batch.commit();

    return { ok: true };
  } catch (error) {
    console.error("Error reactivando un usuario desde Admin:", error);
    return { ok: false, error: "No se pudo reactivar la cuenta. Intenta de nuevo." };
  }
}

export interface EliminarEgresadosResultado extends ResultadoAccion {
  eliminados?: number;
}

/**
 * Elimina las cuentas egresadas hace más de 12 meses, como indica la
 * Política de Privacidad. Cuáles están vencidas se vuelve a calcular aquí
 * con la fecha guardada en Firestore: no se confía en la lista que muestra
 * el navegador.
 */
export async function eliminarEgresadosVencidosAction(
  idTokenAdmin: string
): Promise<EliminarEgresadosResultado> {
  const verificacion = await verificarAdmin(idTokenAdmin);
  if (!verificacion.ok) return { ok: false, error: verificacion.error };

  try {
    const egresadosSnap = await dbAdmin.collection("usuarios").where("activo", "==", false).get();
    const vencidos = egresadosSnap.docs.filter((usuarioDoc) => {
      const fechaEgreso = usuarioDoc.data().fechaEgreso;
      return Boolean(fechaEgreso) && egresoVencido(timestampADate(fechaEgreso));
    });

    let eliminados = 0;
    for (const usuarioDoc of vencidos) {
      try {
        const usuarioAuth = await authAdmin.getUser(usuarioDoc.id);
        if (usuarioAuth.customClaims?.rol === "administrador") continue;
        await borrarCuenta(usuarioDoc.id);
        eliminados += 1;
      } catch (error) {
        console.error(`No se pudo eliminar la cuenta egresada ${usuarioDoc.id}:`, error);
      }
    }

    if (eliminados < vencidos.length) {
      return {
        ok: false,
        eliminados,
        error: `Se eliminaron ${eliminados} de ${vencidos.length} cuentas. Intenta de nuevo para las restantes.`,
      };
    }
    return { ok: true, eliminados };
  } catch (error) {
    console.error("Error eliminando cuentas egresadas vencidas:", error);
    return { ok: false, error: "No se pudieron eliminar las cuentas. Intenta de nuevo." };
  }
}
