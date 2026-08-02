/**
 * @module @uni-686f6c61/teacher-kb/ingest/idempotencia
 *
 * Helper de idempotencia para el pipeline (ADR-014). Comprueba si una
 * fuente identificada por su `fingerprint` ya esta completamente
 * indexada en el store.
 *
 * Reglas:
 *  - `indexed` -> ya ingerida, no reprocesar.
 *  - `pending` o `processing` -> hay trabajo pendiente, reprocesar.
 *  - `error` -> reintentar.
 *  - `superseded` -> esta fila es historica, una nueva la reemplaza:
 *      tratar como NO ingerida para que la nueva version se procese.
 *
 */

import type { Store } from '../store/db.js';
import { buscarSourcePorFingerprint } from '../store/sources.js';

/**
 * Comprueba si una fuente ya está completamente indexada en el store.
 *
 * Solo devuelve `true` si existe una fila en `sources` con ese
 * `fingerprint` y `status === 'indexed'`. Cualquier otro estado —o la
 * ausencia de la fila— devuelve `false` y el pipeline debe reprocesar.
 *
 * @param store - Store abierto con `abrirStore`.
 * @param fingerprint - SHA-256 hex del contenido binario del fichero.
 * @returns `true` si ya está indexada, `false` en caso contrario.
 *
 * @example
 * const fp = fingerprintBinario(bytes);
 * if (!yaIngerida(store, fp)) {
 *   // procesar e insertar
 * }
 */
export function yaIngerida(store: Store, fingerprint: string): boolean {
  const fuente = buscarSourcePorFingerprint(store, fingerprint);
  if (fuente === undefined) return false;
  return fuente.status === 'indexed';
}
