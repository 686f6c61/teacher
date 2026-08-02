/**
 * @module @uni-686f6c61/teacher-kb/categorize/hdbscan-lite/distance
 *
 * Distancia coseno y cache de pares ordenados para HDBSCAN-lite.
 *
 *   - `distanciaCoseno(a, b)`: en `[0, 2]`. 0 = idénticos, 1 = ortogonales,
 *     2 = opuestos. Convención: si alguno es vector cero, distancia = 1.
 *   - `CacheDistancias`: matriz triangular superior aplanada en
 *     `Float32Array`. Cap de memoria para N=500 → ~500 KB.
 *
 */

/**
 * Distancia coseno entre dos vectores: `d = 1 - cos(a,b)`. Resultado en
 * `[0, 2]`. La función NO acepta dimensiones distintas.
 *
 * @param a - Vector A.
 * @param b - Vector B (misma dim que A).
 * @returns Distancia coseno, en `[0, 2]`.
 * @throws RangeError si `a.length !== b.length`.
 */
export function distanciaCoseno(a: ReadonlyArray<number>, b: ReadonlyArray<number>): number {
  if (a.length !== b.length) {
    throw new RangeError(`Dimensiones distintas: a.length=${a.length}, b.length=${b.length}`);
  }
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i++) {
    const ai = a[i] ?? 0;
    const bi = b[i] ?? 0;
    dot += ai * bi;
    normA += ai * ai;
    normB += bi * bi;
  }
  if (normA === 0 || normB === 0) {
    // Convención: vector cero → distancia máxima de no-opuestos = 1.
    return 1;
  }
  const sim = dot / (Math.sqrt(normA) * Math.sqrt(normB));
  // Clamp por ruido numérico: la similitud teórica vive en [-1, 1].
  const simClamp = sim > 1 ? 1 : sim < -1 ? -1 : sim;
  return 1 - simClamp;
}

/**
 * Cache de distancias por par ordenado (i, j) con i < j. Almacena en
 * `Float32Array` indexada por la fórmula de la matriz triangular superior
 * aplanada: `i*N - (i*(i+1))/2 + (j - i - 1)`.
 *
 * Para N=500 vectores el cache ocupa ~500 KB.
 */
export class CacheDistancias {
  private readonly n: number;
  private readonly buf: Float32Array;
  private readonly presente: Uint8Array;

  constructor(n: number) {
    if (!Number.isInteger(n) || n < 0) {
      throw new RangeError(`n debe ser entero no negativo, recibido: ${String(n)}`);
    }
    this.n = n;
    const total = (n * (n - 1)) / 2;
    this.buf = new Float32Array(total);
    this.presente = new Uint8Array(total);
  }

  private indexar(i: number, j: number): number {
    if (i === j) {
      throw new RangeError(`Cache no soporta i===j (i=${i})`);
    }
    if (i < 0 || j < 0 || i >= this.n || j >= this.n) {
      throw new RangeError(`Indices fuera de rango: i=${i}, j=${j}, N=${this.n}`);
    }
    const [a, b] = i < j ? [i, j] : [j, i];
    return a * this.n - (a * (a + 1)) / 2 + (b - a - 1);
  }

  get(i: number, j: number): number | undefined {
    const idx = this.indexar(i, j);
    return this.presente[idx] === 1 ? this.buf[idx] : undefined;
  }

  set(i: number, j: number, d: number): void {
    const idx = this.indexar(i, j);
    this.buf[idx] = d;
    this.presente[idx] = 1;
  }
}
