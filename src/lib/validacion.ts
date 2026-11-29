import type { DatosPrivados, RolUsuario } from "@/types";

/**
 * Validaciones de formulario compartidas entre el navegador (feedback
 * inmediato) y los Server Actions (fuente de verdad: un Server Action es un
 * endpoint público y se revalida siempre ahí).
 */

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

  if (rol === "alumno") {
    if (!emailApoderado) {
      return { ok: false, error: "El correo del apoderado es obligatorio para alumnos." };
    }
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
