import "server-only";
import { randomBytes } from "crypto";
import { FieldValue, type WithFieldValue } from "firebase-admin/firestore";
import { authAdmin, dbAdmin } from "@/lib/firebase/admin";
import { identificadorDesdeRut } from "@/lib/seguridad/cifrado";
import { cifrarDatosPrivados } from "@/lib/seguridad/datos-privados";
import type { DatosPrivados, MiembroElenco, Usuario } from "@/types";

export type ResultadoCrearCuenta =
  | { ok: true; uid: string }
  | { ok: false; yaExiste: boolean; error: string };

function esErrorConCodigo(error: unknown, codigo: string): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error as { code: unknown }).code === codigo
  );
}

/**
 * Crea una cuenta "pendiente de activación": usuario de Auth con el
 * identificador derivado del RUT, una contraseña aleatoria que nadie conoce y
 * sin nombre (no debe verse en la consola de Authentication), el rol como
 * custom claim, y los documentos `usuarios/{uid}` y `datos_privados/{uid}`
 * (cifrado). La persona entra después con el enlace de activación.
 *
 * Si se indican `elencoIdsAlumno`, las membresías de alumno se guardan en el
 * mismo lote que el perfil: una cuenta recién creada no puede ser miembro de
 * ningún elenco, así que no hace falta consultarlas antes.
 *
 * Quien llama ya validó los datos, verificó que es un administrador y, si
 * pasa elencos, que estén activos.
 */
export async function crearCuentaPendiente(entrada: {
  rol: "alumno" | "profesor" | "administrador";
  nombres: string;
  apellidos: string;
  /** RUT ya validado y con formato 12.345.678-9. */
  rut: string;
  datos: Omit<DatosPrivados, "rut">;
  elencoIdsAlumno?: string[];
}): Promise<ResultadoCrearCuenta> {
  let uid: string;
  try {
    const creado = await authAdmin.createUser({
      email: identificadorDesdeRut(entrada.rut),
      password: randomBytes(32).toString("base64url"),
    });
    uid = creado.uid;
  } catch (error) {
    if (esErrorConCodigo(error, "auth/email-already-exists")) {
      return { ok: false, yaExiste: true, error: "Ya existe un usuario registrado con ese RUT." };
    }
    console.error("Error creando la cuenta de Auth:", error);
    return { ok: false, yaExiste: false, error: "No se pudo crear el usuario. Intenta de nuevo." };
  }

  try {
    await authAdmin.setCustomUserClaims(uid, { rol: entrada.rol });

    const usuario: WithFieldValue<Usuario> = {
      nombres: entrada.nombres,
      apellidos: entrada.apellidos,
      rol: entrada.rol,
      activo: true,
      estadoActivacion: "pendiente",
      fechaCreacion: FieldValue.serverTimestamp(),
    };

    const batch = dbAdmin.batch();
    batch.set(dbAdmin.collection("usuarios").doc(uid), usuario);
    batch.set(dbAdmin.collection("datos_privados").doc(uid), {
      ...cifrarDatosPrivados({ rut: entrada.rut, ...entrada.datos }),
      fechaActualizacion: FieldValue.serverTimestamp(),
    });
    if (entrada.rol === "alumno") {
      for (const elencoId of new Set(entrada.elencoIdsAlumno ?? [])) {
        const membresia: WithFieldValue<MiembroElenco> = {
          elencoId,
          usuarioId: uid,
          rolEnElenco: "alumno",
          fechaIngreso: FieldValue.serverTimestamp(),
          activo: true,
        };
        batch.set(dbAdmin.collection("miembros_elenco").doc(`${elencoId}_${uid}`), membresia);
      }
    }
    await batch.commit();
    return { ok: true, uid };
  } catch (error) {
    // Sin esto quedaría una cuenta de Auth sin documentos, que además
    // bloquearía volver a crear a esa persona ("ya existe").
    await authAdmin.deleteUser(uid).catch(() => undefined);
    console.error("Error guardando los datos del usuario:", error);
    return { ok: false, yaExiste: false, error: "No se pudo crear el usuario. Intenta de nuevo." };
  }
}
