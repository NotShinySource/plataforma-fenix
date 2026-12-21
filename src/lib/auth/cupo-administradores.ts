import "server-only";
import { randomUUID } from "node:crypto";
import { dbAdmin } from "@/lib/firebase/admin";
import { referenciaCerrojo } from "@/lib/firebase/cerrojo";
import { MAXIMO_ADMINISTRADORES } from "@/lib/usuarios";

/**
 * Tope de administradores activos sin carreras. Crear o reactivar un
 * administrador incluye pasos en Firebase Auth, que no entran en una
 * transacción de Firestore, así que el cupo se reserva por un rato: mientras
 * dura la reserva, otro administrador que intente lo mismo recibe un aviso en
 * vez de pasar el tope. Si el proceso se corta, la reserva vence sola.
 */
const DURACION_RESERVA_MS = 60_000;
const NOMBRE_CERROJO = "administradores";

export type ReservaCupo =
  | { ok: true; liberar: () => Promise<void> }
  | { ok: false; error: string };

export async function reservarCupoAdministrador(): Promise<ReservaCupo> {
  const cerrojo = referenciaCerrojo(NOMBRE_CERROJO);
  const ficha = randomUUID();

  const resultado = await dbAdmin.runTransaction(async (transaccion) => {
    const ahora = Date.now();
    const reserva = await transaccion.get(cerrojo);
    const vigenteHasta = Number(reserva.data()?.reservadoHasta ?? 0);
    if (vigenteHasta > ahora) return "ocupado" as const;

    const administradores = await transaccion.get(
      dbAdmin.collection("usuarios").where("rol", "==", "administrador")
    );
    const activos = administradores.docs.filter((d) => d.data().activo !== false).length;
    if (activos >= MAXIMO_ADMINISTRADORES) return "lleno" as const;

    transaccion.set(cerrojo, { reservadoHasta: ahora + DURACION_RESERVA_MS, ficha });
    return "reservado" as const;
  });

  if (resultado === "ocupado") {
    return {
      ok: false,
      error: "Otra cuenta de administrador se está creando o reactivando. Intenta de nuevo en un minuto.",
    };
  }
  if (resultado === "lleno") {
    return {
      ok: false,
      error: `Ya hay ${MAXIMO_ADMINISTRADORES} cuentas de administrador activas. Quita el acceso a una antes de agregar otra.`,
    };
  }

  return {
    ok: true,
    liberar: async () => {
      try {
        await dbAdmin.runTransaction(async (transaccion) => {
          const reserva = await transaccion.get(cerrojo);
          // Solo libera su propia reserva: si venció y otro la tomó, no la toca.
          if (reserva.data()?.ficha === ficha) transaccion.set(cerrojo, { reservadoHasta: 0, ficha: null });
        });
      } catch (error) {
        // Si falla, la reserva vence sola en DURACION_RESERVA_MS.
        console.error("No se pudo liberar la reserva de administrador:", error);
      }
    },
  };
}
