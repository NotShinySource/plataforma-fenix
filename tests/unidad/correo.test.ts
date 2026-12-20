import { describe, expect, it } from "vitest";
import { configuracionCorreo } from "@/lib/correo/configuracion";

const GMAIL = { CORREO_USUARIO: "cuenta@ejemplo.cl", CORREO_CONTRASENA_APLICACION: "clave-gmail" };

describe("configuracionCorreo", () => {
  it("usa Gmail cuando no hay clave de Resend", () => {
    expect(configuracionCorreo(GMAIL)).toEqual({
      host: "smtp.gmail.com",
      usuario: "cuenta@ejemplo.cl",
      contrasena: "clave-gmail",
      remitente: "cuenta@ejemplo.cl",
    });
  });

  it("prefiere Resend cuando hay clave, aunque Gmail siga configurado", () => {
    expect(
      configuracionCorreo({
        ...GMAIL,
        RESEND_API_KEY: "clave-resend",
        CORREO_REMITENTE: "acceso@ejemplo.cl",
      })
    ).toEqual({
      host: "smtp.resend.com",
      usuario: "resend",
      contrasena: "clave-resend",
      remitente: "acceso@ejemplo.cl",
    });
  });

  it("avisa si falta el remitente de Resend", () => {
    expect(() => configuracionCorreo({ ...GMAIL, RESEND_API_KEY: "clave" })).toThrow("CORREO_REMITENTE");
  });

  it("avisa si no hay ningún servicio configurado", () => {
    expect(() => configuracionCorreo({})).toThrow("CORREO_USUARIO");
  });
});
