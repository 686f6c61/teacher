/**
 * @bench @uni-686f6c61/core
 *
 * Benchmarks del event bus tipado.
 *
 * Escenarios:
 * 1. emit_sin_listeners        — emit en bus vacío (fast path).
 * 2. emit_un_listener          — un handler síncrono.
 * 3. emit_un_listener_async    — un handler que devuelve Promise.
 * 4. emit_10_listeners         — diez handlers en paralelo (Promise.allSettled).
 * 5. on_off_ciclo              — registro + des-registro de listener.
 * 6. snapshot_defensivo        — emit durante el cual un handler agrega otro on()
 *    (el bus debe ignorarlo en esta tanda — snapshot en Array.from).
 *
 * Referencia: el overhead del bus no debe superar 0.1 ms por emit con
 * carga razonable (<10 listeners por evento).
 */

import { bench, describe } from 'vitest';
import { crearEventBus } from '../src/events/bus.js';

const PAYLOAD_MODULE_READY = { module: 'core', version: '1.0.0' } as const;
const PAYLOAD_INGEST = {
  fingerprint: 'abc123',
  chunks: 42,
  asignaturaId: 'MAT-101',
} as const;

describe('EventBus — emit', () => {
  bench('emit sin listeners (fast path)', async () => {
    const bus = crearEventBus();
    await bus.emit('MODULE_READY', PAYLOAD_MODULE_READY);
  });

  bench('emit con 1 listener sincrono', async () => {
    const bus = crearEventBus();
    bus.on('MODULE_READY', () => {});
    await bus.emit('MODULE_READY', PAYLOAD_MODULE_READY);
  });

  bench('emit con 1 listener async', async () => {
    const bus = crearEventBus();
    bus.on('MODULE_READY', async () => {});
    await bus.emit('MODULE_READY', PAYLOAD_MODULE_READY);
  });

  bench('emit con 5 listeners sincronos', async () => {
    const bus = crearEventBus();
    for (let i = 0; i < 5; i++) {
      bus.on('INGEST_COMPLETED', () => {});
    }
    await bus.emit('INGEST_COMPLETED', PAYLOAD_INGEST);
  });

  bench('emit con 10 listeners sincronos (Promise.allSettled)', async () => {
    const bus = crearEventBus();
    for (let i = 0; i < 10; i++) {
      bus.on('INGEST_COMPLETED', () => {});
    }
    await bus.emit('INGEST_COMPLETED', PAYLOAD_INGEST);
  });

  bench('emit con 10 listeners async', async () => {
    const bus = crearEventBus();
    for (let i = 0; i < 10; i++) {
      bus.on('INGEST_COMPLETED', async () => {});
    }
    await bus.emit('INGEST_COMPLETED', PAYLOAD_INGEST);
  });
});

describe('EventBus — registro y desregistro', () => {
  bench('on() + off() ciclo completo', () => {
    const bus = crearEventBus();
    const handler = () => {};
    bus.on('MODULE_READY', handler);
    bus.off('MODULE_READY', handler);
  });

  bench('on() y desregistro via unsubscribe devuelto', () => {
    const bus = crearEventBus();
    const unsub = bus.on('MODULE_READY', () => {});
    unsub();
  });

  bench('registrar 10 handlers distintos', () => {
    const bus = crearEventBus();
    for (let i = 0; i < 10; i++) {
      bus.on('INGEST_COMPLETED', () => {});
    }
  });
});

describe('EventBus — aislamiento de fallos', () => {
  bench('emit con handler que lanza + onError registrado', async () => {
    const bus = crearEventBus();
    bus.on('MODULE_READY', () => {
      throw new Error('fallo simulado');
    });
    bus.onError(() => {});
    await bus.emit('MODULE_READY', PAYLOAD_MODULE_READY);
  });
});

describe('EventBus — snapshot defensivo bajo mutacion concurrente', () => {
  bench('handler que registra otro on() durante emit (snapshot lo aísla)', async () => {
    const bus = crearEventBus();
    bus.on('MODULE_READY', () => {
      // Este handler intenta añadir otro durante el emit en curso.
      // El snapshot Array.from garantiza que no se ejecuta en esta tanda.
      bus.on('MODULE_READY', () => {});
    });
    await bus.emit('MODULE_READY', PAYLOAD_MODULE_READY);
  });
});
