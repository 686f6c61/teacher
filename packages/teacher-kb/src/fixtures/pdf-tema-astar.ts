/**
 * @module @uni-686f6c61/teacher-kb/fixtures/pdf-tema-astar
 *
 * Fixture específico para el piloto IA-101 (fase 10 bloque A9):
 * genera un PDF del Tema 1 "Búsqueda heurística A*" con:
 *
 *   - 5 páginas de teoría (texto plano).
 *   - 1 diagrama embebido como imagen RGB: 4 nodos (S, A, B, G)
 *     conectados por aristas, con la ruta óptima destacada.
 *
 * El diagrama NO pretende ser bonito. Lo importante es que tenga
 * píxeles reconocibles (nodos visibles como manchas circulares de
 * color sobre fondo blanco) para que:
 *   - El extractor de imágenes (A1) lo recoja como XObject Image.
 *   - El backend CLIP local (A5) pueda calcular su embedding.
 *   - El driver vision (mock o real) pueda describirlo.
 *
 * No se añaden dependencias: el bitmap se construye píxel a píxel
 * con un mini-rasterizador casero (círculos rellenos + líneas
 * rectas con Bresenham).
 */

import { construirPdfConImagenes, type PaginaFixture } from './pdf-con-imagenes.js';

const ANCHO = 200;
const ALTO = 120;

/** Color RGB en bytes (0..255). */
type Rgb = readonly [number, number, number];

const BLANCO: Rgb = [255, 255, 255];
const NEGRO: Rgb = [0, 0, 0];
const AZUL: Rgb = [40, 60, 200];
const VERDE: Rgb = [40, 180, 60];
const ROJO: Rgb = [220, 30, 30];

/**
 * Construye los píxeles RGB del diagrama A* (200×120, fondo blanco).
 *
 * Layout aproximado (origen arriba-izquierda):
 *
 *   S (20, 60) ───┐
 *                  └─→ A (90, 30) ───┐
 *                  └─→ B (90, 90) ───┴─→ G (170, 60)
 *
 * La ruta óptima S→A→G se pinta en rojo; las demás aristas en azul.
 * Cada nodo es un disco de radio 12 px relleno con su color, y un
 * círculo concéntrico hueco para que sea reconocible como nodo
 * distinto.
 */
function rasterizarDiagrama(): Uint8Array {
  const data = new Uint8Array(ANCHO * ALTO * 3);
  // Fondo blanco.
  for (let i = 0; i < data.length; i += 3) {
    data[i] = BLANCO[0];
    data[i + 1] = BLANCO[1];
    data[i + 2] = BLANCO[2];
  }

  const nodos: ReadonlyArray<{ readonly cx: number; readonly cy: number; readonly color: Rgb }> = [
    { cx: 20, cy: 60, color: VERDE }, // S (start)
    { cx: 90, cy: 30, color: AZUL }, // A
    { cx: 90, cy: 90, color: AZUL }, // B
    { cx: 170, cy: 60, color: VERDE }, // G (goal)
  ];

  // Aristas: S→A (rojo óptima), S→B (azul), A→G (rojo óptima), B→G (azul).
  const aristas: ReadonlyArray<{
    readonly de: number;
    readonly a: number;
    readonly color: Rgb;
  }> = [
    { de: 0, a: 1, color: ROJO },
    { de: 0, a: 2, color: AZUL },
    { de: 1, a: 3, color: ROJO },
    { de: 2, a: 3, color: AZUL },
  ];

  for (const arista of aristas) {
    const n1 = nodos[arista.de];
    const n2 = nodos[arista.a];
    if (n1 === undefined || n2 === undefined) continue;
    trazarLinea(data, n1.cx, n1.cy, n2.cx, n2.cy, arista.color);
  }
  for (const n of nodos) {
    rellenarDisco(data, n.cx, n.cy, 12, n.color);
    trazarCirculo(data, n.cx, n.cy, 12, NEGRO);
  }
  return data;
}

function ponPixel(data: Uint8Array, x: number, y: number, color: Rgb): void {
  if (x < 0 || x >= ANCHO || y < 0 || y >= ALTO) return;
  const idx = (y * ANCHO + x) * 3;
  data[idx] = color[0];
  data[idx + 1] = color[1];
  data[idx + 2] = color[2];
}

function trazarLinea(
  data: Uint8Array,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  color: Rgb,
): void {
  // Bresenham clásico, grosor 1 px.
  const xa = Math.round(x0);
  const ya = Math.round(y0);
  const xb = Math.round(x1);
  const yb = Math.round(y1);
  const dx = Math.abs(xb - xa);
  const dy = Math.abs(yb - ya);
  const sx = xa < xb ? 1 : -1;
  const sy = ya < yb ? 1 : -1;
  const err = dx - dy;
  // Repetimos 3 veces el trazado con offsets ±1 en X e Y para que la
  // línea sea visualmente más gruesa (3 px) y el CLIP la detecte.
  for (let off = -1; off <= 1; off++) {
    const x = xa + off;
    const y = ya + off;
    let e2 = err;
    let acc = err;
    let xc = x;
    let yc = y;
    while (true) {
      ponPixel(data, xc, yc, color);
      if (xc === xb + off && yc === yb + off) break;
      e2 = 2 * acc;
      if (e2 > -dy) {
        acc -= dy;
        xc += sx;
      }
      if (e2 < dx) {
        acc += dx;
        yc += sy;
      }
      if (xc < -50 || xc > ANCHO + 50 || yc < -50 || yc > ALTO + 50) break;
    }
  }
}

function rellenarDisco(data: Uint8Array, cx: number, cy: number, r: number, color: Rgb): void {
  const r2 = r * r;
  for (let y = cy - r; y <= cy + r; y++) {
    for (let x = cx - r; x <= cx + r; x++) {
      const dx = x - cx;
      const dy = y - cy;
      if (dx * dx + dy * dy <= r2) {
        ponPixel(data, x, y, color);
      }
    }
  }
}

function trazarCirculo(data: Uint8Array, cx: number, cy: number, r: number, color: Rgb): void {
  // Midpoint circle, grosor 2 px.
  for (let off = 0; off <= 1; off++) {
    const radio = r + off;
    let x = radio;
    let y = 0;
    let err = 0;
    while (x >= y) {
      ponPixel(data, cx + x, cy + y, color);
      ponPixel(data, cx + y, cy + x, color);
      ponPixel(data, cx - y, cy + x, color);
      ponPixel(data, cx - x, cy + y, color);
      ponPixel(data, cx - x, cy - y, color);
      ponPixel(data, cx - y, cy - x, color);
      ponPixel(data, cx + y, cy - x, color);
      ponPixel(data, cx + x, cy - y, color);
      y += 1;
      err += 1 + 2 * y;
      if (2 * (err - x) + 1 > 0) {
        x -= 1;
        err += 1 - 2 * x;
      }
    }
  }
}

/**
 * Líneas de texto del Tema 1 distribuidas en páginas. Solo ASCII
 * (sin tildes): el writer las recodifica vía `quitarTildes`.
 */
function paginasTexto(): ReadonlyArray<ReadonlyArray<string>> {
  return [
    [
      'IA-101 Tema 1: Busqueda heuristica A*',
      '',
      'La busqueda heuristica combina coste real desde origen (g) y',
      'estimacion heuristica al objetivo (h). El algoritmo A* expande',
      'el nodo con menor f = g + h en cada paso.',
    ],
    [
      'Diagrama del grafo de busqueda A* (Tema 1)',
      '',
      'A continuacion se muestra un grafo con 4 nodos: S (start),',
      'A, B y G (goal). Las aristas estan etiquetadas con sus costes.',
      'La ruta optima S -> A -> G aparece destacada en color rojo.',
    ],
    [
      'Heuristica admisible y consistencia',
      '',
      'Una heuristica admisible nunca sobreestima el coste real al',
      'objetivo. La distancia en linea recta entre dos ciudades es',
      'admisible para problemas de rutas por carretera.',
    ],
    [
      'Pseudocodigo de A*',
      '',
      'abrir <- { inicio }',
      'mientras abrir no vacio:',
      '  n <- nodo de abrir con menor f',
      '  si n es objetivo: devolver camino',
      '  expandir n y actualizar g, h, f de los vecinos',
    ],
    [
      'Referencias internas',
      '',
      'Ver tema-02 para una vista de aprendizaje supervisado',
      'que estima heuristicas a partir de ejemplos.',
      'Ver tema-03 para una arquitectura conexionista alternativa.',
    ],
  ];
}

/**
 * Construye el PDF del Tema 1 con 5 páginas:
 *   - Página 1: introducción (texto).
 *   - Página 2: encabezado + diagrama A* (texto + imagen).
 *   - Páginas 3, 4, 5: teoría restante (texto).
 *
 * Devuelve los bytes del PDF listos para `dispatchIngesta`.
 */
export function construirPdfTemaAstar(): Uint8Array {
  const textos = paginasTexto();
  const rgbDiagrama = rasterizarDiagrama();
  // PDF user space: origen abajo-izquierda. Ponemos la imagen entre
  // 100..300 en X (200 pts de ancho) y 400..520 en Y (120 pts de alto).
  // `cm` matriz: [w 0 0 h tx ty].
  function pagSoloTexto(idx: number): PaginaFixture {
    return { lineasTexto: textos[idx] ?? [], imagenes: [] };
  }
  const paginas: PaginaFixture[] = [
    pagSoloTexto(0),
    {
      lineasTexto: textos[1] ?? [],
      imagenes: [
        {
          width: ANCHO,
          height: ALTO,
          rgb: Array.from(rgbDiagrama),
          cm: [ANCHO, 0, 0, ALTO, 100, 400],
        },
      ],
    },
    pagSoloTexto(2),
    pagSoloTexto(3),
    pagSoloTexto(4),
  ];
  return construirPdfConImagenes(paginas);
}

/**
 * Acceso público al raster del diagrama (útil para tests que validan
 * el contenido de la imagen sin tener que parsear el PDF).
 */
export function rasterDiagramaAstar(): {
  readonly width: number;
  readonly height: number;
  readonly rgb: Uint8Array;
} {
  return { width: ANCHO, height: ALTO, rgb: rasterizarDiagrama() };
}
