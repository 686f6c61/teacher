/**
 * @module @uni-686f6c61/teacher-graph/extract/prerequisitos
 *
 * Adapter de `categorize/prerequisites.ts` de teacher-kb (HU-39) al modelo
 * de aristas del grafo conceptual. Reutiliza la detección ya existente
 * sin recomputar nada.
 *
 * Mapeo: `PrerequisitoDetectado{origenTemaId, prerequisitoTemaId, kind, score}` ->
 * `AristaConcepto{source=prerequisitoTemaId, target=origenTemaId, kind='prerequisito', score}`.
 * El prerrequisito apunta hacia el tema que lo requiere (criterio 5.2 de
 * architecture-teacher-graph.md).
 */

import type { AristaConcepto } from '../model.js';

export interface PrerequisitoDetectado {
  readonly origenTemaId: string;
  readonly prerequisitoTemaId: string;
  readonly kind: 'hard' | 'soft' | 'related';
  readonly score: number;
}

/**
 * Adapta una lista de prerrequisitos detectados a aristas del grafo
 * conceptual. Las aristas `kind='related'` se descartan (no son
 * prerrequisitos de verdad).
 */
export function adaptarPrerequisitos(
  prereqs: ReadonlyArray<PrerequisitoDetectado>,
): ReadonlyArray<AristaConcepto> {
  return prereqs
    .filter((p) => p.kind === 'hard' || p.kind === 'soft')
    .map((p) => ({
      source: p.prerequisitoTemaId,
      target: p.origenTemaId,
      kind: 'prerequisito' as const,
      score: Math.max(0, Math.min(1, p.score)),
    }));
}
