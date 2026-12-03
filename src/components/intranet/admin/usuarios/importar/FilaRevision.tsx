"use client";

import { AlertTriangle, CheckCircle2, Loader2, X, XCircle } from "lucide-react";
import { normalizarRut, type AlumnoImportacion, type CampoConProblema } from "@/lib/importacion/matricula";
import { ETIQUETA_INSTRUMENTO, normalizarCelular } from "@/lib/validacion";
import type { DatosMatricula, InstrumentoAlumno } from "@/types";
import type { ResultadoAlumnoImportado } from "@/app/(intranet)/admin/usuarios/importar/actions";

export interface AlumnoEnRevision extends AlumnoImportacion {
  incluir: boolean;
}

interface FilaRevisionProps {
  alumno: AlumnoEnRevision;
  problemas: Partial<Record<CampoConProblema, string>>;
  rutRepetido: boolean;
  elencos: { id: string; nombre: string }[];
  resultado?: ResultadoAlumnoImportado;
  enCurso: boolean;
  bloqueado: boolean;
  onCambio: (cambios: Partial<AlumnoEnRevision>) => void;
}

const CLASE_CELDA =
  "w-full min-w-0 px-2.5 py-2 bg-white border rounded-lg text-sm font-medium text-text-dark focus:outline-none focus:ring-2 focus:ring-primary/20 focus:border-primary disabled:bg-slate-50 disabled:opacity-70";

function claseCampo(problema?: string) {
  return `${CLASE_CELDA} ${problema ? "border-red-300 bg-red-50/40" : "border-slate-200"}`;
}

function Problema({ texto }: { texto?: string }) {
  return texto ? <p className="mt-1 text-[11px] font-semibold text-red-600 leading-snug">{texto}</p> : null;
}

/** Un alumno en la vista previa: cada dato se puede corregir antes de importar. */
export function FilaRevision({
  alumno,
  problemas,
  rutRepetido,
  elencos,
  resultado,
  enCurso,
  bloqueado,
  onCambio,
}: FilaRevisionProps) {
  const importado = resultado?.estado === "creado" || resultado?.estado === "existente";
  const deshabilitado = bloqueado || importado;
  const problemaRut = problemas.rut ?? (rutRepetido ? "Este RUT está repetido en otra fila." : undefined);
  const tieneProblemas = Object.keys(problemas).length > 0 || rutRepetido;
  const nombreElenco = (id: string) => elencos.find((elenco) => elenco.id === id)?.nombre ?? id;
  const disponibles = elencos.filter((elenco) => !alumno.elencoIds.includes(elenco.id));

  function cambiarMatricula(campo: keyof DatosMatricula, valor: string) {
    onCambio({ matricula: { ...alumno.matricula, [campo]: valor } });
  }

  /** Al salir del campo, deja el RUT y los celulares en su formato final si son válidos. */
  function normalizarAlSalir(campo: keyof DatosMatricula, valor: string) {
    if (campo === "rutApoderado") cambiarMatricula(campo, normalizarRut(valor));
    else if (campo === "celularApoderado" || campo === "celular") {
      cambiarMatricula(campo, normalizarCelular(valor) ?? valor);
    }
  }

  function campoMatricula(campo: keyof DatosMatricula, etiqueta: string) {
    return (
      <div key={campo}>
        <input
          type={campo.startsWith("celular") ? "tel" : "text"}
          value={alumno.matricula[campo] ?? ""}
          disabled={deshabilitado}
          onChange={(evento) => cambiarMatricula(campo, evento.target.value)}
          onBlur={(evento) => normalizarAlSalir(campo, evento.target.value)}
          aria-label={etiqueta}
          placeholder={etiqueta}
          className={claseCampo(problemas[campo])}
        />
        <Problema texto={problemas[campo]} />
      </div>
    );
  }

  return (
    <tr className={`align-top ${!alumno.incluir ? "opacity-50" : ""} ${importado ? "bg-emerald-50/40" : ""}`}>
      <td className="px-3 py-3">
        <input
          type="checkbox"
          checked={alumno.incluir}
          disabled={deshabilitado}
          onChange={(evento) => onCambio({ incluir: evento.target.checked })}
          aria-label={`Incluir a ${alumno.nombres} ${alumno.apellidos}`}
          className="mt-2 h-4 w-4 accent-primary"
        />
      </td>
      <td className="px-2 py-3 text-xs font-semibold text-slate-600 whitespace-nowrap">
        {alumno.filasOrigen.join(", ")}
        {alumno.filasOrigen.length > 1 && (
          <span className="mt-1 block w-fit rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-bold text-amber-800">
            Unidas por RUT
          </span>
        )}
      </td>
      <td className="px-3 py-3 min-w-[150px]">
        {enCurso ? (
          <span className="inline-flex items-center gap-1.5 text-xs font-bold text-primary">
            <Loader2 className="h-4 w-4 animate-spin" /> Importando…
          </span>
        ) : resultado ? (
          <span
            className={`inline-flex gap-1.5 text-xs font-bold leading-snug ${
              resultado.estado === "error" ? "text-red-600" : "text-emerald-700"
            }`}
          >
            {resultado.estado === "error" ? (
              <XCircle className="h-4 w-4 shrink-0" />
            ) : (
              <CheckCircle2 className="h-4 w-4 shrink-0" />
            )}
            {resultado.mensaje}
          </span>
        ) : tieneProblemas ? (
          <span className="text-xs font-bold text-red-600">Corrige los campos marcados</span>
        ) : (
          <span className="text-xs font-bold text-emerald-700">Listo para importar</span>
        )}
      </td>
      <td className="px-2 py-3 min-w-[150px]">
        <input
          value={alumno.nombres}
          disabled={deshabilitado}
          onChange={(evento) => onCambio({ nombres: evento.target.value })}
          aria-label="Nombres"
          className={claseCampo(problemas.nombres)}
        />
        <Problema texto={problemas.nombres} />
      </td>
      <td className="px-2 py-3 min-w-[150px]">
        <input
          value={alumno.apellidos}
          disabled={deshabilitado}
          onChange={(evento) => onCambio({ apellidos: evento.target.value })}
          aria-label="Apellidos"
          className={claseCampo(problemas.nombres)}
        />
      </td>
      <td className="px-2 py-3 min-w-[140px]">
        <input
          value={alumno.rut}
          disabled={deshabilitado}
          onChange={(evento) => onCambio({ rut: evento.target.value })}
          onBlur={(evento) => onCambio({ rut: normalizarRut(evento.target.value) })}
          aria-label="RUT"
          className={`${claseCampo(problemaRut)} font-mono`}
        />
        <Problema texto={problemaRut} />
      </td>
      <td className="px-2 py-3 min-w-[150px]">
        <input
          type="date"
          value={/^\d{4}-\d{2}-\d{2}$/.test(alumno.fechaNacimiento) ? alumno.fechaNacimiento : ""}
          disabled={deshabilitado}
          onChange={(evento) => onCambio({ fechaNacimiento: evento.target.value })}
          aria-label="Fecha de nacimiento"
          className={claseCampo(problemas.fechaNacimiento)}
        />
        {alumno.edad && !alumno.fechaNacimiento && (
          <p className="mt-1 text-[11px] font-semibold text-slate-600">El archivo indica {alumno.edad} años.</p>
        )}
        <Problema texto={problemas.fechaNacimiento} />
      </td>
      <td className="px-2 py-3 min-w-[190px]">
        <input
          type="email"
          value={alumno.emailApoderado}
          disabled={deshabilitado}
          onChange={(evento) => onCambio({ emailApoderado: evento.target.value })}
          aria-label="Correo del apoderado"
          className={claseCampo(problemas.emailApoderado)}
        />
        <Problema texto={problemas.emailApoderado} />
      </td>
      <td className="px-2 py-3 min-w-[170px]">
        <input
          type="email"
          value={alumno.email}
          disabled={deshabilitado}
          onChange={(evento) => onCambio({ email: evento.target.value })}
          aria-label="Correo del alumno (opcional)"
          placeholder="Opcional"
          className={claseCampo(problemas.email)}
        />
        <Problema texto={problemas.email} />
      </td>
      <td className="px-2 py-3 min-w-[210px]">
        <div className="flex flex-wrap gap-1.5">
          {alumno.elencoIds.map((id) => (
            <span
              key={id}
              className="inline-flex items-center gap-1 rounded-full bg-primary/10 px-2.5 py-1 text-[11px] font-bold text-primary"
            >
              {nombreElenco(id)}
              {!deshabilitado && (
                <button
                  type="button"
                  onClick={() => onCambio({ elencoIds: alumno.elencoIds.filter((otro) => otro !== id) })}
                  aria-label={`Quitar ${nombreElenco(id)}`}
                  className="rounded-full hover:bg-primary/20"
                >
                  <X className="h-3 w-3" />
                </button>
              )}
            </span>
          ))}
          {alumno.elencoIds.length === 0 && <span className="text-xs font-semibold text-slate-600">Sin elenco</span>}
        </div>
        {alumno.elencosSinResolver.length > 0 && (
          <p className="mt-1.5 flex gap-1 text-[11px] font-semibold text-amber-700 leading-snug">
            <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
            No coincide con un elenco activo: {alumno.elencosSinResolver.join(", ")}
          </p>
        )}
        {!deshabilitado && disponibles.length > 0 && (
          <select
            value=""
            onChange={(evento) =>
              evento.target.value && onCambio({ elencoIds: [...alumno.elencoIds, evento.target.value] })
            }
            aria-label="Agregar elenco"
            className={`${CLASE_CELDA} mt-1.5 border-slate-200 text-xs`}
          >
            <option value="">+ Agregar elenco…</option>
            {disponibles.map((elenco) => (
              <option key={elenco.id} value={elenco.id}>
                {elenco.nombre}
              </option>
            ))}
          </select>
        )}
      </td>
      <td className="px-2 py-3 min-w-[230px] space-y-1.5">
        {(
          [
            ["nombreApoderado", "Nombre del apoderado", false],
            ["rutApoderado", "RUT del apoderado", false],
            ["celularApoderado", "Celular del apoderado", false],
          ] as const
        ).map(([campo, etiqueta]) => campoMatricula(campo, etiqueta))}
        <select
          value={alumno.matricula.instrumento === "propio" || alumno.matricula.instrumento === "becado" ? alumno.matricula.instrumento : ""}
          disabled={deshabilitado}
          onChange={(evento) => cambiarMatricula("instrumento", evento.target.value)}
          aria-label="Instrumento"
          className={claseCampo(problemas.instrumento)}
        >
          <option value="">
            {alumno.matricula.instrumento ? `Instrumento: "${alumno.matricula.instrumento}"` : "Instrumento…"}
          </option>
          {(Object.keys(ETIQUETA_INSTRUMENTO) as InstrumentoAlumno[]).map((opcion) => (
            <option key={opcion} value={opcion}>
              {ETIQUETA_INSTRUMENTO[opcion]}
            </option>
          ))}
        </select>
        <Problema texto={problemas.instrumento} />
        {campoMatricula("celular", "Celular del alumno (opcional)")}
        {campoMatricula("colegio", "Colegio (opcional)")}
        {campoMatricula("direccion", "Dirección (opcional)")}
      </td>
    </tr>
  );
}
