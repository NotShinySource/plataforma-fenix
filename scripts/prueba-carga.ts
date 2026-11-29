/**
 * Prueba de carga (RNF-04): N usuarios concurrentes usando la plataforma como
 * lo haría un alumno, contra el EMULADOR local y una compilación de
 * producción de Next.js (`npm run build` + `npm start`). No toca el proyecto
 * real de Firebase ni el sitio publicado: no tiene costo.
 *
 * Cada usuario virtual repite, con una pausa de 1 a 3 s entre pasos:
 *   1. abre la portada y el login (páginas del servidor de Next.js);
 *   2. inicia sesión en Firebase Auth con su RUT y contraseña;
 *   3. lee sus membresías y el material de su elenco en Firestore, con su
 *      propio token: las reglas de seguridad se evalúan en cada lectura;
 *   4. descarga un PDF del material desde Storage;
 *   5. abre su panel de la intranet con la cookie de sesión (pasa por
 *      proxy.ts, que verifica la cookie).
 *
 * Uso (con el emulador encendido, `npm run seed:demo` hecho y
 * `npm run build && npm start` en otra terminal):
 *   npm run prueba:carga -- --usuarios=150 --duracion=120
 *
 * Opciones: --usuarios (150), --duracion en segundos (120), --base
 * (http://localhost:3000) y --salida (carpeta del informe, por defecto
 * pruebas-carga/). Las cuentas son las de `seed:demo`, compartidas entre los
 * usuarios virtuales.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { getAuth } from "firebase-admin/auth";
import { conectar, opcion } from "./conexion-admin";
import { identificadorDesdeRut } from "../src/lib/seguridad/cifrado";

if (process.argv.includes("--proyecto-real")) {
  console.error("La prueba de carga solo corre contra el emulador local.");
  process.exit(1);
}

const USUARIOS = Number(opcion("usuarios") ?? 150);
const DURACION_S = Number(opcion("duracion") ?? 120);
const BASE = (opcion("base") ?? "http://localhost:3000").replace(/\/$/, "");
const SALIDA = opcion("salida") ?? "pruebas-carga";

if (!/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(BASE)) {
  console.error("--base debe ser un servidor local (http://localhost:PUERTO).");
  process.exit(1);
}

const { app } = conectar();
const authAdmin = getAuth(app);
const PROYECTO = process.env.FIREBASE_ADMIN_PROJECT_ID ?? process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID!;
const AUTH = `http://${process.env.FIREBASE_AUTH_EMULATOR_HOST}`;
const FIRESTORE = `http://${process.env.FIRESTORE_EMULATOR_HOST}/v1/projects/${PROYECTO}/databases/(default)/documents`;

const CUENTAS = ["11.111.111-1", "24.111.222-5", "24.333.444-6", "24.555.666-7", "24.777.888-8"];
const CONTRASENA = "Alumno123!";

type Paso = "portada" | "login" | "inicio_sesion" | "membresias" | "material" | "descarga_pdf" | "panel_intranet";
const PASOS: Paso[] = ["portada", "login", "inicio_sesion", "membresias", "material", "descarga_pdf", "panel_intranet"];

const mediciones: Record<Paso, number[]> = Object.fromEntries(PASOS.map((p) => [p, []])) as unknown as Record<Paso, number[]>;
const errores: Record<Paso, number> = Object.fromEntries(PASOS.map((p) => [p, 0])) as Record<Paso, number>;
const ejemplosError: string[] = [];

const pausa = (ms: number) => new Promise((resolver) => setTimeout(resolver, ms));
const pausaHumana = () => pausa(1000 + Math.random() * 2000);

/** Mide un paso; cuenta como error un estado HTTP inesperado o una excepción. */
async function medir<T>(paso: Paso, accion: () => Promise<{ ok: boolean; valor?: T; detalle?: string }>): Promise<T | undefined> {
  const inicio = performance.now();
  try {
    const resultado = await accion();
    mediciones[paso].push(performance.now() - inicio);
    if (!resultado.ok) {
      errores[paso]++;
      if (ejemplosError.length < 10) ejemplosError.push(`${paso}: ${resultado.detalle ?? "falló"}`);
    }
    return resultado.valor;
  } catch (error) {
    mediciones[paso].push(performance.now() - inicio);
    errores[paso]++;
    if (ejemplosError.length < 10) ejemplosError.push(`${paso}: ${error instanceof Error ? error.message : String(error)}`);
    return undefined;
  }
}

async function consulta(idToken: string, coleccion: string, campo: string, valor: string) {
  return fetch(`${FIRESTORE}:runQuery`, {
    method: "POST",
    headers: { Authorization: `Bearer ${idToken}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      structuredQuery: {
        from: [{ collectionId: coleccion }],
        where: { fieldFilter: { field: { fieldPath: campo }, op: "EQUAL", value: { stringValue: valor } } },
      },
    }),
  });
}

async function usuarioVirtual(numero: number, fin: number, cookies: Map<string, string>) {
  const rut = CUENTAS[numero % CUENTAS.length];
  const identificador = identificadorDesdeRut(rut);
  // Arranque escalonado durante los primeros 10 s, como gente que va llegando.
  await pausa(Math.random() * 10_000);

  while (Date.now() < fin) {
    await medir("portada", async () => {
      const r = await fetch(`${BASE}/`);
      await r.arrayBuffer();
      return { ok: r.ok, detalle: `HTTP ${r.status}` };
    });
    await medir("login", async () => {
      const r = await fetch(`${BASE}/login`);
      await r.arrayBuffer();
      return { ok: r.ok, detalle: `HTTP ${r.status}` };
    });
    await pausaHumana();

    const sesion = await medir("inicio_sesion", async () => {
      const r = await fetch(`${AUTH}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=clave-emulador`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: identificador, password: CONTRASENA, returnSecureToken: true }),
      });
      const cuerpo = (await r.json()) as { idToken?: string; localId?: string };
      return { ok: r.ok && !!cuerpo.idToken, valor: cuerpo, detalle: `HTTP ${r.status}` };
    });
    if (!sesion?.idToken || !sesion.localId) {
      await pausaHumana();
      continue;
    }
    await pausaHumana();

    const elencoId = await medir("membresias", async () => {
      const r = await consulta(sesion.idToken!, "miembros_elenco", "usuarioId", sesion.localId!);
      const filas = (await r.json()) as Array<{ document?: { fields: Record<string, { stringValue?: string }> } }>;
      const primero = filas.find((f) => f.document)?.document?.fields.elencoId?.stringValue;
      return { ok: r.ok && !!primero, valor: primero, detalle: `HTTP ${r.status}` };
    });

    const urlPdf = elencoId
      ? await medir("material", async () => {
          const r = await consulta(sesion.idToken!, "archivos", "elencoId", elencoId);
          const filas = (await r.json()) as Array<{ document?: { fields: Record<string, { stringValue?: string }> } }>;
          const pdf = filas.find((f) => f.document?.fields.tipo?.stringValue === "pdf");
          return { ok: r.ok, valor: pdf?.document?.fields.urlStorage?.stringValue, detalle: `HTTP ${r.status}` };
        })
      : undefined;
    await pausaHumana();

    if (urlPdf) {
      await medir("descarga_pdf", async () => {
        const r = await fetch(urlPdf);
        await r.arrayBuffer();
        return { ok: r.ok, detalle: `HTTP ${r.status}` };
      });
    }

    await medir("panel_intranet", async () => {
      const r = await fetch(`${BASE}/alumno`, { headers: { Cookie: `__session=${cookies.get(rut)}` }, redirect: "manual" });
      await r.arrayBuffer();
      return { ok: r.status === 200, detalle: `HTTP ${r.status}` };
    });
    await pausaHumana();
  }
}

function percentil(valores: number[], p: number): number {
  if (valores.length === 0) return 0;
  const ordenados = [...valores].sort((a, b) => a - b);
  return ordenados[Math.min(ordenados.length - 1, Math.ceil((p / 100) * ordenados.length) - 1)];
}

async function main() {
  // Cookie de sesión de cada cuenta, igual a la que crea el login real.
  const cookies = new Map<string, string>();
  for (const rut of CUENTAS) {
    const r = await fetch(`${AUTH}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=clave-emulador`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: identificadorDesdeRut(rut), password: CONTRASENA, returnSecureToken: true }),
    });
    const { idToken } = (await r.json()) as { idToken?: string };
    if (!idToken) throw new Error(`No se pudo iniciar sesión con ${rut}. ¿Corriste "npm run seed:demo"?`);
    cookies.set(rut, await authAdmin.createSessionCookie(idToken, { expiresIn: 60 * 60 * 1000 }));
  }
  const prueba = await fetch(`${BASE}/`).catch(() => null);
  if (!prueba?.ok) throw new Error(`El servidor ${BASE} no responde. ¿Está corriendo "npm start"?`);

  console.log(`Prueba de carga: ${USUARIOS} usuarios concurrentes durante ${DURACION_S} s contra ${BASE} (emulador).`);
  const inicio = Date.now();
  const fin = inicio + DURACION_S * 1000;
  const progreso = setInterval(() => {
    const total = PASOS.reduce((s, p) => s + mediciones[p].length, 0);
    process.stdout.write(`\r  ${Math.round((Date.now() - inicio) / 1000)} s · ${total} solicitudes`);
  }, 2000);
  await Promise.all(Array.from({ length: USUARIOS }, (_, i) => usuarioVirtual(i, fin, cookies)));
  clearInterval(progreso);

  const segundos = (Date.now() - inicio) / 1000;
  const filas = PASOS.map((paso) => {
    const v = mediciones[paso];
    return {
      paso,
      solicitudes: v.length,
      errores: errores[paso],
      p50_ms: Math.round(percentil(v, 50)),
      p95_ms: Math.round(percentil(v, 95)),
      p99_ms: Math.round(percentil(v, 99)),
      max_ms: Math.round(Math.max(0, ...v)),
    };
  });
  const totalSolicitudes = filas.reduce((s, f) => s + f.solicitudes, 0);
  const totalErrores = filas.reduce((s, f) => s + f.errores, 0);
  const tasaError = totalSolicitudes ? totalErrores / totalSolicitudes : 0;
  // Criterio de "sin degradación": menos de 1 % de errores y el 95 % de cada paso bajo 3 s (RNF-03).
  const cumple = tasaError < 0.01 && filas.every((f) => f.p95_ms < 3000);

  const fecha = new Date();
  const informe = {
    fecha: fecha.toISOString(),
    entorno: `Next.js (compilación de producción) en ${BASE} + emuladores de Firebase`,
    usuarios_concurrentes: USUARIOS,
    duracion_s: Math.round(segundos),
    solicitudes: totalSolicitudes,
    solicitudes_por_segundo: Number((totalSolicitudes / segundos).toFixed(1)),
    tasa_error: Number((tasaError * 100).toFixed(2)),
    criterio: "errores < 1 % y p95 de cada paso < 3000 ms",
    cumple,
    pasos: filas,
    ejemplos_error: ejemplosError,
  };

  mkdirSync(SALIDA, { recursive: true });
  const nombre = `carga-${USUARIOS}u-${fecha.toISOString().slice(0, 16).replace(/[:T]/g, "-")}`;
  writeFileSync(join(SALIDA, `${nombre}.json`), JSON.stringify(informe, null, 2));
  const tabla = [
    "| Paso | Solicitudes | Errores | p50 (ms) | p95 (ms) | p99 (ms) | Máx (ms) |",
    "|---|---|---|---|---|---|---|",
    ...filas.map((f) => `| ${f.paso} | ${f.solicitudes} | ${f.errores} | ${f.p50_ms} | ${f.p95_ms} | ${f.p99_ms} | ${f.max_ms} |`),
  ].join("\n");
  writeFileSync(
    join(SALIDA, `${nombre}.md`),
    `# Prueba de carga (RNF-04)\n\n- Fecha: ${fecha.toLocaleString("es-CL")}\n- Entorno: ${informe.entorno}\n- Usuarios concurrentes: ${USUARIOS}\n- Duración: ${informe.duracion_s} s\n- Solicitudes: ${totalSolicitudes} (${informe.solicitudes_por_segundo} por segundo)\n- Errores: ${totalErrores} (${informe.tasa_error} %)\n- Criterio: ${informe.criterio}\n- Resultado: **${cumple ? "CUMPLE" : "NO CUMPLE"}**\n\n${tabla}\n`,
  );
  console.log(`\n\n${tabla}\n\nErrores: ${totalErrores} (${informe.tasa_error} %) · ${informe.solicitudes_por_segundo} solicitudes/s · ${cumple ? "CUMPLE" : "NO CUMPLE"}`);
  console.log(`Informe: ${join(SALIDA, nombre)}.md`);
  process.exit(0);
}

main().catch((error) => {
  console.error("\nError en la prueba de carga:", error instanceof Error ? error.message : error);
  process.exit(1);
});
