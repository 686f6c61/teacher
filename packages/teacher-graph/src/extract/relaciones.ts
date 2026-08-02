/**
 * @module @uni-686f6c61/teacher-graph/extract/relaciones
 *
 * Detector heurístico de aristas `kind='relacionado'` por overlap TF-IDF
 * intra-tema simple. Para cada par de chunks calcula el coseno entre sus
 * vectores TF-IDF; si supera el `umbral` se emite arista.
 *
 * Implementación deliberadamente simple (sin librerías externas):
 *
 *   - Tokenización en palabras minúsculas, descartando stopwords ES básicas.
 *   - TF = frecuencia normalizada por la longitud del chunk.
 *   - IDF = log(N / df) donde N es número de chunks y df el de chunks que
 *     contienen el término.
 *   - Coseno = sum(tfidf_a * tfidf_b) / (norma_a * norma_b).
 */

import type { AristaConcepto } from '../model.js';
import type { ChunkConTexto } from './tipos.js';

const STOPWORDS = new Set<string>([
  'el',
  'la',
  'los',
  'las',
  'un',
  'una',
  'unos',
  'unas',
  'de',
  'del',
  'al',
  'a',
  'y',
  'o',
  'que',
  'en',
  'por',
  'para',
  'con',
  'es',
  'son',
  'se',
  'su',
  'sus',
  'lo',
]);

function tokenizar(texto: string): string[] {
  return texto
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length > 2 && !STOPWORDS.has(t));
}

function vectorTfidf(
  tokens: ReadonlyArray<string>,
  idf: ReadonlyMap<string, number>,
): Map<string, number> {
  const conteo = new Map<string, number>();
  for (const t of tokens) conteo.set(t, (conteo.get(t) ?? 0) + 1);
  const total = tokens.length;
  if (total === 0) return new Map();
  const vec = new Map<string, number>();
  for (const [t, c] of conteo) {
    vec.set(t, (c / total) * (idf.get(t) ?? 0));
  }
  return vec;
}

function coseno(a: ReadonlyMap<string, number>, b: ReadonlyMap<string, number>): number {
  let dot = 0;
  let normaA = 0;
  let normaB = 0;
  for (const [, v] of a) normaA += v * v;
  for (const [, v] of b) normaB += v * v;
  const [pequeno, grande] = a.size <= b.size ? [a, b] : [b, a];
  for (const [t, v] of pequeno) {
    const otro = grande.get(t);
    if (otro !== undefined) dot += v * otro;
  }
  if (normaA === 0 || normaB === 0) return 0;
  return dot / Math.sqrt(normaA * normaB);
}

export interface OpcionesRelaciones {
  /** Umbral mínimo de coseno para emitir arista (defecto 0.5). */
  readonly umbral?: number;
}

/**
 * Detecta aristas `kind='relacionado'` entre pares de chunks con overlap
 * TF-IDF >= umbral.
 *
 * Devuelve aristas con `source/target = chunkId` (no nodos conceptuales).
 * La capa de uso decide cómo mapear estos chunkIds a Concepto.
 */
export function detectarRelaciones(
  chunks: ReadonlyArray<ChunkConTexto>,
  opciones: OpcionesRelaciones = {},
): ReadonlyArray<AristaConcepto> {
  const umbral = opciones.umbral ?? 0.5;
  if (chunks.length < 2) return [];

  // Construir IDF.
  const df = new Map<string, number>();
  const tokensPorChunk: string[][] = [];
  for (const chunk of chunks) {
    const tokens = tokenizar(chunk.contenido);
    tokensPorChunk.push(tokens);
    const unicos = new Set(tokens);
    for (const t of unicos) df.set(t, (df.get(t) ?? 0) + 1);
  }
  const N = chunks.length;
  const idf = new Map<string, number>();
  for (const [t, dfT] of df) idf.set(t, Math.log(N / dfT));

  const vectores = tokensPorChunk.map((tokens) => vectorTfidf(tokens, idf));

  const aristas: AristaConcepto[] = [];
  for (let i = 0; i < chunks.length; i++) {
    const vi = vectores[i];
    const ci = chunks[i];
    if (vi === undefined || ci === undefined) continue;
    for (let j = i + 1; j < chunks.length; j++) {
      const vj = vectores[j];
      const cj = chunks[j];
      if (vj === undefined || cj === undefined) continue;
      const sim = coseno(vi, vj);
      if (sim >= umbral) {
        aristas.push({
          source: ci.id,
          target: cj.id,
          kind: 'relacionado',
          score: Math.min(1, sim),
        });
      }
    }
  }
  return aristas;
}
