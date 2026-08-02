/**
 * Tests del adaptador DBSCAN (fallback opcional, density-clustering@1.3.0).
 * Carga dinamica: si la dep no esta disponible, error tipado.
 */

import { describe, expect, it } from 'vitest';
import { clusterizarDbscan } from './dbscan.js';

describe('clusterizarDbscan', () => {
  it('3 clusters separables -> al menos 2 etiquetas distintas no ruido', async () => {
    const puntos = [
      { chunkId: 'a-0', chunkIdx: 0, vector: [1, 0, 0] },
      { chunkId: 'a-1', chunkIdx: 1, vector: [0.99, 0.01, 0] },
      { chunkId: 'a-2', chunkIdx: 2, vector: [0.98, 0.02, 0] },
      { chunkId: 'b-0', chunkIdx: 3, vector: [0, 1, 0] },
      { chunkId: 'b-1', chunkIdx: 4, vector: [0.01, 0.99, 0] },
      { chunkId: 'b-2', chunkIdx: 5, vector: [0.02, 0.98, 0] },
      { chunkId: 'c-0', chunkIdx: 6, vector: [0, 0, 1] },
      { chunkId: 'c-1', chunkIdx: 7, vector: [0, 0.01, 0.99] },
      { chunkId: 'c-2', chunkIdx: 8, vector: [0, 0.02, 0.98] },
    ];
    const r = await clusterizarDbscan(puntos, { eps: 0.1, minPts: 2 });
    expect(r.etiquetas.length).toBe(9);
    const unicas = new Set(r.etiquetas.filter((l) => l !== -1));
    expect(unicas.size).toBeGreaterThanOrEqual(2);
  });

  it('N=0 devuelve etiquetas vacias', async () => {
    const r = await clusterizarDbscan([], { eps: 0.1, minPts: 2 });
    expect(r.etiquetas).toEqual([]);
  });

  it('puntos aislados (eps muy pequeño) -> todos ruido', async () => {
    const puntos = [
      { chunkId: 'a', chunkIdx: 0, vector: [1, 0] },
      { chunkId: 'b', chunkIdx: 1, vector: [0, 1] },
      { chunkId: 'c', chunkIdx: 2, vector: [0, 0] },
    ];
    const r = await clusterizarDbscan(puntos, { eps: 0.001, minPts: 2 });
    expect(r.etiquetas).toEqual([-1, -1, -1]);
  });
});
