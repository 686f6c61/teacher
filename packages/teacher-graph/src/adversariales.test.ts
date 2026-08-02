/**
 * Tests adversariales obligatorios (threat model graph §6).
 *
 * Cubre los 13 vectores bloqueantes:
 *
 *   1. Label con <script>alert(1)</script>          (TM-GRAPH-01)
 *   2. Label con "><img onerror=...>               (TM-GRAPH-01)
 *   3. Label con ] y [                              (TM-GRAPH-01)
 *   4. Label con salto de línea físico              (TM-GRAPH-01)
 *   5. Label de 200 chars → truncado a 80           (TM-GRAPH-01)
 *   6. topic_id con SQLi → KB_GRAPH_INVALID_ID      (TM-GRAPH-02)
 *   7. kind fuera del enum                          (TM-GRAPH-02)
 *   8. score = 1.5                                  (TM-GRAPH-02)
 *   9. Grafo con 1001 nodos → KB_GRAPH_LIMIT_EXCEEDED  (TM-GRAPH-03)
 *  10. Grafo con 10001 aristas                      (TM-GRAPH-03)
 *  11. Cadena prereq profundidad 300 → KB_GRAPH_DEPTH_EXCEEDED  (TM-GRAPH-03)
 *  12. definicion de 10 KiB → truncada              (TM-GRAPH-04)
 *  13. chunkIds con 300 entradas → truncado a 256   (TM-GRAPH-04)
 *
 * Cierre del threat model. Cualquier fallo aquí bloquea release 0.1.0.
 */

import { CODIGOS_ERROR, esErrorTipado } from '@uni-686f6c61/core';
import { abrirStore, type Store } from '@uni-686f6c61/teacher-kb';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { detectarCiclos } from './ciclos.js';
import { escapeMermaidLabel, renderTema } from './mermaid.js';
import type { AristaConcepto, Concepto, Grafo } from './model.js';
import { LIMITES, validarArista, validarGrafo } from './model.js';
import { guardarGrafo } from './persistencia.js';
import { cargarNodosTema, insertarAristas, insertarNodos } from './store/concept-graph.js';
import { aplicarMigracion008 } from './store/migrations.js';

let store: Store;

beforeEach(() => {
  store = abrirStore({ ruta: ':memory:', dimEmbeddings: 384 });
  aplicarMigracion008(store);
  store
    .conexion()
    .prepare(
      "INSERT INTO topics (id, title, status, position, created_at, metadata_json) VALUES ('t1', 'Tema 1', 'validated', 0, '2026-05-12T00:00:00Z', '{}')",
    )
    .run();
});

afterEach(() => {
  store.cerrar();
});

function nodoT(id: string, opciones: Partial<Concepto> = {}): Concepto {
  return {
    id,
    topicId: 't1',
    label: id,
    definicion: 'def',
    chunkIds: [],
    ...opciones,
  };
}

// ---------------------------------------------------------------------------
// TM-GRAPH-01: XSS via Mermaid label
// ---------------------------------------------------------------------------

describe('ADV-01 a 05 -- TM-GRAPH-01 (XSS Mermaid)', () => {
  it('01: label <script>alert(1)</script> escapado sin literales <', () => {
    const salida = escapeMermaidLabel('<script>alert(1)</script>');
    expect(salida).not.toContain('<');
    expect(salida).not.toContain('>');
    expect(salida).toContain('&lt;script');
  });

  it('02: label "><img onerror=...> escapado sin caracteres peligrosos', () => {
    const salida = escapeMermaidLabel('"><img onerror=alert(1)>');
    expect(salida).not.toMatch(/[<>"]/);
  });

  it('03: label con [ y ] sustituidos por entidades numéricas', () => {
    const salida = escapeMermaidLabel('[texto]');
    expect(salida).not.toContain('[');
    expect(salida).not.toContain(']');
    expect(salida).toContain('&#91;');
    expect(salida).toContain('&#93;');
  });

  it('04: label con salto de línea físico se sustituye por <br/>', () => {
    const salida = escapeMermaidLabel('linea1\nlinea2');
    expect(salida).not.toContain('\n');
    expect(salida).toContain('<br/>');
  });

  it('05: label de 200 chars se trunca a 80 + elipsis', () => {
    const salida = escapeMermaidLabel('a'.repeat(200));
    expect(salida.length).toBeLessThanOrEqual(80);
    expect(salida.endsWith('...')).toBe(true);
  });

  it('06: salida Mermaid no contiene <script literal aunque label sea hostil', () => {
    const grafo: Grafo = {
      nodos: [{ ...nodoT('n1'), label: '<script>x</script>' }],
      aristas: [],
    };
    const out = renderTema(grafo);
    expect(out).not.toContain('<script');
    expect(out).toContain('&lt;script');
  });
});

// ---------------------------------------------------------------------------
// TM-GRAPH-02: SQLi y enum/score
// ---------------------------------------------------------------------------

describe('ADV-06 a 08 -- TM-GRAPH-02 (SQLi + CHECK SQL)', () => {
  it('06: topic_id con SQLi se rechaza con KB_GRAPH_INVALID_ID', () => {
    try {
      insertarNodos(store, [nodoT('n1', { topicId: "x'; DROP TABLE concept_graph_edges;--" })]);
    } catch (e: unknown) {
      if (!esErrorTipado(e)) throw e;
      expect(e.codigo).toBe(CODIGOS_ERROR.KB_GRAPH_INVALID_ID);
      return;
    }
    throw new Error('Esperaba KB_GRAPH_INVALID_ID');
  });

  it('07: kind fuera del enum es rechazado por CHECK SQL', () => {
    insertarNodos(store, [nodoT('n1'), nodoT('n2')]);
    expect(() => {
      insertarAristas(store, [
        {
          id: 'e1',
          source: 'n1',
          target: 'n2',
          kind: 'malicioso',
          score: 1,
        } as unknown as AristaConcepto & { id: string },
      ]);
    }).toThrow();
  });

  it('08: score = 1.5 es rechazado por validación TS (KB_GRAPH_SCORE_INVALIDO)', () => {
    try {
      validarArista({ source: 'n1', target: 'n2', kind: 'prerequisito', score: 1.5 });
    } catch (e: unknown) {
      if (!esErrorTipado(e)) throw e;
      expect(e.codigo).toBe(CODIGOS_ERROR.KB_GRAPH_SCORE_INVALIDO);
      return;
    }
    throw new Error('Esperaba KB_GRAPH_SCORE_INVALIDO');
  });
});

// ---------------------------------------------------------------------------
// TM-GRAPH-03: DoS algorítmico
// ---------------------------------------------------------------------------

describe('ADV-09 a 11 -- TM-GRAPH-03 (DoS algorítmico)', () => {
  it('09: grafo con 1001 nodos lanza KB_GRAPH_LIMIT_EXCEEDED', () => {
    const muchosNodos: Concepto[] = Array.from({ length: LIMITES.MAX_NODOS + 1 }, (_, i) =>
      nodoT(`n${i}`),
    );
    try {
      validarGrafo({ nodos: muchosNodos, aristas: [] });
    } catch (e: unknown) {
      if (!esErrorTipado(e)) throw e;
      expect(e.codigo).toBe(CODIGOS_ERROR.KB_GRAPH_LIMIT_EXCEEDED);
      return;
    }
    throw new Error('Esperaba KB_GRAPH_LIMIT_EXCEEDED');
  });

  it('10: grafo con 10001 aristas lanza KB_GRAPH_LIMIT_EXCEEDED', () => {
    const aristas: AristaConcepto[] = Array.from({ length: LIMITES.MAX_ARISTAS + 1 }, () => ({
      source: 'n1',
      target: 'n2',
      kind: 'relacionado',
      score: 0.5,
    }));
    try {
      validarGrafo({ nodos: [nodoT('n1'), nodoT('n2')], aristas });
    } catch (e: unknown) {
      if (!esErrorTipado(e)) throw e;
      expect(e.codigo).toBe(CODIGOS_ERROR.KB_GRAPH_LIMIT_EXCEEDED);
      return;
    }
    throw new Error('Esperaba KB_GRAPH_LIMIT_EXCEEDED');
  });

  it('11: cadena prereq de profundidad 300 lanza KB_GRAPH_DEPTH_EXCEEDED', () => {
    const longitud = LIMITES.MAX_PROFUNDIDAD_DFS + 50;
    const ids = Array.from({ length: longitud }, (_, i) => `n${i}`);
    const aristas: AristaConcepto[] = ids.slice(0, -1).map((id, i) => ({
      source: id,
      target: ids[i + 1],
      kind: 'prerequisito',
      score: 1,
    }));
    const grafo: Grafo = { nodos: ids.map((id) => nodoT(id)), aristas };
    try {
      detectarCiclos(grafo);
    } catch (e: unknown) {
      if (!esErrorTipado(e)) throw e;
      expect(e.codigo).toBe(CODIGOS_ERROR.KB_GRAPH_DEPTH_EXCEEDED);
      return;
    }
    throw new Error('Esperaba KB_GRAPH_DEPTH_EXCEEDED');
  });
});

// ---------------------------------------------------------------------------
// TM-GRAPH-04: DoS storage
// ---------------------------------------------------------------------------

describe('ADV-12 y 13 -- TM-GRAPH-04 (DoS storage)', () => {
  it('12: definicion de 10 KiB se trunca al persistir', () => {
    const definicion = 'a'.repeat(10240); // 10 KiB ASCII = 10240 bytes
    insertarNodos(store, [nodoT('n1', { definicion })]);
    const cargados = cargarNodosTema(store, 't1');
    expect(Buffer.byteLength(cargados[0].definicion, 'utf8')).toBeLessThanOrEqual(
      LIMITES.MAX_DEFINICION_BYTES,
    );
  });

  it('13: chunkIds con 300 entradas se trunca a 256', () => {
    const muchosChunks = Array.from({ length: 300 }, (_, i) => `c${i}`);
    insertarNodos(store, [nodoT('n1', { chunkIds: muchosChunks })]);
    const cargados = cargarNodosTema(store, 't1');
    expect(cargados[0].chunkIds.length).toBeLessThanOrEqual(LIMITES.MAX_CHUNKIDS);
  });
});

// ---------------------------------------------------------------------------
// Ciclo detectado + render SVG stub (cierre de exigencias)
// ---------------------------------------------------------------------------

describe('ADV-extras -- ciclos y stub SVG', () => {
  it('guardarGrafo con ciclo prereq lanza KB_GRAPH_CICLO_DETECTADO y no persiste', () => {
    const grafo: Grafo = {
      nodos: [nodoT('a'), nodoT('b')],
      aristas: [
        { source: 'a', target: 'b', kind: 'prerequisito', score: 1 },
        { source: 'b', target: 'a', kind: 'prerequisito', score: 1 },
      ],
    };
    try {
      guardarGrafo(grafo, 't1', store);
    } catch (e: unknown) {
      if (!esErrorTipado(e)) throw e;
      expect(e.codigo).toBe(CODIGOS_ERROR.KB_GRAPH_CICLO_DETECTADO);
      // No se ha persistido nada.
      expect(cargarNodosTema(store, 't1').length).toBe(0);
      return;
    }
    throw new Error('Esperaba KB_GRAPH_CICLO_DETECTADO');
  });

  it('ids con SQL especiales se rechazan por regex (no llegan a la query)', () => {
    const ids = ["x'; SELECT 1; --", '../etc/passwd', 'x\x00y', 'x\ny', 'x\\y'];
    for (const idHostil of ids) {
      try {
        insertarNodos(store, [nodoT('n1', { topicId: idHostil })]);
        throw new Error(`No rechazó id hostil: ${idHostil}`);
      } catch (e: unknown) {
        if (!esErrorTipado(e)) throw e;
        expect(e.codigo).toBe(CODIGOS_ERROR.KB_GRAPH_INVALID_ID);
      }
    }
  });
});
