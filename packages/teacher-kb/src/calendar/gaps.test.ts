/**
 * Tests de `calendar/gaps.ts` — detección de huecos (HU-42).
 *
 * Cubre criterios PRD § 5.4 y ADR-028.
 */

import { describe, expect, it } from 'vitest';
import { insertarBinding, upsertSesion } from '../store/calendar.js';
import type { Store } from '../store/db.js';
import { abrirStore } from '../store/db.js';
import { insertarTopic } from '../store/topics.js';
import { detectarHuecos } from './gaps.js';

function crearStore() {
  return abrirStore({ ruta: ':memory:', dimEmbeddings: 4 });
}

function tema(id: string, position: number) {
  return {
    id,
    title: id,
    status: 'validated' as const,
    position,
    createdAt: '2026-01-01T00:00:00Z',
    metadata: {},
  };
}

function ses(id: string, fecha: string) {
  upsertSesionFn(id, fecha);
}

// Helper aislado para no contaminar el closure.
let storeAct: Store | null = null;
function upsertSesionFn(id: string, fecha: string) {
  if (storeAct === null) throw new Error('storeAct no inicializado');
  upsertSesion(storeAct, {
    id,
    fecha,
    kind: 'teoria',
    tema_ids: [],
    metadata: { source_format: 'yaml' },
  });
}

describe('detectarHuecos (HU-42)', () => {
  it('devuelve cuatro listas vacías si todo cuadra', () => {
    const store = crearStore();
    try {
      storeAct = store;
      insertarTopic(store, tema('tema-01', 0));
      insertarTopic(store, tema('tema-02', 1));
      ses('sess-001', '2026-09-15');
      ses('sess-002', '2026-09-16');
      ses('sess-003', '2026-09-17');
      insertarBinding(store, { sessionId: 'sess-001', topicId: 'tema-01', position: 0 });
      insertarBinding(store, { sessionId: 'sess-002', topicId: 'tema-01', position: 0 });
      insertarBinding(store, { sessionId: 'sess-003', topicId: 'tema-02', position: 0 });
      const r = detectarHuecos(store);
      expect(r.sesionesSinTema).toEqual([]);
      expect(r.temasSinSesion).toEqual([]);
      expect(r.sobrecargas).toEqual([]);
      expect(r.infrasaturaciones).toEqual([]);
      expect(r.umbralesEfectivos.overload).toBe(3);
      expect(r.umbralesEfectivos.underload).toBe(0.5);
    } finally {
      store.cerrar();
      storeAct = null;
    }
  });

  it('detecta sesiones sin tema vinculado', () => {
    const store = crearStore();
    try {
      storeAct = store;
      insertarTopic(store, tema('tema-01', 0));
      ses('sess-001', '2026-09-15');
      ses('sess-002', '2026-09-16');
      insertarBinding(store, { sessionId: 'sess-001', topicId: 'tema-01', position: 0 });
      const r = detectarHuecos(store);
      expect(r.sesionesSinTema).toEqual(['sess-002']);
    } finally {
      store.cerrar();
      storeAct = null;
    }
  });

  it('detecta temas sin sesión', () => {
    const store = crearStore();
    try {
      storeAct = store;
      insertarTopic(store, tema('tema-01', 0));
      insertarTopic(store, tema('tema-02', 1));
      ses('sess-001', '2026-09-15');
      insertarBinding(store, { sessionId: 'sess-001', topicId: 'tema-01', position: 0 });
      const r = detectarHuecos(store);
      expect(r.temasSinSesion).toEqual(['tema-02']);
    } finally {
      store.cerrar();
      storeAct = null;
    }
  });

  it('detecta sobrecargas (> overload, condición estricta)', () => {
    const store = crearStore();
    try {
      storeAct = store;
      insertarTopic(store, tema('tema-01', 0));
      for (let i = 1; i <= 5; i++) {
        ses(`sess-${i}`, `2026-09-${10 + i}`);
        insertarBinding(store, { sessionId: `sess-${i}`, topicId: 'tema-01', position: 0 });
      }
      const r = detectarHuecos(store, { overload: 3, underload: 0.5 });
      expect(r.sobrecargas).toHaveLength(1);
      expect(r.sobrecargas[0]?.temaId).toBe('tema-01');
      expect(r.sobrecargas[0]?.sesiones).toBe(5);
      expect(r.sobrecargas[0]?.umbral).toBe(3);
      expect(r.sobrecargas[0]?.sugerencia).toMatch(/dividir|redistribuir/);
    } finally {
      store.cerrar();
      storeAct = null;
    }
  });

  it('overload estricto: 3 sesiones con overload=3 NO es sobrecarga', () => {
    const store = crearStore();
    try {
      storeAct = store;
      insertarTopic(store, tema('tema-01', 0));
      for (let i = 1; i <= 3; i++) {
        ses(`sess-${i}`, `2026-09-${10 + i}`);
        insertarBinding(store, { sessionId: `sess-${i}`, topicId: 'tema-01', position: 0 });
      }
      const r = detectarHuecos(store, { overload: 3, underload: 0.5 });
      expect(r.sobrecargas).toEqual([]);
    } finally {
      store.cerrar();
      storeAct = null;
    }
  });

  it('detecta infrasaturaciones (>0 y < underload)', () => {
    const store = crearStore();
    try {
      storeAct = store;
      insertarTopic(store, tema('tema-01', 0));
      ses('sess-001', '2026-09-15');
      insertarBinding(store, { sessionId: 'sess-001', topicId: 'tema-01', position: 0 });
      const r = detectarHuecos(store, { overload: 6, underload: 2 });
      expect(r.infrasaturaciones).toHaveLength(1);
      expect(r.infrasaturaciones[0]?.temaId).toBe('tema-01');
      expect(r.infrasaturaciones[0]?.sesiones).toBe(1);
      expect(r.infrasaturaciones[0]?.umbral).toBe(2);
    } finally {
      store.cerrar();
      storeAct = null;
    }
  });

  it('temas con 0 sesiones van a temasSinSesion, NO a infrasaturaciones', () => {
    const store = crearStore();
    try {
      storeAct = store;
      insertarTopic(store, tema('tema-01', 0));
      const r = detectarHuecos(store, { overload: 3, underload: 1 });
      expect(r.temasSinSesion).toEqual(['tema-01']);
      expect(r.infrasaturaciones).toEqual([]);
    } finally {
      store.cerrar();
      storeAct = null;
    }
  });

  it('caso documentado del PRD: 4 temas, 6 sesiones, t1=3 t2=2 t3=1 t4=0', () => {
    const store = crearStore();
    try {
      storeAct = store;
      insertarTopic(store, tema('t1', 0));
      insertarTopic(store, tema('t2', 1));
      insertarTopic(store, tema('t3', 2));
      insertarTopic(store, tema('t4', 3));
      for (let i = 1; i <= 6; i++) ses(`sess-${i}`, `2026-09-${10 + i}`);
      // t1=3
      insertarBinding(store, { sessionId: 'sess-1', topicId: 't1', position: 0 });
      insertarBinding(store, { sessionId: 'sess-2', topicId: 't1', position: 0 });
      insertarBinding(store, { sessionId: 'sess-3', topicId: 't1', position: 0 });
      // t2=2
      insertarBinding(store, { sessionId: 'sess-4', topicId: 't2', position: 0 });
      insertarBinding(store, { sessionId: 'sess-5', topicId: 't2', position: 0 });
      // t3=1
      insertarBinding(store, { sessionId: 'sess-6', topicId: 't3', position: 0 });
      // t4=0 → temasSinSesion
      const r = detectarHuecos(store);
      expect(r.sesionesSinTema).toEqual([]);
      expect(r.temasSinSesion).toEqual(['t4']);
      expect(r.sobrecargas).toEqual([]);
      expect(r.infrasaturaciones).toEqual([]);
    } finally {
      store.cerrar();
      storeAct = null;
    }
  });
});
