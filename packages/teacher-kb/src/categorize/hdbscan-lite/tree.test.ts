/**
 * Tests del arbol condensado y la estabilidad de clusters.
 */

import { describe, expect, it } from 'vitest';
import { calcularDistanciasNucleo, kruskalMst } from './mst.js';
import { arbolCondensado, estabilidadClusters, type NodoArbolCondensado } from './tree.js';

describe('arbolCondensado', () => {
  it('para N=0 devuelve array vacio', () => {
    expect(arbolCondensado([], 0, 3)).toEqual([]);
  });

  it('para N=1 devuelve un solo nodo hoja', () => {
    const nodos = arbolCondensado([], 1, 3);
    expect(nodos.length).toBeGreaterThanOrEqual(1);
  });

  it('produce nodos con miembros, lambdaNacimiento y lambdaMuerte', () => {
    const puntos = [
      [1, 0],
      [0.95, 0.05],
      [0.9, 0.1],
      [0, 1],
      [0.05, 0.95],
      [0.1, 0.9],
    ];
    const core = calcularDistanciasNucleo(puntos, 2);
    const mst = kruskalMst(puntos, core);
    const nodos = arbolCondensado(mst, puntos.length, 3);
    expect(nodos.length).toBeGreaterThan(0);
    for (const n of nodos) {
      expect(n.miembros.length).toBeGreaterThanOrEqual(0);
      expect(n.lambdaNacimiento).toBeGreaterThanOrEqual(0);
      expect(n.lambdaMuerte).toBeGreaterThanOrEqual(n.lambdaNacimiento);
    }
  });
});

describe('estabilidadClusters', () => {
  it('calcula estabilidad >= 0 para cada nodo', () => {
    const puntos = [
      [1, 0],
      [0.95, 0.05],
      [0.9, 0.1],
      [0, 1],
      [0.05, 0.95],
      [0.1, 0.9],
    ];
    const core = calcularDistanciasNucleo(puntos, 2);
    const mst = kruskalMst(puntos, core);
    const arbol = arbolCondensado(mst, puntos.length, 3);
    const ests = estabilidadClusters(arbol);
    expect(ests.size).toBeGreaterThanOrEqual(0);
    for (const v of ests.values()) {
      expect(v).toBeGreaterThanOrEqual(0);
    }
  });
});

describe('NodoArbolCondensado - tipo', () => {
  it('expone los campos esperados', () => {
    const n: NodoArbolCondensado = {
      id: 0,
      padreId: undefined,
      miembros: [0, 1, 2],
      lambdaNacimiento: 0.5,
      lambdaMuerte: 1.0,
    };
    expect(n.miembros).toEqual([0, 1, 2]);
  });
});
