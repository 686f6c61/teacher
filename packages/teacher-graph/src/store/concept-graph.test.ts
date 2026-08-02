/**
 * Tests de `store/concept-graph.ts`: CRUD con prepared statements
 * exclusivos (TM-GRAPH-02).
 */

import { CODIGOS_ERROR, esErrorTipado } from '@uni-686f6c61/core';
import { abrirStore, type Store } from '@uni-686f6c61/teacher-kb';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { AristaConcepto, Concepto } from '../model.js';
import {
  borrarGrafoTema,
  cargarAristasTema,
  cargarNodosTema,
  existeGrafoTema,
  insertarAristas,
  insertarNodos,
} from './concept-graph.js';
import { aplicarMigracion008 } from './migrations.js';

let store: Store;

function insertarTopic(s: Store, id: string): void {
  s.conexion()
    .prepare(
      "INSERT INTO topics (id, title, status, position, created_at, metadata_json) VALUES (?, ?, 'validated', 0, '2026-05-12T00:00:00Z', '{}')",
    )
    .run(id, `Tema ${id}`);
}

beforeEach(() => {
  store = abrirStore({ ruta: ':memory:', dimEmbeddings: 384 });
  aplicarMigracion008(store);
  insertarTopic(store, 't1');
});

afterEach(() => {
  store.cerrar();
});

function nodo(id: string, opciones: Partial<Concepto> = {}): Concepto {
  return {
    id,
    topicId: 't1',
    label: `Label ${id}`,
    definicion: 'def basica',
    chunkIds: [],
    ...opciones,
  };
}

function ar(
  id: string,
  source: string,
  target: string,
  kind: AristaConcepto['kind'] = 'prerequisito',
): AristaConcepto & { id: string } {
  return { source, target, kind, score: 1, id } as AristaConcepto & { id: string };
}

describe('concept-graph.ts -- CRUD básico', () => {
  it('migración 008 idempotente: aplicar dos veces no rompe', () => {
    expect(aplicarMigracion008(store)).toBe(false); // ya estaba al día
  });

  it('insertarNodos + cargarNodosTema round-trip', () => {
    const nodos = [nodo('n1'), nodo('n2')];
    insertarNodos(store, nodos);
    const cargados = cargarNodosTema(store, 't1');
    expect(cargados.length).toBe(2);
    const ids = cargados.map((n) => n.id).sort();
    expect(ids).toEqual(['n1', 'n2']);
  });

  it('insertarAristas + cargarAristasTema round-trip', () => {
    insertarNodos(store, [nodo('n1'), nodo('n2')]);
    insertarAristas(store, [ar('e1', 'n1', 'n2')]);
    const aristas = cargarAristasTema(store, 't1');
    expect(aristas.length).toBe(1);
    expect(aristas[0].source).toBe('n1');
    expect(aristas[0].target).toBe('n2');
    expect(aristas[0].kind).toBe('prerequisito');
  });

  it('existeGrafoTema devuelve true tras insertar', () => {
    expect(existeGrafoTema(store, 't1')).toBe(false);
    insertarNodos(store, [nodo('n1')]);
    expect(existeGrafoTema(store, 't1')).toBe(true);
  });

  it('borrarGrafoTema elimina nodos y aristas (cascade)', () => {
    insertarNodos(store, [nodo('n1'), nodo('n2')]);
    insertarAristas(store, [ar('e1', 'n1', 'n2')]);
    const borradas = borrarGrafoTema(store, 't1');
    expect(borradas).toBeGreaterThanOrEqual(1);
    expect(existeGrafoTema(store, 't1')).toBe(false);
    expect(cargarAristasTema(store, 't1')).toEqual([]);
  });
});

describe('concept-graph.ts -- defensa SQLi (TM-GRAPH-02)', () => {
  it('insertarNodos rechaza topicId con comilla simple antes de tocar BD', () => {
    try {
      insertarNodos(store, [nodo('n1', { topicId: "x'; DROP TABLE topics; --" })]);
    } catch (e: unknown) {
      if (!esErrorTipado(e)) throw e;
      expect(e.codigo).toBe(CODIGOS_ERROR.KB_GRAPH_INVALID_ID);
      return;
    }
    throw new Error('Esperaba KB_GRAPH_INVALID_ID');
  });

  it('cargarNodosTema rechaza topicId con caracteres SQL peligrosos', () => {
    try {
      cargarNodosTema(store, "1'; DROP --");
    } catch (e: unknown) {
      if (!esErrorTipado(e)) throw e;
      expect(e.codigo).toBe(CODIGOS_ERROR.KB_GRAPH_INVALID_ID);
      return;
    }
    throw new Error('Esperaba KB_GRAPH_INVALID_ID');
  });
});

describe('concept-graph.ts -- defensa CHECK SQL (TM-GRAPH-02, TM-GRAPH-04)', () => {
  it('insertarAristas con kind fuera del enum: rechazo TS o SQL CHECK', () => {
    insertarNodos(store, [nodo('n1'), nodo('n2')]);
    expect(() => {
      // Forzamos un kind ilegal saltándonos la validación TS.
      insertarAristas(store, [
        {
          id: 'e1',
          source: 'n1',
          target: 'n2',
          kind: 'malicious',
          score: 1,
        } as unknown as AristaConcepto & { id: string },
      ]);
    }).toThrow();
  });

  it('insertarAristas con score fuera de [0,1] es rechazado', () => {
    insertarNodos(store, [nodo('n1'), nodo('n2')]);
    expect(() => {
      insertarAristas(store, [
        {
          id: 'e1',
          source: 'n1',
          target: 'n2',
          kind: 'prerequisito',
          score: 1.5,
        } as AristaConcepto & { id: string },
      ]);
    }).toThrow();
  });

  it('chunkIds > MAX_CHUNKIDS produce warning truncado', () => {
    const muchosChunks = Array.from({ length: 300 }, (_, i) => `c${i}`);
    insertarNodos(store, [nodo('n1', { chunkIds: muchosChunks })]);
    const cargados = cargarNodosTema(store, 't1');
    expect(cargados[0].chunkIds.length).toBeLessThanOrEqual(256);
  });

  it('definicion > 4 KiB se trunca silenciosamente con warning', () => {
    // 5000 bytes ASCII -> excede 4096 bytes UTF-8.
    const definicion = 'a'.repeat(5000);
    insertarNodos(store, [nodo('n1', { definicion })]);
    const cargados = cargarNodosTema(store, 't1');
    // El almacenamiento garantiza <= 4096 bytes.
    expect(Buffer.byteLength(cargados[0].definicion, 'utf8')).toBeLessThanOrEqual(4096);
  });
});
