/**
 * @module @uni-686f6c61/teacher-embeddings-router/manifiesto/registro
 *
 * Manifiesto de modelo por chunk: cada respuesta del router lleva
 * `{modelo, dim, generadoEn}` para que la KB de fase 2 pueda detectar
 * mezclas accidentales de espacios vectoriales.
 *
 */

import type { FamiliaContenido } from '../backends/base.js';

export interface ManifiestoVector {
  readonly modelo: string;
  readonly dim: number;
  /** ISO8601 UTC. */
  readonly generadoEn: string;
  readonly familia: FamiliaContenido;
}

/**
 * Construye el manifiesto de modelo que acompaña a cada vector generado.
 *
 * La KB de fase 2 lo almacena junto al vector para detectar mezclas
 * accidentales de espacios vectoriales incompatibles entre sí.
 *
 * @param modelo - Id exacto del modelo usado, ej. `"voyage-4-large"`.
 * @param dim - Dimensión del vector de salida.
 * @param familia - Familia de contenido: `'text'` o `'code'`.
 * @param generadoEn - ISO8601 UTC. Si se omite, usa `new Date().toISOString()`.
 * @returns `ManifiestoVector` con los cuatro campos.
 *
 * @example
 * const m = construirManifiesto('voyage-4-large', 1024, 'text');
 * // { modelo: 'voyage-4-large', dim: 1024, familia: 'text', generadoEn: '2026-...' }
 */
export function construirManifiesto(
  modelo: string,
  dim: number,
  familia: FamiliaContenido,
  generadoEn?: string,
): ManifiestoVector {
  return {
    modelo,
    dim,
    familia,
    generadoEn: generadoEn ?? new Date().toISOString(),
  };
}
