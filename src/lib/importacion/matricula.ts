import { limpiarRut, rutEsValido } from "@/lib/auth/rut";
import { claveComparacion, normalizarEspacios } from "@/lib/elencos";
import {
  esEmailValido,
  esFechaNacimientoValida,
  interpretarInstrumento,
  normalizarCelular,
  normalizarEmail,
  problemasMatricula,
  validarNombres,
  type MatriculaInput,
} from "@/lib/validacion";
import type { DatosMatricula } from "@/types";

/**
 * Importación de alumnos desde Excel. Funciones puras: leen las filas, las
 * agrupan por RUT y explican cada problema, sin tocar Firebase. Las usan la
 * vista previa (en el navegador) y el servidor, que vuelve a validar todo.
 *
 * Acepta dos formatos:
 * - la plantilla de la plataforma: Nombres, Apellidos, RUT, Fecha de
 *   nacimiento, Correo del apoderado, Correo del alumno, Elenco y los datos
 *   de la ficha de matrícula (apoderado, instrumento, colegio, dirección);
 * - la exportación del formulario de matrícula 2026 (Google Forms): nombre
 *   completo, edad en vez de fecha de nacimiento y una columna por escuela con
 *   el nivel elegido. Trae una fila por elenco, así que un mismo alumno puede
 *   aparecer varias veces.
 */

export const MAXIMO_ALUMNOS_IMPORTACION = 600;
/** Alumnos por llamada al servidor: así cada llamada termina rápido y se ve el avance. */
export const TAMANIO_LOTE_IMPORTACION = 20;

type Campo =
  | "nombres"
  | "apellidos"
  | "nombreCompleto"
  | "rut"
  | "fechaNacimiento"
  | "edad"
  | "emailApoderado"
  | "email"
  | "elenco"
  | keyof DatosMatricula;

/** Encabezados reconocidos, ya normalizados (sin tildes, minúsculas, sin ":"). */
const ALIAS: Record<Campo, string[]> = {
  nombres: ["nombres", "nombre", "nombres alumno"],
  apellidos: ["apellidos", "apellidos alumno"],
  nombreCompleto: ["nombre completo alumno", "nombre completo", "nombre alumno"],
  rut: ["rut", "rut alumno"],
  fechaNacimiento: ["fecha de nacimiento", "fecha nacimiento", "fecha de nacimiento alumno"],
  edad: ["edad", "edad alumno"],
  emailApoderado: ["correo del apoderado", "correo apoderado", "correo electronico apoderado"],
  email: ["correo del alumno", "correo alumno", "correo electronico alumno"],
  elenco: ["elenco", "elencos"],
  nombreApoderado: ["nombre completo apoderado", "nombre del apoderado", "nombre apoderado"],
  rutApoderado: ["rut apoderado", "rut del apoderado"],
  celularApoderado: ["celular apoderado", "celular del apoderado", "telefono apoderado", "telefono del apoderado"],
  instrumento: ["su instrumento es", "instrumento"],
  celular: ["celular alumno", "celular del alumno", "celular"],
  colegio: ["colegio alumno", "colegio del alumno", "colegio"],
  direccion: ["direccion apoderado", "direccion", "domicilio"],
};

/** Campos de la ficha de matrícula, en el orden de la plantilla. */
export const CAMPOS_MATRICULA: (keyof DatosMatricula)[] = [
  "nombreApoderado",
  "rutApoderado",
  "celularApoderado",
  "instrumento",
  "celular",
  "colegio",
  "direccion",
];

/** Deja cada dato de matrícula en el formato final cuando se reconoce; si no, tal cual para corregirlo. */
export function normalizarMatriculaLeida(matricula: MatriculaInput): MatriculaInput {
  const resultado: MatriculaInput = {};
  for (const campo of CAMPOS_MATRICULA) {
    const valor = normalizarEspacios(matricula[campo] ?? "");
    if (!valor) continue;
    if (campo === "rutApoderado") resultado[campo] = normalizarRut(valor);
    else if (campo === "celularApoderado" || campo === "celular") resultado[campo] = normalizarCelular(valor) ?? valor;
    else if (campo === "instrumento") resultado[campo] = interpretarInstrumento(valor) ?? valor;
    else if (campo === "nombreApoderado") resultado[campo] = capitalizarSiHaceFalta(valor);
    else resultado[campo] = valor;
  }
  return resultado;
}

/** Columnas del formulario de matrícula que indican el nivel elegido en cada escuela. */
const COLUMNAS_ESCUELA: Record<string, string> = {
  "banda de concierto": "Banda de Concierto",
  "orquesta de cuerdas": "Orquesta de Cuerdas",
  "tecnica vocal": "Coro",
  coro: "Coro",
  "folklore latinoamericano": "Folklore Latinoamericano",
  "iniciacion musical temprana": "Iniciación Musical Temprana",
};

/** Respuestas que significan "no participa" en una columna de escuela. */
const SIN_ELENCO = new Set(["", "no", "-", "ninguno", "ninguna", "n/a", "no aplica", "no participa"]);

/** "Banda de Concierto:\n(8 - 17 Años)" → "banda de concierto". */
export function normalizarEncabezado(encabezado: string): string {
  const primeraLinea = encabezado.split(/\r?\n/)[0].replace(/\(.*?\)/g, "");
  return claveComparacion(primeraLinea.replace(/[:*]/g, ""));
}

export interface SolicitudElenco {
  /** Escuela de la columna (formato del formulario), o ausente en la plantilla. */
  escuela?: string;
  /** Nivel elegido, o el nombre del elenco en la plantilla. */
  texto: string;
}

export interface FilaLeida {
  /** Número de fila en el Excel (la 1 es el encabezado). */
  numeroFila: number;
  nombres: string;
  apellidos: string;
  rut: string;
  fechaNacimiento: string;
  edad: string;
  emailApoderado: string;
  email: string;
  matricula: MatriculaInput;
  elencos: SolicitudElenco[];
}

export type ResultadoLectura =
  | { ok: true; formato: "plantilla" | "formulario"; filas: FilaLeida[]; avisos: string[] }
  | { ok: false; error: string };

/** Texto legible de una celda de ExcelJS: texto, número, fecha, enlace, texto enriquecido o fórmula. */
export function textoDeCelda(valor: unknown): string {
  if (valor === null || valor === undefined) return "";
  if (valor instanceof Date) return fechaIso(valor);
  if (typeof valor === "string") return valor.trim();
  if (typeof valor === "number" || typeof valor === "boolean") return String(valor);
  if (typeof valor === "object") {
    const objeto = valor as Record<string, unknown>;
    if (Array.isArray(objeto.richText)) {
      return (objeto.richText as { text?: string }[]).map((parte) => parte.text ?? "").join("").trim();
    }
    if ("text" in objeto) return textoDeCelda(objeto.text);
    if ("result" in objeto) return textoDeCelda(objeto.result);
  }
  return "";
}

function fechaIso(fecha: Date): string {
  // ExcelJS entrega las fechas a medianoche UTC: se leen en UTC para no correr el día.
  const anio = fecha.getUTCFullYear();
  const mes = String(fecha.getUTCMonth() + 1).padStart(2, "0");
  const dia = String(fecha.getUTCDate()).padStart(2, "0");
  return `${anio}-${mes}-${dia}`;
}

/** "25/01/2013", "25-01-2013", "2013-01-25" → "2013-01-25". Devuelve el texto tal cual si no lo reconoce. */
export function normalizarFecha(texto: string): string {
  const limpio = texto.trim();
  const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(limpio);
  if (iso) return `${iso[1]}-${iso[2].padStart(2, "0")}-${iso[3].padStart(2, "0")}`;
  const local = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(limpio);
  if (local) return `${local[3]}-${local[2].padStart(2, "0")}-${local[1].padStart(2, "0")}`;
  return limpio;
}

/**
 * Da formato 12.345.678-9 a lo que se escribió, sin descartar dígitos: si
 * sobra uno, se ve en la vista previa en vez de perderse en silencio.
 */
export function normalizarRut(texto: string): string {
  const limpio = texto.replace(/[^0-9kK]/g, "").toUpperCase();
  if (limpio.length < 2) return limpio;
  const cuerpo = limpio.slice(0, -1).replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  return `${cuerpo}-${limpio.slice(-1)}`;
}

/** Explica por qué un RUT no sirve, o null si es válido. */
export function problemaRut(rut: string): string | null {
  const limpio = limpiarRut(rut.trim());
  if (!limpio) return "Falta el RUT.";
  if (!/^[0-9]+[0-9k]$/.test(limpio)) return "El RUT tiene caracteres que no corresponden.";
  if (limpio.length > 9) return "El RUT tiene dígitos de más.";
  if (limpio.length < 8) return "El RUT está incompleto.";
  if (!rutEsValido(limpio)) return "El dígito verificador no corresponde a ese RUT.";
  return null;
}

/** Si el texto viene todo en mayúsculas o minúsculas, lo deja como "Nombre Propio". */
function capitalizarSiHaceFalta(texto: string): string {
  const limpio = normalizarEspacios(texto);
  if (limpio !== limpio.toUpperCase() && limpio !== limpio.toLowerCase()) return limpio;
  return limpio
    .toLowerCase()
    .split(" ")
    .map((palabra) => palabra.charAt(0).toUpperCase() + palabra.slice(1))
    .join(" ");
}

/** "María José Rojas Vega" → nombres "María José", apellidos "Rojas Vega" (los dos últimos). */
export function separarNombreCompleto(texto: string): { nombres: string; apellidos: string } {
  const palabras = capitalizarSiHaceFalta(texto).split(" ").filter(Boolean);
  if (palabras.length <= 1) return { nombres: palabras[0] ?? "", apellidos: "" };
  if (palabras.length === 2) return { nombres: palabras[0], apellidos: palabras[1] };
  return { nombres: palabras.slice(0, -2).join(" "), apellidos: palabras.slice(-2).join(" ") };
}

/** Interpreta la primera hoja: encabezados en la fila 1 y un alumno por fila. */
export function leerHoja(encabezados: string[], filas: unknown[][]): ResultadoLectura {
  const columna: Partial<Record<Campo, number>> = {};
  const columnasEscuela: Array<{ indice: number; escuela: string }> = [];

  encabezados.forEach((encabezado, indice) => {
    const normalizado = normalizarEncabezado(encabezado);
    for (const [campo, alias] of Object.entries(ALIAS) as [Campo, string[]][]) {
      if (alias.includes(normalizado) && columna[campo] === undefined) columna[campo] = indice;
    }
    if (COLUMNAS_ESCUELA[normalizado]) columnasEscuela.push({ indice, escuela: COLUMNAS_ESCUELA[normalizado] });
  });

  if (columna.rut === undefined) {
    return { ok: false, error: 'No se encontró la columna del RUT. Usa la plantilla o revisa que el encabezado diga "RUT".' };
  }
  const tieneNombres = columna.nombres !== undefined && columna.apellidos !== undefined;
  if (!tieneNombres && columna.nombreCompleto === undefined) {
    return { ok: false, error: 'No se encontraron las columnas "Nombres" y "Apellidos" (ni "Nombre completo").' };
  }

  const avisos: string[] = [];
  if (columna.emailApoderado === undefined) avisos.push("El archivo no trae el correo del apoderado: hay que escribirlo en cada fila.");
  if (columna.fechaNacimiento === undefined) {
    avisos.push(
      columna.edad !== undefined
        ? "El archivo trae la edad, no la fecha de nacimiento: hay que escribir la fecha en cada fila."
        : "El archivo no trae la fecha de nacimiento: hay que escribirla en cada fila.",
    );
  }
  if (!tieneNombres) avisos.push("El nombre completo se separó en nombres y apellidos (los dos últimos): revísalo.");
  const faltantes = (["nombreApoderado", "rutApoderado", "celularApoderado", "instrumento"] as const).filter(
    (campo) => columna[campo] === undefined,
  );
  if (faltantes.length > 0) {
    avisos.push(
      "El archivo no trae todos los datos obligatorios de la matrícula (nombre, RUT y celular del apoderado, e instrumento): hay que completarlos en cada fila.",
    );
  }

  const celda = (fila: unknown[], campo: Campo) =>
    columna[campo] === undefined ? "" : textoDeCelda(fila[columna[campo]!]);

  const leidas: FilaLeida[] = [];
  filas.forEach((fila, indice) => {
    if (fila.every((valor) => textoDeCelda(valor) === "")) return;

    const nombre = tieneNombres
      ? { nombres: capitalizarSiHaceFalta(celda(fila, "nombres")), apellidos: capitalizarSiHaceFalta(celda(fila, "apellidos")) }
      : separarNombreCompleto(celda(fila, "nombreCompleto"));

    const elencos: SolicitudElenco[] = [];
    for (const texto of celda(fila, "elenco").split(/[;,\n]/)) {
      if (!SIN_ELENCO.has(claveComparacion(texto))) elencos.push({ texto: normalizarEspacios(texto) });
    }
    for (const { indice: indiceColumna, escuela } of columnasEscuela) {
      for (const texto of textoDeCelda(fila[indiceColumna]).split(/[;,\n]/)) {
        if (!SIN_ELENCO.has(claveComparacion(texto))) elencos.push({ escuela, texto: normalizarEspacios(texto) });
      }
    }

    leidas.push({
      numeroFila: indice + 2,
      ...nombre,
      rut: normalizarRut(celda(fila, "rut")),
      fechaNacimiento: normalizarFecha(celda(fila, "fechaNacimiento")),
      edad: celda(fila, "edad"),
      emailApoderado: normalizarEmail(celda(fila, "emailApoderado")),
      email: normalizarEmail(celda(fila, "email")),
      matricula: normalizarMatriculaLeida(
        Object.fromEntries(CAMPOS_MATRICULA.map((campo) => [campo, celda(fila, campo)])),
      ),
      elencos,
    });
  });

  return { ok: true, formato: columnasEscuela.length > 0 ? "formulario" : "plantilla", filas: leidas, avisos };
}

export interface ElencoDisponible {
  id: string;
  nombre: string;
}

/**
 * Elenco que corresponde a una solicitud, o null si no se puede decidir.
 * - Plantilla: el nombre del elenco, sin importar mayúsculas ni tildes.
 * - Formulario: "Escuela · Nivel"; si la respuesta no es un nivel (por
 *   ejemplo "Sí") y la escuela tiene un solo elenco activo, ese.
 */
export function resolverElenco(solicitud: SolicitudElenco, elencos: ElencoDisponible[]): string | null {
  const porNombre = (nombre: string) =>
    elencos.find((elenco) => claveComparacion(elenco.nombre) === claveComparacion(nombre))?.id ?? null;

  if (!solicitud.escuela) return porNombre(solicitud.texto);

  const exacto = porNombre(`${solicitud.escuela} · ${solicitud.texto}`);
  if (exacto) return exacto;
  const deLaEscuela = elencos.filter((elenco) =>
    claveComparacion(elenco.nombre).startsWith(`${claveComparacion(solicitud.escuela!)} ·`),
  );
  return deLaEscuela.length === 1 ? deLaEscuela[0].id : null;
}

/** Un alumno en la vista previa: puede venir de varias filas con el mismo RUT. */
export interface AlumnoImportacion {
  clave: string;
  filasOrigen: number[];
  nombres: string;
  apellidos: string;
  rut: string;
  fechaNacimiento: string;
  edad: string;
  emailApoderado: string;
  email: string;
  matricula: MatriculaInput;
  elencoIds: string[];
  /** Lo que el archivo pedía y no coincide con ningún elenco activo. */
  elencosSinResolver: string[];
}

function textoSolicitud(solicitud: SolicitudElenco): string {
  return solicitud.escuela ? `${solicitud.escuela} · ${solicitud.texto}` : solicitud.texto;
}

/**
 * Junta las filas con el mismo RUT válido en un solo alumno (el formulario
 * trae una fila por elenco). Los datos se toman de la primera fila que los
 * tenga, y los elencos de todas.
 */
export function agruparPorRut(filas: FilaLeida[], elencos: ElencoDisponible[]): AlumnoImportacion[] {
  const alumnos: AlumnoImportacion[] = [];
  const porRut = new Map<string, AlumnoImportacion>();

  for (const fila of filas) {
    const claveRut = problemaRut(fila.rut) ? null : limpiarRut(fila.rut);
    let alumno = claveRut ? porRut.get(claveRut) : undefined;
    if (!alumno) {
      alumno = {
        clave: `fila-${fila.numeroFila}`,
        filasOrigen: [],
        nombres: fila.nombres,
        apellidos: fila.apellidos,
        rut: fila.rut,
        fechaNacimiento: fila.fechaNacimiento,
        edad: fila.edad,
        emailApoderado: fila.emailApoderado,
        email: fila.email,
        matricula: { ...fila.matricula },
        elencoIds: [],
        elencosSinResolver: [],
      };
      alumnos.push(alumno);
      if (claveRut) porRut.set(claveRut, alumno);
    }

    alumno.filasOrigen.push(fila.numeroFila);
    for (const campo of ["nombres", "apellidos", "fechaNacimiento", "edad", "emailApoderado", "email"] as const) {
      if (!alumno[campo] && fila[campo]) alumno[campo] = fila[campo];
    }
    for (const campo of CAMPOS_MATRICULA) {
      if (!alumno.matricula[campo] && fila.matricula[campo]) alumno.matricula[campo] = fila.matricula[campo];
    }
    for (const solicitud of fila.elencos) {
      const elencoId = resolverElenco(solicitud, elencos);
      if (elencoId) {
        if (!alumno.elencoIds.includes(elencoId)) alumno.elencoIds.push(elencoId);
      } else if (!alumno.elencosSinResolver.includes(textoSolicitud(solicitud))) {
        alumno.elencosSinResolver.push(textoSolicitud(solicitud));
      }
    }
  }
  return alumnos;
}

export type CampoConProblema = "nombres" | "rut" | "fechaNacimiento" | "emailApoderado" | "email" | keyof DatosMatricula;

/** Datos que se envían al servidor por cada alumno. */
export interface AlumnoParaImportar {
  clave: string;
  nombres: string;
  apellidos: string;
  rut: string;
  fechaNacimiento: string;
  emailApoderado: string;
  email: string;
  matricula: MatriculaInput;
  elencoIds: string[];
}

/** Problemas de un alumno, por campo. Vacío = listo para importar. */
export function problemasAlumno(alumno: AlumnoParaImportar): Partial<Record<CampoConProblema, string>> {
  const problemas: Partial<Record<CampoConProblema, string>> = {};
  const errorNombres = validarNombres(normalizarEspacios(alumno.nombres), normalizarEspacios(alumno.apellidos));
  if (errorNombres) problemas.nombres = errorNombres;

  const errorRut = problemaRut(alumno.rut);
  if (errorRut) problemas.rut = errorRut;

  if (!alumno.fechaNacimiento.trim()) problemas.fechaNacimiento = "Falta la fecha de nacimiento.";
  else if (!esFechaNacimientoValida(alumno.fechaNacimiento.trim())) {
    problemas.fechaNacimiento = "La fecha de nacimiento no es válida.";
  }

  const emailApoderado = normalizarEmail(alumno.emailApoderado);
  if (!emailApoderado) problemas.emailApoderado = "Falta el correo del apoderado.";
  else if (!esEmailValido(emailApoderado)) problemas.emailApoderado = "El correo del apoderado no es válido.";

  const email = normalizarEmail(alumno.email);
  if (email && !esEmailValido(email)) problemas.email = "El correo del alumno no es válido.";
  return { ...problemas, ...problemasMatricula(alumno.matricula ?? {}) };
}

/** Claves de los alumnos cuyo RUT se repite con otro de la lista (por ejemplo, tras corregirlo a mano). */
export function rutsRepetidos(alumnos: Pick<AlumnoImportacion, "clave" | "rut">[]): Set<string> {
  const vistos = new Map<string, string[]>();
  for (const alumno of alumnos) {
    if (problemaRut(alumno.rut)) continue;
    const clave = limpiarRut(alumno.rut);
    vistos.set(clave, [...(vistos.get(clave) ?? []), alumno.clave]);
  }
  return new Set([...vistos.values()].filter((claves) => claves.length > 1).flat());
}
