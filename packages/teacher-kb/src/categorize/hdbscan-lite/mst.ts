/**
 * @module @uni-686f6c61/teacher-kb/categorize/hdbscan-lite/mst
 *
 * Minimum Spanning Tree por Kruskal sobre la matriz de mutual reachability
 * distance. Determinista por construcción: las aristas se ordenan por la
 * política única de desempate (`tie-break.ts`).
 *
 * Mutual Reachability Distance(p, q):
 *    mrd(p, q) = max(core_p, core_q, d(p, q))
 *
 * Donde `core_x` es la distancia coseno al k-ésimo vecino más cercano
 * (k = minSamples).
 *
 */

import { distanciaCoseno } from './distance.js';
import { compararCandidatos } from './tie-break.js';

/** Arista del MST con su mutual reachability distance. */
export interface AristaMst {
  readonly from: number;
  readonly to: number;
  readonly mutualReach: number;
}

/**
 * Calcula la distancia de núcleo (k-NN coseno) para cada punto.
 *
 * `core_i = distancia al k-ésimo vecino más cercano de i` (excluyendo el
 * propio i). Si k=0, devuelve 0 para todos los puntos.
 *
 * @param puntos - Lista de vectores.
 * @param k - índice del vecino (k = minSamples). Debe ser `<= N-1`.
 * @returns Array de longitud N con la distancia de núcleo de cada punto.
 * @throws RangeError si `k > N-1` con N > 0.
 */
export function calcularDistanciasNucleo(
  puntos: ReadonlyArray<ReadonlyArray<number>>,
  k: number,
): ReadonlyArray<number> {
  const n = puntos.length;
  if (n === 0) return [];
  if (k < 0) throw new RangeError(`k debe ser >= 0`);
  if (k > n - 1 && n > 1) {
    throw new RangeError(`k=${k} excede N-1=${n - 1}`);
  }

  const resultado: number[] = new Array(n);
  for (let i = 0; i < n; i++) {
    const pi = puntos[i];
    if (pi === undefined) {
      resultado[i] = 0;
      continue;
    }
    if (k === 0 || n === 1) {
      resultado[i] = 0;
      continue;
    }
    const distancias: number[] = [];
    for (let j = 0; j < n; j++) {
      if (i === j) continue;
      const pj = puntos[j];
      if (pj === undefined) continue;
      distancias.push(distanciaCoseno(pi, pj));
    }
    distancias.sort((a, b) => a - b);
    // k es 1-based en el sentido "k-ésimo vecino"; la posición k-1 del array
    // ordenado da el k-ésimo vecino más cercano.
    const k1 = Math.min(k - 1, distancias.length - 1);
    resultado[i] = distancias[k1] ?? 0;
  }
  return resultado;
}

interface NodoUF {
  padre: number;
  rango: number;
}

class UnionFind {
  private readonly nodos: NodoUF[];

  constructor(n: number) {
    this.nodos = new Array(n);
    for (let i = 0; i < n; i++) {
      this.nodos[i] = { padre: i, rango: 0 };
    }
  }

  find(x: number): number {
    let actual = x;
    while (true) {
      const nodo = this.nodos[actual];
      if (nodo === undefined) {
        throw new RangeError(`UF: nodo ${actual} fuera de rango`);
      }
      if (nodo.padre === actual) return actual;
      // Path compression: apuntar al abuelo en cada paso.
      const abuelo = this.nodos[nodo.padre];
      if (abuelo !== undefined) {
        nodo.padre = abuelo.padre;
      }
      actual = nodo.padre;
    }
  }

  union(x: number, y: number): boolean {
    const rx = this.find(x);
    const ry = this.find(y);
    if (rx === ry) return false;
    const nx = this.nodos[rx];
    const ny = this.nodos[ry];
    if (nx === undefined || ny === undefined) return false;
    if (nx.rango < ny.rango) {
      nx.padre = ry;
    } else if (nx.rango > ny.rango) {
      ny.padre = rx;
    } else {
      ny.padre = rx;
      nx.rango += 1;
    }
    return true;
  }
}

/**
 * Construye el MST por Kruskal sobre el grafo completo de N puntos
 * usando mutual reachability distance como peso.
 *
 * Las aristas se ordenan por la política única de desempate
 * (`compararCandidatos`) para garantizar determinismo bit a bit.
 *
 * @param puntos - Lista de vectores ordenados de forma estable por el caller.
 * @param coreDistances - Distancias de núcleo precalculadas (`calcularDistanciasNucleo`).
 * @returns Array de N-1 aristas que conectan todos los puntos. Vacío si N<2.
 */
export function kruskalMst(
  puntos: ReadonlyArray<ReadonlyArray<number>>,
  coreDistances: ReadonlyArray<number>,
): ReadonlyArray<AristaMst> {
  const n = puntos.length;
  if (n < 2) return [];

  // 1. Calcular todas las aristas con su mutual reachability distance.
  const aristas: Array<{
    distancia: number;
    idxMin: number;
    idxMax: number;
  }> = [];
  for (let i = 0; i < n; i++) {
    const pi = puntos[i];
    if (pi === undefined) continue;
    for (let j = i + 1; j < n; j++) {
      const pj = puntos[j];
      if (pj === undefined) continue;
      const d = distanciaCoseno(pi, pj);
      const ci = coreDistances[i] ?? 0;
      const cj = coreDistances[j] ?? 0;
      const mrd = Math.max(ci, cj, d);
      aristas.push({ distancia: mrd, idxMin: i, idxMax: j });
    }
  }

  // 2. Ordenar por la política única de desempate.
  aristas.sort(compararCandidatos);

  // 3. Kruskal con union-find.
  const uf = new UnionFind(n);
  const mst: AristaMst[] = [];
  for (const a of aristas) {
    if (uf.union(a.idxMin, a.idxMax)) {
      mst.push({ from: a.idxMin, to: a.idxMax, mutualReach: a.distancia });
      if (mst.length === n - 1) break;
    }
  }
  return mst;
}
