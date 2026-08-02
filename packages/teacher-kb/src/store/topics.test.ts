/**
 * Tests de `store/topics.ts` — utilidades mínimas necesarias para HU-41
 * (verificación de existencia de tema_ids antes de aplicar binding).
 */

import { describe, expect, it } from 'vitest';
import { abrirStore } from './db.js';
import { existenTopics, insertarTopic, listarTopicsIds } from './topics.js';

function crearStoreEnMemoria() {
  return abrirStore({ ruta: ':memory:', dimEmbeddings: 4 });
}

describe('store/topics', () => {
  it('insertarTopic persiste una fila válida en topics', () => {
    const store = crearStoreEnMemoria();
    try {
      insertarTopic(store, {
        id: 'tema-01',
        title: 'Introducción',
        description: 'Tema introductorio',
        status: 'validated',
        position: 0,
        createdAt: '2026-01-01T00:00:00Z',
        metadata: {},
      });
      const fila = store
        .conexion()
        .prepare('SELECT id, title, status FROM topics WHERE id=?')
        .get('tema-01') as { id: string; title: string; status: string };
      expect(fila.id).toBe('tema-01');
      expect(fila.title).toBe('Introducción');
      expect(fila.status).toBe('validated');
    } finally {
      store.cerrar();
    }
  });

  it('existenTopics devuelve los ids inexistentes', () => {
    const store = crearStoreEnMemoria();
    try {
      insertarTopic(store, {
        id: 'tema-01',
        title: 'Intro',
        status: 'validated',
        position: 0,
        createdAt: '2026-01-01T00:00:00Z',
        metadata: {},
      });
      const faltantes = existenTopics(store, ['tema-01', 'tema-fantasma', 'otro-fantasma']);
      expect(faltantes).toEqual(['tema-fantasma', 'otro-fantasma']);
    } finally {
      store.cerrar();
    }
  });

  it('existenTopics con lista vacía devuelve []', () => {
    const store = crearStoreEnMemoria();
    try {
      expect(existenTopics(store, [])).toEqual([]);
    } finally {
      store.cerrar();
    }
  });

  it('listarTopicsIds enumera todos los topics existentes', () => {
    const store = crearStoreEnMemoria();
    try {
      insertarTopic(store, {
        id: 'tema-01',
        title: 'A',
        status: 'validated',
        position: 0,
        createdAt: '2026-01-01T00:00:00Z',
        metadata: {},
      });
      insertarTopic(store, {
        id: 'tema-02',
        title: 'B',
        status: 'validated',
        position: 1,
        createdAt: '2026-01-01T00:00:00Z',
        metadata: {},
      });
      const ids = listarTopicsIds(store);
      expect(ids).toEqual(['tema-01', 'tema-02']);
    } finally {
      store.cerrar();
    }
  });
});
