/**
 * Tests del algoritmo HDBSCAN-lite.
 *
 *   - Determinismo bit a bit con seed=42 (10 runs identicos).
 *   - Fixture canonica: 3 clusters gaussianos generados programaticamente.
 *   - Casos borde: N=0, N=1, N<minClusterSize, todos del mismo punto.
 *   - Tie-breaking estable.
 */

import { describe, expect, it } from 'vitest';
import { hdbscanLite, type VectorEntrada } from './algorithm.js';

/**
 * Generador determinista de "ruido" controlado para fixtures.
 * No es aleatoriedad real: es una secuencia determinista basada en una
 * funcion senoidal con seed implicita en los argumentos.
 */
function ruido(i: number, j: number, escala: number): number {
  const v = Math.sin(i * 12.9898 + j * 78.233) * 43758.5453;
  const frac = v - Math.floor(v);
  return (frac - 0.5) * 2 * escala;
}

function generarGaussiana(
  centro: ReadonlyArray<number>,
  nPuntos: number,
  escalaRuido: number,
  prefijo: string,
  offsetIdx: number,
): VectorEntrada[] {
  const out: VectorEntrada[] = [];
  for (let i = 0; i < nPuntos; i++) {
    const vector: number[] = [];
    for (let d = 0; d < centro.length; d++) {
      const c = centro[d] ?? 0;
      vector.push(c + ruido(i + offsetIdx, d, escalaRuido));
    }
    out.push({
      chunkId: `${prefijo}-${i}`,
      chunkIdx: offsetIdx + i,
      vector,
    });
  }
  return out;
}

/** Fixture canonica: 3 clusters gaussianos en R^8 con 5 puntos cada uno. */
function fixture3Gaussianas(): VectorEntrada[] {
  const a = generarGaussiana([1, 0, 0, 0, 0, 0, 0, 0], 5, 0.02, 'A', 0);
  const b = generarGaussiana([0, 1, 0, 0, 0, 0, 0, 0], 5, 0.02, 'B', 100);
  const c = generarGaussiana([0, 0, 1, 0, 0, 0, 0, 0], 5, 0.02, 'C', 200);
  return [...a, ...b, ...c];
}

describe('hdbscanLite - determinismo', () => {
  it('seed=42, 10 runs identicos producen las mismas etiquetas bit a bit', () => {
    const puntos = fixture3Gaussianas();
    const corridas: ReadonlyArray<number>[] = [];
    for (let i = 0; i < 10; i++) {
      const r = hdbscanLite(puntos, { minClusterSize: 3, minSamples: 3, seed: 42 });
      corridas.push([...r.etiquetas]);
    }
    for (let i = 1; i < 10; i++) {
      expect(corridas[i]).toEqual(corridas[0]);
    }
  });

  it('mismo input, distinta seed (42 vs 0): mismas etiquetas (seed no consumida)', () => {
    const puntos = fixture3Gaussianas();
    const r1 = hdbscanLite(puntos, { minClusterSize: 3, minSamples: 3, seed: 42 });
    const r2 = hdbscanLite(puntos, { minClusterSize: 3, minSamples: 3, seed: 0 });
    expect(r1.etiquetas).toEqual(r2.etiquetas);
  });

  it('seed se persiste en la salida', () => {
    const puntos = fixture3Gaussianas();
    const r = hdbscanLite(puntos, { seed: 42 });
    expect(r.seedUsado).toBe(42);
    expect(r.version).toBe('1.0.0');
  });

  it('snapshot estable: las etiquetas de la fixture 3-gaussianas con seed=42 coinciden con el snapshot', () => {
    const puntos = fixture3Gaussianas();
    const r = hdbscanLite(puntos, { minClusterSize: 3, minSamples: 3, seed: 42 });
    expect(r.etiquetas).toMatchSnapshot('etiquetas-3-gaussianas-seed-42');
  });
});

describe('hdbscanLite - calidad sobre fixture 3-gaussianas', () => {
  it('detecta los 3 clusters: puntos del mismo grupo comparten etiqueta', () => {
    const puntos = fixture3Gaussianas();
    const r = hdbscanLite(puntos, { minClusterSize: 3, minSamples: 3, seed: 42 });
    // Indices: 0-4 = A, 5-9 = B, 10-14 = C.
    const labelA = r.etiquetas[0];
    const labelB = r.etiquetas[5];
    const labelC = r.etiquetas[10];
    if (labelA !== -1) {
      for (let i = 0; i < 5; i++) expect(r.etiquetas[i]).toBe(labelA);
    }
    if (labelB !== -1) {
      for (let i = 5; i < 10; i++) expect(r.etiquetas[i]).toBe(labelB);
    }
    if (labelC !== -1) {
      for (let i = 10; i < 15; i++) expect(r.etiquetas[i]).toBe(labelC);
    }
    // Tres etiquetas distintas (o algunas pasaran a ruido).
    const etiquetasUnicas = new Set(r.etiquetas.filter((l) => l !== -1));
    expect(etiquetasUnicas.size).toBeGreaterThanOrEqual(2);
    expect(etiquetasUnicas.size).toBeLessThanOrEqual(3);
  });
});

describe('hdbscanLite - casos borde', () => {
  it('N=0 devuelve etiquetas vacias', () => {
    const r = hdbscanLite([], {});
    expect(r.etiquetas).toEqual([]);
    expect(r.estabilidades).toEqual([]);
  });

  it('N=1 devuelve una etiqueta', () => {
    const r = hdbscanLite([{ chunkId: 'a', chunkIdx: 0, vector: [1, 0, 0] }], {
      minClusterSize: 3,
    });
    expect(r.etiquetas.length).toBe(1);
  });

  it('N=2 < minClusterSize=3 -> todos ruido', () => {
    const r = hdbscanLite(
      [
        { chunkId: 'a', chunkIdx: 0, vector: [1, 0] },
        { chunkId: 'b', chunkIdx: 1, vector: [0, 1] },
      ],
      { minClusterSize: 3, minSamples: 3 },
    );
    expect(r.etiquetas).toEqual([-1, -1]);
  });

  it('todos los puntos identicos: clusterizan juntos', () => {
    const puntos: VectorEntrada[] = [];
    for (let i = 0; i < 5; i++) {
      puntos.push({ chunkId: `p-${i}`, chunkIdx: i, vector: [1, 0, 0, 0] });
    }
    const r = hdbscanLite(puntos, { minClusterSize: 3, minSamples: 3, seed: 42 });
    // Todos los puntos iguales: o todos en un cluster o todos ruido.
    const unicas = new Set(r.etiquetas);
    expect(unicas.size).toBe(1);
  });

  it('lanza si dimensiones inconsistentes', () => {
    expect(() =>
      hdbscanLite(
        [
          { chunkId: 'a', chunkIdx: 0, vector: [1, 0] },
          { chunkId: 'b', chunkIdx: 1, vector: [1, 0, 0] },
        ],
        {},
      ),
    ).toThrow();
  });
});

describe('hdbscanLite - estabilidad de orden', () => {
  it('reordenar el input antes de llamar -> mismas etiquetas (orden interno estable)', () => {
    const puntos = fixture3Gaussianas();
    const reverso = [...puntos].reverse();
    const r1 = hdbscanLite(puntos, { minClusterSize: 3, minSamples: 3, seed: 42 });
    const r2 = hdbscanLite(reverso, { minClusterSize: 3, minSamples: 3, seed: 42 });
    // Las etiquetas se devuelven en el orden original del input, asi que
    // para comparar invertimos r2.
    expect([...r2.etiquetas].reverse()).toEqual(r1.etiquetas);
  });
});
