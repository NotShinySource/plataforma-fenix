"use client";

import { Moon, Sun } from "lucide-react";
import { cambiarTema, useTema } from "./tema";

/** Cambia entre modo claro y oscuro. La elección queda guardada en el navegador. */
export function BotonTema({ className = "" }: { className?: string }) {
  const oscuro = useTema() === "oscuro";
  const texto = oscuro ? "Cambiar a modo claro" : "Cambiar a modo oscuro";
  return (
    <button
      type="button"
      onClick={() => cambiarTema(oscuro ? "claro" : "oscuro")}
      aria-label={texto}
      title={texto}
      className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-600 transition-colors hover:border-primary/40 hover:text-primary focus:outline-none focus-visible:ring-2 focus-visible:ring-primary ${className}`}
    >
      {/* Los dos íconos se alternan por CSS: así el correcto se ve desde el primer pintado. */}
      <Moon className="h-5 w-5 oscuro:hidden" aria-hidden="true" />
      <Sun className="hidden h-5 w-5 oscuro:block" aria-hidden="true" />
    </button>
  );
}
