/**
 * @module @uni-686f6c61/teacher-graph/analisis
 *
 * Análisis estructurales del grafo conceptual:
 *
 *   - `nodosHuerfanos`: conceptos sin aristas (síntoma de extracción
 *     pobre). Warning estructurado `KB_GRAPH_NODO_HUERFANO`.
 *   - `nodosSobreConectados`: conceptos con grado > `umbral` (umbral
 *     defecto 10). Indica granularidad del concepto excesivamente amplia.
 *   - `cadenasPrereqProfundas`: cadenas del subgrafo `kind='prerequisito'`
 *     con longitud `> profundidad` (defecto 5). Detecta cadenas que
 *     dificultan la planificación.
 *
 * Las funciones son **puras**: no tocan BD ni I/O.
 *
 */

import { CODIGOS_ERROR, ErrorTipado } from '@uni-686f6c61/core';
import type { Grafo } from './model.js';
import { LIMITES } from './model.js';

/**
 * Devuelve los ids de conceptos sin aristas entrantes ni salientes, en
 * orden lexicográfico estable.
 */
export function nodosHuerfanos(grafo: Grafo): ReadonlyArray<string> {
  const conAristas = new Set<string>();
  for (const arista of grafo.aristas) {
    conAristas.add(arista.source);
    conAristas.add(arista.target);
  }
  const huerfanos: string[] = [];
  for (const nodo of grafo.nodos) {
    if (!conAristas.has(nodo.id)) huerfanos.push(nodo.id);
  }
  huerfanos.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  return huerfanos;
}

/**
 * Devuelve los ids de conceptos con grado (entrantes + salientes) mayor
 * que `umbral`. Útil para detectar nodos hub que pueden estar mal
 * granulados.
 *
 * @param grafo Grafo a analizar.
 * @param umbral Umbral estricto, por defecto 10.
 * @returns Lista de ids en orden lexicográfico estable.
 */
export function nodosSobreConectados(grafo: Grafo, umbral = 10): ReadonlyArray<string> {
  const grado = new Map<string, number>();
  for (const nodo of grafo.nodos) grado.set(nodo.id, 0);
  for (const arista of grafo.aristas) {
    grado.set(arista.source, (grado.get(arista.source) ?? 0) + 1);
    grado.set(arista.target, (grado.get(arista.target) ?? 0) + 1);
  }
  const sobre: string[] = [];
  for (const [id, g] of grado) {
    if (g > umbral) sobre.push(id);
  }
  sobre.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  return sobre;
}

/**
 * Devuelve las cadenas del subgrafo `kind='prerequisito'` cuya longitud (en
 * nodos) supera estrictamente `profundidad`. Cada cadena es un array de
 * ids en orden de recorrido.
 *
 * Si el subgrafo prereq tiene ciclos, el recorrido se trunca al detectar
 * back-edge (defensa en profundidad). En la práctica `persistencia.ts`
 * impide ciclos antes de persistir.
 *
 * @param grafo Grafo a analizar.
 * @param profundidad Longitud mínima estricta para reportar, por defecto 5.
 * @returns Lista de cadenas detectadas.
 * @throws {ErrorTipado} `KB_GRAPH_DEPTH_EXCEEDED` si una cadena supera
 *   `LIMITES.MAX_PROFUNDIDAD_DFS`.
 */
export function cadenasPrereqProfundas(
  grafo: Grafo,
  profundidad = 5,
): ReadonlyArray<ReadonlyArray<string>> {
  const adyacencia = new Map<string, string[]>();
  const entrantes = new Map<string, number>();
  for (const nodo of grafo.nodos) {
    adyacencia.set(nodo.id, []);
    entrantes.set(nodo.id, 0);
  }
  for (const arista of grafo.aristas) {
    if (arista.kind !== 'prerequisito') continue;
    adyacencia.get(arista.source)?.push(arista.target);
    entrantes.set(arista.target, (entrantes.get(arista.target) ?? 0) + 1);
  }
  // Orden estable de hijos para determinismo de salida.
  for (const lista of adyacencia.values()) lista.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));

  // Raíces: nodos con 0 entrantes en el subgrafo prereq.
  const raices = grafo.nodos
    .filter((n) => (entrantes.get(n.id) ?? 0) === 0 && (adyacencia.get(n.id)?.length ?? 0) > 0)
    .map((n) => n.id)
    .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));

  const cadenas: string[][] = [];
  for (const raiz of raices) {
    const pila: { id: string; camino: string[]; visitados: Set<string> }[] = [
      { id: raiz, camino: [raiz], visitados: new Set([raiz]) },
    ];
    while (pila.length > 0) {
      if (pila.length > LIMITES.MAX_PROFUNDIDAD_DFS) {
        throw new ErrorTipado({
          codigo: CODIGOS_ERROR.KB_GRAPH_DEPTH_EXCEEDED,
          mensaje: `cadena prereq excede ${LIMITES.MAX_PROFUNDIDAD_DFS} de profundidad`,
        });
      }
      const tope = pila[pila.length - 1];
      if (tope === undefined) break;
      const hijos = adyacencia.get(tope.id) ?? [];
      // Buscar primer hijo no visitado aún por este recorrido.
      let avanzado = false;
      for (const hijo of hijos) {
        if (tope.visitados.has(hijo)) continue;
        // Visitar este hijo: descender.
        const nuevoCamino = [...tope.camino, hijo];
        const nuevosVisitados = new Set(tope.visitados);
        nuevosVisitados.add(hijo);
        tope.visitados.add(hijo);
        pila.push({ id: hijo, camino: nuevoCamino, visitados: nuevosVisitados });
        if (nuevoCamino.length > profundidad) {
          cadenas.push([...nuevoCamino]);
        }
        avanzado = true;
        break;
      }
      if (!avanzado) {
        // Sin más hijos por explorar desde este frame; backtrack.
        pila.pop();
      }
    }
  }
  // Deduplicar por contenido (cadenas idénticas por construcción no
  // deberían darse, pero defensivo).
  const huellas = new Set<string>();
  const resultado: string[][] = [];
  for (const cadena of cadenas) {
    const huella = cadena.join('|');
    if (!huellas.has(huella)) {
      huellas.add(huella);
      resultado.push(cadena);
    }
  }
  // Orden estable por huella canónica.
  resultado.sort((a, b) => {
    const ha = a.join('|');
    const hb = b.join('|');
    return ha < hb ? -1 : ha > hb ? 1 : 0;
  });
  return resultado;
}
