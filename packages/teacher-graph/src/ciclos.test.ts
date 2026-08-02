/**
 * Tests de `ciclos.ts`: DFS iterativo con pila explícita (TM-GRAPH-03).
 *
 * Cubre:
 *   - Grafo sin ciclos -> [].
 *   - Ciclo simple A -> B -> A.
 *   - Ciclo largo de 5 nodos.
 *   - Múltiples ciclos disjuntos.
 *   - Grafo desconectado: visita todas las componentes.
 *   - Cota de profundidad 256 -> KB_GRAPH_DEPTH_EXCEEDED.
 *   - Benchmark: 10k nodos, 30k aristas < 500 ms.
 */

import { CODIGOS_ERROR, esErrorTipado } from '@uni-686f6c61/core';
import { describe, expect, it } from 'vitest';
import { detectarCiclos, detectarCiclosFiltro } from './ciclos.js';
import type { AristaConcepto, Concepto, Grafo } from './model.js';
import { LIMITES } from './model.js';

function nodoTrivial(id: string): Concepto {
  return { id, label: id, definicion: 'd', chunkIds: [], topicId: 't1' };
}

function arista(source: string, target: string, kind: AristaConcepto['kind']): AristaConcepto {
  return { source, target, kind, score: 1 };
}

describe('ciclos.ts -- detectarCiclos', () => {
  it('grafo vacío devuelve [] sin error', () => {
    expect(detectarCiclos({ nodos: [], aristas: [] })).toEqual([]);
  });

  it('grafo aciclico devuelve []', () => {
    const grafo: Grafo = {
      nodos: ['a', 'b', 'c'].map(nodoTrivial),
      aristas: [arista('a', 'b', 'prerequisito'), arista('b', 'c', 'prerequisito')],
    };
    expect(detectarCiclos(grafo)).toEqual([]);
  });

  it('ciclo simple A -> B -> A se detecta', () => {
    const grafo: Grafo = {
      nodos: ['a', 'b'].map(nodoTrivial),
      aristas: [arista('a', 'b', 'prerequisito'), arista('b', 'a', 'prerequisito')],
    };
    const ciclos = detectarCiclos(grafo);
    expect(ciclos.length).toBeGreaterThanOrEqual(1);
    expect(ciclos[0].nodos.length).toBeGreaterThanOrEqual(2);
    // Debe contener ambos ids
    expect(ciclos[0].nodos.sort()).toEqual(['a', 'b']);
  });

  it('ciclo largo de 5 nodos se detecta', () => {
    const ids = ['n1', 'n2', 'n3', 'n4', 'n5'];
    const aristas = ids.map((id, i) => arista(id, ids[(i + 1) % 5], 'prerequisito'));
    const grafo: Grafo = { nodos: ids.map(nodoTrivial), aristas };
    const ciclos = detectarCiclos(grafo);
    expect(ciclos.length).toBeGreaterThanOrEqual(1);
    expect(ciclos[0].nodos.length).toBe(5);
  });

  it('múltiples ciclos disjuntos se detectan ambos', () => {
    const grafo: Grafo = {
      nodos: ['a', 'b', 'c', 'd'].map(nodoTrivial),
      aristas: [
        arista('a', 'b', 'prerequisito'),
        arista('b', 'a', 'prerequisito'),
        arista('c', 'd', 'prerequisito'),
        arista('d', 'c', 'prerequisito'),
      ],
    };
    const ciclos = detectarCiclos(grafo);
    expect(ciclos.length).toBe(2);
  });

  it('grafo desconectado con 3 componentes (1 ciclo + 2 aciclicas)', () => {
    const grafo: Grafo = {
      nodos: ['a', 'b', 'c', 'd', 'e', 'f'].map(nodoTrivial),
      aristas: [
        arista('a', 'b', 'prerequisito'),
        arista('b', 'a', 'prerequisito'),
        arista('c', 'd', 'prerequisito'),
        arista('e', 'f', 'prerequisito'),
      ],
    };
    const ciclos = detectarCiclos(grafo);
    expect(ciclos.length).toBe(1);
  });
});

describe('ciclos.ts -- detectarCiclosFiltro', () => {
  it('filtra por kinds permitidos', () => {
    const grafo: Grafo = {
      nodos: ['a', 'b'].map(nodoTrivial),
      aristas: [arista('a', 'b', 'prerequisito'), arista('b', 'a', 'relacionado')],
    };
    expect(detectarCiclosFiltro(grafo, ['prerequisito'])).toEqual([]);
    // Si permitimos ambos, hay ciclo
    const ciclos = detectarCiclosFiltro(grafo, ['prerequisito', 'relacionado']);
    expect(ciclos.length).toBeGreaterThanOrEqual(1);
  });
});

describe('ciclos.ts -- cota de profundidad (TM-GRAPH-03)', () => {
  it('cadena lineal de profundidad > MAX_PROFUNDIDAD_DFS lanza KB_GRAPH_DEPTH_EXCEEDED', () => {
    const longitud = LIMITES.MAX_PROFUNDIDAD_DFS + 5;
    const ids = Array.from({ length: longitud }, (_, i) => `n${i}`);
    const aristas = ids.slice(0, -1).map((id, i) => arista(id, ids[i + 1], 'prerequisito'));
    const grafo: Grafo = { nodos: ids.map(nodoTrivial), aristas };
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

describe('ciclos.ts -- benchmark', () => {
  it('10000 nodos + 30000 aristas en grafo en capas (depth <= 256) < 500 ms', () => {
    // Construimos un grafo en capas: 200 capas de 50 nodos. Cada nodo de la
    // capa k apunta a 3 nodos aleatorios deterministas de la capa k+1.
    // Profundidad DFS máxima = 200, dentro de la cota de 256.
    const CAPAS = 200;
    const POR_CAPA = 50;
    const ids = Array.from({ length: CAPAS * POR_CAPA }, (_, i) => `n${i}`);
    const aristas: AristaConcepto[] = [];
    for (let capa = 0; capa < CAPAS - 1; capa++) {
      for (let j = 0; j < POR_CAPA; j++) {
        const src = `n${capa * POR_CAPA + j}`;
        for (let k = 0; k < 3; k++) {
          const idxDestino = (capa + 1) * POR_CAPA + ((j + k) % POR_CAPA);
          aristas.push(arista(src, `n${idxDestino}`, 'relacionado'));
        }
      }
    }
    // Total: 199 capas * 50 nodos * 3 aristas = 29850 aristas. Aprox 30k.
    const grafo: Grafo = { nodos: ids.map(nodoTrivial), aristas };
    const t0 = Date.now();
    const ciclos = detectarCiclos(grafo);
    const dt = Date.now() - t0;
    expect(ciclos).toEqual([]);
    expect(dt).toBeLessThan(500);
  });
});
