/**
 * Tests del modelo de dominio (`model.ts`).
 *
 * Cubren:
 *   - Tipos públicos (compilación implícita: si los imports cuajan, los
 *     tipos están exportados).
 *   - Validadores de invariantes: `validarArista`, `validarConcepto`,
 *     `validarGrafo`.
 *   - Constantes de cota (8 exigencias del threat model).
 */

import { CODIGOS_ERROR, esErrorTipado } from '@uni-686f6c61/core';
import { describe, expect, it } from 'vitest';
import {
  ARISTA_KINDS_VALIDOS,
  type AristaConcepto,
  type Concepto,
  esArista,
  esConcepto,
  type Grafo,
  LIMITES,
  validarArista,
  validarConcepto,
  validarGrafo,
} from './model.js';

const conceptoEjemplo: Concepto = {
  id: 'n1',
  label: 'Grafo',
  definicion: 'estructura de nodos y aristas',
  chunkIds: ['c1'],
  topicId: 't1',
};

const conceptoB: Concepto = {
  id: 'n2',
  label: 'Arbol',
  definicion: 'grafo aciclico conexo',
  chunkIds: ['c2'],
  topicId: 't1',
};

function capturarCodigoError(fn: () => unknown): string {
  try {
    fn();
  } catch (e: unknown) {
    if (esErrorTipado(e)) return e.codigo;
    throw new Error(`Esperaba ErrorTipado, recibí: ${String(e)}`);
  }
  throw new Error('Esperaba que lanzara ErrorTipado');
}

describe('model.ts -- tipos públicos', () => {
  it('exporta los 5 kinds válidos de arista', () => {
    expect(ARISTA_KINDS_VALIDOS).toEqual([
      'prerequisito',
      'ejemplo_de',
      'aplicacion_de',
      'relacionado',
      'contrasta_con',
    ]);
  });

  it('LIMITES contiene las cotas obligatorias del threat model', () => {
    expect(LIMITES.MAX_NODOS).toBe(1000);
    expect(LIMITES.MAX_ARISTAS).toBe(10000);
    expect(LIMITES.MAX_DEFINICION_BYTES).toBe(4096);
    expect(LIMITES.MAX_LABEL_CHARS).toBe(80);
    expect(LIMITES.MAX_CHUNKIDS).toBe(256);
    expect(LIMITES.MAX_PROFUNDIDAD_DFS).toBe(256);
    expect(LIMITES.REGEX_ID).toBeInstanceOf(RegExp);
  });
});

describe('model.ts -- validarConcepto', () => {
  it('acepta un concepto bien formado', () => {
    expect(() => validarConcepto(conceptoEjemplo)).not.toThrow();
  });

  it('rechaza id que no cumple regex', () => {
    expect(
      capturarCodigoError(() => validarConcepto({ ...conceptoEjemplo, id: "x'; DROP--" })),
    ).toBe(CODIGOS_ERROR.KB_GRAPH_INVALID_ID);
  });

  it('rechaza topicId que no cumple regex', () => {
    expect(
      capturarCodigoError(() => validarConcepto({ ...conceptoEjemplo, topicId: 'con espacio' })),
    ).toBe(CODIGOS_ERROR.KB_GRAPH_INVALID_ID);
  });
});

describe('model.ts -- validarArista', () => {
  const arista: AristaConcepto = { source: 'n1', target: 'n2', kind: 'prerequisito', score: 1 };

  it('acepta una arista bien formada', () => {
    expect(() => validarArista(arista)).not.toThrow();
  });

  it('rechaza kind fuera del enum', () => {
    expect(
      capturarCodigoError(() =>
        validarArista({ ...arista, kind: 'invalido' as AristaConcepto['kind'] }),
      ),
    ).toBe(CODIGOS_ERROR.KB_GRAPH_KIND_INVALIDO);
  });

  it('rechaza score fuera de [0,1]', () => {
    expect(capturarCodigoError(() => validarArista({ ...arista, score: 1.5 }))).toBe(
      CODIGOS_ERROR.KB_GRAPH_SCORE_INVALIDO,
    );
    expect(capturarCodigoError(() => validarArista({ ...arista, score: -0.1 }))).toBe(
      CODIGOS_ERROR.KB_GRAPH_SCORE_INVALIDO,
    );
    expect(capturarCodigoError(() => validarArista({ ...arista, score: Number.NaN }))).toBe(
      CODIGOS_ERROR.KB_GRAPH_SCORE_INVALIDO,
    );
  });

  it('rechaza self-loop (source === target)', () => {
    expect(capturarCodigoError(() => validarArista({ ...arista, target: 'n1' }))).toBe(
      CODIGOS_ERROR.KB_GRAPH_CICLO_DETECTADO,
    );
  });

  it('rechaza ids inválidos', () => {
    expect(capturarCodigoError(() => validarArista({ ...arista, source: 'x"y' }))).toBe(
      CODIGOS_ERROR.KB_GRAPH_INVALID_ID,
    );
  });
});

describe('model.ts -- validarGrafo', () => {
  it('acepta grafo trivial vacío', () => {
    expect(() => validarGrafo({ nodos: [], aristas: [] })).not.toThrow();
  });

  it('rechaza arista que referencia nodo inexistente', () => {
    const grafo: Grafo = {
      nodos: [conceptoEjemplo],
      aristas: [{ source: 'n1', target: 'n_inexistente', kind: 'prerequisito', score: 1 }],
    };
    expect(capturarCodigoError(() => validarGrafo(grafo))).toBe(CODIGOS_ERROR.KB_GRAPH_INVALID_ID);
  });

  it('rechaza grafo con más nodos que MAX_NODOS', () => {
    const muchosNodos: Concepto[] = Array.from({ length: LIMITES.MAX_NODOS + 1 }, (_, i) => ({
      id: `n${i}`,
      label: `Label ${i}`,
      definicion: 'def',
      chunkIds: [],
      topicId: 't1',
    }));
    expect(capturarCodigoError(() => validarGrafo({ nodos: muchosNodos, aristas: [] }))).toBe(
      CODIGOS_ERROR.KB_GRAPH_LIMIT_EXCEEDED,
    );
  });

  it('rechaza grafo con más aristas que MAX_ARISTAS', () => {
    const aristas: AristaConcepto[] = Array.from({ length: LIMITES.MAX_ARISTAS + 1 }, () => ({
      source: 'n1',
      target: 'n2',
      kind: 'relacionado',
      score: 0.5,
    }));
    expect(
      capturarCodigoError(() => validarGrafo({ nodos: [conceptoEjemplo, conceptoB], aristas })),
    ).toBe(CODIGOS_ERROR.KB_GRAPH_LIMIT_EXCEEDED);
  });
});

describe('model.ts -- guards estructurales', () => {
  it('esConcepto distingue objetos válidos de inválidos', () => {
    expect(esConcepto(conceptoEjemplo)).toBe(true);
    expect(esConcepto(null)).toBe(false);
    expect(esConcepto({})).toBe(false);
    expect(esConcepto({ id: 'n1' })).toBe(false);
  });

  it('esArista distingue objetos válidos de inválidos', () => {
    const arista: AristaConcepto = { source: 'n1', target: 'n2', kind: 'prerequisito', score: 1 };
    expect(esArista(arista)).toBe(true);
    expect(esArista({})).toBe(false);
    expect(esArista({ source: 'n1', target: 'n2', kind: 'mal', score: 1 })).toBe(false);
  });
});
