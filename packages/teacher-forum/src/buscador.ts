/**
 * @module @uni-686f6c61/teacher-forum/buscador
 *
 * Recuperación de contexto top-K por similitud coseno (fase 13
 * F13-F1).
 *
 * El buscador embebe la pregunta y los chunks, calcula similitud
 * coseno entre cada par y devuelve los top-K chunks ordenados por
 * similitud descendente. El `embeddingsRouter` se inyecta para
 * desacoplar el paquete del backend concreto (Voyage, Snowflake,
 * Transformers.js local, etc.).
 *
 * **Similitud coseno local**: se implementa aquí en 10 líneas para
 * NO acoplar `teacher-forum` runtime con
 * `@uni-686f6c61/teacher-embeddings-router`. Es la misma fórmula
 * que `similitudCoseno` del router, pero sin dependencia.
 */

import type { EmbeddingsRouter } from '@uni-686f6c61/teacher-embeddings-router';
import type { ChunkContexto } from './types.js';

export interface ArgsRecuperarContexto {
  readonly pregunta: string;
  readonly chunks: ReadonlyArray<ChunkContexto>;
  readonly embeddingsRouter: EmbeddingsRouter;
  /** Número máximo de chunks a devolver. */
  readonly k: number;
  /** Id de la asignatura (solo trazabilidad). */
  readonly asignaturaId: string;
}

export interface ChunkConSimilitud {
  readonly chunk: ChunkContexto;
  /** Similitud coseno con la pregunta, en `[-1, 1]`. */
  readonly similitud: number;
}

/**
 * Embebe pregunta + chunks con un solo `embeddear` (batch) y
 * devuelve los top-K chunks por similitud coseno descendente.
 *
 * Si `chunks` está vacío o `k <= 0`, devuelve `[]` sin invocar al
 * embedder (defensa contra coste innecesario).
 */
export async function recuperarContexto(
  args: ArgsRecuperarContexto,
): Promise<ReadonlyArray<ChunkConSimilitud>> {
  if (args.chunks.length === 0 || args.k <= 0) {
    return [];
  }

  // Embedido en un solo batch: pregunta primero, chunks después.
  const textos = [args.pregunta, ...args.chunks.map((c) => c.texto)];
  const resp = await args.embeddingsRouter.embeddear({ textos, familia: 'text' });
  const vectores = resp.vectores;
  const vPregunta = vectores[0];
  if (vPregunta === undefined) {
    return [];
  }

  const conSim: ChunkConSimilitud[] = [];
  for (let i = 0; i < args.chunks.length; i++) {
    const v = vectores[i + 1];
    const chunk = args.chunks[i];
    if (v === undefined || chunk === undefined) continue;
    const sim = similitudCoseno(vPregunta, v);
    conSim.push({ chunk, similitud: sim });
  }

  // Orden descendente; chunks con similitud 0 quedan al final.
  conSim.sort((a, b) => b.similitud - a.similitud);
  return conSim.slice(0, args.k);
}

/**
 * Similitud coseno entre dos vectores. Devuelve 0 si alguno tiene
 * norma 0 (caso de vector nulo). Resultado acotado a `[-1, 1]`.
 */
export function similitudCoseno(a: ReadonlyArray<number>, b: ReadonlyArray<number>): number {
  const n = Math.min(a.length, b.length);
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < n; i++) {
    const ai = a[i] ?? 0;
    const bi = b[i] ?? 0;
    dot += ai * bi;
    na += ai * ai;
    nb += bi * bi;
  }
  if (na === 0 || nb === 0) return 0;
  const sim = dot / (Math.sqrt(na) * Math.sqrt(nb));
  // Acotar por seguridad numérica IEEE-754.
  if (sim > 1) return 1;
  if (sim < -1) return -1;
  return sim;
}
