import { CLASE_CAMPO, CLASE_ETIQUETA } from "@/components/ui/estilos";
import {
  ETIQUETA_INSTRUMENTO,
  LONGITUD_MAXIMA_COLEGIO,
  LONGITUD_MAXIMA_DIRECCION,
  LONGITUD_MAXIMA_NOMBRE_APODERADO,
  type MatriculaInput,
} from "@/lib/validacion";
import type { DatosMatricula, InstrumentoAlumno } from "@/types";

interface CamposMatriculaProps {
  /** Distingue los id de los campos cuando hay más de un formulario en la página. */
  prefijoId: string;
  valores: MatriculaInput;
  onCambio: (valores: MatriculaInput) => void;
}

/** Convierte la ficha guardada en los valores del formulario. */
export function matriculaAFormulario(datos: DatosMatricula | undefined): MatriculaInput {
  if (!datos) return {};
  return { ...datos };
}

const OPCIONAL = <span className="normal-case font-semibold text-slate-600">(opcional)</span>;

/**
 * Datos de la ficha de matrícula de un alumno. Los del apoderado y el
 * instrumento son obligatorios; el celular del alumno, el colegio y la
 * dirección, opcionales.
 */
export function CamposMatricula({ prefijoId, valores, onCambio }: CamposMatriculaProps) {
  function cambiar(campo: keyof DatosMatricula, valor: string) {
    onCambio({ ...valores, [campo]: valor });
  }

  function campoTexto(
    campo: keyof DatosMatricula,
    etiqueta: string,
    opciones: { requerido?: boolean; maximo: number; tipo?: string; placeholder?: string; autoComplete?: string }
  ) {
    return (
      <div>
        <label htmlFor={`${prefijoId}-${campo}`} className={CLASE_ETIQUETA}>
          {etiqueta} {!opciones.requerido && OPCIONAL}
        </label>
        <input
          id={`${prefijoId}-${campo}`}
          type={opciones.tipo ?? "text"}
          value={valores[campo] ?? ""}
          onChange={(evento) => cambiar(campo, evento.target.value)}
          required={opciones.requerido}
          maxLength={opciones.maximo}
          placeholder={opciones.placeholder}
          autoComplete={opciones.autoComplete ?? "off"}
          className={CLASE_CAMPO}
        />
      </div>
    );
  }

  return (
    <fieldset className="space-y-4 rounded-2xl border border-slate-200 p-4">
      <legend className="px-2 text-xs font-black uppercase tracking-widest text-slate-700">
        Datos de matrícula
      </legend>

      <div className="grid gap-4 sm:grid-cols-2">
        {campoTexto("nombreApoderado", "Nombre del apoderado", {
          requerido: true,
          maximo: LONGITUD_MAXIMA_NOMBRE_APODERADO,
        })}
        {campoTexto("rutApoderado", "RUT del apoderado", { requerido: true, maximo: 12, placeholder: "12.345.678-9" })}
        {campoTexto("celularApoderado", "Celular del apoderado", {
          requerido: true,
          maximo: 20,
          tipo: "tel",
          placeholder: "+56 9 1234 5678",
        })}
        {campoTexto("celular", "Celular del alumno", { maximo: 20, tipo: "tel", placeholder: "+56 9 1234 5678" })}
      </div>

      <div>
        <span className={CLASE_ETIQUETA}>Instrumento</span>
        <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="Instrumento">
          {(Object.keys(ETIQUETA_INSTRUMENTO) as InstrumentoAlumno[]).map((opcion) => (
            <button
              key={opcion}
              type="button"
              role="radio"
              aria-checked={valores.instrumento === opcion}
              onClick={() => cambiar("instrumento", opcion)}
              className={`py-3 px-2 rounded-xl text-sm font-bold border transition-all ${
                valores.instrumento === opcion
                  ? "bg-primary text-white border-primary shadow-md shadow-primary/20"
                  : "bg-slate-50 text-slate-700 border-slate-200 hover:border-primary/40"
              }`}
            >
              {ETIQUETA_INSTRUMENTO[opcion]}
            </button>
          ))}
        </div>
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        {campoTexto("colegio", "Colegio", { maximo: LONGITUD_MAXIMA_COLEGIO })}
        {campoTexto("direccion", "Dirección", { maximo: LONGITUD_MAXIMA_DIRECCION })}
      </div>
    </fieldset>
  );
}
