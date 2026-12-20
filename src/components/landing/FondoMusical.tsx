"use client";

import { useEffect, useRef, useState } from "react";

interface Punto {
  x: number;
  y: number;
}
interface Nota extends Punto {
  giro: number;
  color: string;
  corchea: boolean;
}
interface Dibujo {
  ancho: number;
  alto: number;
  separacion: number;
  lineas: string[];
  notas: Nota[];
}

const COLORES = ["var(--color-terracotta)", "var(--color-primary)"];

/** Nota pedida: franja en la que va, posición horizontal (0 a 1) y línea del pentagrama (-2 a 2). */
type NotaPedida = [franja: number, x: number, linea: number];

/**
 * Pentagrama que recorre la Landing por los espacios entre secciones. Mide la
 * página para pasar siempre por esos huecos y nunca detrás de un texto: el
 * contenido lo edita la Dirección y su altura cambia. Por eso se dibuja al
 * cargar y cada vez que la página cambia de tamaño.
 */
export function FondoMusical() {
  const capa = useRef<HTMLDivElement>(null);
  const [dibujo, setDibujo] = useState<Dibujo | null>(null);

  useEffect(() => {
    const raiz = capa.current?.parentElement;
    if (!raiz) return;
    const observador = new ResizeObserver(() => setDibujo(dibujar(raiz)));
    observador.observe(raiz);
    return () => observador.disconnect();
  }, []);

  return (
    <div ref={capa} aria-hidden="true" className="pointer-events-none absolute inset-0 z-[1] overflow-hidden">
      {dibujo && (
        <svg width={dibujo.ancho} height={dibujo.alto} className="absolute left-0 top-0" fill="none">
          <g className="stroke-primary opacity-15 oscuro:opacity-25" strokeWidth={1.4}>
            {dibujo.lineas.map((linea, i) => (
              <path key={i} d={linea} />
            ))}
          </g>
          <g className="opacity-35 oscuro:opacity-60">
            {dibujo.notas.map((nota, i) => (
              <FiguraNota key={i} nota={nota} separacion={dibujo.separacion} />
            ))}
          </g>
        </svg>
      )}
    </div>
  );
}

function FiguraNota({ nota, separacion: s }: { nota: Nota; separacion: number }) {
  const radio = s * 0.62;
  const corchete = nota.corchea ? ` q${s * 1.1},${s * 0.7} ${s * 0.9},${s * 1.9}` : "";
  return (
    <g transform={`translate(${nota.x} ${nota.y}) rotate(${nota.giro})`}>
      <ellipse rx={radio * 1.25} ry={radio} transform="rotate(-22)" fill={nota.color} />
      <path d={`M${radio * 1.1},-2 V${-s * 3.4}${corchete}`} stroke={nota.color} strokeWidth={2} />
    </g>
  );
}

function dibujar(raiz: HTMLElement): Dibujo | null {
  const origen = raiz.getBoundingClientRect();
  const ancho = raiz.clientWidth;
  const medir = (selector: string) => {
    const caja = raiz.querySelector(selector)?.getBoundingClientRect();
    return caja && caja.height > 0
      ? { arriba: caja.top - origen.top, abajo: caja.bottom - origen.top }
      : null;
  };
  const portada = medir("#inicio > [data-contenido]");
  const organizacion = medir("#organizacion > div > div");
  const escuelas = medir("#escuelas > div");
  const actuaciones = medir("#actuaciones > div");
  if (!ancho || !portada || !organizacion || !escuelas || !actuaciones) return null;

  // Centro de cada hueco entre secciones.
  const y1 = (portada.abajo + organizacion.arriba) / 2;
  const y2 = (organizacion.abajo + escuelas.arriba) / 2;
  const y3 = (escuelas.abajo + actuaciones.arriba) / 2;
  const x = (fraccion: number) => ancho * fraccion;

  const hueco = medir("#escuelas [data-hueco]");
  const escritorio = ancho >= 1024 && hueco;
  const separacion = escritorio ? 12 : 7;
  const recorridos: string[] = [];
  let pedidas: NotaPedida[];
  const franjas = [y1, y2, y3];

  if (escritorio) {
    // Un solo recorrido que baja por los márgenes. Si el margen es angosto, baja por fuera de la pantalla.
    const margen = (ancho - Math.min(ancho, 1280)) / 2 + 32;
    const cabe = margen >= 100;
    const izquierda = cabe ? margen / 2 - 8 : -70;
    const derecha = ancho - izquierda;
    const yHueco = (hueco.arriba + hueco.abajo) / 2;
    franjas.push(yHueco);
    recorridos.push(
      `M-60,${y1 + 20} C${x(0.18)},${y1 + 55} ${x(0.38)},${y1 - 50} ${x(0.6)},${y1 - 5}` +
        ` S${derecha},${y1 - 10} ${derecha},${y1 + 230} L${derecha},${y2 - 170}` +
        ` C${derecha},${y2 - 20} ${x(0.86)},${y2} ${x(0.7)},${y2}` +
        ` C${x(0.55)},${y2 + 8} ${x(0.4)},${y2 - 8} ${x(0.28)},${y2}` +
        ` C${x(0.12)},${y2 + 6} ${izquierda},${y2 + 40} ${izquierda},${y2 + 220} L${izquierda},${yHueco - 190}` +
        ` C${izquierda},${yHueco - 30} ${x(0.08)},${yHueco} ${x(0.22)},${yHueco}` +
        ` C${x(0.45)},${yHueco + 20} ${x(0.6)},${yHueco - 25} ${x(0.8)},${yHueco}` +
        ` C${x(0.93)},${yHueco + 12} ${derecha},${yHueco + 60} ${derecha},${yHueco + 210} L${derecha},${y3 - 200}` +
        ` C${derecha},${y3 - 20} ${x(0.9)},${y3} ${x(0.72)},${y3}` +
        ` C${x(0.5)},${y3 + 30} ${x(0.3)},${y3 - 35} -60,${y3 + 10}`
    );
    pedidas = [
      [0, 0.07, 1], [0, 0.17, -1], [0, 0.29, 0], [0, 0.43, 1], [0, 0.55, -1], [0, 0.7, 1], [0, 0.83, 0],
      [1, 0.36, 2], [1, 0.5, 1], [1, 0.64, 2],
      [2, 0.23, 1], [2, 0.38, -1], [2, 0.52, 1], [2, 0.64, 0], [2, 0.76, 1],
    ];
  } else {
    for (const [i, y] of franjas.entries()) {
      const alza = i === 1 ? 6 : 16;
      recorridos.push(`M-40,${y + alza} C${x(0.3)},${y + alza * 1.5} ${x(0.6)},${y - alza * 1.5} ${ancho + 40},${y - alza}`);
    }
    pedidas = [
      [0, 0.16, 1], [0, 0.42, -1], [0, 0.7, 1],
      [1, 0.3, 2], [1, 0.62, 2],
      [2, 0.24, 0], [2, 0.5, 1], [2, 0.8, -1],
    ];
  }

  const lineas = ["", "", "", "", ""];
  const guia: (Punto & { nx: number; ny: number; giro: number })[] = [];
  for (const recorrido of recorridos) {
    const camino = document.createElementNS("http://www.w3.org/2000/svg", "path");
    camino.setAttribute("d", recorrido);
    const largo = camino.getTotalLength();
    for (let s = 0; s <= largo; s += 12) {
      const punto = camino.getPointAtLength(s);
      const antes = camino.getPointAtLength(Math.max(0, s - 3));
      const despues = camino.getPointAtLength(Math.min(largo, s + 3));
      const dx = despues.x - antes.x;
      const dy = despues.y - antes.y;
      const norma = Math.hypot(dx, dy) || 1;
      const nx = -dy / norma;
      const ny = dx / norma;
      // Las notas se leen siempre hacia arriba, también cuando el trazo va hacia la izquierda.
      const angulo = (Math.atan2(dy, dx) * 180) / Math.PI;
      const giro = Math.abs(angulo) > 90 ? angulo + 180 : angulo;
      guia.push({ x: punto.x, y: punto.y, nx, ny, giro });
      lineas.forEach((_, i) => {
        const k = (i - 2) * separacion;
        lineas[i] += `${s === 0 ? "M" : "L"}${(punto.x + nx * k).toFixed(1)},${(punto.y + ny * k).toFixed(1)}`;
      });
    }
  }

  const notas = pedidas.flatMap(([franja, fx, linea], i) => {
    const cercanos = guia.filter((p) => Math.abs(p.y - franjas[franja]) < 60);
    if (cercanos.length === 0) return [];
    const p = cercanos.reduce((a, b) => (Math.abs(a.x - x(fx)) < Math.abs(b.x - x(fx)) ? a : b));
    const haciaAbajo = p.ny < 0 ? -1 : 1;
    const k = linea * separacion * haciaAbajo;
    return [{ x: p.x + p.nx * k, y: p.y + p.ny * k, giro: p.giro, color: COLORES[i % 2], corchea: i % 3 === 0 }];
  });

  return { ancho, alto: raiz.clientHeight, separacion, lineas, notas };
}
