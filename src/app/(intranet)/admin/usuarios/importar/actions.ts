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
import { rutEsValido } from "@/lib/auth/rut";
import { datosPersonalesBienFormados, esTexto, validarDatosPersonales } from "@/lib/validacion";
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

/** Alumnos que se procesan a la vez dentro de un lote. */
const PARALELISMO = 5;

/**
 * Agrega a un alumno que ya tenía cuenta a los elencos indicados que estén
 * activos y donde aún no sea miembro. Las membresías se leen en una sola
 * consulta (`getAll`) y se guardan en un solo lote.
 */
async function asignarElencos(uid: string, elencoIds: string[]): Promise<number> {
  if (elencoIds.length === 0) return 0;
  const referencias = elencoIds.map((elencoId) =>
    dbAdmin.collection("miembros_elenco").doc(`${elencoId}_${uid}`)
  );
  const actuales = await dbAdmin.getAll(...referencias);
  const batch = dbAdmin.batch();
  let agregados = 0;
  actuales.forEach((actual, i) => {
    if (actual.exists && actual.data()?.activo === true) return;
    const membresia: WithFieldValue<MiembroElenco> = {
      elencoId: elencoIds[i],
      usuarioId: uid,
      rolEnElenco: "alumno",
      fechaIngreso: FieldValue.serverTimestamp(),
      activo: true,
    };
    batch.set(referencias[i], membresia);
    agregados++;
  });
  if (agregados > 0) await batch.commit();
  return agregados;
}

const textoElencos = (cantidad: number) =>
  cantidad === 0 ? "" : ` y se agregó a ${cantidad} elenco${cantidad === 1 ? "" : "s"}`;

/** Ejecuta `tarea` sobre cada elemento, con a lo más `limite` en curso a la vez. */
async function enParalelo<T, R>(elementos: T[], limite: number, tarea: (elemento: T) => Promise<R>): Promise<R[]> {
  const resultados: R[] = new Array(elementos.length);
  let siguiente = 0;
  async function trabajador() {
    while (siguiente < elementos.length) {
      const i = siguiente++;
      resultados[i] = await tarea(elementos[i]);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limite, elementos.length) }, trabajador));
  return resultados;
}

/** La fila trae cada campo con el tipo esperado (la acción es un endpoint público). */
function alumnoBienFormado(alumno: unknown): alumno is AlumnoParaImportar {
  if (!datosPersonalesBienFormados(alumno)) return false;
  const fila = alumno as Record<string, unknown>;
  return (
    [fila.clave, fila.nombres, fila.apellidos, fila.rut, fila.emailApoderado, fila.email].every(esTexto) &&
    (fila.elencoIds === undefined || (Array.isArray(fila.elencoIds) && fila.elencoIds.every(esTexto)))
  );
}

/**
 * Importa un alumno. Primero intenta crear la cuenta; solo si el RUT ya
 * estaba registrado se consulta esa cuenta, para no gastar una consulta
 * previa en cada alumno nuevo.
 */
async function importarAlumno(alumno: AlumnoParaImportar, activos: Set<string>): Promise<ResultadoAlumnoImportado> {
  const clave = String(alumno.clave ?? "");
  const problemas = problemasAlumno(alumno);
  const primerProblema = Object.values(problemas)[0];
  if (primerProblema) return { clave, estado: "error", mensaje: primerProblema };

  const rut = formatearRutInput(alumno.rut);
  const elencoIds = [
    ...new Set((alumno.elencoIds ?? []).filter((id) => typeof id === "string" && activos.has(id))),
  ];

  try {
    const datos = validarDatosPersonales("alumno", alumno);
    if (!datos.ok) return { clave, estado: "error", mensaje: datos.error };

    const creada = await crearCuentaPendiente({
      rol: "alumno",
      nombres: normalizarEspacios(alumno.nombres),
      apellidos: normalizarEspacios(alumno.apellidos),
      rut,
      datos: datos.datos,
      elencoIdsAlumno: elencoIds,
    });
    if (creada.ok) {
      return { clave, estado: "creado", mensaje: `Cuenta creada${textoElencos(elencoIds.length)}.` };
    }
    if (!creada.yaExiste) return { clave, estado: "error", mensaje: creada.error };

    const existente = await authAdmin.getUserByEmail(identificadorDesdeRut(rut));
    if (existente.customClaims?.rol !== "alumno") {
      return { clave, estado: "error", mensaje: "Ese RUT pertenece a una cuenta de docente o de la Dirección." };
    }
    const agregados = await asignarElencos(existente.uid, elencoIds);
    return { clave, estado: "existente", mensaje: `Ya tenía cuenta: no se duplicó${textoElencos(agregados)}.` };
  } catch (error) {
    console.error("Error importando un alumno:", error);
    return { clave, estado: "error", mensaje: "No se pudo importar. Intenta de nuevo." };
  }
}

/**
 * Importa un lote de alumnos revisados en la vista previa. Cada alumno se
 * vuelve a validar aquí (un Server Action es un endpoint público y no se
 * confía en la revisión del navegador):
 * - RUT nuevo: se crea la cuenta pendiente de activación, sin enviar correos
 *   (con cientos de cuentas se superaría el límite diario y caerían en spam:
 *   cada familia la activa desde "Primera vez o recuperar contraseña");
 * - RUT ya registrado como alumno: no se duplica; solo se agrega a los
 *   elencos indicados;
 * - RUT de un docente o de la Dirección: se rechaza;
 * - RUT repetido dentro del mismo lote: se rechaza la repetición, porque dos
 *   creaciones simultáneas de la misma cuenta podrían cruzarse.
 *
 * Los alumnos se procesan de a varios a la vez: cada uno espera respuestas
 * de Authentication y de Firestore, y hacerlo uno por uno multiplicaba esa
 * espera por el tamaño del lote.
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

  const rutsVistos = new Set<string>();
  const resultados = await enParalelo(input.alumnos, PARALELISMO, async (alumno) => {
    if (!alumnoBienFormado(alumno)) {
      const clave = typeof (alumno as { clave?: unknown })?.clave === "string" ? (alumno as { clave: string }).clave : "";
      return { clave, estado: "error", mensaje: "La fila tiene datos inválidos." } as const;
    }
    const rut = rutEsValido(String(alumno.rut ?? "")) ? formatearRutInput(alumno.rut) : null;
    if (rut) {
      if (rutsVistos.has(rut)) {
        return { clave: String(alumno.clave ?? ""), estado: "error", mensaje: "RUT repetido en la importación." } as const;
      }
      rutsVistos.add(rut);
    }
    return importarAlumno(alumno, activos);
  });

  return { ok: true, resultados };
}
