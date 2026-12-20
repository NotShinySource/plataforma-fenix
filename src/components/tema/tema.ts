import { useSyncExternalStore } from "react";
import { CLAVE_TEMA } from "./script-tema";

export type Tema = "claro" | "oscuro";

const EVENTO = "cambio-de-tema";

function aplicar(tema: Tema) {
  if (tema === "oscuro") document.documentElement.dataset.tema = "oscuro";
  else delete document.documentElement.dataset.tema;
}

export function cambiarTema(tema: Tema) {
  aplicar(tema);
  try {
    localStorage.setItem(CLAVE_TEMA, tema);
  } catch {
    // Sin almacenamiento (p. ej. navegación privada estricta) vale solo para esta visita.
  }
  window.dispatchEvent(new Event(EVENTO));
}

function suscribir(avisar: () => void) {
  // "storage" llega desde las otras pestañas abiertas del sitio.
  function desdeOtraPestana(evento: StorageEvent) {
    if (evento.key !== CLAVE_TEMA) return;
    aplicar(evento.newValue === "oscuro" ? "oscuro" : "claro");
    avisar();
  }
  window.addEventListener(EVENTO, avisar);
  window.addEventListener("storage", desdeOtraPestana);
  return () => {
    window.removeEventListener(EVENTO, avisar);
    window.removeEventListener("storage", desdeOtraPestana);
  };
}

export function useTema(): Tema {
  return useSyncExternalStore(
    suscribir,
    () => (document.documentElement.dataset.tema === "oscuro" ? "oscuro" : "claro"),
    () => "claro"
  );
}
