/**
 * Lectura y plantilla del Excel de importación, en el navegador. ExcelJS se
 * carga recién al usarlo (import dinámico) para no sumar su peso a la página.
 * El archivo nunca se sube entero al servidor: solo viajan los alumnos
 * revisados en la vista previa.
 */

const MAXIMO_BYTES_ARCHIVO = 5 * 1024 * 1024;

export const COLUMNAS_PLANTILLA = [
  "Nombres",
  "Apellidos",
  "RUT",
  "Fecha de nacimiento",
  "Correo del apoderado",
  "Correo del alumno",
  "Elenco",
  "Nombre del apoderado",
  "RUT del apoderado",
  "Celular del apoderado",
  "Instrumento",
  "Celular del alumno",
  "Colegio",
  "Dirección",
] as const;

export async function leerArchivoExcel(
  archivo: File,
): Promise<{ ok: true; encabezados: string[]; filas: unknown[][] } | { ok: false; error: string }> {
  if (!archivo.name.toLowerCase().endsWith(".xlsx")) {
    return { ok: false, error: "El archivo debe ser un Excel .xlsx." };
  }
  if (archivo.size > MAXIMO_BYTES_ARCHIVO) return { ok: false, error: "El archivo no puede superar los 5 MB." };

  try {
    const { default: ExcelJS } = await import("exceljs");
    const libro = new ExcelJS.Workbook();
    await libro.xlsx.load(await archivo.arrayBuffer());
    const hoja = libro.worksheets[0];
    if (!hoja || hoja.rowCount < 2) return { ok: false, error: "El archivo no tiene filas con alumnos." };

    const columnas = hoja.columnCount;
    const valoresDeFila = (numero: number) =>
      Array.from({ length: columnas }, (_, indice) => hoja.getRow(numero).getCell(indice + 1).value);

    const encabezados = valoresDeFila(1).map((valor) =>
      typeof valor === "string" ? valor : valor === null || valor === undefined ? "" : String(valor),
    );
    const filas: unknown[][] = [];
    for (let numero = 2; numero <= hoja.rowCount; numero++) filas.push(valoresDeFila(numero));
    return { ok: true, encabezados, filas };
  } catch {
    return { ok: false, error: "No se pudo leer el archivo. Revisa que sea un Excel válido." };
  }
}

/** Plantilla con los encabezados, una fila de ejemplo y la lista de elencos válidos. */
export async function generarPlantilla(nombresElencos: string[]): Promise<Blob> {
  const { default: ExcelJS } = await import("exceljs");
  const libro = new ExcelJS.Workbook();
  libro.creator = "Plataforma Fénix — Escuela de Música Calambanda";

  const hoja = libro.addWorksheet("Alumnos", { views: [{ state: "frozen", ySplit: 1 }] });
  hoja.columns = COLUMNAS_PLANTILLA.map((titulo) => ({ header: titulo, width: titulo === "Elenco" ? 34 : 24 }));
  hoja.getRow(1).font = { bold: true, color: { argb: "FFFFFFFF" } };
  hoja.getRow(1).fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF1E3A8A" } };
  hoja.addRow([
    "Ana María",
    "Rojas Vega",
    "24.111.222-5",
    new Date(Date.UTC(2013, 0, 25)),
    "apoderado@ejemplo.cl",
    "",
    nombresElencos[0] ?? "",
    "Marta Vega Soto",
    "11.111.111-1",
    "+56 9 1234 5678",
    "Propio",
    "",
    "",
    "",
  ]);
  hoja.getColumn(4).numFmt = "dd-mm-yyyy";

  const instrucciones = libro.addWorksheet("Instrucciones");
  instrucciones.getColumn(1).width = 100;
  [
    "Cómo llenar la hoja Alumnos",
    "• Una fila por alumno. La fila 2 es un ejemplo con datos inventados: bórrala antes de importar.",
    "• Obligatorios: nombres, apellidos, RUT, fecha de nacimiento, correo del apoderado, nombre del apoderado, RUT del apoderado, celular del apoderado e instrumento.",
    '• Instrumento: escribe "Propio" o "Becado" (si la escuela se lo presta).',
    "• Los celulares deben ser móviles chilenos, por ejemplo +56 9 1234 5678 o 912345678.",
    "• Son opcionales: el correo del alumno, el celular del alumno, el colegio y la dirección.",
    "• La fecha puede escribirse como 25-01-2013 o 25/01/2013.",
    '• Elenco es opcional. Para varios elencos, sepáralos con ";". Los nombres válidos están en la hoja Elencos.',
    "• Si un RUT ya tiene cuenta, no se duplica: solo se agrega a los elencos indicados.",
  ].forEach((texto, indice) => {
    const celda = instrucciones.getCell(indice + 1, 1);
    celda.value = texto;
    if (indice === 0) celda.font = { bold: true, size: 13 };
  });

  const elencos = libro.addWorksheet("Elencos");
  elencos.columns = [{ header: "Elencos activos (copia el nombre exacto)", width: 48 }];
  elencos.getRow(1).font = { bold: true };
  for (const nombre of nombresElencos) elencos.addRow([nombre]);

  const contenido = await libro.xlsx.writeBuffer();
  return new Blob([contenido], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
}
