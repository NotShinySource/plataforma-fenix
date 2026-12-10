import { rutEsValido } from "@/lib/auth/rut";
import { formatearRutInput } from "@/lib/format";
import type { DatosMatricula, DatosPrivados, InstrumentoAlumno, RolUsuario } from "@/types";

/**
 * Validaciones de formulario compartidas entre el navegador (feedback
 * inmediato) y los Server Actions (fuente de verdad: un Server Action es un
 * endpoint público y se revalida siempre ahí).
 */

/**
 * Comprobaciones de forma para la entrada de los Server Actions. TypeScript
 * no protege en tiempo de ejecución: cualquiera puede invocar la acción con
 * un objeto, un número o null donde se espera un texto. Se revisa antes de
 * usar el valor, para responder "Solicitud inválida." en vez de fallar.
 */
export function esTexto(valor: unknown): valor is string {
  return typeof valor === "string";
}

export function esTextoOpcional(valor: unknown): valor is string | undefined {
  return valor === undefined || typeof valor === "string";
}

export function esObjeto(valor: unknown): valor is Record<string, unknown> {
  return typeof valor === "object" && valor !== null && !Array.isArray(valor);
}

/** Fecha de nacimiento, correos y ficha de matrícula con los tipos esperados. */
export function datosPersonalesBienFormados(input: unknown): boolean {
  if (!esObjeto(input)) return false;
  if (!esTexto(input.fechaNacimiento) || !esTextoOpcional(input.email) || !esTextoOpcional(input.emailApoderado)) {
    return false;
  }
  if (input.matricula === undefined) return true;
  return esObjeto(input.matricula) && Object.values(input.matricula).every(esTextoOpcional);
}

const LONGITUD_MAXIMA_EMAIL = 254;
export const LONGITUD_MINIMA_PASSWORD = 8;
export const LONGITUD_MAXIMA_NOMBRE = 100;

/** Formato razonable de correo: algo@dominio.tld, sin espacios. No verifica que exista. */
export function esEmailValido(email: string): boolean {
  return (
    email.length <= LONGITUD_MAXIMA_EMAIL && /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)
  );
}

/** Normaliza un correo para guardarlo: sin espacios alrededor y en minúsculas. */
export function normalizarEmail(email: string): string {
  return email.trim().toLowerCase();
}

/**
 * Fecha de nacimiento en formato YYYY-MM-DD (el que entrega <input type="date">):
 * debe existir en el calendario, no ser futura ni anterior a 1900.
 */
export function esFechaNacimientoValida(fecha: string): boolean {
  const coincidencia = /^(\d{4})-(\d{2})-(\d{2})$/.exec(fecha);
  if (!coincidencia) return false;

  const [anio, mes, dia] = coincidencia.slice(1).map(Number);
  const comoFecha = new Date(Date.UTC(anio, mes - 1, dia));
  const existe =
    comoFecha.getUTCFullYear() === anio &&
    comoFecha.getUTCMonth() === mes - 1 &&
    comoFecha.getUTCDate() === dia;

  return existe && anio >= 1900 && comoFecha.getTime() <= Date.now();
}

// --- Datos de una cuenta (alta, edición e importación desde Excel) -------

export interface DatosPersonalesInput {
  fechaNacimiento: string;
  email?: string;
  emailApoderado?: string;
  /** Solo alumnos. Texto tal como se escribió; se normaliza al validar. */
  matricula?: MatriculaInput;
}

export type MatriculaInput = Partial<Record<keyof DatosMatricula, string>>;

export const LONGITUD_MAXIMA_NOMBRE_APODERADO = 200;
export const LONGITUD_MAXIMA_COLEGIO = 150;
export const LONGITUD_MAXIMA_DIRECCION = 200;

export const ETIQUETA_INSTRUMENTO: Record<InstrumentoAlumno, string> = {
  propio: "Propio",
  becado: "Becado (lo presta la escuela)",
};

/**
 * Celular chileno en formato +56 9 1234 5678. Acepta espacios, guiones,
 * paréntesis y el prefijo 56 o +56. Devuelve null si no es un móvil válido.
 */
export function normalizarCelular(texto: string): string | null {
  const digitos = texto.replace(/\D/g, "").replace(/^56(?=9\d{8}$)/, "");
  if (!/^9\d{8}$/.test(digitos)) return null;
  return `+56 9 ${digitos.slice(1, 5)} ${digitos.slice(5)}`;
}

/**
 * Interpreta la respuesta sobre el instrumento ("Propio", "Becado", "Beca de
 * la escuela"...). Devuelve null si no se reconoce, para que se elija a mano.
 */
export function interpretarInstrumento(texto: string): InstrumentoAlumno | null {
  const valor = texto
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase();
  const becado = /beca/.test(valor) || /prest/.test(valor);
  const propio = /propi/.test(valor);
  if (becado === propio) return null;
  return becado ? "becado" : "propio";
}

/** Problemas de los datos de matrícula, por campo. Vacío = válidos. */
export function problemasMatricula(input: MatriculaInput): Partial<Record<keyof DatosMatricula, string>> {
  const problemas: Partial<Record<keyof DatosMatricula, string>> = {};
  const texto = (campo: keyof DatosMatricula) => String(input?.[campo] ?? "").replace(/\s+/g, " ").trim();

  const nombre = texto("nombreApoderado");
  if (!nombre) problemas.nombreApoderado = "Falta el nombre del apoderado.";
  else if (nombre.length > LONGITUD_MAXIMA_NOMBRE_APODERADO) {
    problemas.nombreApoderado = `El nombre del apoderado no puede superar los ${LONGITUD_MAXIMA_NOMBRE_APODERADO} caracteres.`;
  }

  const rut = texto("rutApoderado");
  if (!rut) problemas.rutApoderado = "Falta el RUT del apoderado.";
  else if (!rutEsValido(rut)) problemas.rutApoderado = "El RUT del apoderado no es válido.";

  const celularApoderado = texto("celularApoderado");
  if (!celularApoderado) problemas.celularApoderado = "Falta el celular del apoderado.";
  else if (!normalizarCelular(celularApoderado)) {
    problemas.celularApoderado = "El celular del apoderado debe ser un móvil chileno (+56 9 ...).";
  }

  const instrumento = texto("instrumento");
  if (!instrumento) problemas.instrumento = "Falta indicar si el instrumento es propio o becado.";
  else if (!interpretarInstrumento(instrumento)) {
    problemas.instrumento = "Indica si el instrumento es propio o becado.";
  }

  const celular = texto("celular");
  if (celular && !normalizarCelular(celular)) {
    problemas.celular = "El celular del alumno debe ser un móvil chileno (+56 9 ...).";
  }
  if (texto("colegio").length > LONGITUD_MAXIMA_COLEGIO) {
    problemas.colegio = `El colegio no puede superar los ${LONGITUD_MAXIMA_COLEGIO} caracteres.`;
  }
  if (texto("direccion").length > LONGITUD_MAXIMA_DIRECCION) {
    problemas.direccion = `La dirección no puede superar los ${LONGITUD_MAXIMA_DIRECCION} caracteres.`;
  }
  return problemas;
}

/** Valida y normaliza los datos de matrícula. */
export function validarMatricula(
  input: MatriculaInput
): { ok: true; datos: DatosMatricula } | { ok: false; error: string } {
  const primerProblema = Object.values(problemasMatricula(input))[0];
  if (primerProblema) return { ok: false, error: primerProblema };

  const texto = (campo: keyof DatosMatricula) => String(input?.[campo] ?? "").replace(/\s+/g, " ").trim();
  const celular = texto("celular");
  const colegio = texto("colegio");
  const direccion = texto("direccion");
  return {
    ok: true,
    datos: {
      nombreApoderado: texto("nombreApoderado"),
      rutApoderado: formatearRutInput(texto("rutApoderado")),
      celularApoderado: normalizarCelular(texto("celularApoderado"))!,
      instrumento: interpretarInstrumento(texto("instrumento"))!,
      ...(celular ? { celular: normalizarCelular(celular)! } : {}),
      ...(colegio ? { colegio } : {}),
      ...(direccion ? { direccion } : {}),
    },
  };
}

export type ResultadoValidacionDatos =
  | { ok: true; datos: Omit<DatosPrivados, "rut"> }
  | { ok: false; error: string };

/**
 * Reglas de los datos de contacto según el rol:
 * - alumno: correo del apoderado obligatorio, correo propio opcional;
 * - profesor/administrador: correo propio obligatorio, sin apoderado.
 * Sin correo no hay a dónde enviar el enlace de activación de la cuenta.
 */
export function validarDatosPersonales(rol: RolUsuario, input: DatosPersonalesInput): ResultadoValidacionDatos {
  const fechaNacimiento = input.fechaNacimiento.trim();
  const email = normalizarEmail(input.email ?? "");
  const emailApoderado = normalizarEmail(input.emailApoderado ?? "");

  if (!esFechaNacimientoValida(fechaNacimiento)) {
    return { ok: false, error: "La fecha de nacimiento no es válida." };
  }
  if (email && !esEmailValido(email)) {
    return { ok: false, error: "El correo ingresado no es válido." };
  }
  if (emailApoderado && !esEmailValido(emailApoderado)) {
    return { ok: false, error: "El correo del apoderado no es válido." };
  }

  let matricula: DatosMatricula | undefined;
  if (rol === "alumno") {
    if (!emailApoderado) {
      return { ok: false, error: "El correo del apoderado es obligatorio para alumnos." };
    }
    const validacion = validarMatricula(input.matricula ?? {});
    if (!validacion.ok) return validacion;
    matricula = validacion.datos;
  } else {
    if (!email) {
      return { ok: false, error: "El correo es obligatorio para profesores y administradores." };
    }
    if (emailApoderado) {
      return { ok: false, error: "Solo los alumnos tienen correo de apoderado." };
    }
  }

  return {
    ok: true,
    datos: {
      fechaNacimiento,
      ...(email ? { email } : {}),
      ...(emailApoderado ? { emailApoderado } : {}),
      ...(matricula ? { matricula } : {}),
    },
  };
}

export function validarNombres(nombres: string, apellidos: string): string | null {
  if (!nombres || !apellidos) return "Nombres y apellidos son obligatorios.";
  if (nombres.length > LONGITUD_MAXIMA_NOMBRE || apellidos.length > LONGITUD_MAXIMA_NOMBRE) {
    return `Nombres y apellidos no pueden superar los ${LONGITUD_MAXIMA_NOMBRE} caracteres.`;
  }
  return null;
}

export const LONGITUD_MAXIMA_TITULO_TAREA = 120;

// Los mismos límites que exigen firestore.rules al crear el documento.
export const LONGITUD_MAXIMA_TITULO_MATERIAL = 150;
export const LONGITUD_MAXIMA_CATEGORIA_MATERIAL = 60;
export const LONGITUD_MAXIMA_TITULO_AVISO = 150;
export const LONGITUD_MAXIMA_CONTENIDO_AVISO = 5000;

const MEGABYTE = 1024 * 1024;
const LIMITE_JPEG = { extensiones: [".jpg", ".jpeg"], maximoBytes: 25 * MEGABYTE, etiqueta: "archivo de imagen .jpg o .jpeg de hasta 25 MB" };
const ACCEPT_JPEG = ".jpg,.jpeg,image/jpeg";
export const ERROR_CONTENIDO_JPEG = "La foto no es un archivo JPEG válido. Elige una imagen .jpg o .jpeg.";

/**
 * Formatos y tamaños máximos del material de estudio (restricciones R2 y R4).
 * storage.rules exige lo mismo: esto solo da el aviso antes de subir.
 */
const LIMITES_MATERIAL = {
  pdf: { extensiones: [".pdf"], maximoBytes: 25 * MEGABYTE, etiqueta: "PDF de hasta 25 MB" },
  mp3: { extensiones: [".mp3"], maximoBytes: 50 * MEGABYTE, etiqueta: "audio .mp3 de hasta 50 MB" },
  wav: { extensiones: [".wav"], maximoBytes: 50 * MEGABYTE, etiqueta: "audio .wav de hasta 50 MB" },
  jpeg: LIMITE_JPEG,
} as const;

export const ACCEPT_MATERIAL = {
  pdf: ".pdf,application/pdf",
  mp3: ".mp3,audio/mpeg",
  wav: ".wav,audio/wav,audio/x-wav",
  jpeg: ACCEPT_JPEG,
} as const;

function validarFormatoArchivo(
  archivo: Pick<File, "name" | "size">,
  limite: { extensiones: readonly string[]; maximoBytes: number; etiqueta: string },
): string | null {
  const nombre = archivo.name.toLowerCase();
  if (!limite.extensiones.some((extension) => nombre.endsWith(extension)) || archivo.size > limite.maximoBytes) {
    return `El archivo debe ser un ${limite.etiqueta}.`;
  }
  return null;
}

/** Devuelve el mensaje de error, o null si el archivo es aceptable. */
export function validarArchivoMaterial(archivo: Pick<File, "name" | "size">, tipo: keyof typeof LIMITES_MATERIAL): string | null {
  return validarFormatoArchivo(archivo, LIMITES_MATERIAL[tipo]);
}

/** Formatos y tamaños máximos admitidos para el material adjunto de una tarea. */
const LIMITES_ADJUNTO = {
  PDF: { extensiones: [".pdf"], maximoBytes: 25 * MEGABYTE, etiqueta: "PDF de hasta 25 MB" },
  Audio: {
    extensiones: [".mp3", ".wav"],
    maximoBytes: 50 * MEGABYTE,
    etiqueta: "audio .mp3 o .wav de hasta 50 MB",
  },
  JPEG: LIMITE_JPEG,
} as const;

export const ACCEPT_ADJUNTO = {
  PDF: ".pdf,application/pdf",
  Audio: ".mp3,.wav,audio/mpeg,audio/wav",
  JPEG: ACCEPT_JPEG,
} as const;

/** Devuelve el mensaje de error, o null si el archivo es aceptable. */
export function validarAdjunto(archivo: File, tipo: keyof typeof LIMITES_ADJUNTO): string | null {
  return validarFormatoArchivo(archivo, LIMITES_ADJUNTO[tipo]);
}

/** Comprueba la firma binaria JPEG, incluso cuando el navegador omite el MIME. */
export async function validarContenidoJpeg(archivo: Blob): Promise<void> {
  const firma = new Uint8Array(await archivo.slice(0, 3).arrayBuffer());
  if (firma[0] !== 0xff || firma[1] !== 0xd8 || firma[2] !== 0xff) {
    throw new Error(ERROR_CONTENIDO_JPEG);
  }
}

/** Imágenes de la Landing (restricciones R2 y R4). storage.rules exige lo mismo. */
const MAXIMO_IMAGEN_LANDING = 5 * MEGABYTE;
const EXTENSIONES_IMAGEN_LANDING = [".jpg", ".jpeg", ".png", ".webp"];

export const ACCEPT_IMAGEN_LANDING = ".jpg,.jpeg,.png,.webp,image/jpeg,image/png,image/webp";

/** Devuelve el mensaje de error, o null si la imagen es aceptable. */
export function validarImagenLanding(archivo: File): string | null {
  const nombre = archivo.name.toLowerCase();
  if (!EXTENSIONES_IMAGEN_LANDING.some((extension) => nombre.endsWith(extension))) {
    return "La imagen debe ser JPG, PNG o WebP.";
  }
  if (archivo.size > MAXIMO_IMAGEN_LANDING) return "La imagen no puede superar los 5 MB.";
  return null;
}
