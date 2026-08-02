/**
 * Tests del MST sobre matriz de mutual reachability.
 */

import { describe, expect, it } from 'vitest';
import { type AristaMst, calcularDistanciasNucleo, kruskalMst } from './mst.js';

describe('calcularDistanciasNucleo', () => {
  it('para N puntos identicos, todas las distancias de nucleo son 0', () => {
    const puntos = [
      [1, 0, 0],
      [1, 0, 0],
      [1, 0, 0],
    ];
    const core = calcularDistanciasNucleo(puntos, 2);
    expect(core).toEqual([0, 0, 0]);
  });

  it('k = minSamples-1 selecciona el k-esimo vecino', () => {
    const puntos = [
      [1, 0],
      [0.9, 0.1],
      [0.7, 0.3],
      [0, 1],
    ];
    const core = calcularDistanciasNucleo(puntos, 2);
    expect(core.length).toBe(4);
    expect(core[0]).toBeGreaterThan(0);
  });

  it('lanza si k > N-1', () => {
    expect(() => calcularDistanciasNucleo([[1], [2]], 5)).toThrow();
  });
});

describe('kruskalMst', () => {
  it('para N=2, devuelve una unica arista', () => {
    const puntos = [
      [1, 0],
      [0, 1],
    ];
    const core = calcularDistanciasNucleo(puntos, 1);
    const mst = kruskalMst(puntos, core);
    expect(mst.length).toBe(1);
    expect(mst[0]?.from).toBe(0);
    expect(mst[0]?.to).toBe(1);
  });

  it('para N=3, devuelve 2 aristas y conecta todos los nodos', () => {
    const puntos = [
      [1, 0],
      [0.9, 0.1],
      [0, 1],
    ];
    const core = calcularDistanciasNucleo(puntos, 1);
    const mst = kruskalMst(puntos, core);
    expect(mst.length).toBe(2);
    const nodos = new Set<number>();
    for (const a of mst) {
      nodos.add(a.from);
      nodos.add(a.to);
    }
    expect(nodos.size).toBe(3);
  });

  it('es determinista: dos ejecuciones identicas producen el mismo MST bit a bit', () => {
    const puntos = [
      [1, 0, 0],
      [0.9, 0.1, 0],
      [0.85, 0.15, 0],
      [0, 1, 0],
      [0, 0.9, 0.1],
      [0, 0, 1],
    ];
    const core = calcularDistanciasNucleo(puntos, 2);
    const mstA = kruskalMst(puntos, core);
    const mstB = kruskalMst(puntos, core);
    expect(mstA).toEqual(mstB);
  });

  it('todas las aristas tienen mutualReach >= max(core_from, core_to)', () => {
    const puntos = [
      [1, 0],
      [0.9, 0.1],
      [0.7, 0.3],
    ];
    const core = calcularDistanciasNucleo(puntos, 1);
    const mst = kruskalMst(puntos, core);
    for (const a of mst) {
      const cfrom = core[a.from] ?? 0;
      const cto = core[a.to] ?? 0;
      expect(a.mutualReach).toBeGreaterThanOrEqual(Math.max(cfrom, cto));
    }
  });

  it('para N=0 devuelve MST vacio', () => {
    const mst = kruskalMst([], []);
    expect(mst).toEqual([]);
  });

  it('para N=1 devuelve MST vacio', () => {
    const puntos = [[1, 0]];
    const core = calcularDistanciasNucleo(puntos, 0);
    const mst = kruskalMst(puntos, core);
    expect(mst).toEqual([]);
  });
});

describe('AristaMst - estructura', () => {
  it('expone from, to, mutualReach', () => {
    const a: AristaMst = { from: 0, to: 1, mutualReach: 0.5 };
    expect(a.from).toBe(0);
    expect(a.to).toBe(1);
    expect(a.mutualReach).toBe(0.5);
  });
});
