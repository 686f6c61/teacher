/**
 * Tests del repositorio `store/calendar.ts`. Cubre upsert idempotente,
 * cascade ON DELETE de bindings, listados básicos.
 */

import { describe, expect, it } from 'vitest';
import {
  borrarBindingsDeSesiones,
  insertarBinding,
  listarBindings,
  listarSesiones,
  upsertSesion,
} from './calendar.js';
import { abrirStore } from './db.js';
import { insertarTopic } from './topics.js';

function crearStore() {
  return abrirStore({ ruta: ':memory:', dimEmbeddings: 4 });
}

function tema(id: string) {
  return {
    id,
    title: id,
    status: 'validated' as const,
    position: 0,
    createdAt: '2026-01-01T00:00:00Z',
    metadata: {},
  };
}

describe('store/calendar (HU-41)', () => {
  it('upsertSesion inserta una sesión nueva', () => {
    const store = crearStore();
    try {
      const r = upsertSesion(store, {
        id: 'sess-001',
        fecha: '2026-09-15',
        kind: 'teoria',
        tema_ids: ['tema-01'],
        summary: 'Clase 1',
        metadata: { source_format: 'yaml' },
      });
      expect(r.insertada).toBe(true);
      const filas = listarSesiones(store);
      expect(filas).toHaveLength(1);
      expect(filas[0]?.id).toBe('sess-001');
    } finally {
      store.cerrar();
    }
  });

  it('upsertSesion sobre el mismo id actualiza sin duplicar (idempotente)', () => {
    const store = crearStore();
    try {
      upsertSesion(store, {
        id: 'sess-001',
        fecha: '2026-09-15',
        kind: 'teoria',
        tema_ids: [],
        metadata: { source_format: 'yaml' },
      });
      const r = upsertSesion(store, {
        id: 'sess-001',
        fecha: '2026-09-15',
        kind: 'laboratorio',
        tema_ids: [],
        summary: 'actualizado',
        metadata: { source_format: 'yaml' },
      });
      expect(r.insertada).toBe(false);
      const filas = listarSesiones(store);
      expect(filas).toHaveLength(1);
      expect(filas[0]?.kind).toBe('laboratorio');
      expect(filas[0]?.summary).toBe('actualizado');
    } finally {
      store.cerrar();
    }
  });

  it('insertarBinding requiere FK en topics y calendar_sessions', () => {
    const store = crearStore();
    try {
      // Sesión sí, tema no: la FK debe fallar.
      upsertSesion(store, {
        id: 'sess-001',
        fecha: '2026-09-15',
        kind: 'teoria',
        tema_ids: [],
        metadata: { source_format: 'yaml' },
      });
      expect(() =>
        insertarBinding(store, { sessionId: 'sess-001', topicId: 'tema-fantasma', position: 0 }),
      ).toThrow();
    } finally {
      store.cerrar();
    }
  });

  it('insertarBinding inserta y listarBindings respeta orden por position', () => {
    const store = crearStore();
    try {
      insertarTopic(store, tema('tema-01'));
      insertarTopic(store, tema('tema-02'));
      upsertSesion(store, {
        id: 'sess-001',
        fecha: '2026-09-15',
        kind: 'teoria',
        tema_ids: [],
        metadata: { source_format: 'yaml' },
      });
      insertarBinding(store, { sessionId: 'sess-001', topicId: 'tema-02', position: 1 });
      insertarBinding(store, { sessionId: 'sess-001', topicId: 'tema-01', position: 0 });
      const bindings = listarBindings(store);
      expect(bindings).toHaveLength(2);
      expect(bindings[0]?.topicId).toBe('tema-01');
      expect(bindings[1]?.topicId).toBe('tema-02');
    } finally {
      store.cerrar();
    }
  });

  it('borrarBindingsDeSesiones elimina solo los bindings de las sesiones pedidas', () => {
    const store = crearStore();
    try {
      insertarTopic(store, tema('tema-01'));
      upsertSesion(store, {
        id: 'sess-001',
        fecha: '2026-09-15',
        kind: 'teoria',
        tema_ids: [],
        metadata: { source_format: 'yaml' },
      });
      upsertSesion(store, {
        id: 'sess-002',
        fecha: '2026-09-16',
        kind: 'teoria',
        tema_ids: [],
        metadata: { source_format: 'yaml' },
      });
      insertarBinding(store, { sessionId: 'sess-001', topicId: 'tema-01', position: 0 });
      insertarBinding(store, { sessionId: 'sess-002', topicId: 'tema-01', position: 0 });
      borrarBindingsDeSesiones(store, ['sess-001']);
      const bindings = listarBindings(store);
      expect(bindings).toHaveLength(1);
      expect(bindings[0]?.sessionId).toBe('sess-002');
    } finally {
      store.cerrar();
    }
  });

  it('ON DELETE CASCADE: borrar una sesión limpia sus bindings', () => {
    const store = crearStore();
    try {
      insertarTopic(store, tema('tema-01'));
      upsertSesion(store, {
        id: 'sess-001',
        fecha: '2026-09-15',
        kind: 'teoria',
        tema_ids: [],
        metadata: { source_format: 'yaml' },
      });
      insertarBinding(store, { sessionId: 'sess-001', topicId: 'tema-01', position: 0 });
      store.conexion().prepare('DELETE FROM calendar_sessions WHERE id=?').run('sess-001');
      expect(listarBindings(store)).toHaveLength(0);
    } finally {
      store.cerrar();
    }
  });

  it('upsertSesion serializa metadata como JSON válido', () => {
    const store = crearStore();
    try {
      upsertSesion(store, {
        id: 'sess-001',
        fecha: '2026-09-15',
        kind: 'teoria',
        tema_ids: ['tema-01'],
        metadata: { source_format: 'ical', tzid: 'Europe/Andorra', source_uid: 'abc@google' },
      });
      const fila = store
        .conexion()
        .prepare('SELECT metadata_json FROM calendar_sessions WHERE id=?')
        .get('sess-001') as { metadata_json: string };
      const obj = JSON.parse(fila.metadata_json) as Record<string, unknown>;
      expect(obj['tzid']).toBe('Europe/Andorra');
      expect(obj['source_uid']).toBe('abc@google');
    } finally {
      store.cerrar();
    }
  });
});
