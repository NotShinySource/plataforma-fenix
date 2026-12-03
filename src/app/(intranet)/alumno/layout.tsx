"use client";

import type { ReactNode } from "react";
import { IntranetHeader } from "@/components/intranet/shared/IntranetHeader";
import { IntranetFooter } from "@/components/intranet/shared/IntranetFooter";
import { TareasAlumnoProvider, useTareasAlumno } from "@/context/TareasAlumnoContext";
import { AvisosAlumnoProvider, useAvisosAlumno } from "@/context/AvisosAlumnoContext";

const NAV_ALUMNO = [
  { href: "/alumno", label: "Mis Elencos" },
  { href: "/alumno/tareas", label: "Tareas" },
  { href: "/alumno/avisos", label: "Avisos" },
  { href: "/alumno/asistencia", label: "Asistencia" },
];

export default function AlumnoLayout({ children }: { children: ReactNode }) {
  return (
    <TareasAlumnoProvider>
      <AvisosAlumnoProvider>
        <div className="min-h-screen bg-slate-50 flex flex-col">
          <EncabezadoAlumno />
          <main className="flex-1 max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-10 w-full space-y-10">
            {children}
          </main>
          <IntranetFooter />
        </div>
      </AvisosAlumnoProvider>
    </TareasAlumnoProvider>
  );
}

function EncabezadoAlumno() {
  const { nuevas } = useTareasAlumno();
  const { noLeidos } = useAvisosAlumno();
  const aviso = nuevas.length === 1 ? "1 tarea nueva" : `${nuevas.length} tareas nuevas`;
  const avisosSinLeer = noLeidos === 1 ? "1 aviso sin leer" : `${noLeidos} avisos sin leer`;
  const nav = NAV_ALUMNO.map((item) => {
    if (item.href === "/alumno/tareas" && nuevas.length > 0) {
      return { ...item, contador: nuevas.length, etiquetaContador: aviso };
    }
    if (item.href === "/alumno/avisos" && noLeidos > 0) {
      return { ...item, contador: noLeidos, etiquetaContador: avisosSinLeer };
    }
    return item;
  });
  const anuncio = [nuevas.length > 0 ? aviso : "", noLeidos > 0 ? avisosSinLeer : ""].filter(Boolean).join(", ");

  return (
    <>
      <IntranetHeader nav={nav} />
      <span role="status" className="sr-only">{anuncio}</span>
    </>
  );
}
