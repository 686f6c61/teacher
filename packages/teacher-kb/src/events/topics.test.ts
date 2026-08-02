/**
 * Tests del mapa de eventos extendido para fase 2.
 *
 * HU-46 (entrega del slice): `teacher-kb` amplía el bus tipado de
 * `EventMapFase1` con eventos propios de la pipeline de KB.
 */

import { crearEventBus, type EventBus } from '@uni-686f6c61/core';
import { describe, expect, it, vi } from 'vitest';
import {
  EVENTS_FASE2,
  type EventBusFase2,
  type EventMapFase2,
  type EventNameFase2,
} from './topics.js';

describe('EventMapFase2', () => {
  it('extiende EventMapFase1 con CHUNK_INDEXED y mantiene compatibilidad', async () => {
    const bus = crearEventBus() as EventBus & EventBusFase2;
    const handler = vi.fn<(p: EventMapFase2['CHUNK_INDEXED']) => void>();
    bus.on('CHUNK_INDEXED', handler);
    await bus.emit('CHUNK_INDEXED', {
      fingerprint: 'a'.repeat(64),
      chunkId: 'c'.repeat(64),
      familia: 'text',
      modelo: 'paraphrase-multilingual-MiniLM-L12-v2',
      dim: 384,
    });
    expect(handler).toHaveBeenCalledTimes(1);
    expect(handler.mock.calls[0]?.[0]?.dim).toBe(384);
  });

  it('declara los 7 eventos nuevos de la fase 2 en EVENTS_FASE2 (incluye URL_FETCH_BLOCKED de HU-34)', () => {
    const claves: ReadonlyArray<EventNameFase2> = [
      'CHUNK_INDEXED',
      'REINDEX_REQUESTED',
      'TAXONOMY_PROPOSED',
      'TAXONOMY_VALIDATED',
      'CALENDAR_BOUND',
      'GAPS_DETECTED',
      'URL_FETCH_BLOCKED',
    ];
    for (const k of claves) {
      expect(EVENTS_FASE2[k]).toBe(k);
    }
  });

  it('URL_FETCH_BLOCKED lleva urlHostname + motivo categórico sin URL completa (HU-34, TM3-10)', async () => {
    const bus = crearEventBus() as EventBus & EventBusFase2;
    const handler = vi.fn<(p: EventMapFase2['URL_FETCH_BLOCKED']) => void>();
    bus.on('URL_FETCH_BLOCKED', handler);
    await bus.emit('URL_FETCH_BLOCKED', {
      urlHostname: 'atacante.example.com',
      motivo: 'ssrf',
      asignaturaId: 'algebra-1',
    });
    expect(handler).toHaveBeenCalledTimes(1);
    expect(handler.mock.calls[0]?.[0]?.motivo).toBe('ssrf');
  });

  it('permite usar el mismo bus para eventos de fase 1 y fase 2', async () => {
    const bus = crearEventBus() as EventBus & EventBusFase2;
    const h1 = vi.fn();
    const h2 = vi.fn();
    bus.on('MODULE_READY', h1);
    bus.on('TAXONOMY_PROPOSED', h2);
    await bus.emit('MODULE_READY', { module: 'teacher-kb', version: '0.0.0' });
    await bus.emit('TAXONOMY_PROPOSED', { asignaturaId: 'mate-1', nClusters: 7 });
    expect(h1).toHaveBeenCalledTimes(1);
    expect(h2).toHaveBeenCalledTimes(1);
    expect(h2.mock.calls[0]?.[0]?.nClusters).toBe(7);
  });
});
