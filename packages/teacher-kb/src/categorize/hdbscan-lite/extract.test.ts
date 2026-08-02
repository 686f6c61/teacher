/**
 * Tests de extraccion de clusters estables (EOM).
 */

import { describe, expect, it } from 'vitest';
import { extraerClustersEstables } from './extract.js';
import { calcularDistanciasNucleo, kruskalMst } from './mst.js';
import { arbolCondensado } from './tree.js';

describe('extraerClustersEstables', () => {
  it('produce un array de longitud N (etiquetas por punto)', () => {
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
    const labels = extraerClustersEstables(arbol, puntos.length, 3);
    expect(labels.length).toBe(puntos.length);
  });

  it('puntos similares quedan en el mismo cluster', () => {
    const puntos = [
      [1, 0, 0],
      [0.99, 0.01, 0],
      [0.98, 0.02, 0],
      [0, 1, 0],
      [0, 0.99, 0.01],
      [0, 0.98, 0.02],
    ];
    const core = calcularDistanciasNucleo(puntos, 2);
    const mst = kruskalMst(puntos, core);
    const arbol = arbolCondensado(mst, puntos.length, 3);
    const labels = extraerClustersEstables(arbol, puntos.length, 3);
    // Los tres primeros deberian estar juntos (cluster A) o todos ser ruido.
    if (labels[0] !== -1) {
      expect(labels[1]).toBe(labels[0]);
      expect(labels[2]).toBe(labels[0]);
    }
    if (labels[3] !== -1) {
      expect(labels[4]).toBe(labels[3]);
      expect(labels[5]).toBe(labels[3]);
    }
    // No deben ser el mismo cluster (clusters separados).
    if (labels[0] !== -1 && labels[3] !== -1) {
      expect(labels[0]).not.toBe(labels[3]);
    }
  });

  it('para N=0 devuelve array vacio', () => {
    const labels = extraerClustersEstables([], 0, 3);
    expect(labels).toEqual([]);
  });

  it('para N=1 marca el unico punto como ruido (-1) o cluster 0', () => {
    // N=1: el arbol condensado se construye sin MST y devuelve labels[0] = -1 o 0.
    const arbol = arbolCondensado([], 1, 3);
    const labels = extraerClustersEstables(arbol, 1, 3);
    expect(labels.length).toBe(1);
    expect([0, -1]).toContain(labels[0]);
  });

  it('puntos por debajo de minClusterSize quedan como ruido (-1)', () => {
    // Solo 2 puntos, minClusterSize=3 -> deberian ser ruido.
    const puntos = [
      [1, 0],
      [0, 1],
    ];
    const core = calcularDistanciasNucleo(puntos, 1);
    const mst = kruskalMst(puntos, core);
    const arbol = arbolCondensado(mst, puntos.length, 3);
    const labels = extraerClustersEstables(arbol, puntos.length, 3);
    expect(labels.every((l) => l === -1)).toBe(true);
  });

  it('las etiquetas devueltas son enteros >= -1', () => {
    const puntos = [
      [1, 0],
      [0.95, 0.05],
      [0.9, 0.1],
    ];
    const core = calcularDistanciasNucleo(puntos, 2);
    const mst = kruskalMst(puntos, core);
    const arbol = arbolCondensado(mst, puntos.length, 3);
    const labels = extraerClustersEstables(arbol, puntos.length, 3);
    for (const l of labels) {
      expect(Number.isInteger(l)).toBe(true);
      expect(l).toBeGreaterThanOrEqual(-1);
    }
  });
});
