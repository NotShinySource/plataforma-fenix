"use server";

import { FieldValue, type WithFieldValue } from "firebase-admin/firestore";
import { authAdmin, dbAdmin } from "@/lib/firebase/admin";
import { crearCuentaPendiente } from "@/lib/auth/crear-cuenta";
import { verificarAdmin } from "@/lib/auth/verificar-admin";
import { formatearRutInput } from "@/lib/format";
import { normalizarEspacios } from "@/lib/elencos";
import {
  TAMANIO_LOTE_IMPORTACION,
  problemasAlumno,
  type AlumnoParaImportar,
} from "@/lib/importacion/matricula";
import { identificadorDesdeRut } from "@/lib/seguridad/cifrado";
import { validarDatosPersonales } from "@/lib/validacion";
import type { MiembroElenco } from "@/types";

export type EstadoImportacion = "creado" | "existente" | "error";

export interface ResultadoAlumnoImportado {
  clave: string;
  estado: EstadoImportacion;
  mensaje: string;
}

export type ImportarAlumnosResultado =
  | { ok: true; resultados: ResultadoAlumnoImportado[] }
  | { ok: false; error: string };

/** uid de la cuenta con ese RUT, o null si no existe. */
async function uidExistente(rut: string): Promise<string | null> {
  try {
    return (await authAdmin.getUserByEmail(identificadorDesdeRut(rut))).uid;
  } catch {
    return null;
  }
}

/** Agrega al alumno a los elencos indicados que estén activos y donde aún no sea miembro. */
async function asignarElencos(uid: string, elencoIds: string[], activos: Set<string>): Promise<number> {
  const batch = dbAdmin.batch();
  let agregados = 0;
  for (const elencoId of elencoIds) {
    if (!activos.has(elencoId)) continue;
    const referencia = dbAdmin.collection("miembros_elenco").doc(`${elencoId}_${uid}`);
    const actual = await referencia.get();
    if (actual.exists && actual.data()?.activo === true) continue;
    const membresia: WithFieldValue<MiembroElenco> = {
      elencoId,
      usuarioId: uid,
      rolEnElenco: "alumno",
      fechaIngreso: FieldValue.serverTimestamp(),
      activo: true,
    };
    batch.set(referencia, membresia);
    agregados++;
  }
  if (agregados > 0) await batch.commit();
  return agregados;
}

const textoElencos = (cantidad: number) =>
  cantidad === 0 ? "" : ` y se agregó a ${cantidad} elenco${cantidad === 1 ? "" : "s"}`;

/**
 * Importa un lote de alumnos revisados en la vista previa. Cada alumno se
 * vuelve a validar aquí (un Server Action es un endpoint público y no se
 * confía en la revisión del navegador):
 * - RUT nuevo: se crea la cuenta pendiente de activación, sin enviar correos
 *   (con cientos de cuentas se superaría el límite diario y caerían en spam:
 *   cada familia la activa desde "Primera vez o recuperar contraseña");
 * - RUT ya registrado como alumno: no se duplica; solo se agrega a los
 *   elencos indicados;
 * - RUT de un docente o de la Dirección: se rechaza.
 */
export async function importarAlumnosAction(input: {
  idTokenAdmin: string;
  alumnos: AlumnoParaImportar[];
}): Promise<ImportarAlumnosResultado> {
  const verificacion = await verificarAdmin(input.idTokenAdmin);
  if (!verificacion.ok) return { ok: false, error: verificacion.error };
  if (!Array.isArray(input.alumnos) || input.alumnos.length === 0) {
    return { ok: false, error: "No hay alumnos para importar." };
  }
  if (input.alumnos.length > TAMANIO_LOTE_IMPORTACION) {
    return { ok: false, error: `Se importan hasta ${TAMANIO_LOTE_IMPORTACION} alumnos por vez.` };
  }

  const elencosSnap = await dbAdmin.collection("elencos").get();
  const activos = new Set(elencosSnap.docs.filter((d) => d.data().activo !== false).map((d) => d.id));

  const resultados: ResultadoAlumnoImportado[] = [];
  for (const alumno of input.alumnos) {
    const clave = String(alumno.clave ?? "");
    const problemas = problemasAlumno(alumno);
    const primerProblema = Object.values(problemas)[0];
    if (primerProblema) {
      resultados.push({ clave, estado: "error", mensaje: primerProblema });
      continue;
    }

    const rut = formatearRutInput(alumno.rut);
    const elencoIds = [...new Set((alumno.elencoIds ?? []).filter((id) => typeof id === "string"))];

    try {
      const uid = await uidExistente(rut);
      if (uid) {
        const claims = (await authAdmin.getUser(uid)).customClaims;
        if (claims?.rol !== "alumno") {
          resultados.push({ clave, estado: "error", mensaje: "Ese RUT pertenece a una cuenta de docente o de la Dirección." });
          continue;
        }
        const agregados = await asignarElencos(uid, elencoIds, activos);
        resultados.push({ clave, estado: "existente", mensaje: `Ya tenía cuenta: no se duplicó${textoElencos(agregados)}.` });
        continue;
      }

      const datos = validarDatosPersonales("alumno", alumno);
      if (!datos.ok) {
        resultados.push({ clave, estado: "error", mensaje: datos.error });
        continue;
      }
      const creada = await crearCuentaPendiente({
        rol: "alumno",
        nombres: normalizarEspacios(alumno.nombres),
        apellidos: normalizarEspacios(alumno.apellidos),
        rut,
        datos: datos.datos,
      });
      if (!creada.ok) {
        resultados.push({ clave, estado: "error", mensaje: creada.error });
        continue;
      }
      const agregados = await asignarElencos(creada.uid, elencoIds, activos);
      resultados.push({ clave, estado: "creado", mensaje: `Cuenta creada${textoElencos(agregados)}.` });
    } catch (error) {
      console.error("Error importando un alumno:", error);
      resultados.push({ clave, estado: "error", mensaje: "No se pudo importar. Intenta de nuevo." });
    }
  }

  return { ok: true, resultados };
}
