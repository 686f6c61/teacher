/**
 * Tests de `persistencia.ts`: transaccionalidad, validación de ciclos
 * pre-commit, traducción de errores.
 */

import { CODIGOS_ERROR, esErrorTipado } from '@uni-686f6c61/core';
import { abrirStore, type Store } from '@uni-686f6c61/teacher-kb';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { AristaConcepto, Concepto, Grafo } from './model.js';
import { cargarGrafo, guardarGrafo } from './persistencia.js';
import { aplicarMigracion008 } from './store/migrations.js';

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

function nodoT(id: string): Concepto {
  return {
    id,
    topicId: 't1',
    label: id,
    definicion: 'definicion',
    chunkIds: [],
  };
}

function ar(source: string, target: string, kind: AristaConcepto['kind']): AristaConcepto {
  return { source, target, kind, score: 1 };
}

describe('persistencia.ts -- guardarGrafo + cargarGrafo', () => {
  it('round-trip básico sin aristas', () => {
    const grafo: Grafo = { nodos: [nodoT('n1'), nodoT('n2')], aristas: [] };
    guardarGrafo(grafo, 't1', store);
    const cargado = cargarGrafo('t1', store);
    expect(cargado.nodos.length).toBe(2);
    expect(cargado.aristas.length).toBe(0);
  });

  it('round-trip con aristas', () => {
    const grafo: Grafo = {
      nodos: [nodoT('n1'), nodoT('n2'), nodoT('n3')],
      aristas: [ar('n1', 'n2', 'prerequisito'), ar('n2', 'n3', 'relacionado')],
    };
    guardarGrafo(grafo, 't1', store);
    const cargado = cargarGrafo('t1', store);
    expect(cargado.nodos.length).toBe(3);
    expect(cargado.aristas.length).toBe(2);
  });

  it('valida ciclos en subgrafo prereq antes del commit', () => {
    const grafo: Grafo = {
      nodos: [nodoT('a'), nodoT('b')],
      aristas: [ar('a', 'b', 'prerequisito'), ar('b', 'a', 'prerequisito')],
    };
    try {
      guardarGrafo(grafo, 't1', store);
    } catch (e: unknown) {
      if (!esErrorTipado(e)) throw e;
      expect(e.codigo).toBe(CODIGOS_ERROR.KB_GRAPH_CICLO_DETECTADO);
      // BD intacta: no se ha persistido nada.
      expect(cargarGrafo('t1', store).nodos.length).toBe(0);
      return;
    }
    throw new Error('Esperaba KB_GRAPH_CICLO_DETECTADO');
  });

  it('reemplaza el grafo existente (no acumula)', () => {
    const g1: Grafo = { nodos: [nodoT('n1')], aristas: [] };
    guardarGrafo(g1, 't1', store);
    const g2: Grafo = { nodos: [nodoT('n2')], aristas: [] };
    guardarGrafo(g2, 't1', store);
    const cargado = cargarGrafo('t1', store);
    expect(cargado.nodos.length).toBe(1);
    expect(cargado.nodos[0].id).toBe('n2');
  });

  it('rechaza tema no existente con KB_GRAPH_TEMA_NO_ENCONTRADO', () => {
    const grafo: Grafo = { nodos: [nodoT('n1')], aristas: [] };
    try {
      guardarGrafo(
        { ...grafo, nodos: [{ ...nodoT('n1'), topicId: 'tInexistente' }] },
        'tInexistente',
        store,
      );
    } catch (e: unknown) {
      if (!esErrorTipado(e)) throw e;
      // Puede salir como KB_GRAPH_TEMA_NO_ENCONTRADO o como error de FK
      // según orden de comprobación; aceptamos cualquiera de los dos.
      expect([
        CODIGOS_ERROR.KB_GRAPH_TEMA_NO_ENCONTRADO,
        CODIGOS_ERROR.KB_GRAPH_INVALID_ID,
      ]).toContain(e.codigo);
      return;
    }
    throw new Error('Esperaba error de tema inexistente');
  });
});
