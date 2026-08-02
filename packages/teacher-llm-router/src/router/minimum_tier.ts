/**
 * @module @uni-686f6c61/teacher-llm-router/router/minimum_tier
 *
 * Verificación del tier mínimo requerido por una tarea.
 * Si el perfil resuelve un modelo cuyo tier es inferior al exigido,
 * lanza `ErrorTipado(LLM_TIER_INSUFICIENTE)` (PRD HU-23).
 *
 * Orden: `cheap < balanced < frontier`.
 */

import type { Tier } from '@uni-686f6c61/core';
import { CODIGOS_ERROR, ErrorTipado } from '@uni-686f6c61/core';
import { buscarModelo } from './catalogo.js';

const ORDEN_TIER: ReadonlyMap<Tier, number> = new Map([
  ['cheap', 0],
  ['balanced', 1],
  ['frontier', 2],
]);

function nivel(tier: Tier): number {
  return ORDEN_TIER.get(tier) ?? 0;
}

/**
 * @returns el tier del modelo, o `'cheap'` si el modelo no está en el
 *   catálogo (postura conservadora).
 */
export function tierDe(modeloId: string): Tier {
  return buscarModelo(modeloId)?.tier ?? 'cheap';
}

export function cumpleTierMinimo(modeloId: string, minimo: Tier): boolean {
  return nivel(tierDe(modeloId)) >= nivel(minimo);
}

export function verificarTierMinimo(modeloId: string, minimo: Tier | undefined): void {
  if (minimo === undefined) {
    return;
  }
  if (!cumpleTierMinimo(modeloId, minimo)) {
    const actual = tierDe(modeloId);
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.LLM_TIER_INSUFICIENTE,
      mensaje:
        `La tarea exige tier "${minimo}" pero el modelo "${modeloId}" es tier "${actual}". ` +
        'Sube el perfil del profesor o cambia el modelo en course.config.yml.',
      metadatos: { modelo: modeloId, tierActual: actual, tierMinimo: minimo },
    });
  }
}
