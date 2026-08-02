/**
 * @module @uni-686f6c61/teacher-embeddings-router/router/cambio
 *
 * Cambio de backend de embeddings (HU-25, ADR-010 regla 2).
 *
 * Regla dura: el cambio exige `confirmado: true`. Si no, lanza
 * `ErrorTipado(EMB_CAMBIO_BACKEND_SIN_CONFIRMAR)`. Confirmado emite
 * `EMBEDDINGS_BACKEND_CHANGED` al bus con `exigeReindexado: true`.
 *
 * El router no orquesta el reindexado: la fase 2 (`teacher-kb`) escucha
 * el evento y actúa en consecuencia.
 */

import type { EventBus } from '@uni-686f6c61/core';
import { CODIGOS_ERROR, ErrorTipado } from '@uni-686f6c61/core';
import type { BackendEmbeddingsId, FamiliaContenido } from '../backends/base.js';

export interface ArgsCambiarBackend {
  readonly familia: FamiliaContenido;
  readonly nuevo: BackendEmbeddingsId;
  readonly confirmado: boolean;
}

export interface ContextoCambio {
  readonly asignaturaId: string;
  readonly anterior: BackendEmbeddingsId;
  readonly bus?: EventBus;
}

/**
 * @throws ErrorTipado(EMB_CAMBIO_BACKEND_SIN_CONFIRMAR) si `confirmado !== true`.
 */
export async function ejecutarCambioBackend(
  args: ArgsCambiarBackend,
  ctx: ContextoCambio,
): Promise<void> {
  if (args.confirmado !== true) {
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.EMB_CAMBIO_BACKEND_SIN_CONFIRMAR,
      mensaje:
        `Para cambiar el backend de embeddings (${ctx.anterior} → ${args.nuevo}) llama de ` +
        'nuevo con `confirmado: true`. El cambio exige reindexar el contenido afectado.',
      metadatos: {
        anterior: ctx.anterior,
        nuevo: args.nuevo,
        familia: args.familia,
        asignaturaId: ctx.asignaturaId,
      },
    });
  }
  if (ctx.bus !== undefined) {
    await ctx.bus.emit('EMBEDDINGS_BACKEND_CHANGED', {
      anterior: ctx.anterior,
      nuevo: args.nuevo,
      exigeReindexado: true,
      asignaturaId: ctx.asignaturaId,
    });
  }
}
