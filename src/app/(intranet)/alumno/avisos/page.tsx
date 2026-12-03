"use client";

import { Megaphone } from "lucide-react";
import { useAvisosAlumno } from "@/context/AvisosAlumnoContext";
import { AvisoCard } from "@/components/intranet/alumno/AvisoCard";
import { EstadoCargando } from "@/components/ui/EstadoCargando";
import { EstadoError } from "@/components/ui/EstadoError";
import { EstadoVacio } from "@/components/ui/EstadoVacio";

/** Avisos de los grupos del alumno y los de la Dirección para toda la escuela. */
export default function AlumnoAvisosPage() {
  const { alumnoId, avisos, error, marcarLeido } = useAvisosAlumno();

  const mensajeError = error;
  const estaCargando = !mensajeError && avisos === null;

  return (
    <>
      <div>
        <h2 className="text-2xl font-black text-text-dark">Mural de Avisos</h2>
        <p className="text-slate-600 text-sm font-medium mt-1">
          Comunicados de tus docentes y de la Dirección, urgentes y más recientes primero.
        </p>
      </div>

      {estaCargando && <EstadoCargando texto="Cargando avisos..." />}
      {mensajeError && <EstadoError mensaje={mensajeError} />}
      {!estaCargando && !mensajeError && avisos?.length === 0 && (
        <EstadoVacio
          icono={Megaphone}
          titulo="Sin avisos por ahora"
          descripcion="Cuando tus docentes o la Dirección publiquen novedades, aparecerán aquí."
        />
      )}
      {!estaCargando && !mensajeError && avisos && avisos.length > 0 && alumnoId && (
        <div className="space-y-4">
          {avisos.map(({ aviso, destino, leido }) => (
            <AvisoCard
              key={aviso.id}
              aviso={aviso}
              nombreElenco={destino}
              alumnoId={alumnoId}
              leidoInicial={leido}
              onLeido={marcarLeido}
            />
          ))}
        </div>
      )}
    </>
  );
}
