/**
 * Tests de `analisis.ts`: huérfanos, sobre-conectados, cadenas profundas.
 */

import { describe, expect, it } from 'vitest';
import { cadenasPrereqProfundas, nodosHuerfanos, nodosSobreConectados } from './analisis.js';
import type { AristaConcepto, Concepto, Grafo } from './model.js';

function nodoT(id: string): Concepto {
  return { id, label: id, definicion: 'd', chunkIds: [], topicId: 't1' };
}

function ar(source: string, target: string, kind: AristaConcepto['kind']): AristaConcepto {
  return { source, target, kind, score: 1 };
}

describe('analisis.ts -- nodosHuerfanos', () => {
  it('grafo sin nodos -> []', () => {
    expect(nodosHuerfanos({ nodos: [], aristas: [] })).toEqual([]);
  });

  it('nodo sin aristas entrantes ni salientes es huérfano', () => {
    const grafo: Grafo = {
      nodos: [nodoT('a'), nodoT('b'), nodoT('huerfano')],
      aristas: [ar('a', 'b', 'relacionado')],
    };
    expect(nodosHuerfanos(grafo)).toEqual(['huerfano']);
  });

  it('huérfanos en orden lexicográfico estable', () => {
    const grafo: Grafo = {
      nodos: ['z', 'a', 'm'].map(nodoT),
      aristas: [],
    };
    expect(nodosHuerfanos(grafo)).toEqual(['a', 'm', 'z']);
  });
});

describe('analisis.ts -- nodosSobreConectados', () => {
  it('umbral 10 por defecto', () => {
    const aristas: AristaConcepto[] = Array.from({ length: 11 }, (_, i) =>
      ar('hub', `n${i}`, 'relacionado'),
    );
    const nodos = ['hub', ...Array.from({ length: 11 }, (_, i) => `n${i}`)].map(nodoT);
    expect(nodosSobreConectados({ nodos, aristas })).toEqual(['hub']);
  });

  it('respeta el umbral personalizado', () => {
    const aristas: AristaConcepto[] = Array.from({ length: 3 }, (_, i) =>
      ar('hub', `n${i}`, 'relacionado'),
    );
    const nodos = ['hub', 'n0', 'n1', 'n2'].map(nodoT);
    expect(nodosSobreConectados({ nodos, aristas }, 2)).toEqual(['hub']);
    expect(nodosSobreConectados({ nodos, aristas }, 10)).toEqual([]);
  });
});

describe('analisis.ts -- cadenasPrereqProfundas', () => {
  it('grafo sin cadenas largas -> []', () => {
    const grafo: Grafo = {
      nodos: ['a', 'b'].map(nodoT),
      aristas: [ar('a', 'b', 'prerequisito')],
    };
    expect(cadenasPrereqProfundas(grafo, 5)).toEqual([]);
  });

  it('cadena prereq de longitud 6 con umbral 5 se reporta', () => {
    const ids = ['n1', 'n2', 'n3', 'n4', 'n5', 'n6', 'n7'];
    const aristas = ids.slice(0, -1).map((id, i) => ar(id, ids[i + 1], 'prerequisito'));
    const grafo: Grafo = { nodos: ids.map(nodoT), aristas };
    const cadenas = cadenasPrereqProfundas(grafo, 5);
    expect(cadenas.length).toBeGreaterThanOrEqual(1);
    expect(cadenas[0].length).toBeGreaterThan(5);
  });

  it('ignora aristas que no son prereq', () => {
    const ids = ['a', 'b', 'c', 'd', 'e', 'f', 'g'];
    const aristas = ids.slice(0, -1).map((id, i) => ar(id, ids[i + 1], 'relacionado'));
    const grafo: Grafo = { nodos: ids.map(nodoT), aristas };
    expect(cadenasPrereqProfundas(grafo, 3)).toEqual([]);
  });
});
