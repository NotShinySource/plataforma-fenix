/** Nombre con que se guarda la elección en el navegador. */
export const CLAVE_TEMA = "tema";

/**
 * Se ejecuta en el <head>, antes de pintar la página, para que quien eligió el
 * modo oscuro no vea un destello blanco. El sitio parte siempre en modo claro:
 * no sigue la configuración del equipo, solo la elección guardada.
 */
export const SCRIPT_TEMA = `try{if(localStorage.getItem("${CLAVE_TEMA}")==="oscuro")document.documentElement.dataset.tema="oscuro"}catch(e){}`;
