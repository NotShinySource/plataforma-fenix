export interface ConfiguracionCorreo {
  host: string;
  usuario: string;
  contrasena: string;
  /** Dirección que ve quien recibe el correo. */
  remitente: string;
}

/**
 * Elige el servicio de correo según las variables de entorno:
 * - Resend, si existe RESEND_API_KEY: envía desde el dominio propio, con la
 *   dirección de CORREO_REMITENTE.
 * - Gmail, si no: usa una "contraseña de aplicación", que requiere la
 *   verificación en dos pasos. Límite aproximado: 500 destinatarios al día.
 */
export function configuracionCorreo(
  entorno: Record<string, string | undefined>
): ConfiguracionCorreo {
  const claveResend = entorno.RESEND_API_KEY;
  if (claveResend) {
    const remitente = entorno.CORREO_REMITENTE;
    if (!remitente) throw new Error("Falta CORREO_REMITENTE para enviar correos con Resend.");
    return { host: "smtp.resend.com", usuario: "resend", contrasena: claveResend, remitente };
  }

  const usuario = entorno.CORREO_USUARIO;
  const contrasena = entorno.CORREO_CONTRASENA_APLICACION;
  if (!usuario || !contrasena) {
    throw new Error("Faltan CORREO_USUARIO o CORREO_CONTRASENA_APLICACION para enviar correos.");
  }
  return { host: "smtp.gmail.com", usuario, contrasena, remitente: usuario };
}
