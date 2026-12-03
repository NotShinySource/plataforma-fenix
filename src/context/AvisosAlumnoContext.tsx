"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { useAuth } from "@/context/AuthContext";
import { useElencos } from "@/hooks/useElencos";
import { compararAvisos, destinoAviso } from "@/lib/avisos";
import {
  listarAvisosDeEscuela,
  listarAvisosPorElenco,
  obtenerLecturaAviso,
} from "@/services/avisos.service";
import type { Aviso, ConId } from "@/types";

export interface AvisoConLectura {
  aviso: ConId<Aviso>;
  /** El grupo o "Toda la escuela". */
  destino: string;
  leido: boolean;
}

interface DatosAvisosAlumno {
  alumnoId: string;
  /** null mientras carga. */
  avisos: AvisoConLectura[] | null;
  error: string | null;
  noLeidos: number;
  marcarLeido: (avisoId: string) => void;
}

const AvisosAlumnoContext = createContext<DatosAvisosAlumno | null>(null);

type Carga = { alumnoId: string; avisos: AvisoConLectura[] | null; error: string | null };

/**
 * Avisos del alumno (los de sus grupos y los de la Dirección para toda la
 * escuela) con su estado de lectura. Se cargan una vez para toda la sección
 * del alumno: el mural los muestra y el menú cuenta los no leídos.
 */
export function AvisosAlumnoProvider({ children }: { children: ReactNode }) {
  const { usuario } = useAuth();
  const alumnoId = usuario?.uid ?? "";
  const { elencos, cargando: cargandoElencos, error: errorElencos } = useElencos();
  const [carga, setCarga] = useState<Carga | null>(null);
  const [leidosEnSesion, setLeidosEnSesion] = useState<ReadonlySet<string>>(new Set());

  useEffect(() => {
    if (!alumnoId || cargandoElencos || errorElencos) return;
    let cancelado = false;

    async function conLectura(aviso: ConId<Aviso>, destino: string): Promise<AvisoConLectura> {
      const lectura = await obtenerLecturaAviso(aviso.id, alumnoId);
      return { aviso, destino, leido: lectura?.leido ?? false };
    }

    Promise.all([
      listarAvisosDeEscuela().then((lista) =>
        Promise.all(lista.map((aviso) => conLectura(aviso, destinoAviso(aviso))))
      ),
      ...elencos.map(async (elenco) => {
        const avisosDelElenco = await listarAvisosPorElenco(elenco.id);
        return Promise.all(avisosDelElenco.map((aviso) => conLectura(aviso, elenco.nombre)));
      }),
    ])
      .then((porOrigen) => {
        if (cancelado) return;
        const avisos = porOrigen.flat().sort((a, b) => compararAvisos(a.aviso, b.aviso));
        setCarga({ alumnoId, avisos, error: null });
      })
      .catch(() => {
        if (!cancelado) setCarga({ alumnoId, avisos: null, error: "No se pudieron cargar los avisos." });
      });

    return () => {
      cancelado = true;
    };
  }, [alumnoId, elencos, cargandoElencos, errorElencos]);

  const marcarLeido = useCallback((avisoId: string) => {
    setLeidosEnSesion((previos) => new Set(previos).add(avisoId));
  }, []);

  const valor = useMemo<DatosAvisosAlumno>(() => {
    const vigente = carga?.alumnoId === alumnoId ? carga : null;
    const avisos =
      vigente?.avisos?.map((item) => (leidosEnSesion.has(item.aviso.id) ? { ...item, leido: true } : item)) ?? null;
    return {
      alumnoId,
      avisos,
      error: errorElencos ?? vigente?.error ?? null,
      noLeidos: avisos?.filter((item) => !item.leido).length ?? 0,
      marcarLeido,
    };
  }, [alumnoId, carga, errorElencos, leidosEnSesion, marcarLeido]);

  return <AvisosAlumnoContext.Provider value={valor}>{children}</AvisosAlumnoContext.Provider>;
}

export function useAvisosAlumno(): DatosAvisosAlumno {
  const datos = useContext(AvisosAlumnoContext);
  if (!datos) throw new Error("useAvisosAlumno debe usarse dentro de AvisosAlumnoProvider");
  return datos;
}
