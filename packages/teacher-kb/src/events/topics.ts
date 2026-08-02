/**
 * @module @uni-686f6c61/teacher-kb/events/topics
 *
 * Extensión del mapa de eventos del bus tipado para la fase 2.
 *
 * `EventMapFase2` extiende `EventMapFase1` con los 6 eventos que emite
 * o consume `teacher-kb` durante el pipeline de KB (ingesta → chunking →
 * embeddings → almacenamiento → categorización → validación → calendario).
 *
 * Los nombres son SCREAMING_SNAKE_CASE y siguen el contrato de ADR-006.
 * Ampliar este mapa es un cambio **minor**; cambiar la forma de un payload
 * existente es **major** y requiere ADR.
 *
 */

import type { EventBus, EventMapFase1, Handler } from '@uni-686f6c61/core';

/**
 * Mapa de eventos completo de fase 2 = fase 1 + 6 eventos nuevos.
 *
 * El `extends` mantiene la compatibilidad: cualquier consumidor de
 * `EventMapFase1` sigue siendo válido bajo `EventMapFase2`.
 */
export interface EventMapFase2 extends EventMapFase1 {
  /** Un chunk se ha indexado (texto o código) con un backend de embeddings. */
  CHUNK_INDEXED: {
    readonly fingerprint: string;
    readonly chunkId: string;
    readonly familia: 'text' | 'code';
    readonly modelo: string;
    readonly dim: number;
  };
  /** Se ha solicitado un reindexado completo (cambio de backend, HU-25). */
  REINDEX_REQUESTED: {
    readonly asignaturaId: string;
    readonly familia: 'text' | 'code';
    readonly razon: string;
  };
  /** Una propuesta de taxonomía está lista para revisión humana. */
  TAXONOMY_PROPOSED: {
    readonly asignaturaId: string;
    readonly nClusters: number;
  };
  /** La taxonomía ha pasado la validación humana (HU-40). */
  TAXONOMY_VALIDATED: {
    readonly asignaturaId: string;
    readonly nTemas: number;
  };
  /** El calendario académico se ha vinculado a la taxonomía (HU-41). */
  CALENDAR_BOUND: {
    readonly asignaturaId: string;
    readonly sesiones: number;
    readonly bindings: number;
  };
  /** Se han detectado huecos en el plan docente (HU-42). */
  GAPS_DETECTED: {
    readonly asignaturaId: string;
    readonly sinTema: number;
    readonly sinSesion: number;
    readonly sobrecargados: number;
  };
  /**
   * HU-34 (ADR-020 §«Telemetría de bus»): `safeFetch` ha rechazado una
   * URL durante la ingesta. Lleva solo `urlHostname` (sin path, sin
   * query, sin cuerpo) para no filtrar tokens en logs. El `motivo` es
   * categórico para que el operador pueda discriminar el rechazo.
   */
  URL_FETCH_BLOCKED: {
    readonly urlHostname: string;
    readonly motivo:
      | 'esquema'
      | 'http_no_permitido'
      | 'ssrf'
      | 'dns_fallido'
      | 'credenciales'
      | 'redirects'
      | 'timeout'
      | 'demasiado_grande'
      | 'content_type'
      | 'content_encoding'
      | 'charset';
    readonly asignaturaId?: string;
  };
}

/** Unión de nombres de evento de fase 2 (incluye los heredados de fase 1). */
export type EventNameFase2 = keyof EventMapFase2;

/** Handler tipado para un evento concreto. */
export type HandlerFase2<K extends EventNameFase2> = (
  payload: EventMapFase2[K],
) => Promise<void> | void;

/**
 * Vista tipada del mismo bus de fase 1, con la firma extendida para
 * fase 2. No es una clase nueva: el bus en runtime es el mismo, solo
 * cambia el contrato de tipos.
 */
export interface EventBusFase2 {
  on<K extends EventNameFase2>(evento: K, handler: HandlerFase2<K>): () => void;
  off<K extends EventNameFase2>(evento: K, handler: HandlerFase2<K>): void;
  emit<K extends EventNameFase2>(evento: K, payload: EventMapFase2[K]): Promise<void>;
}

/**
 * Constantes con los nombres canónicos de los 6 eventos nuevos.
 * Útil para evitar literales mágicos en los emisores.
 */
export const EVENTS_FASE2 = {
  CHUNK_INDEXED: 'CHUNK_INDEXED',
  REINDEX_REQUESTED: 'REINDEX_REQUESTED',
  TAXONOMY_PROPOSED: 'TAXONOMY_PROPOSED',
  TAXONOMY_VALIDATED: 'TAXONOMY_VALIDATED',
  CALENDAR_BOUND: 'CALENDAR_BOUND',
  GAPS_DETECTED: 'GAPS_DETECTED',
  URL_FETCH_BLOCKED: 'URL_FETCH_BLOCKED',
} as const;

/**
 * Cast tipado de un `EventBus` (fase 1) a la vista de fase 2.
 *
 * El bus en runtime es el mismo objeto creado por `crearEventBus()` del
 * core; este helper solo refina el tipo. No hace conversión de datos.
 *
 * @example
 * const bus = comoFase2(crearEventBus());
 * bus.on('CHUNK_INDEXED', ({ chunkId }) => console.log(chunkId));
 */
export function comoFase2(bus: EventBus): EventBus & EventBusFase2 {
  // El bus fase 1 ya acepta `string` como nombre de evento en su Map;
  // la única diferencia es la firma TypeScript. El cast es seguro
  // porque los handlers son funciones que reciben un payload y nada más.
  return bus as unknown as EventBus & EventBusFase2;
}

// Helper de tipo: comprueba que `Handler` de fase 1 sigue siendo asignable
// a `HandlerFase2` para los eventos heredados.
type _CompatCheck = Handler<'MODULE_READY'> extends HandlerFase2<'MODULE_READY'> ? true : false;
const _check: _CompatCheck = true;
void _check;
