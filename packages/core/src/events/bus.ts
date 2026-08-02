/**
 * @module @uni-686f6c61/core/events/bus
 *
 * Event bus tipado, asíncrono y en memoria. Contrato común consumido
 * por los routers de LLM y embeddings, y por las fases posteriores.
 *
 * Características:
 * - **Tipos estrictos**: el mapa de eventos `EventMapFase1` impone el
 *   payload exacto en cada `emit`/`on`. Errores de tipo en compilación,
 *   no en runtime.
 * - **Asíncrono por defecto**: `emit` devuelve `Promise<void>` que
 *   resuelve cuando todos los handlers han terminado (éxito o fallo).
 * - **Aislamiento de fallos**: si un handler lanza, el error se canaliza
 *   por `onError(handler)` y no se propaga al productor.
 * - **Extensible**: una fase posterior amplía el mapa (minor bump).
 *
 */

import type { Manifiesto, VerificationRecord } from '../types/dominio.js';

export interface EventMapFase1 {
  MODULE_READY: { module: string; version: string };
  TOPIC_PROPOSED: { temaId: string; status: 'proposed' };
  TOPIC_VALIDATED: { temaId: string; status: 'validated' };
  INGEST_COMPLETED: { fingerprint: string; chunks: number; asignaturaId: string };
  ARTIFACT_GENERATED: { manifiesto: Manifiesto };
  VERIFICATION_FAILED: { artefacto: string; motivo: string; registro: VerificationRecord };
  EMBEDDINGS_BACKEND_CHANGED: {
    anterior: string;
    nuevo: string;
    exigeReindexado: true;
    asignaturaId: string;
  };
}

export type EventName = keyof EventMapFase1;

export type Handler<K extends EventName> = (payload: EventMapFase1[K]) => Promise<void> | void;

export type ErrorHandler = (err: Error, evento: EventName) => void;

export interface EventBus {
  on<K extends EventName>(evento: K, handler: Handler<K>): () => void;
  off<K extends EventName>(evento: K, handler: Handler<K>): void;
  emit<K extends EventName>(evento: K, payload: EventMapFase1[K]): Promise<void>;
  onError(handler: ErrorHandler): () => void;
}

export const EVENTS = {
  MODULE_READY: 'MODULE_READY',
  TOPIC_PROPOSED: 'TOPIC_PROPOSED',
  TOPIC_VALIDATED: 'TOPIC_VALIDATED',
  INGEST_COMPLETED: 'INGEST_COMPLETED',
  ARTIFACT_GENERATED: 'ARTIFACT_GENERATED',
  VERIFICATION_FAILED: 'VERIFICATION_FAILED',
  EMBEDDINGS_BACKEND_CHANGED: 'EMBEDDINGS_BACKEND_CHANGED',
} as const satisfies Record<EventName, EventName>;

/**
 * Implementación interna del bus. Cada nombre de evento mantiene su
 * propio `Set` de handlers; el `Set` preserva orden de inserción y
 * garantiza unicidad: registrar el mismo handler dos veces no lo
 * duplica (igual que `EventEmitter` no lo hace tampoco).
 *
 * Uso típico:
 *
 *     const bus = crearEventBus();
 *     bus.on('MODULE_READY', ({ module }) => console.log(module));
 *     await bus.emit('MODULE_READY', { module: 'core', version: '1.0.0' });
 */
class EventBusImpl implements EventBus {
  private readonly handlers: Map<EventName, Set<Handler<EventName>>> = new Map();
  private readonly errorHandlers: Set<ErrorHandler> = new Set();

  on<K extends EventName>(evento: K, handler: Handler<K>): () => void {
    let set = this.handlers.get(evento);
    if (set === undefined) {
      set = new Set();
      this.handlers.set(evento, set);
    }
    set.add(handler as Handler<EventName>);
    return () => {
      this.off(evento, handler);
    };
  }

  off<K extends EventName>(evento: K, handler: Handler<K>): void {
    const set = this.handlers.get(evento);
    if (set === undefined) {
      return;
    }
    set.delete(handler as Handler<EventName>);
    if (set.size === 0) {
      this.handlers.delete(evento);
    }
  }

  async emit<K extends EventName>(evento: K, payload: EventMapFase1[K]): Promise<void> {
    const set = this.handlers.get(evento);
    if (set === undefined || set.size === 0) {
      return;
    }
    // Snapshot defensivo: si un handler hace on()/off() durante emit, no afecta esta tanda.
    const handlersAhora = Array.from(set) as ReadonlyArray<Handler<K>>;
    const resultados = await Promise.allSettled(
      handlersAhora.map((h) => Promise.resolve().then(() => h(payload))),
    );
    for (const r of resultados) {
      if (r.status === 'rejected') {
        const err = r.reason instanceof Error ? r.reason : new Error(String(r.reason));
        this.notificarError(err, evento);
      }
    }
  }

  onError(handler: ErrorHandler): () => void {
    this.errorHandlers.add(handler);
    return () => {
      this.errorHandlers.delete(handler);
    };
  }

  private notificarError(err: Error, evento: EventName): void {
    for (const h of this.errorHandlers) {
      try {
        h(err, evento);
      } catch {
        // Un error en el listener de errores no puede tumbar al productor.
        // Se descarta deliberadamente: registrar aquí abriría un bucle.
      }
    }
  }
}

/**
 * Crea una nueva instancia del event bus tipado.
 *
 * Cada llamada produce una instancia completamente independiente; el estado
 * (handlers registrados) no se comparte entre instancias. Esto permite
 * aislamiento total entre suites de tests.
 *
 * @returns `EventBus` listo para `on`, `off`, `emit` y `onError`.
 *
 * @example
 * const bus = crearEventBus();
 * const unsub = bus.on(EVENTS.MODULE_READY, async ({ module }) => {
 *   console.log('módulo listo:', module);
 * });
 * await bus.emit(EVENTS.MODULE_READY, { module: 'core', version: '0.2.0' });
 * unsub(); // desuscribe el handler
 */
export function crearEventBus(): EventBus {
  return new EventBusImpl();
}
