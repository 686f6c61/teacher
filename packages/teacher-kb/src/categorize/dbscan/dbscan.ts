/**
 * @module @uni-686f6c61/teacher-kb/categorize/dbscan/dbscan
 *
 * Adaptador opcional al paquete `density-clustering@1.3.0` (carga
 * dinámica, ADR-016 v2). Sólo se invoca si
 * `kb.taxonomy.algorithm === 'dbscan'`. Si la dependencia no está
 * disponible (no instalada o eliminada en una mini-iteración futura),
 * lanza `ErrorTipado` con código `PARSER_NOT_IMPLEMENTED`.
 *
 * Distancia: el adaptador implementa la distancia coseno propia (la
 * librería `density-clustering` usa euclídea por defecto). Pasamos
 * nuestra función a la API.
 *
 */

import { CODIGOS_ERROR, ErrorTipado } from '@uni-686f6c61/core';
import { distanciaCoseno } from '../hdbscan-lite/distance.js';

export interface PuntoDbscan {
  readonly chunkId: string;
  readonly chunkIdx: number;
  readonly vector: ReadonlyArray<number>;
}

export interface ParametrosDbscan {
  /** Radio de vecindad (distancia coseno). */
  readonly eps: number;
  /** Mínimo de puntos para formar un cluster (incluye el propio). */
  readonly minPts: number;
}

export interface SalidaDbscan {
  /** Etiqueta por punto en el orden de entrada. -1 = ruido. */
  readonly etiquetas: ReadonlyArray<number>;
}

interface DbscanLib {
  // density-clustering@1.3.0 expone una clase con método run(dataset, eps, minPts, distFn?).
  // El distFn recibe dos puntos y devuelve la distancia.
  new (): {
    run: (
      dataset: ReadonlyArray<ReadonlyArray<number>>,
      eps: number,
      minPts: number,
      distFn?: (a: ReadonlyArray<number>, b: ReadonlyArray<number>) => number,
    ) => ReadonlyArray<ReadonlyArray<number>>;
  };
}

interface DensityClusteringModulo {
  readonly DBSCAN: DbscanLib;
}

async function cargarDbscan(): Promise<DbscanLib> {
  try {
    // density-clustering exporta CommonJS; el default export contiene { DBSCAN, OPTICS, KMEANS }.
    const mod = (await import('density-clustering')) as DensityClusteringModulo;
    return mod.DBSCAN;
  } catch (cause) {
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.PARSER_NOT_IMPLEMENTED,
      mensaje:
        'density-clustering@1.3.0 no está instalada o no se puede cargar. Es una optionalDependency: instálala si quieres usar el fallback DBSCAN.',
      metadatos: { algoritmo: 'dbscan' },
      ...(cause instanceof Error ? { causa: cause } : {}),
    });
  }
}

/**
 * Ejecuta DBSCAN sobre los puntos dados. Carga dinámica de
 * `density-clustering`. Pasa la distancia coseno como función custom.
 *
 * @param puntos - Lista de puntos.
 * @param parametros - `eps`, `minPts`.
 * @returns Etiquetas por punto (-1 = ruido).
 * @throws ErrorTipado(PARSER_NOT_IMPLEMENTED) si la librería no está disponible.
 */
export async function clusterizarDbscan(
  puntos: ReadonlyArray<PuntoDbscan>,
  parametros: ParametrosDbscan,
): Promise<SalidaDbscan> {
  const n = puntos.length;
  if (n === 0) return { etiquetas: [] };

  const DBSCAN = await cargarDbscan();
  const dataset = puntos.map((p) => [...p.vector]);
  const dbscan = new DBSCAN();
  const clusters = dbscan.run(dataset, parametros.eps, parametros.minPts, (a, b) =>
    distanciaCoseno(a, b),
  );

  // La librería devuelve array de arrays de índices (un array por cluster).
  // Los puntos que no aparecen en ningún cluster son ruido (-1).
  const etiquetas = new Array<number>(n).fill(-1);
  for (let c = 0; c < clusters.length; c++) {
    const cluster = clusters[c];
    if (cluster === undefined) continue;
    for (const idx of cluster) {
      if (idx >= 0 && idx < n) etiquetas[idx] = c;
    }
  }
  return { etiquetas };
}
