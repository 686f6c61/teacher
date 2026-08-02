/**
 * @module @uni-686f6c61/teacher-kb/categorize/hdbscan-lite
 *
 * Barrel del módulo HDBSCAN-lite (ADR-016 v2). La implementación real
 * vive en el subdirectorio `hdbscan-lite/` para separar responsabilidades
 * (distance, mst, tree, extract, algorithm) y facilitar tests unitarios.
 *
 * Este fichero existe sólo para retro-compatibilidad con consumidores
 * que importen `./hdbscan-lite.js` desde `categorize/`.
 *
 * @see categorize/hdbscan-lite/algorithm.ts
 */

export type {
  ParametrosHdbscan,
  SalidaHdbscan,
  VectorEntrada,
} from './hdbscan-lite/algorithm.js';
export { DEFAULTS_HDBSCAN, hdbscanLite } from './hdbscan-lite/algorithm.js';

/**
 * Compatibilidad con el stub anterior. Usar `VectorEntrada` directamente.
 * @deprecated
 */
export interface PuntoEmbedded {
  readonly chunkId: string;
  readonly vector: ReadonlyArray<number>;
}

/**
 * Compatibilidad con el stub anterior. Usar la salida de `hdbscanLite`.
 * @deprecated
 */
export interface ClusterPropuesto {
  readonly id: number;
  readonly miembros: ReadonlyArray<string>;
  readonly centroide: ReadonlyArray<number>;
  readonly estabilidad: number;
}

/**
 * Compatibilidad con el stub anterior.
 * @deprecated
 */
export interface ResultadoClustering {
  readonly clusters: ReadonlyArray<ClusterPropuesto>;
  readonly ruido: ReadonlyArray<string>;
}
