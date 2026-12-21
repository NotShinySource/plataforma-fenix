"use server";

import {
  FieldValue,
  type QueryDocumentSnapshot,
  type Transaction,
  type WithFieldValue,
} from "firebase-admin/firestore";
import { dbAdmin } from "@/lib/firebase/admin";
import { leerCerrojo, marcarCerrojo } from "@/lib/firebase/cerrojo";
import { verificarAdmin } from "@/lib/auth/verificar-admin";
import { esTexto } from "@/lib/validacion";
import {
  claveComparacion,
  claveGrupoEscuela,
  nombreGrupoEscuela,
  normalizarEspacios,
  validarDatosEscuela,
  validarDatosGrupoEscuela,
  validarDatosItinerancia,
  LARGO_MAXIMO_NOMBRE_ESCUELA,
} from "@/lib/elencos";
import {
  DISCIPLINA_ELENCO,
  type CargoDocente,
  type Elenco,
  type Escuela,
  type MiembroElenco,
  type RolEnElenco,
  type TipoEscuela,
} from "@/types";

const LONGITUD_MAXIMA_DESCRIPCION = 500;

const coleccionEscuelas = () => dbAdmin.collection("escuelas");
const coleccionElencos = () => dbAdmin.collection("elencos");

// Cerrojos (ver lib/firebase/cerrojo.ts): las altas, renombres y cambios de
// estado que revisan repetidos se ejecutan de a una por cada ámbito.
const CERROJO_ESCUELAS = "escuelas";
const CERROJO_ITINERANCIAS = "itinerancias";
const cerrojoGruposDe = (escuelaId: string) => `grupos_${escuelaId}`;
const cerrojoTitularDe = (elencoId: string) => `titular_${elencoId}`;

export interface ResultadoAccion {
  ok: boolean;
  error?: string;
}

export interface CrearElencoResultado extends ResultadoAccion {
  elencoId?: string;
}

function validarDescripcion(
  valor: unknown
): { ok: true; descripcion: string } | { ok: false; error: string } {
  const descripcion = typeof valor === "string" ? valor.trim() : "";
  if (descripcion.length > LONGITUD_MAXIMA_DESCRIPCION) {
    return {
      ok: false,
      error: `La descripción no puede superar los ${LONGITUD_MAXIMA_DESCRIPCION} caracteres.`,
    };
  }
  return { ok: true, descripcion };
}

/** Compara nombres sin importar mayúsculas, tildes ni espacios repetidos. */
function mismoNombre(a: unknown, b: string): boolean {
  return claveComparacion(String(a ?? "")) === claveComparacion(b);
}

/* ------------------------------------------------------------------ */
/* Escuelas                                                             */
/* ------------------------------------------------------------------ */

export interface CrearEscuelaInput {
  nombre: string;
  tipo: TipoEscuela;
  niveles: string[];
  idTokenAdmin: string;
}

/** Crea una escuela con sus niveles. Los niveles no se pueden cambiar después. */
export async function crearEscuelaAction(input: CrearEscuelaInput): Promise<ResultadoAccion> {
  const verificacion = await verificarAdmin(input.idTokenAdmin);
  if (!verificacion.ok) return { ok: false, error: verificacion.error };

  const validacion = validarDatosEscuela(input);
  if (!validacion.ok) return validacion;

  try {
    // Firestore no tiene restricción de unicidad: se compara en memoria contra
    // todas las escuelas (son pocas), bajo el cerrojo de escuelas para que dos
    // altas simultáneas no pasen ambas la revisión.
    return await dbAdmin.runTransaction(async (transaccion): Promise<ResultadoAccion> => {
      const cerrojo = await leerCerrojo(transaccion, CERROJO_ESCUELAS);
      const existentes = await transaccion.get(coleccionEscuelas());
      if (existentes.docs.some((d) => mismoNombre(d.data().nombre, validacion.datos.nombre))) {
        return { ok: false, error: "Ya existe una escuela con ese nombre." };
      }

      const escuela: WithFieldValue<Escuela> = {
        ...validacion.datos,
        activo: true,
        fechaCreacion: FieldValue.serverTimestamp(),
      };
      transaccion.create(coleccionEscuelas().doc(), escuela);
      marcarCerrojo(transaccion, cerrojo);
      return { ok: true };
    });
  } catch (error) {
    console.error("Error creando escuela:", error);
    return { ok: false, error: "No se pudo crear la escuela. Intenta de nuevo." };
  }
}

/**
 * Corrige el nombre de una escuela y el de todos sus grupos, que lo llevan
 * al inicio ("Coro · Niños").
 */
export async function renombrarEscuelaAction(input: {
  escuelaId: string;
  nombre: string;
  idTokenAdmin: string;
}): Promise<ResultadoAccion> {
  const verificacion = await verificarAdmin(input.idTokenAdmin);
  if (!verificacion.ok) return { ok: false, error: verificacion.error };

  const nombre = typeof input.nombre === "string" ? normalizarEspacios(input.nombre) : "";
  if (!nombre) return { ok: false, error: "El nombre de la escuela es obligatorio." };
  if (nombre.length > LARGO_MAXIMO_NOMBRE_ESCUELA) {
    return {
      ok: false,
      error: `El nombre no puede superar los ${LARGO_MAXIMO_NOMBRE_ESCUELA} caracteres.`,
    };
  }

  try {
    const escuelaId = String(input.escuelaId);
    const referencia = coleccionEscuelas().doc(escuelaId);
    // Una transacción admite 500 escrituras: una escuela no tiene tantos grupos.
    return await dbAdmin.runTransaction(async (transaccion): Promise<ResultadoAccion> => {
      const cerrojoEscuelas = await leerCerrojo(transaccion, CERROJO_ESCUELAS);
      // También el de sus grupos, para renombrar uno que se esté creando.
      const cerrojoGrupos = await leerCerrojo(transaccion, cerrojoGruposDe(escuelaId));
      const escuelaDoc = await transaccion.get(referencia);
      if (!escuelaDoc.exists) return { ok: false, error: "La escuela ya no existe." };
      const todas = await transaccion.get(coleccionEscuelas());
      if (todas.docs.some((d) => d.id !== escuelaDoc.id && mismoNombre(d.data().nombre, nombre))) {
        return { ok: false, error: "Ya existe una escuela con ese nombre." };
      }
      const grupos = await transaccion.get(coleccionElencos().where("escuelaId", "==", escuelaId));

      transaccion.update(referencia, { nombre });
      grupos.docs.forEach((grupo) => {
        const datos = grupo.data();
        transaccion.update(grupo.ref, {
          nombre: nombreGrupoEscuela(nombre, datos.nivel, datos.complemento),
        });
      });
      marcarCerrojo(transaccion, cerrojoEscuelas);
      marcarCerrojo(transaccion, cerrojoGrupos);
      return { ok: true };
    });
  } catch (error) {
    console.error("Error renombrando escuela:", error);
    return { ok: false, error: "No se pudo renombrar la escuela. Intenta de nuevo." };
  }
}

/**
 * Archiva o reactiva una escuela. Solo se archiva si no le quedan grupos
 * activos: así ningún elenco en uso queda colgando de una escuela cerrada.
 */
export async function cambiarEstadoEscuelaAction(input: {
  escuelaId: string;
  activo: boolean;
  idTokenAdmin: string;
}): Promise<ResultadoAccion> {
  const verificacion = await verificarAdmin(input.idTokenAdmin);
  if (!verificacion.ok) return { ok: false, error: verificacion.error };
  if (typeof input.activo !== "boolean") return { ok: false, error: "Solicitud inválida." };

  try {
    const escuelaId = String(input.escuelaId);
    const referencia = coleccionEscuelas().doc(escuelaId);
    // Bajo el cerrojo de sus grupos: no se archiva mientras se crea un grupo.
    return await dbAdmin.runTransaction(async (transaccion): Promise<ResultadoAccion> => {
      const cerrojo = await leerCerrojo(transaccion, cerrojoGruposDe(escuelaId));
      if (!(await transaccion.get(referencia)).exists) {
        return { ok: false, error: "La escuela ya no existe." };
      }

      if (!input.activo) {
        const activos = await transaccion.get(
          coleccionElencos()
            .where("escuelaId", "==", referencia.id)
            .where("activo", "==", true)
            .limit(1)
        );
        if (!activos.empty) {
          return {
            ok: false,
            error: "La escuela tiene elencos activos. Archívalos antes de archivar la escuela.",
          };
        }
      }

      transaccion.update(referencia, { activo: input.activo });
      marcarCerrojo(transaccion, cerrojo);
      return { ok: true };
    });
  } catch (error) {
    console.error("Error cambiando el estado de la escuela:", error);
    return { ok: false, error: "No se pudo actualizar la escuela. Intenta de nuevo." };
  }
}

/**
 * Elimina una escuela archivada que ya no tiene ningún grupo, ni activo ni
 * archivado. Si le quedara alguno, ese grupo apuntaría a una escuela que no
 * existe; por eso primero hay que eliminar sus grupos.
 */
export async function eliminarEscuelaAction(input: {
  escuelaId: string;
  idTokenAdmin: string;
}): Promise<ResultadoAccion> {
  if (!esTexto(input.escuelaId) || !input.escuelaId) {
    return { ok: false, error: "Solicitud inválida." };
  }
  const verificacion = await verificarAdmin(input.idTokenAdmin);
  if (!verificacion.ok) return { ok: false, error: verificacion.error };

  try {
    const escuelaId = input.escuelaId;
    const referencia = coleccionEscuelas().doc(escuelaId);
    // Bajo el cerrojo de sus grupos (no se crea uno mientras se elimina) y el
    // de las escuelas (no se renombra ni se reactiva a la vez).
    return await dbAdmin.runTransaction(async (transaccion): Promise<ResultadoAccion> => {
      const cerrojoEscuelas = await leerCerrojo(transaccion, CERROJO_ESCUELAS);
      const cerrojoGrupos = await leerCerrojo(transaccion, cerrojoGruposDe(escuelaId));
      const escuelaDoc = await transaccion.get(referencia);
      if (!escuelaDoc.exists) return { ok: false, error: "La escuela ya no existe." };
      if (escuelaDoc.data()?.activo !== false) {
        return { ok: false, error: "Archiva la escuela antes de eliminarla." };
      }

      const grupos = await transaccion.get(
        coleccionElencos().where("escuelaId", "==", escuelaId).limit(1)
      );
      if (!grupos.empty) {
        return {
          ok: false,
          error:
            "La escuela todavía tiene grupos, aunque estén archivados. Elimínalos antes de eliminar la escuela.",
        };
      }

      transaccion.delete(referencia);
      marcarCerrojo(transaccion, cerrojoEscuelas);
      marcarCerrojo(transaccion, cerrojoGrupos);
      return { ok: true };
    });
  } catch (error) {
    console.error("Error eliminando escuela:", error);
    return { ok: false, error: "No se pudo eliminar la escuela. Intenta de nuevo." };
  }
}

/* ------------------------------------------------------------------ */
/* Grupos: elencos de escuela e itinerancias                            */
/* ------------------------------------------------------------------ */

export interface CrearGrupoEscuelaInput {
  escuelaId: string;
  nivel: string;
  complemento?: string;
  descripcion: string;
  idTokenAdmin: string;
}

/**
 * Crea un elenco de una escuela y un nivel. El nombre se arma solo. No se
 * permite repetir escuela + nivel + complemento, tampoco con un grupo
 * archivado (en ese caso, conviene reactivarlo).
 */
export async function crearGrupoEscuelaAction(
  input: CrearGrupoEscuelaInput
): Promise<CrearElencoResultado> {
  const verificacion = await verificarAdmin(input.idTokenAdmin);
  if (!verificacion.ok) return { ok: false, error: verificacion.error };

  const descripcion = validarDescripcion(input.descripcion);
  if (!descripcion.ok) return descripcion;

  try {
    const escuelaId = String(input.escuelaId);
    // Bajo el cerrojo de los grupos de la escuela: dos altas iguales a la vez
    // no pasan ambas la revisión de repetidos.
    return await dbAdmin.runTransaction(async (transaccion): Promise<CrearElencoResultado> => {
      const cerrojo = await leerCerrojo(transaccion, cerrojoGruposDe(escuelaId));
      const escuelaDoc = await transaccion.get(coleccionEscuelas().doc(escuelaId));
      if (!escuelaDoc.exists) return { ok: false, error: "La escuela no existe." };
      const escuela = escuelaDoc.data() as Escuela;
      if (escuela.activo === false) {
        return { ok: false, error: "La escuela está archivada. Reactívala para crear elencos." };
      }

      const grupo = validarDatosGrupoEscuela(input, escuela);
      if (!grupo.ok) return grupo;
      const { nivel, complemento } = grupo.datos;

      const hermanos = await transaccion.get(coleccionElencos().where("escuelaId", "==", escuelaDoc.id));
      const clave = claveGrupoEscuela(escuelaDoc.id, nivel, complemento);
      const repetido = hermanos.docs.find(
        (d) => claveGrupoEscuela(escuelaDoc.id, d.data().nivel, d.data().complemento) === clave
      );
      if (repetido) {
        return {
          ok: false,
          error:
            repetido.data().activo === false
              ? "Ese elenco ya existe y está archivado. Reactívalo en vez de crear otro."
              : "Ese elenco ya existe. Usa el complemento para distinguir otro grupo del mismo nivel.",
        };
      }

      const elenco: WithFieldValue<Elenco> = {
        nombre: nombreGrupoEscuela(escuela.nombre, nivel, complemento),
        disciplina: DISCIPLINA_ELENCO,
        tipoGrupo: "escuela",
        escuelaId: escuelaDoc.id,
        nivel,
        ...(complemento ? { complemento } : {}),
        tipoEscuela: escuela.tipo,
        descripcion: descripcion.descripcion,
        docenteResponsableId: "",
        activo: true,
        fechaCreacion: FieldValue.serverTimestamp(),
      };
      const referencia = coleccionElencos().doc();
      transaccion.create(referencia, elenco);
      marcarCerrojo(transaccion, cerrojo);
      return { ok: true, elencoId: referencia.id };
    });
  } catch (error) {
    console.error("Error creando elenco de escuela:", error);
    return { ok: false, error: "No se pudo crear el elenco. Intenta de nuevo." };
  }
}

export interface CrearItineranciaInput {
  nombre: string;
  fechaInicio?: string;
  fechaTermino?: string;
  descripcion: string;
  idTokenAdmin: string;
}

/**
 * Itinerancias activas con ese nombre, sin contar `excluirId`. Se consulta
 * dentro de una transacción que tiene tomado CERROJO_ITINERANCIAS.
 */
async function hayItineranciaActivaConNombre(
  transaccion: Transaction,
  nombre: string,
  excluirId?: string
): Promise<boolean> {
  const activas = await transaccion.get(
    coleccionElencos().where("tipoGrupo", "==", "itinerancia").where("activo", "==", true)
  );
  return activas.docs.some((d) => d.id !== excluirId && mismoNombre(d.data().nombre, nombre));
}

/**
 * Crea una itinerancia: un grupo temporal con nombre libre (por ejemplo, el
 * elenco de un musical). Sus miembros se agregan igual que en un elenco y
 * pueden venir de varios. El nombre no se repite entre las activas.
 */
export async function crearItineranciaAction(
  input: CrearItineranciaInput
): Promise<CrearElencoResultado> {
  const verificacion = await verificarAdmin(input.idTokenAdmin);
  if (!verificacion.ok) return { ok: false, error: verificacion.error };

  const datos = validarDatosItinerancia(input);
  if (!datos.ok) return datos;
  const descripcion = validarDescripcion(input.descripcion);
  if (!descripcion.ok) return descripcion;

  try {
    return await dbAdmin.runTransaction(async (transaccion): Promise<CrearElencoResultado> => {
      const cerrojo = await leerCerrojo(transaccion, CERROJO_ITINERANCIAS);
      if (await hayItineranciaActivaConNombre(transaccion, datos.datos.nombre)) {
        return { ok: false, error: "Ya hay una itinerancia activa con ese nombre." };
      }

      const elenco: WithFieldValue<Elenco> = {
        ...datos.datos,
        disciplina: DISCIPLINA_ELENCO,
        tipoGrupo: "itinerancia",
        descripcion: descripcion.descripcion,
        docenteResponsableId: "",
        activo: true,
        fechaCreacion: FieldValue.serverTimestamp(),
      };
      const referencia = coleccionElencos().doc();
      transaccion.create(referencia, elenco);
      marcarCerrojo(transaccion, cerrojo);
      return { ok: true, elencoId: referencia.id };
    });
  } catch (error) {
    console.error("Error creando itinerancia:", error);
    return { ok: false, error: "No se pudo crear la itinerancia. Intenta de nuevo." };
  }
}

/**
 * Archiva o reactiva un grupo. Archivado, conserva miembros, material,
 * asistencia y avisos, pero deja de aparecer en los paneles y no admite
 * clases, material, avisos ni tareas nuevos. Para reactivar un grupo de
 * escuela, su escuela tiene que estar activa.
 */
export async function cambiarEstadoElencoAction(input: {
  elencoId: string;
  activo: boolean;
  idTokenAdmin: string;
}): Promise<ResultadoAccion> {
  const verificacion = await verificarAdmin(input.idTokenAdmin);
  if (!verificacion.ok) return { ok: false, error: verificacion.error };
  if (typeof input.activo !== "boolean") return { ok: false, error: "Solicitud inválida." };

  try {
    const referencia = coleccionElencos().doc(String(input.elencoId));
    return await dbAdmin.runTransaction(async (transaccion): Promise<ResultadoAccion> => {
      const elencoDoc = await transaccion.get(referencia);
      if (!elencoDoc.exists) return { ok: false, error: "El grupo ya no existe." };
      const elenco = elencoDoc.data() as Partial<Elenco>;

      // Reactivar compite con altas y archivados: se toma el cerrojo que
      // corresponde al tipo de grupo.
      const cerrojo = input.activo
        ? await leerCerrojo(
            transaccion,
            elenco.tipoGrupo === "itinerancia"
              ? CERROJO_ITINERANCIAS
              : cerrojoGruposDe(String(elenco.escuelaId ?? ""))
          )
        : null;

      if (input.activo && elenco.escuelaId) {
        const escuela = await transaccion.get(coleccionEscuelas().doc(elenco.escuelaId));
        if (escuela.exists && escuela.data()?.activo === false) {
          return { ok: false, error: "Su escuela está archivada. Reactiva primero la escuela." };
        }
      }
      if (
        input.activo &&
        elenco.tipoGrupo === "itinerancia" &&
        (await hayItineranciaActivaConNombre(transaccion, String(elenco.nombre ?? ""), elencoDoc.id))
      ) {
        return { ok: false, error: "Ya hay una itinerancia activa con ese nombre." };
      }

      transaccion.update(referencia, { activo: input.activo });
      if (cerrojo) marcarCerrojo(transaccion, cerrojo);
      return { ok: true };
    });
  } catch (error) {
    console.error("Error cambiando el estado del grupo:", error);
    return { ok: false, error: "No se pudo actualizar el grupo. Intenta de nuevo." };
  }
}

export interface AgregarMiembroInput {
  elencoId: string;
  usuarioId: string;
  rol: RolEnElenco;
  /** Obligatorio cuando rol === "profesor", ignorado si rol === "alumno". */
  cargoDocente?: CargoDocente;
  idTokenAdmin: string;
}

export interface AgregarMiembroResultado {
  ok: boolean;
  error?: string;
}

/**
 * Agrega un usuario existente a un elenco: crea miembros_elenco/{elencoId}_{usuarioId}
 * (ID determinístico, sin duplicados posibles). Si es profesor con cargo "titular",
 * también actualiza elencos/{elencoId}.docenteResponsableId.
 */
export async function agregarMiembroAction(
  input: AgregarMiembroInput
): Promise<AgregarMiembroResultado> {
  const { elencoId, usuarioId, rol, cargoDocente, idTokenAdmin } = input;

  if (!elencoId || !usuarioId) {
    return { ok: false, error: "Solicitud inválida." };
  }
  if (rol !== "alumno" && rol !== "profesor") {
    return { ok: false, error: "Rol inválido." };
  }
  // cargoDocente solo tiene sentido para profesores — se rechaza
  // explícitamente en vez de ignorarlo en silencio si llega para un alumno.
  if (rol === "alumno" && cargoDocente !== undefined) {
    return { ok: false, error: "cargoDocente solo aplica a profesores." };
  }
  if (rol === "profesor" && cargoDocente !== "titular" && cargoDocente !== "asistente") {
    return { ok: false, error: "Selecciona el cargo del profesor (titular o asistente)." };
  }

  const verificacion = await verificarAdmin(idTokenAdmin);
  if (!verificacion.ok) {
    return { ok: false, error: verificacion.error };
  }

  const elencoRef = dbAdmin.collection("elencos").doc(elencoId);
  const usuarioRef = dbAdmin.collection("usuarios").doc(usuarioId);
  const membresiaRef = dbAdmin.collection("miembros_elenco").doc(`${elencoId}_${usuarioId}`);
  const nombraTitular = rol === "profesor" && cargoDocente === "titular";

  try {
    // En una transacción: si dos administradores nombran titular a la vez,
    // la segunda vuelve a leer los titulares y degrada al primero.
    return await dbAdmin.runTransaction(async (transaccion): Promise<AgregarMiembroResultado> => {
      const cerrojo = nombraTitular ? await leerCerrojo(transaccion, cerrojoTitularDe(elencoId)) : null;
      const [elencoDoc, usuarioDoc, membresiaDoc] = await Promise.all([
        transaccion.get(elencoRef),
        transaccion.get(usuarioRef),
        transaccion.get(membresiaRef),
      ]);

      if (!elencoDoc.exists) {
        return { ok: false, error: "El elenco no existe." };
      }
      if (elencoDoc.data()?.activo === false) {
        return { ok: false, error: "El grupo está archivado. Reactívalo para agregar miembros." };
      }
      // El Director (administrador) puede quedar como profesor de un elenco,
      // porque también hace clases.
      const rolCuenta = usuarioDoc.data()?.rol;
      const rolAdmitido = rolCuenta === rol || (rol === "profesor" && rolCuenta === "administrador");
      if (!usuarioDoc.exists || !rolAdmitido) {
        return { ok: false, error: "El usuario no existe o no tiene el rol esperado." };
      }
      if (usuarioDoc.data()?.activo === false) {
        return { ok: false, error: "La cuenta está egresada. Reactívala antes de agregarla a un elenco." };
      }
      if (membresiaDoc.exists && membresiaDoc.data()?.activo === true) {
        return { ok: false, error: "El usuario ya es miembro de este elenco." };
      }

      const titulares = nombraTitular ? await leerTitulares(transaccion, elencoId) : [];

      const membresia: WithFieldValue<MiembroElenco> = {
        elencoId,
        usuarioId,
        rolEnElenco: rol,
        ...(rol === "profesor" ? { cargoDocente: cargoDocente! } : {}),
        fechaIngreso: FieldValue.serverTimestamp(),
        activo: true,
      };
      transaccion.set(membresiaRef, membresia);
      if (nombraTitular) {
        transaccion.update(elencoRef, { docenteResponsableId: usuarioId });
        degradarOtrosTitulares(transaccion, titulares, usuarioId);
      }
      if (cerrojo) marcarCerrojo(transaccion, cerrojo);
      return { ok: true };
    });
  } catch (error) {
    console.error("Error agregando miembro al elenco desde Admin:", error);
    return { ok: false, error: "No se pudo agregar al usuario. Intenta de nuevo." };
  }
}

/** Membresías con cargo titular del elenco, leídas dentro de la transacción. */
async function leerTitulares(
  transaccion: Transaction,
  elencoId: string
): Promise<QueryDocumentSnapshot[]> {
  const titulares = await transaccion.get(
    dbAdmin
      .collection("miembros_elenco")
      .where("elencoId", "==", elencoId)
      .where("cargoDocente", "==", "titular")
  );
  return titulares.docs;
}

/**
 * Un elenco tiene un solo docente titular (el responsable): al nombrar a uno,
 * los demás titulares pasan a asistentes en la misma transacción.
 */
function degradarOtrosTitulares(
  transaccion: Transaction,
  titulares: QueryDocumentSnapshot[],
  nuevoTitularId: string
): void {
  for (const documento of titulares) {
    if (documento.data().usuarioId !== nuevoTitularId) {
      transaccion.update(documento.ref, { cargoDocente: "asistente" });
    }
  }
}

export interface CambiarCargoInput {
  elencoId: string;
  usuarioId: string;
  cargoDocente: CargoDocente;
  idTokenAdmin: string;
}

/**
 * Cambia el cargo de un docente del elenco entre titular y asistente. El
 * titular queda como docente responsable del elenco; si deja de serlo, el
 * elenco queda sin responsable hasta nombrar a otro.
 */
export async function cambiarCargoAction(input: CambiarCargoInput): Promise<AgregarMiembroResultado> {
  const { elencoId, usuarioId, cargoDocente, idTokenAdmin } = input;
  if (!elencoId || !usuarioId) return { ok: false, error: "Solicitud inválida." };
  if (cargoDocente !== "titular" && cargoDocente !== "asistente") {
    return { ok: false, error: "El cargo debe ser titular o asistente." };
  }

  const verificacion = await verificarAdmin(idTokenAdmin);
  if (!verificacion.ok) return { ok: false, error: verificacion.error };

  const elencoRef = dbAdmin.collection("elencos").doc(elencoId);
  const membresiaRef = dbAdmin.collection("miembros_elenco").doc(`${elencoId}_${usuarioId}`);

  try {
    return await dbAdmin.runTransaction(async (transaccion): Promise<AgregarMiembroResultado> => {
      const cerrojo = await leerCerrojo(transaccion, cerrojoTitularDe(elencoId));
      const [elencoDoc, membresiaDoc] = await Promise.all([
        transaccion.get(elencoRef),
        transaccion.get(membresiaRef),
      ]);

      if (!elencoDoc.exists) return { ok: false, error: "El elenco no existe." };
      if (elencoDoc.data()?.activo === false) {
        return { ok: false, error: "El grupo está archivado. Reactívalo para cambiar cargos." };
      }
      const membresia = membresiaDoc.data();
      if (!membresiaDoc.exists || membresia?.activo !== true || membresia?.rolEnElenco !== "profesor") {
        return { ok: false, error: "Esa persona no es docente activo de este elenco." };
      }
      if (membresia.cargoDocente === cargoDocente) return { ok: true };

      const titulares = cargoDocente === "titular" ? await leerTitulares(transaccion, elencoId) : [];

      transaccion.update(membresiaRef, { cargoDocente });
      if (cargoDocente === "titular") {
        transaccion.update(elencoRef, { docenteResponsableId: usuarioId });
        degradarOtrosTitulares(transaccion, titulares, usuarioId);
      } else if (elencoDoc.data()?.docenteResponsableId === usuarioId) {
        transaccion.update(elencoRef, { docenteResponsableId: "" });
      }
      marcarCerrojo(transaccion, cerrojo);
      return { ok: true };
    });
  } catch (error) {
    console.error("Error cambiando el cargo del docente desde Admin:", error);
    return { ok: false, error: "No se pudo cambiar el cargo. Intenta de nuevo." };
  }
}

export interface QuitarMiembroInput {
  elencoId: string;
  usuarioId: string;
  idTokenAdmin: string;
}

export interface QuitarMiembroResultado {
  ok: boolean;
  error?: string;
}

/**
 * Quita a un miembro del elenco: borra solo la membresía, nunca al usuario
 * (pedido explícito). Si era el profesor titular, limpia
 * docenteResponsableId de vuelta a "".
 */
export async function quitarMiembroAction(
  input: QuitarMiembroInput
): Promise<QuitarMiembroResultado> {
  const { elencoId, usuarioId, idTokenAdmin } = input;

  if (!esTexto(elencoId) || !esTexto(usuarioId) || !elencoId || !usuarioId) {
    return { ok: false, error: "Solicitud inválida." };
  }

  const verificacion = await verificarAdmin(idTokenAdmin);
  if (!verificacion.ok) {
    return { ok: false, error: verificacion.error };
  }

  const elencoRef = dbAdmin.collection("elencos").doc(elencoId);
  const membresiaRef = dbAdmin.collection("miembros_elenco").doc(`${elencoId}_${usuarioId}`);

  const [elencoDoc, membresiaDoc] = await Promise.all([elencoRef.get(), membresiaRef.get()]);

  if (!membresiaDoc.exists) {
    return { ok: false, error: "Esa membresía ya no existe." };
  }

  try {
    const batch = dbAdmin.batch();
    batch.delete(membresiaRef);
    if (elencoDoc.exists && elencoDoc.data()?.docenteResponsableId === usuarioId) {
      batch.update(elencoRef, { docenteResponsableId: "" });
    }
    await batch.commit();

    return { ok: true };
  } catch (error) {
    console.error("Error quitando miembro del elenco desde Admin:", error);
    return { ok: false, error: "No se pudo quitar al usuario. Intenta de nuevo." };
  }
}

export interface EliminarElencoInput {
  elencoId: string;
  idTokenAdmin: string;
}

export interface EliminarElencoResultado {
  ok: boolean;
  error?: string;
}

/**
 * Elimina el documento del elenco. Solo permitido si no tiene miembros
 * activos (el llamador ya lo bloquea en la UI, pero se revalida aquí porque
 * el Server Action es un endpoint público). No toca archivos, asistencias ni
 * avisos que referencien este elencoId — quedan como registro histórico,
 * mismo criterio que eliminarUsuarioAction.
 */
export async function eliminarElencoAction(
  input: EliminarElencoInput
): Promise<EliminarElencoResultado> {
  const { elencoId, idTokenAdmin } = input;

  if (!esTexto(elencoId) || !elencoId) {
    return { ok: false, error: "Solicitud inválida." };
  }

  const verificacion = await verificarAdmin(idTokenAdmin);
  if (!verificacion.ok) {
    return { ok: false, error: verificacion.error };
  }

  const elencoRef = dbAdmin.collection("elencos").doc(elencoId);
  const elencoDoc = await elencoRef.get();
  if (!elencoDoc.exists) {
    return { ok: false, error: "El elenco ya no existe." };
  }

  const miembrosActivosSnap = await dbAdmin
    .collection("miembros_elenco")
    .where("elencoId", "==", elencoId)
    .where("activo", "==", true)
    .get();

  if (!miembrosActivosSnap.empty) {
    return {
      ok: false,
      error: "Este elenco tiene miembros activos. Quita a todos los miembros antes de eliminarlo.",
    };
  }

  try {
    await elencoRef.delete();
    return { ok: true };
  } catch (error) {
    console.error("Error eliminando elenco desde Admin:", error);
    return { ok: false, error: "No se pudo eliminar el elenco. Intenta de nuevo." };
  }
}
