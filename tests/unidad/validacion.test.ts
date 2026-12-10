import { describe, expect, it } from "vitest";
import {
  datosPersonalesBienFormados,
  esEmailValido,
  esFechaNacimientoValida,
  interpretarInstrumento,
  normalizarCelular,
  normalizarEmail,
  validarAdjunto,
  validarArchivoMaterial,
  validarContenidoJpeg,
  validarDatosPersonales,
  validarMatricula,
} from "@/lib/validacion";

const MEGABYTE = 1024 * 1024;

/** validarAdjunto solo mira nombre y tamaño: no hace falta crear un archivo real de 25 MB. */
function archivo(nombre: string, bytes: number): File {
  return { name: nombre, size: bytes } as File;
}

describe("esEmailValido / normalizarEmail", () => {
  it("acepta un correo común y rechaza formatos incompletos", () => {
    expect(esEmailValido("apoderado@gmail.com")).toBe(true);
    expect(esEmailValido("sin-arroba.cl")).toBe(false);
    expect(esEmailValido("a@b")).toBe(false);
    expect(esEmailValido("con espacio@gmail.com")).toBe(false);
  });

  it("rechaza correos más largos que el máximo", () => {
    expect(esEmailValido(`${"a".repeat(250)}@x.cl`)).toBe(false);
  });

  it("normaliza espacios y mayúsculas", () => {
    expect(normalizarEmail("  Apoderado@Gmail.COM ")).toBe("apoderado@gmail.com");
  });
});

describe("esFechaNacimientoValida", () => {
  it("acepta fechas reales del pasado", () => {
    expect(esFechaNacimientoValida("2012-05-17")).toBe(true);
    expect(esFechaNacimientoValida("2024-02-29")).toBe(true);
  });

  it.each([
    ["29 de febrero de un año no bisiesto", "2026-02-29"],
    ["mes inexistente", "2012-13-01"],
    ["anterior a 1900", "1899-12-31"],
    ["futura", "2999-01-01"],
    ["formato con barras", "17/05/2012"],
  ])("rechaza %s", (_caso, fecha) => expect(esFechaNacimientoValida(fecha)).toBe(false));
});

describe("validarAdjunto", () => {
  it("acepta PDF y audio dentro del límite, sin importar mayúsculas", () => {
    expect(validarAdjunto(archivo("partitura.PDF", 25 * MEGABYTE), "PDF")).toBeNull();
    expect(validarAdjunto(archivo("pista.mp3", 10 * MEGABYTE), "Audio")).toBeNull();
    expect(validarAdjunto(archivo("pista.wav", 50 * MEGABYTE), "Audio")).toBeNull();
  });

  it("rechaza archivos que superan el límite", () => {
    expect(validarAdjunto(archivo("partitura.pdf", 25 * MEGABYTE + 1), "PDF")).not.toBeNull();
    expect(validarAdjunto(archivo("pista.mp3", 50 * MEGABYTE + 1), "Audio")).not.toBeNull();
  });

  it("rechaza formatos no permitidos", () => {
    expect(validarAdjunto(archivo("partitura.sib", 1000), "PDF")).not.toBeNull();
    expect(validarAdjunto(archivo("pista.ogg", 1000), "Audio")).not.toBeNull();
    expect(validarAdjunto(archivo("partitura.pdf", 1000), "Audio")).not.toBeNull();
  });
});

describe("validarArchivoMaterial", () => {
  it("acepta cada formato dentro de su límite", () => {
    expect(validarArchivoMaterial(archivo("score.pdf", 25 * MEGABYTE), "pdf")).toBeNull();
    expect(validarArchivoMaterial(archivo("pista.MP3", 50 * MEGABYTE), "mp3")).toBeNull();
    expect(validarArchivoMaterial(archivo("pista.wav", 1000), "wav")).toBeNull();
  });

  it("rechaza tamaños excedidos y extensiones que no calzan con el tipo elegido", () => {
    expect(validarArchivoMaterial(archivo("score.pdf", 25 * MEGABYTE + 1), "pdf")).not.toBeNull();
    expect(validarArchivoMaterial(archivo("pista.wav", 1000), "mp3")).not.toBeNull();
    expect(validarArchivoMaterial(archivo("score.musx", 1000), "pdf")).not.toBeNull();
  });
});

describe("fotos JPEG de material y tareas", () => {
  it("acepta las extensiones JPG y JPEG hasta 25 MB en ambos formularios", () => {
    for (const nombre of ["ensayo.jpg", "ejercicio.JPEG"]) {
      const foto = archivo(nombre, 25 * MEGABYTE);
      expect(validarArchivoMaterial(foto, "jpeg")).toBeNull();
      expect(validarAdjunto(foto, "JPEG")).toBeNull();
    }
    for (const invalido of [archivo("foto.heic", 1000), archivo("foto.jpeg", 25 * MEGABYTE + 1)]) {
      expect(validarArchivoMaterial(invalido, "jpeg")).not.toBeNull();
      expect(validarAdjunto(invalido, "JPEG")).not.toBeNull();
    }
  });

  it("comprueba la firma binaria aunque el archivo no declare un tipo MIME", async () => {
    const jpeg = new Blob([new Uint8Array([0xff, 0xd8, 0xff, 0xe0])]);
    await expect(validarContenidoJpeg(jpeg)).resolves.toBeUndefined();
    await expect(validarContenidoJpeg(new Blob(["texto renombrado"]))).rejects.toThrow("JPEG válido");
  });
});

describe("datos de matrícula", () => {
  const ficha = {
    nombreApoderado: "  Marta   Vega ",
    rutApoderado: "123456785",
    celularApoderado: "+56 (9) 1234-5678",
    instrumento: "Beca de la escuela",
  };

  it("normaliza celulares chilenos y rechaza lo que no es un móvil", () => {
    expect(normalizarCelular("912345678")).toBe("+56 9 1234 5678");
    expect(normalizarCelular("56 9 1234 5678")).toBe("+56 9 1234 5678");
    expect(normalizarCelular("2 2123 4567")).toBeNull();
    expect(normalizarCelular("12345")).toBeNull();
  });

  it("reconoce propio y becado, y no adivina respuestas ambiguas", () => {
    expect(interpretarInstrumento("Propio")).toBe("propio");
    expect(interpretarInstrumento("BECADO")).toBe("becado");
    expect(interpretarInstrumento("Préstamo de la escuela")).toBe("becado");
    expect(interpretarInstrumento("Violín")).toBeNull();
    expect(interpretarInstrumento("propio, pero pidió beca")).toBeNull();
  });

  it("un alumno necesita la ficha completa; el colegio y la dirección son opcionales", () => {
    const base = { fechaNacimiento: "2012-04-18", emailApoderado: "apo@ejemplo.cl" };
    expect(validarDatosPersonales("alumno", base).ok).toBe(false);
    const resultado = validarDatosPersonales("alumno", { ...base, matricula: ficha });
    expect(resultado).toEqual({
      ok: true,
      datos: {
        fechaNacimiento: "2012-04-18",
        emailApoderado: "apo@ejemplo.cl",
        matricula: {
          nombreApoderado: "Marta Vega",
          rutApoderado: "12.345.678-5",
          celularApoderado: "+56 9 1234 5678",
          instrumento: "becado",
        },
      },
    });
  });

  it("un docente no lleva ficha de matrícula", () => {
    const resultado = validarDatosPersonales("profesor", {
      fechaNacimiento: "1990-01-01",
      email: "docente@ejemplo.cl",
      matricula: ficha,
    });
    expect(resultado.ok ? resultado.datos.matricula : "error").toBeUndefined();
  });

  it("no falla si el servidor recibe valores que no son texto", () => {
    expect(validarMatricula({ nombreApoderado: 5 as unknown as string }).ok).toBe(false);
  });
});

describe("datosPersonalesBienFormados (entrada de los Server Actions)", () => {
  const valido = { fechaNacimiento: "2012-03-15", email: "", emailApoderado: "a@ejemplo.cl" };

  it("acepta la forma que envían los formularios", () => {
    expect(datosPersonalesBienFormados(valido)).toBe(true);
    expect(datosPersonalesBienFormados({ fechaNacimiento: "1980-01-01" })).toBe(true);
    expect(datosPersonalesBienFormados({ ...valido, matricula: { nombreApoderado: "Marta", celular: undefined } })).toBe(true);
  });

  it("rechaza valores que no son texto donde se espera texto", () => {
    expect(datosPersonalesBienFormados(null)).toBe(false);
    expect(datosPersonalesBienFormados([valido])).toBe(false);
    expect(datosPersonalesBienFormados({ ...valido, fechaNacimiento: 20120315 })).toBe(false);
    expect(datosPersonalesBienFormados({ ...valido, email: { $ne: null } })).toBe(false);
    expect(datosPersonalesBienFormados({ ...valido, emailApoderado: null })).toBe(false);
    expect(datosPersonalesBienFormados({ ...valido, matricula: "ficha" })).toBe(false);
    expect(datosPersonalesBienFormados({ ...valido, matricula: { nombreApoderado: ["Marta"] } })).toBe(false);
  });
});
