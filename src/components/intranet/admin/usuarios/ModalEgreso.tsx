"use client";

import { useState } from "react";
import { EmailAuthProvider, reauthenticateWithCredential } from "firebase/auth";
import { GraduationCap, RotateCcw, ShieldOff } from "lucide-react";
import { auth } from "@/lib/firebase/client";
import { MESES_CONSERVACION_EGRESADOS } from "@/lib/egreso";
import { nombreCompleto } from "@/lib/usuarios";
import { Modal } from "@/components/ui/Modal";
import {
  CLASE_BOTON_PRIMARIO,
  CLASE_BOTON_SECUNDARIO,
  CLASE_CAMPO,
  CLASE_ERROR,
  CLASE_ETIQUETA,
} from "@/components/ui/estilos";
import {
  egresarUsuarioAction,
  reactivarUsuarioAction,
} from "@/app/(intranet)/admin/usuarios/actions";
import type { UsuarioAdmin } from "@/types";
import { textoAccionEgreso } from "./etiquetas";

interface ModalEgresoProps {
  usuario: UsuarioAdmin;
  /** "egresar" bloquea la cuenta; "reactivar" la devuelve a su estado anterior. */
  accion: "egresar" | "reactivar";
  onCerrar: () => void;
  onListo: () => void;
}

/**
 * Confirmación para egresar (o dar de baja) una cuenta, o para reactivarla.
 * Si la cuenta es de otro administrador (traspaso del cargo), pide además la
 * contraseña de quien confirma, igual que eliminar un usuario.
 */
export function ModalEgreso({ usuario, accion, onCerrar, onListo }: ModalEgresoProps) {
  const [trabajando, setTrabajando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [password, setPassword] = useState("");

  const egresar = accion === "egresar";
  const esAdministrador = usuario.rol === "administrador";
  const titulo = egresar ? textoAccionEgreso(usuario.rol) : "Reactivar cuenta";

  async function handleConfirmar() {
    const usuarioActual = auth.currentUser;
    if (!usuarioActual) return;

    setTrabajando(true);
    setError(null);

    if (esAdministrador) {
      try {
        if (!usuarioActual.email) throw new Error("Sin correo");
        const credencial = EmailAuthProvider.credential(usuarioActual.email, password);
        await reauthenticateWithCredential(usuarioActual, credencial);
      } catch {
        setError("Contraseña incorrecta.");
        setTrabajando(false);
        return;
      }
    }

    try {
      // Tras reautenticar se pide un token nuevo, que lleva la hora de esa confirmación.
      const idTokenAdmin = await usuarioActual.getIdToken(esAdministrador);
      const entrada = { uid: usuario.id, idTokenAdmin };
      const resultado = egresar
        ? await egresarUsuarioAction(entrada)
        : await reactivarUsuarioAction(entrada);
      if (!resultado.ok) {
        setError(resultado.error ?? "No se pudo completar la acción.");
        setTrabajando(false);
        return;
      }
      onListo();
    } catch {
      setError("No se pudo completar la acción. Intenta de nuevo.");
      setTrabajando(false);
    }
  }

  return (
    <Modal
      titulo={titulo}
      subtitulo={nombreCompleto(usuario)}
      icono={egresar ? (esAdministrador ? ShieldOff : GraduationCap) : RotateCcw}
      ancho="sm"
      bloqueado={trabajando}
      onCerrar={onCerrar}
    >
      {esAdministrador ? (
        <ul className="text-sm text-slate-600 font-medium leading-relaxed space-y-2 mb-5 list-disc pl-5">
          {egresar ? (
            <>
              <li>Dejará de poder ingresar a la intranet y se cerrarán sus sesiones abiertas de inmediato.</li>
              <li>Tu cuenta sigue activa, así que la escuela no queda sin administrador.</li>
              <li>Su cuenta no se elimina: puedes devolverle el acceso más adelante.</li>
            </>
          ) : (
            <>
              <li>Podrá volver a ingresar con su misma contraseña, con permisos de administrador.</li>
              <li>Regresará a los elencos en que hacía clases, si todavía existen.</li>
            </>
          )}
        </ul>
      ) : egresar ? (
        <ul className="text-sm text-slate-600 font-medium leading-relaxed space-y-2 mb-5 list-disc pl-5">
          <li>No podrá ingresar a la intranet y se cerrarán sus sesiones abiertas.</li>
          <li>Saldrá de sus elencos. Su historial de asistencia y clases se conserva.</li>
          <li>
            Pasados {MESES_CONSERVACION_EGRESADOS} meses, la cuenta y sus datos de contacto
            podrán eliminarse, como indica la Política de Privacidad.
          </li>
          <li>Si vuelve a matricularse, puedes reactivarla sin crearla de nuevo.</li>
        </ul>
      ) : (
        <p className="text-sm text-slate-600 font-medium leading-relaxed mb-5">
          Podrá volver a ingresar con su misma contraseña y regresará a los elencos de los que
          salió al egresar, si todavía existen.
        </p>
      )}

      {esAdministrador && (
        <div className="mb-5">
          <label htmlFor="passwordEgreso" className={CLASE_ETIQUETA}>
            Confirma con tu contraseña
          </label>
          <input
            id="passwordEgreso"
            type="password"
            value={password}
            onChange={(evento) => setPassword(evento.target.value)}
            autoComplete="current-password"
            disabled={trabajando}
            className={CLASE_CAMPO}
          />
        </div>
      )}

      {error && (
        <p role="alert" className={`${CLASE_ERROR} mb-4`}>
          {error}
        </p>
      )}

      <div className="flex gap-3">
        <button type="button" onClick={onCerrar} disabled={trabajando} className={CLASE_BOTON_SECUNDARIO}>
          Cancelar
        </button>
        <button
          type="button"
          onClick={handleConfirmar}
          disabled={trabajando || (esAdministrador && !password)}
          className={CLASE_BOTON_PRIMARIO}
        >
          {trabajando ? "Guardando..." : egresar ? textoAccionEgreso(usuario.rol) : "Reactivar"}
        </button>
      </div>
    </Modal>
  );
}
