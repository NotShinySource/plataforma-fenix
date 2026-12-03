"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { ArrowLeft, Download, FileSpreadsheet, Info, Upload } from "lucide-react";
import { auth } from "@/lib/firebase/client";
import { listarElencos } from "@/services/elencos.service";
import { descargarArchivo } from "@/lib/clases/informe";
import { generarPlantilla, leerArchivoExcel } from "@/lib/importacion/excel";
import {
  MAXIMO_ALUMNOS_IMPORTACION,
  TAMANIO_LOTE_IMPORTACION,
  agruparPorRut,
  leerHoja,
  problemasAlumno,
  rutsRepetidos,
  type AlumnoParaImportar,
} from "@/lib/importacion/matricula";
import { FilaRevision, type AlumnoEnRevision } from "@/components/intranet/admin/usuarios/importar/FilaRevision";
import { CLASE_ERROR } from "@/components/ui/estilos";
import { importarAlumnosAction, type ResultadoAlumnoImportado } from "./actions";

interface ElencoOpcion {
  id: string;
  nombre: string;
}

function paraImportar(alumno: AlumnoEnRevision): AlumnoParaImportar {
  const { clave, nombres, apellidos, rut, fechaNacimiento, emailApoderado, email, matricula, elencoIds } = alumno;
  return { clave, nombres, apellidos, rut, fechaNacimiento, emailApoderado, email, matricula, elencoIds };
}

/**
 * Importación de alumnos desde Excel (plantilla propia o formulario de
 * matrícula). Todo se revisa y corrige en una vista previa antes de crear
 * cuentas; el servidor vuelve a validar cada alumno.
 */
export default function ImportarAlumnosPage() {
  const [elencos, setElencos] = useState<ElencoOpcion[] | null>(null);
  const [errorElencos, setErrorElencos] = useState<string | null>(null);
  const [nombreArchivo, setNombreArchivo] = useState("");
  const [leyendo, setLeyendo] = useState(false);
  const [errorArchivo, setErrorArchivo] = useState<string | null>(null);
  const [avisos, setAvisos] = useState<string[]>([]);
  const [filasLeidas, setFilasLeidas] = useState(0);
  const [alumnos, setAlumnos] = useState<AlumnoEnRevision[]>([]);
  const [soloProblemas, setSoloProblemas] = useState(false);
  const [resultados, setResultados] = useState<Record<string, ResultadoAlumnoImportado>>({});
  const [enCurso, setEnCurso] = useState<Set<string>>(new Set());
  const [importando, setImportando] = useState(false);
  const [errorImportacion, setErrorImportacion] = useState<string | null>(null);

  useEffect(() => {
    let cancelado = false;
    listarElencos()
      .then((lista) => {
        if (cancelado) return;
        setElencos(
          lista
            .filter((elenco) => elenco.activo !== false)
            .map((elenco) => ({ id: elenco.id, nombre: elenco.nombre }))
            .sort((a, b) => a.nombre.localeCompare(b.nombre, "es")),
        );
      })
      .catch(() => !cancelado && setErrorElencos("No se pudieron cargar los elencos."));
    return () => {
      cancelado = true;
    };
  }, []);

  // Avisa antes de cerrar la pestaña con una importación a medias.
  useEffect(() => {
    if (!importando) return;
    const avisar = (evento: BeforeUnloadEvent) => evento.preventDefault();
    window.addEventListener("beforeunload", avisar);
    return () => window.removeEventListener("beforeunload", avisar);
  }, [importando]);

  const repetidos = useMemo(() => rutsRepetidos(alumnos), [alumnos]);
  const problemasPorClave = useMemo(
    () => new Map(alumnos.map((alumno) => [alumno.clave, problemasAlumno(paraImportar(alumno))])),
    [alumnos],
  );
  const estaListo = (alumno: AlumnoEnRevision) =>
    Object.keys(problemasPorClave.get(alumno.clave) ?? {}).length === 0 && !repetidos.has(alumno.clave);
  const yaImportado = (alumno: AlumnoEnRevision) =>
    resultados[alumno.clave]?.estado === "creado" || resultados[alumno.clave]?.estado === "existente";

  const pendientes = alumnos.filter((alumno) => alumno.incluir && !yaImportado(alumno));
  const listos = pendientes.filter(estaListo);
  const conProblemas = pendientes.filter((alumno) => !estaListo(alumno));
  const unidos = alumnos.filter((alumno) => alumno.filasOrigen.length > 1).length;
  const visibles = soloProblemas ? alumnos.filter((alumno) => !estaListo(alumno) && !yaImportado(alumno)) : alumnos;
  const totales = Object.values(resultados).reduce(
    (cuenta, resultado) => ({ ...cuenta, [resultado.estado]: cuenta[resultado.estado] + 1 }),
    { creado: 0, existente: 0, error: 0 },
  );

  async function handleArchivo(archivo: File | undefined) {
    if (!archivo || !elencos) return;
    setErrorArchivo(null);
    setLeyendo(true);
    setResultados({});
    try {
      const contenido = await leerArchivoExcel(archivo);
      if (!contenido.ok) {
        setErrorArchivo(contenido.error);
        return;
      }
      const lectura = leerHoja(contenido.encabezados, contenido.filas);
      if (!lectura.ok) {
        setErrorArchivo(lectura.error);
        return;
      }
      const agrupados = agruparPorRut(lectura.filas, elencos);
      if (agrupados.length === 0) {
        setErrorArchivo("El archivo no tiene alumnos.");
        return;
      }
      if (agrupados.length > MAXIMO_ALUMNOS_IMPORTACION) {
        setErrorArchivo(`El archivo trae ${agrupados.length} alumnos; el máximo por importación es ${MAXIMO_ALUMNOS_IMPORTACION}.`);
        return;
      }
      setNombreArchivo(archivo.name);
      setAvisos(lectura.avisos);
      setFilasLeidas(lectura.filas.length);
      setAlumnos(agrupados.map((alumno) => ({ ...alumno, incluir: true })));
    } finally {
      setLeyendo(false);
    }
  }

  async function handlePlantilla() {
    if (!elencos) return;
    descargarArchivo(await generarPlantilla(elencos.map((elenco) => elenco.nombre)), "plantilla-alumnos-fenix.xlsx");
  }

  function actualizar(clave: string, cambios: Partial<AlumnoEnRevision>) {
    setAlumnos((previos) => previos.map((alumno) => (alumno.clave === clave ? { ...alumno, ...cambios } : alumno)));
  }

  async function handleImportar() {
    if (listos.length === 0 || !auth.currentUser) return;
    setImportando(true);
    setErrorImportacion(null);
    try {
      for (let inicio = 0; inicio < listos.length; inicio += TAMANIO_LOTE_IMPORTACION) {
        const lote = listos.slice(inicio, inicio + TAMANIO_LOTE_IMPORTACION);
        setEnCurso(new Set(lote.map((alumno) => alumno.clave)));
        const respuesta = await importarAlumnosAction({
          idTokenAdmin: await auth.currentUser.getIdToken(),
          alumnos: lote.map(paraImportar),
        });
        if (!respuesta.ok) {
          setErrorImportacion(respuesta.error);
          break;
        }
        setResultados((previos) => ({
          ...previos,
          ...Object.fromEntries(respuesta.resultados.map((resultado) => [resultado.clave, resultado])),
        }));
      }
    } catch {
      setErrorImportacion("Se perdió la conexión durante la importación. Lo ya importado quedó guardado; vuelve a intentarlo con el resto.");
    } finally {
      setEnCurso(new Set());
      setImportando(false);
    }
  }

  function reiniciar() {
    setAlumnos([]);
    setResultados({});
    setAvisos([]);
    setNombreArchivo("");
    setErrorArchivo(null);
    setErrorImportacion(null);
  }

  return (
    <>
      <Link
        href="/admin/usuarios"
        className="inline-flex items-center gap-2 text-sm font-bold text-slate-600 hover:text-primary transition-colors w-fit"
      >
        <ArrowLeft className="w-4 h-4" /> Volver a usuarios
      </Link>

      <div>
        <span className="text-terracotta text-xs font-bold uppercase tracking-widest">Administración</span>
        <h1 className="text-2xl sm:text-3xl font-black text-text-dark mt-1">Importar alumnos desde Excel</h1>
        <p className="text-slate-600 text-sm font-medium mt-1 max-w-3xl">
          Revisa y corrige cada alumno antes de crear las cuentas. Las cuentas quedan pendientes de activación:
          cada familia activa la suya desde &quot;¿Primera vez o olvidaste tu contraseña?&quot;, o le entregas el
          enlace desde Usuarios.
        </p>
      </div>

      {errorElencos && <p className={CLASE_ERROR}>{errorElencos}</p>}

      {alumnos.length === 0 ? (
        <div className="bg-white rounded-3xl border border-slate-100 shadow-sm p-6 sm:p-8 space-y-5">
          <div className="grid gap-3 sm:grid-cols-2">
            <label
              className={`flex flex-col items-center justify-center gap-2 rounded-2xl border-2 border-dashed border-primary/30 bg-primary/5 px-4 py-8 text-center text-sm font-bold text-primary ${
                elencos && !leyendo ? "cursor-pointer hover:bg-primary/10" : "opacity-60"
              }`}
            >
              <Upload className="w-6 h-6" />
              {leyendo ? "Leyendo el archivo…" : "Elegir archivo Excel (.xlsx)"}
              <input
                type="file"
                accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                className="sr-only"
                disabled={!elencos || leyendo}
                onChange={(evento) => {
                  handleArchivo(evento.target.files?.[0]);
                  evento.target.value = "";
                }}
              />
            </label>
            <button
              type="button"
              onClick={handlePlantilla}
              disabled={!elencos}
              className="flex flex-col items-center justify-center gap-2 rounded-2xl border border-slate-200 bg-slate-50 px-4 py-8 text-sm font-bold text-slate-700 hover:bg-slate-100 disabled:opacity-60"
            >
              <Download className="w-6 h-6" />
              Descargar plantilla
            </button>
          </div>
          {errorArchivo && (
            <p role="alert" className={CLASE_ERROR}>
              {errorArchivo}
            </p>
          )}
          <div className="flex gap-3 rounded-2xl bg-slate-50 p-4 text-sm font-medium text-slate-700">
            <Info className="w-5 h-5 shrink-0 text-primary" />
            <div className="space-y-1">
              <p>Se aceptan dos formatos:</p>
              <ul className="list-disc pl-5 space-y-0.5">
                <li>
                  <b>La plantilla</b>: nombres, apellidos, RUT, fecha de nacimiento, correo del apoderado, correo del
                  alumno (opcional) y elenco (opcional).
                </li>
                <li>
                  <b>El formulario de matrícula</b> exportado de Google Forms. Trae la edad en vez de la fecha de
                  nacimiento: la fecha se completa aquí, en la vista previa.
                </li>
              </ul>
              <p>Las filas con el mismo RUT se unen en un solo alumno con todos sus elencos.</p>
            </div>
          </div>
        </div>
      ) : (
        <>
          <div className="bg-white rounded-3xl border border-slate-100 shadow-sm p-5 sm:p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="flex items-center gap-2 text-sm font-bold text-text-dark">
                <FileSpreadsheet className="w-5 h-5 text-emerald-600" />
                {nombreArchivo}
              </p>
              <button
                type="button"
                onClick={reiniciar}
                disabled={importando}
                className="text-sm font-bold text-slate-600 hover:text-primary disabled:opacity-60"
              >
                Elegir otro archivo
              </button>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 text-center">
              {[
                ["Filas leídas", filasLeidas, "text-text-dark"],
                ["Alumnos", alumnos.length, "text-text-dark"],
                ["Unidos por RUT repetido", unidos, "text-amber-700"],
                ["Con problemas", conProblemas.length, "text-red-600"],
                ["Listos", listos.length, "text-emerald-700"],
              ].map(([etiqueta, valor, color]) => (
                <div key={etiqueta as string} className="rounded-2xl bg-slate-50 px-3 py-3">
                  <p className={`text-2xl font-black ${color}`}>{valor}</p>
                  <p className="text-[11px] font-bold uppercase tracking-wider text-slate-600">{etiqueta}</p>
                </div>
              ))}
            </div>

            {avisos.length > 0 && (
              <ul className="space-y-1 rounded-2xl bg-amber-50 border border-amber-100 px-4 py-3 text-sm font-semibold text-amber-900">
                {avisos.map((aviso) => (
                  <li key={aviso}>• {aviso}</li>
                ))}
              </ul>
            )}

            {Object.keys(resultados).length > 0 && (
              <p role="status" className="rounded-2xl bg-emerald-50 border border-emerald-100 px-4 py-3 text-sm font-bold text-emerald-900">
                Resultado: {totales.creado} cuenta{totales.creado === 1 ? "" : "s"} creada
                {totales.creado === 1 ? "" : "s"}, {totales.existente} ya existía
                {totales.existente === 1 ? "" : "n"} y {totales.error} con error.
              </p>
            )}
            {errorImportacion && (
              <p role="alert" className={CLASE_ERROR}>
                {errorImportacion}
              </p>
            )}

            <div className="flex flex-wrap items-center justify-between gap-3">
              <label className="flex items-center gap-2 text-sm font-semibold text-slate-700">
                <input
                  type="checkbox"
                  checked={soloProblemas}
                  onChange={(evento) => setSoloProblemas(evento.target.checked)}
                  className="h-4 w-4 accent-primary"
                />
                Mostrar solo los que necesitan corrección
              </label>
              <button
                type="button"
                onClick={handleImportar}
                disabled={importando || listos.length === 0}
                className="inline-flex items-center justify-center gap-2 bg-primary hover:bg-primary-dark text-white px-5 py-3 rounded-2xl font-bold text-sm transition-all shadow-lg shadow-primary/25 disabled:opacity-60 disabled:cursor-not-allowed"
              >
                <Upload className="w-4 h-4" />
                {importando
                  ? "Importando…"
                  : `Importar ${listos.length} alumno${listos.length === 1 ? "" : "s"} listo${listos.length === 1 ? "" : "s"}`}
              </button>
            </div>
            {conProblemas.length > 0 && listos.length > 0 && (
              <p className="text-xs font-semibold text-slate-600">
                Los {conProblemas.length} con problemas no se importan hasta corregirlos. Puedes importar los listos
                ahora y volver por el resto.
              </p>
            )}
          </div>

          <div className="bg-white rounded-3xl border border-slate-100 shadow-sm overflow-x-auto">
            <table className="w-full text-left">
              <thead className="bg-slate-50 text-[11px] font-bold uppercase tracking-wider text-slate-600">
                <tr>
                  <th className="px-3 py-3">
                    <span className="sr-only">Incluir</span>
                  </th>
                  <th className="px-2 py-3">Fila</th>
                  <th className="px-3 py-3">Estado</th>
                  <th className="px-2 py-3">Nombres</th>
                  <th className="px-2 py-3">Apellidos</th>
                  <th className="px-2 py-3">RUT</th>
                  <th className="px-2 py-3">Nacimiento</th>
                  <th className="px-2 py-3">Correo apoderado</th>
                  <th className="px-2 py-3">Correo alumno</th>
                  <th className="px-2 py-3">Matrícula</th>
                  <th className="px-2 py-3">Elencos</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {visibles.map((alumno) => (
                  <FilaRevision
                    key={alumno.clave}
                    alumno={alumno}
                    problemas={problemasPorClave.get(alumno.clave) ?? {}}
                    rutRepetido={repetidos.has(alumno.clave)}
                    elencos={elencos ?? []}
                    resultado={resultados[alumno.clave]}
                    enCurso={enCurso.has(alumno.clave)}
                    bloqueado={importando}
                    onCambio={(cambios) => actualizar(alumno.clave, cambios)}
                  />
                ))}
              </tbody>
            </table>
            {visibles.length === 0 && (
              <p className="p-6 text-center text-sm font-semibold text-slate-600">No queda nada por corregir.</p>
            )}
          </div>
        </>
      )}
    </>
  );
}
