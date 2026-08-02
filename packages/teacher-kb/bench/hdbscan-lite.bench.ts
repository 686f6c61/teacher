/**
 * @bench @uni-686f6c61/teacher-kb/categorize/hdbscan-lite
 *
 * Benchmarks de rendimiento del algoritmo HDBSCAN-lite.
 *
 * Escenarios:
 *   N=50, 200, 500, 1000 vectores de dimension 384 (dim real del modelo).
 *
 * Se mide por separado cada etapa del pipeline:
 *   1. distancias de nucleo (calcularDistanciasNucleo) — O(N²·dim)
 *   2. MST Kruskal (kruskalMst)                        — O(N²·log N)
 *   3. arbol condensado (arbolCondensado)               — O(N·log N) aprox
 *   4. extraccion EOM (extraerClustersEstables)         — O(N)
 *   5. pipeline completo (hdbscanLite)
 *
 * Umbrales esperados (maquina de desarrollo, Node.js 22):
 *   N=50:   < 10 ms total
 *   N=200:  < 200 ms total
 *   N=500:  < 1000 ms total (cuello de botella conocido: O(N²))
 *   N=1000: registrar como limitacion documentada si > 5000 ms
 *
 * Ejecucion:
 *   pnpm exec vitest bench --run
 *
 */

import { beforeAll, bench, describe } from 'vitest';
import { hdbscanLite, type VectorEntrada } from '../src/categorize/hdbscan-lite/algorithm.js';
import { extraerClustersEstables } from '../src/categorize/hdbscan-lite/extract.js';
import { calcularDistanciasNucleo, kruskalMst } from '../src/categorize/hdbscan-lite/mst.js';
import { arbolCondensado } from '../src/categorize/hdbscan-lite/tree.js';

const DIM = 384;

/**
 * Genera N vectores pseudo-aleatorios en dim=384 distribuidos en 3 gaussianas.
 * Usa un LCG determinista para reproducibilidad.
 */
function generarVectores(n: number, dim: number, semilla: number): VectorEntrada[] {
  const v: VectorEntrada[] = [];
  for (let i = 0; i < n; i++) {
    const cluster = i % 3;
    const vec: number[] = [];
    let s = (semilla + i * 7919) | 0;
    for (let d = 0; d < dim; d++) {
      s = (Math.imul(s, 1664525) + 1013904223) | 0;
      const x = (s >>> 0) / 0x100000000;
      vec.push(x * 0.3 + cluster * 0.3 - 0.45);
    }
    const norm = Math.sqrt(vec.reduce((a, b) => a + b * b, 0));
    v.push({
      chunkId: `c-${i}`,
      chunkIdx: i,
      vector: norm > 0 ? vec.map((x) => x / norm) : vec,
    });
  }
  return v;
}

// Fixtures precalculados (fuera del bench para no contaminar la medicion)
let puntos50: VectorEntrada[];
let puntos200: VectorEntrada[];
let puntos500: VectorEntrada[];
let puntos1000: VectorEntrada[];

// Vectores (sin metadatos) para etapas individuales
let vecs50: ReadonlyArray<ReadonlyArray<number>>;
let vecs200: ReadonlyArray<ReadonlyArray<number>>;
let vecs500: ReadonlyArray<ReadonlyArray<number>>;
let vecs1000: ReadonlyArray<ReadonlyArray<number>>;

beforeAll(() => {
  puntos50 = generarVectores(50, DIM, 42);
  puntos200 = generarVectores(200, DIM, 42);
  puntos500 = generarVectores(500, DIM, 42);
  puntos1000 = generarVectores(1000, DIM, 42);

  vecs50 = puntos50.map((p) => p.vector);
  vecs200 = puntos200.map((p) => p.vector);
  vecs500 = puntos500.map((p) => p.vector);
  vecs1000 = puntos1000.map((p) => p.vector);
});

// ---------------------------------------------------------------------------
// 1. Pipeline completo (hdbscanLite)
// ---------------------------------------------------------------------------

describe('HDBSCAN-lite — pipeline completo', () => {
  bench('hdbscanLite N=50 dim=384 seed=42', () => {
    hdbscanLite(puntos50, { seed: 42, minClusterSize: 3 });
  });

  bench('hdbscanLite N=200 dim=384 seed=42', () => {
    hdbscanLite(puntos200, { seed: 42, minClusterSize: 3 });
  });

  bench(
    'hdbscanLite N=500 dim=384 seed=42',
    () => {
      hdbscanLite(puntos500, { seed: 42, minClusterSize: 3 });
    },
    { iterations: 3, warmupIterations: 1 },
  );

  bench(
    'hdbscanLite N=1000 dim=384 seed=42',
    () => {
      hdbscanLite(puntos1000, { seed: 42, minClusterSize: 3 });
    },
    { iterations: 2, warmupIterations: 1 },
  );
});

// ---------------------------------------------------------------------------
// 2. Etapa 1: distancias de nucleo — O(N^2 * dim)
// ---------------------------------------------------------------------------

describe('HDBSCAN-lite — etapa 1: distancias de nucleo O(N^2*dim)', () => {
  bench('calcularDistanciasNucleo N=50', () => {
    calcularDistanciasNucleo(vecs50, 3);
  });

  bench('calcularDistanciasNucleo N=200', () => {
    calcularDistanciasNucleo(vecs200, 3);
  });

  bench(
    'calcularDistanciasNucleo N=500',
    () => {
      calcularDistanciasNucleo(vecs500, 3);
    },
    { iterations: 3, warmupIterations: 1 },
  );

  bench(
    'calcularDistanciasNucleo N=1000',
    () => {
      calcularDistanciasNucleo(vecs1000, 3);
    },
    { iterations: 2, warmupIterations: 1 },
  );
});

// ---------------------------------------------------------------------------
// 3. Etapa 2: MST Kruskal — O(N^2 * log N) sobre grafo completo
// ---------------------------------------------------------------------------

describe('HDBSCAN-lite — etapa 2: MST Kruskal O(N^2*log N)', () => {
  // Pre-calcular core distances fuera del bench
  let core50: ReadonlyArray<number>;
  let core200: ReadonlyArray<number>;
  let core500: ReadonlyArray<number>;
  let core1000: ReadonlyArray<number>;

  beforeAll(() => {
    core50 = calcularDistanciasNucleo(vecs50, 3);
    core200 = calcularDistanciasNucleo(vecs200, 3);
    core500 = calcularDistanciasNucleo(vecs500, 3);
    core1000 = calcularDistanciasNucleo(vecs1000, 3);
  });

  bench('kruskalMst N=50', () => {
    kruskalMst(vecs50, core50);
  });

  bench('kruskalMst N=200', () => {
    kruskalMst(vecs200, core200);
  });

  bench(
    'kruskalMst N=500',
    () => {
      kruskalMst(vecs500, core500);
    },
    { iterations: 3, warmupIterations: 1 },
  );

  bench(
    'kruskalMst N=1000',
    () => {
      kruskalMst(vecs1000, core1000);
    },
    { iterations: 2, warmupIterations: 1 },
  );
});

// ---------------------------------------------------------------------------
// 4. Etapas 3+4: arbol condensado + extraccion EOM
// ---------------------------------------------------------------------------

describe('HDBSCAN-lite — etapas 3+4: arbol condensado + EOM', () => {
  let mst50: ReturnType<typeof kruskalMst>;
  let mst200: ReturnType<typeof kruskalMst>;
  let mst500: ReturnType<typeof kruskalMst>;
  let mst1000: ReturnType<typeof kruskalMst>;

  beforeAll(() => {
    const c50 = calcularDistanciasNucleo(vecs50, 3);
    const c200 = calcularDistanciasNucleo(vecs200, 3);
    const c500 = calcularDistanciasNucleo(vecs500, 3);
    const c1000 = calcularDistanciasNucleo(vecs1000, 3);

    mst50 = kruskalMst(vecs50, c50);
    mst200 = kruskalMst(vecs200, c200);
    mst500 = kruskalMst(vecs500, c500);
    mst1000 = kruskalMst(vecs1000, c1000);
  });

  bench('arbolCondensado + extraerClustersEstables N=50', () => {
    const arbol = arbolCondensado(mst50, 50, 3);
    extraerClustersEstables(arbol, 50, 3);
  });

  bench('arbolCondensado + extraerClustersEstables N=200', () => {
    const arbol = arbolCondensado(mst200, 200, 3);
    extraerClustersEstables(arbol, 200, 3);
  });

  bench('arbolCondensado + extraerClustersEstables N=500', () => {
    const arbol = arbolCondensado(mst500, 500, 3);
    extraerClustersEstables(arbol, 500, 3);
  });

  bench('arbolCondensado + extraerClustersEstables N=1000', () => {
    const arbol = arbolCondensado(mst1000, 1000, 3);
    extraerClustersEstables(arbol, 1000, 3);
  });
});
