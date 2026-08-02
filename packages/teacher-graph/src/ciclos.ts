/**
 * @module @uni-686f6c61/teacher-graph/ciclos
 *
 * Detección de ciclos sobre el grafo conceptual. Implementación **DFS
 * ITERATIVO con pila explícita** (TM-GRAPH-03, exigencia del threat model:
 * elimina el riesgo de stack overflow nativo de Node).
 *
 * Algoritmo: 3-coloreado (white/gray/black). O(V+E) en aciclico, O((V+E)*C)
 * en peor caso teórico al enumerar todos los ciclos simples. Para grafos
 * reales del dominio (conceptos por tema, <1000 nodos), el coste es lineal.
 *
 * Cota dura: `LIMITES.MAX_PROFUNDIDAD_DFS = 256`. Al superarla lanza
 * `KB_GRAPH_DEPTH_EXCEEDED`. Defensa contra grafos patológicos con cadenas
 * de prerrequisitos imposibles (TM-GRAPH-03).
 *
 * Las aristas se filtran opcionalmente por `kindsPermitidos` para examinar
 * solo el subgrafo de `kind='prerequisito'` (uso típico de
 * `persistencia.ts` antes del commit).
 *
 */

import { CODIGOS_ERROR, ErrorTipado } from '@uni-686f6c61/core';
import type { AristaConcepto, AristaKind, Ciclo, Grafo } from './model.js';
import { LIMITES } from './model.js';

type Color = 0 | 1 | 2; // 0=white, 1=gray, 2=black
const WHITE: Color = 0;
const GRAY: Color = 1;
const BLACK: Color = 2;

interface MarcoPila {
  /** Id del nodo en exploración. */
  readonly nodeId: string;
  /** Índice de la siguiente arista saliente a explorar en `adyacentes`. */
  cursor: number;
  /** Lista de aristas salientes ordenada lexicograficamente. */
  readonly adyacentes: ReadonlyArray<AristaConcepto>;
}

function ordenarAdyacencias(aristas: ReadonlyArray<AristaConcepto>): Map<string, AristaConcepto[]> {
  const adj = new Map<string, AristaConcepto[]>();
  for (const arista of aristas) {
    const lista = adj.get(arista.source);
    if (lista !== undefined) {
      lista.push(arista);
    } else {
      adj.set(arista.source, [arista]);
    }
  }
  // Orden estable (lexicográfico por target, luego kind) para determinismo.
  for (const lista of adj.values()) {
    lista.sort((a, b) => {
      if (a.target !== b.target) return a.target < b.target ? -1 : 1;
      if (a.kind !== b.kind) return a.kind < b.kind ? -1 : 1;
      return 0;
    });
  }
  return adj;
}

function rotarCanonico(nodos: ReadonlyArray<string>): ReadonlyArray<string> {
  if (nodos.length === 0) return nodos;
  let minIdx = 0;
  const primero = nodos[0];
  if (primero === undefined) return nodos;
  let minVal = primero;
  for (let i = 1; i < nodos.length; i++) {
    const candidato = nodos[i];
    if (candidato !== undefined && candidato < minVal) {
      minIdx = i;
      minVal = candidato;
    }
  }
  return [...nodos.slice(minIdx), ...nodos.slice(0, minIdx)];
}

function huellaCanonica(nodos: ReadonlyArray<string>): string {
  return rotarCanonico(nodos).join('|');
}

function reconstruirCiclo(
  marcos: ReadonlyArray<MarcoPila>,
  desdeNodo: string,
  aristaCierre: AristaConcepto,
): Ciclo {
  const indiceInicio = marcos.findIndex((m) => m.nodeId === desdeNodo);
  if (indiceInicio === -1) {
    // No debería ocurrir si gray implica presencia en pila.
    return { nodos: [desdeNodo], aristas: [aristaCierre] };
  }
  const subPila = marcos.slice(indiceInicio);
  const nodos = subPila.map((m) => m.nodeId);
  const aristasCiclo: AristaConcepto[] = [];
  for (let i = 0; i < subPila.length - 1; i++) {
    const desde = subPila[i];
    const hacia = subPila[i + 1];
    if (desde === undefined || hacia === undefined) continue;
    // Buscar arista exacta en las adyacentes del marco i.
    const candidata = desde.adyacentes.find((a) => a.target === hacia.nodeId);
    if (candidata !== undefined) aristasCiclo.push(candidata);
  }
  aristasCiclo.push(aristaCierre);
  return { nodos, aristas: aristasCiclo };
}

/**
 * Detecta todos los ciclos simples del grafo. DFS iterativo con pila
 * explícita y 3-coloreado.
 *
 * @param grafo Grafo a inspeccionar.
 * @returns Lista de ciclos detectados (deduplicados por huella canónica).
 * @throws {ErrorTipado} `KB_GRAPH_DEPTH_EXCEEDED` si la pila supera
 *   `LIMITES.MAX_PROFUNDIDAD_DFS`.
 */
export function detectarCiclos(grafo: Grafo): ReadonlyArray<Ciclo> {
  return detectarCiclosInterno(grafo, null);
}

/**
 * Variante de `detectarCiclos` que filtra las aristas por kind. Útil para
 * validar el subgrafo `kind='prerequisito'` antes de persistir (criterio
 * 5.m del PRD).
 *
 * @param grafo Grafo a inspeccionar.
 * @param kindsPermitidos Lista de kinds que cuentan como aristas activas.
 * @returns Lista de ciclos detectados sobre el subgrafo filtrado.
 */
export function detectarCiclosFiltro(
  grafo: Grafo,
  kindsPermitidos: ReadonlyArray<AristaKind>,
): ReadonlyArray<Ciclo> {
  const setKinds = new Set<AristaKind>(kindsPermitidos);
  return detectarCiclosInterno(grafo, setKinds);
}

function detectarCiclosInterno(
  grafo: Grafo,
  filtroKinds: ReadonlySet<AristaKind> | null,
): ReadonlyArray<Ciclo> {
  const aristasFiltradas =
    filtroKinds === null ? grafo.aristas : grafo.aristas.filter((a) => filtroKinds.has(a.kind));

  // Self-loops: defensa en profundidad. validarArista los rechaza, pero la
  // detección aquí garantiza idempotencia si alguien construye grafos
  // saltándose la validación.
  const ciclos: Ciclo[] = [];
  const huellasVistas = new Set<string>();
  for (const a of aristasFiltradas) {
    if (a.source === a.target) {
      const huella = a.source;
      if (!huellasVistas.has(huella)) {
        huellasVistas.add(huella);
        ciclos.push({ nodos: [a.source], aristas: [a] });
      }
    }
  }

  const adj = ordenarAdyacencias(aristasFiltradas);
  const color = new Map<string, Color>();
  // Orden lexicográfico de raíces para determinismo.
  const nodosOrdenados = [...grafo.nodos].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  for (const nodo of nodosOrdenados) {
    color.set(nodo.id, WHITE);
  }

  for (const nodoRaiz of nodosOrdenados) {
    if (color.get(nodoRaiz.id) !== WHITE) continue;
    const pila: MarcoPila[] = [
      { nodeId: nodoRaiz.id, cursor: 0, adyacentes: adj.get(nodoRaiz.id) ?? [] },
    ];
    color.set(nodoRaiz.id, GRAY);

    while (pila.length > 0) {
      if (pila.length > LIMITES.MAX_PROFUNDIDAD_DFS) {
        throw new ErrorTipado({
          codigo: CODIGOS_ERROR.KB_GRAPH_DEPTH_EXCEEDED,
          mensaje: `pila DFS excede ${LIMITES.MAX_PROFUNDIDAD_DFS} (profundidad ${pila.length})`,
        });
      }
      const tope = pila[pila.length - 1];
      if (tope === undefined) break;
      if (tope.cursor >= tope.adyacentes.length) {
        // Hemos explorado todas las aristas salientes; cerramos el nodo.
        color.set(tope.nodeId, BLACK);
        pila.pop();
        continue;
      }
      const arista = tope.adyacentes[tope.cursor++];
      if (arista === undefined) continue;
      const colorDestino = color.get(arista.target);
      if (colorDestino === GRAY) {
        // Back-edge: ciclo detectado.
        const ciclo = reconstruirCiclo(pila, arista.target, arista);
        const huella = huellaCanonica(ciclo.nodos);
        if (!huellasVistas.has(huella)) {
          huellasVistas.add(huella);
          ciclos.push(ciclo);
        }
      } else if (colorDestino === WHITE || colorDestino === undefined) {
        // Forward edge: descender.
        color.set(arista.target, GRAY);
        pila.push({
          nodeId: arista.target,
          cursor: 0,
          adyacentes: adj.get(arista.target) ?? [],
        });
      }
      // Si BLACK: ya explorado, no toca nada.
    }
  }

  // Orden lexicográfico estable de ciclos por su huella canónica.
  return ciclos.sort((a, b) => {
    const ha = huellaCanonica(a.nodos);
    const hb = huellaCanonica(b.nodos);
    return ha < hb ? -1 : ha > hb ? 1 : 0;
  });
}
