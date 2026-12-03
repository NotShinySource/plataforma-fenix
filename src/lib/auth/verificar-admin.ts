import "server-only";
import { authAdmin } from "@/lib/firebase/admin";

export type VerificarAdminResultado =
  | { ok: true; uid: string }
  | { ok: false; error: string };

/**
 * Reverifica en el servidor, con el Admin SDK, que un ID token pertenezca a
 * un administrador. Los Server Actions son endpoints públicos: cada uno de
 * Admin debe llamar esto antes de escribir nada con el Admin SDK, en vez de
 * confiar en que solo se llega ahí desde la pantalla de Admin o en que
 * proxy.ts ya revisó la sesión.
 *
 * Se comprueba también que el token no esté revocado ni la cuenta
 * deshabilitada: al quitarle el acceso a un administrador, sus tokens dejan
 * de servir de inmediato y no recién cuando expiran (hasta una hora).
 */
export async function verificarAdmin(idToken: string): Promise<VerificarAdminResultado> {
  try {
    const tokenDecodificado = await authAdmin.verifyIdToken(idToken, true);
    if (tokenDecodificado.rol !== "administrador") {
      return { ok: false, error: "No autorizado." };
    }
    return { ok: true, uid: tokenDecodificado.uid };
  } catch {
    return { ok: false, error: "Sesión inválida. Vuelve a iniciar sesión." };
  }
}

/** Minutos que vale la confirmación de contraseña para acciones sobre administradores. */
export const MINUTOS_AUTENTICACION_RECIENTE = 5;

/**
 * Como verificarAdmin, pero exige además que quien llama haya ingresado su
 * contraseña hace menos de MINUTOS_AUTENTICACION_RECIENTE (el navegador lo
 * hace con reauthenticateWithCredential). Se revisa `auth_time`, que firma
 * Firebase dentro del token: no depende de lo que diga el navegador. Así,
 * una sesión abierta y desatendida no basta para crear o quitar
 * administradores.
 */
export async function verificarAdminReciente(idToken: string): Promise<VerificarAdminResultado> {
  try {
    const tokenDecodificado = await authAdmin.verifyIdToken(idToken, true);
    if (tokenDecodificado.rol !== "administrador") {
      return { ok: false, error: "No autorizado." };
    }
    const segundosDesdeIngreso = Date.now() / 1000 - tokenDecodificado.auth_time;
    if (segundosDesdeIngreso > MINUTOS_AUTENTICACION_RECIENTE * 60) {
      return { ok: false, error: "Confirma tu contraseña para continuar." };
    }
    return { ok: true, uid: tokenDecodificado.uid };
  } catch {
    return { ok: false, error: "Sesión inválida. Vuelve a iniciar sesión." };
  }
}
