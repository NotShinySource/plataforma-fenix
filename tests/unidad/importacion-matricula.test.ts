import { describe, expect, it } from "vitest";
import {
  agruparPorRut,
  leerHoja,
  normalizarEncabezado,
  normalizarFecha,
  normalizarRut,
  problemaRut,
  problemasAlumno,
  resolverElenco,
  rutsRepetidos,
  separarNombreCompleto,
  textoDeCelda,
  type AlumnoParaImportar,
} from "@/lib/importacion/matricula";

// RUT inventados con dígito verificador correcto.
const RUT_A = "24.111.222-5";
const RUT_B = "24.333.444-6";

const ELENCOS = [
  { id: "coro-ninos", nombre: "Coro · Niños" },
  { id: "banda-inicial", nombre: "Banda de Concierto · Inicial" },
  { id: "banda-intermedio", nombre: "Banda de Concierto · Intermedio" },
  { id: "folklore", nombre: "Folklore Latinoamericano · Inicial" },
];

describe("lectura de celdas y formatos", () => {
  it("lee texto, números, fechas, enlaces y texto enriquecido", () => {
    expect(textoDeCelda("  hola ")).toBe("hola");
    expect(textoDeCelda(12)).toBe("12");
    expect(textoDeCelda(new Date(Date.UTC(2013, 0, 25)))).toBe("2013-01-25");
    expect(textoDeCelda({ text: "apoderado@ejemplo.cl", hyperlink: "mailto:apoderado@ejemplo.cl" })).toBe("apoderado@ejemplo.cl");
    expect(textoDeCelda({ richText: [{ text: "Ana " }, { text: "Rojas" }] })).toBe("Ana Rojas");
    expect(textoDeCelda({ formula: "A1", result: "x" })).toBe("x");
    expect(textoDeCelda(null)).toBe("");
  });

  it("normaliza encabezados del formulario", () => {
    expect(normalizarEncabezado("Rut Alumno:")).toBe("rut alumno");
    expect(normalizarEncabezado("Banda de Concierto: \n(8 - 17 Años)")).toBe("banda de concierto");
    expect(normalizarEncabezado("Correo Electrónico Apoderado:")).toBe("correo electronico apoderado");
  });

  it("normaliza fechas en los formatos habituales", () => {
    expect(normalizarFecha("25/01/2013")).toBe("2013-01-25");
    expect(normalizarFecha("5-1-2013")).toBe("2013-01-05");
    expect(normalizarFecha("2013-01-25")).toBe("2013-01-25");
    expect(normalizarFecha("enero")).toBe("enero");
  });

  it("separa el nombre completo tomando los dos últimos como apellidos", () => {
    expect(separarNombreCompleto("MARÍA JOSÉ ROJAS VEGA")).toEqual({ nombres: "María José", apellidos: "Rojas Vega" });
    expect(separarNombreCompleto("Tomás Araya")).toEqual({ nombres: "Tomás", apellidos: "Araya" });
    expect(separarNombreCompleto("Benjamín")).toEqual({ nombres: "Benjamín", apellidos: "" });
  });
});

describe("RUT", () => {
  it("da formato sin perder dígitos", () => {
    expect(normalizarRut("241112225")).toBe(RUT_A);
    expect(normalizarRut("24.111.222-55")).toBe("241.112.225-5");
  });

  it("explica cada problema", () => {
    expect(problemaRut(RUT_A)).toBeNull();
    expect(problemaRut("")).toBe("Falta el RUT.");
    expect(problemaRut("241.112.225-5")).toBe("El RUT tiene dígitos de más.");
    expect(problemaRut("24.111.222-4")).toBe("El dígito verificador no corresponde a ese RUT.");
    expect(problemaRut("1.234-5")).toBe("El RUT está incompleto.");
  });
});

describe("resolverElenco", () => {
  it("en la plantilla busca por nombre sin importar tildes ni mayúsculas", () => {
    expect(resolverElenco({ texto: "coro · ninos" }, ELENCOS)).toBe("coro-ninos");
    expect(resolverElenco({ texto: "Orquesta" }, ELENCOS)).toBeNull();
  });

  it("en el formulario combina la escuela de la columna con el nivel", () => {
    expect(resolverElenco({ escuela: "Banda de Concierto", texto: "Intermedio" }, ELENCOS)).toBe("banda-intermedio");
    // Si la respuesta no es un nivel, sirve solo cuando la escuela tiene un único elenco.
    expect(resolverElenco({ escuela: "Folklore Latinoamericano", texto: "Sí" }, ELENCOS)).toBe("folklore");
    expect(resolverElenco({ escuela: "Banda de Concierto", texto: "Sí" }, ELENCOS)).toBeNull();
  });
});

describe("leerHoja", () => {
  it("lee la plantilla de la plataforma", () => {
    const resultado = leerHoja(
      [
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
      ],
      [
        [
          "Ana",
          "Rojas Vega",
          "241112225",
          new Date(Date.UTC(2012, 3, 18)),
          "APO@Ejemplo.cl",
          "",
          "Coro · Niños; Banda de Concierto · Inicial",
          "MARTA VEGA",
          "123456785",
          "9 1234 5678",
          "Becado",
          "",
          "Liceo Ficticio",
          "",
        ],
        ["", "", "", "", "", "", "", "", "", "", "", "", "", ""],
      ],
    );
    expect(resultado.ok).toBe(true);
    if (!resultado.ok) return;
    expect(resultado.formato).toBe("plantilla");
    expect(resultado.filas).toHaveLength(1);
    expect(resultado.filas[0]).toMatchObject({
      numeroFila: 2,
      rut: RUT_A,
      fechaNacimiento: "2012-04-18",
      emailApoderado: "apo@ejemplo.cl",
      elencos: [{ texto: "Coro · Niños" }, { texto: "Banda de Concierto · Inicial" }],
      matricula: {
        nombreApoderado: "Marta Vega",
        rutApoderado: "12.345.678-5",
        celularApoderado: "+56 9 1234 5678",
        instrumento: "becado",
        colegio: "Liceo Ficticio",
      },
    });
    expect(resultado.avisos).toEqual([]);
  });

  it("lee el formulario de matrícula y avisa lo que falta", () => {
    const resultado = leerHoja(
      [
        "Marca temporal",
        "Nombre Completo Alumno:",
        "Rut Alumno:",
        "Edad Alumno:",
        "Correo Electrónico Alumno:",
        "Banda de Concierto: \n(8 - 17 Años)",
        "Técnica Vocal:",
        "Rut Apoderado:",
        "Correo Electrónico Apoderado:",
      ],
      [["2026-03-10", "ANA ROJAS VEGA", "24111222-5", "13", "", "Inicial", "No", "11.111.111-1", "apo@ejemplo.cl"]],
    );
    expect(resultado.ok).toBe(true);
    if (!resultado.ok) return;
    expect(resultado.formato).toBe("formulario");
    // El RUT del apoderado no se confunde con el del alumno.
    expect(resultado.filas[0]).toMatchObject({
      nombres: "Ana",
      apellidos: "Rojas Vega",
      rut: RUT_A,
      edad: "13",
      fechaNacimiento: "",
      elencos: [{ escuela: "Banda de Concierto", texto: "Inicial" }],
      matricula: { rutApoderado: "11.111.111-1" },
    });
    expect(resultado.avisos.join(" ")).toContain("trae la edad");
    expect(resultado.avisos.join(" ")).toContain("datos obligatorios de la matrícula");
  });

  it("rechaza un archivo sin columna de RUT o de nombres", () => {
    expect(leerHoja(["Nombres", "Apellidos"], []).ok).toBe(false);
    expect(leerHoja(["RUT", "Correo"], []).ok).toBe(false);
  });
});

describe("agruparPorRut", () => {
  const fila = (numeroFila: number, rut: string, elenco: string, datos: Partial<{ email: string; fechaNacimiento: string }> = {}) => ({
    numeroFila,
    nombres: "Ana",
    apellidos: "Rojas",
    rut,
    fechaNacimiento: datos.fechaNacimiento ?? "",
    edad: "",
    emailApoderado: "apo@ejemplo.cl",
    email: datos.email ?? "",
    matricula: {},
    elencos: [{ escuela: "Banda de Concierto", texto: elenco }],
  });

  it("une las filas del mismo RUT, con los elencos de todas", () => {
    const alumnos = agruparPorRut(
      [fila(2, RUT_A, "Inicial"), fila(3, RUT_B, "Inicial"), fila(4, RUT_A, "Intermedio", { fechaNacimiento: "2012-04-18" })],
      ELENCOS,
    );
    expect(alumnos).toHaveLength(2);
    expect(alumnos[0]).toMatchObject({
      filasOrigen: [2, 4],
      elencoIds: ["banda-inicial", "banda-intermedio"],
      fechaNacimiento: "2012-04-18",
    });
  });

  it("no une filas con RUT inválido y guarda lo que no se pudo asignar", () => {
    const alumnos = agruparPorRut([fila(2, "123", "Inicial"), fila(3, "123", "Avanzado")], ELENCOS);
    expect(alumnos).toHaveLength(2);
    expect(alumnos[1].elencosSinResolver).toEqual(["Banda de Concierto · Avanzado"]);
  });
});

const MATRICULA_VALIDA = {
  nombreApoderado: "Marta Rojas",
  rutApoderado: "12.345.678-5",
  celularApoderado: "+56 9 1234 5678",
  instrumento: "propio",
};

describe("problemasAlumno y rutsRepetidos", () => {
  const valido: AlumnoParaImportar = {
    clave: "fila-2",
    nombres: "Ana",
    apellidos: "Rojas",
    rut: RUT_A,
    fechaNacimiento: "2012-04-18",
    emailApoderado: "apo@ejemplo.cl",
    email: "",
    matricula: MATRICULA_VALIDA,
    elencoIds: [],
  };

  it("un alumno completo no tiene problemas, con o sin elenco", () => {
    expect(problemasAlumno(valido)).toEqual({});
    expect(problemasAlumno({ ...valido, elencoIds: ["coro-ninos"] })).toEqual({});
  });

  it("informa todos los problemas a la vez", () => {
    const problemas = problemasAlumno({
      ...valido,
      apellidos: "",
      rut: "24.111.222-4",
      fechaNacimiento: "",
      emailApoderado: "sin-arroba",
      email: "malo",
    });
    expect(Object.keys(problemas).sort()).toEqual(["email", "emailApoderado", "fechaNacimiento", "nombres", "rut"]);
  });

  it("exige los datos del apoderado y el instrumento, y no el colegio ni la dirección", () => {
    const problemas = problemasAlumno({ ...valido, matricula: {} });
    expect(Object.keys(problemas).sort()).toEqual(["celularApoderado", "instrumento", "nombreApoderado", "rutApoderado"]);
    expect(problemasAlumno({ ...valido, matricula: { ...MATRICULA_VALIDA, colegio: "", direccion: "" } })).toEqual({});
  });

  it("rechaza un RUT de apoderado con dígito malo y un celular que no es móvil", () => {
    const problemas = problemasAlumno({
      ...valido,
      matricula: { ...MATRICULA_VALIDA, rutApoderado: "12.345.678-9", celularApoderado: "55 2 123456", celular: "123" },
    });
    expect(Object.keys(problemas).sort()).toEqual(["celular", "celularApoderado", "rutApoderado"]);
  });

  it("detecta RUT repetidos entre alumnos distintos", () => {
    const repetidos = rutsRepetidos([
      { clave: "a", rut: RUT_A },
      { clave: "b", rut: "241112225" },
      { clave: "c", rut: RUT_B },
      { clave: "d", rut: "malo" },
    ]);
    expect([...repetidos].sort()).toEqual(["a", "b"]);
  });
});
