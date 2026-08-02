/**
 * @module @uni-686f6c61/teacher-kb/categorize/hdbscan-lite/algorithm
 *
 * Función pública del algoritmo HDBSCAN-lite. Determinista por
 * construcción: la `seed` se persiste como trazabilidad pero el algoritmo
 * no la consume (no usa aleatoriedad).
 *
 * Pasos:
 *   1. Validar dim consistente; vacío → SalidaHdbscan vacía.
 *   2. Ordenamiento estable por `chunkIdx ASC, chunkId lex`.
 *   3. Calcular distancia de núcleo (k-NN, k = minSamples).
 *   4. MST de Kruskal sobre mutual reachability distance.
 *   5. Árbol condensado.
 *   6. Extracción EOM con minClusterSize.
 *   7. Devolver etiquetas en el orden original de la entrada.
 *
 */

import { extraerClustersEstables } from './extract.js';
import { calcularDistanciasNucleo, kruskalMst } from './mst.js';
import { arbolCondensado, estabilidadClusters } from './tree.js';

export interface VectorEntrada {
  readonly chunkId: string;
  readonly chunkIdx: number;
  readonly vector: ReadonlyArray<number>;
}

export interface ParametrosHdbscan {
  /** Tamaño mínimo de cluster válido. Defecto 3. */
  readonly minClusterSize: number;
  /** Vecino k para distancia de núcleo. Defecto = minClusterSize. */
  readonly minSamples: number;
  /** Seed determinista. Persistida en la salida; no consumida. Defecto 42. */
  readonly seed: number;
}

export interface SalidaHdbscan {
  /** Etiqueta por punto en el ORDEN ORIGINAL de entrada. -1 = ruido. */
  readonly etiquetas: ReadonlyArray<number>;
  /** Estabilidad por cluster en orden de etiqueta. */
  readonly estabilidades: ReadonlyArray<number>;
  /** Seed efectivamente usada (para trazabilidad). */
  readonly seedUsado: number;
  /** Versión del algoritmo. */
  readonly version: '1.0.0';
}

export const DEFAULTS_HDBSCAN: ParametrosHdbscan = {
  minClusterSize: 3,
  minSamples: 3,
  seed: 42,
};

/**
 * Ejecuta HDBSCAN-lite sobre la lista de puntos.
 *
 * @param puntos - Lista de vectores entrada con `chunkId`, `chunkIdx`, `vector`.
 * @param parametros - `minClusterSize`, `minSamples`, `seed`. Defectos en `DEFAULTS_HDBSCAN`.
 * @returns Etiquetas (orden original), estabilidades, seed.
 */
export function hdbscanLite(
  puntos: ReadonlyArray<VectorEntrada>,
  parametros: Partial<ParametrosHdbscan> = {},
): SalidaHdbscan {
  const params: ParametrosHdbscan = {
    minClusterSize: parametros.minClusterSize ?? DEFAULTS_HDBSCAN.minClusterSize,
    minSamples: parametros.minSamples ?? parametros.minClusterSize ?? DEFAULTS_HDBSCAN.minSamples,
    seed: parametros.seed ?? DEFAULTS_HDBSCAN.seed,
  };

  const n = puntos.length;
  if (n === 0) {
    return { etiquetas: [], estabilidades: [], seedUsado: params.seed, version: '1.0.0' };
  }

  // 1. Validar dim consistente.
  const dim = puntos[0]?.vector.length ?? 0;
  for (const p of puntos) {
    if (p.vector.length !== dim) {
      throw new RangeError(
        `Dim inconsistente: esperaba ${dim}, recibido ${p.vector.length} en chunkId=${p.chunkId}`,
      );
    }
  }

  // 2. Ordenamiento estable por (chunkIdx ASC, chunkId lex). Preservamos
  // el índice original para devolver las etiquetas en el orden de entrada.
  const indexados = puntos.map((p, idxOriginal) => ({ p, idxOriginal }));
  indexados.sort((a, b) => {
    if (a.p.chunkIdx !== b.p.chunkIdx) return a.p.chunkIdx - b.p.chunkIdx;
    return a.p.chunkId < b.p.chunkId ? -1 : a.p.chunkId > b.p.chunkId ? 1 : 0;
  });
  const vectoresOrdenados = indexados.map((x) => x.p.vector);

  // 3-6. Pipeline HDBSCAN.
  const k = Math.min(params.minSamples, n - 1);
  const core = calcularDistanciasNucleo(vectoresOrdenados, Math.max(1, k));
  const mst = kruskalMst(vectoresOrdenados, core);
  // Caso degenerado: todas las aristas tienen mutualReach = 0 (puntos
  // idénticos). El árbol condensado no puede separar; semántica HDBSCAN
  // real: un único cluster que contiene todos los puntos (o ruido si N
  // por debajo de minClusterSize).
  const todasCero = mst.length > 0 && mst.every((a) => a.mutualReach === 0);
  let labelsOrdenados: ReadonlyArray<number>;
  let arbol: ReturnType<typeof arbolCondensado> = [];
  if (todasCero) {
    labelsOrdenados =
      n >= params.minClusterSize
        ? (new Array<number>(n).fill(0) as ReadonlyArray<number>)
        : (new Array<number>(n).fill(-1) as ReadonlyArray<number>);
  } else {
    arbol = arbolCondensado(mst, n, params.minClusterSize);
    labelsOrdenados = extraerClustersEstables(arbol, n, params.minClusterSize);
  }

  // 7. Mapear etiquetas al orden original.
  const etiquetas = new Array<number>(n).fill(-1);
  for (let i = 0; i < indexados.length; i++) {
    const item = indexados[i];
    if (item === undefined) continue;
    etiquetas[item.idxOriginal] = labelsOrdenados[i] ?? -1;
  }

  // Estabilidad por cluster (orden de etiqueta).
  const ests = estabilidadClusters(arbol);
  const clustersUnicos = Array.from(new Set(labelsOrdenados.filter((l) => l !== -1))).sort(
    (a, b) => a - b,
  );
  const estabilidades: number[] = [];
  for (const c of clustersUnicos) {
    // La etiqueta `c` corresponde al c-ésimo cluster seleccionado.
    // Para una aproximación funcional usamos la suma de estabilidades de
    // nodos asignados a esa etiqueta.
    let total = 0;
    for (const nd of arbol) {
      const e = ests.get(nd.id) ?? 0;
      // `every` sobre un array vacío es vacuosamente true; el `some` previo
      // garantizaba un miembro al menos. Como los nodos del árbol condensado
      // siempre tienen `miembros.length > 0`, basta con `every`.
      if (nd.miembros.length > 0 && nd.miembros.every((m) => labelsOrdenados[m] === c)) {
        total = Math.max(total, e);
      }
    }
    estabilidades.push(total);
  }

  return {
    etiquetas,
    estabilidades,
    seedUsado: params.seed,
    version: '1.0.0',
  };
}
