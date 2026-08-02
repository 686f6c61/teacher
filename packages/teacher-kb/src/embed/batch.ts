/**
 * @module @uni-686f6c61/teacher-kb/embed/batch
 *
 * Orquestador del paso 3 del pipeline (HU-36): toma una lista de chunks
 * ya persistidos en `chunks`, los agrupa por familia (text/code) y los
 * envia al `EmbeddingsRouter` de fase 1. Persiste los vectores en
 * `chunks_vec` y los metadatos en `chunks.model_embedding/dim/embedded_at`.
 *
 * No emite eventos del bus en este slice (CHUNK_INDEXED se emitira
 * desde la fachada `crearKB(...)` cuando exista, mini-iteracion siguiente).
 *
 */

import type { EmbeddingsRouter, FamiliaContenido } from '@uni-686f6c61/teacher-embeddings-router';
import {
  actualizarEmbeddingMetadatos,
  insertarEmbedding,
  type RegistroChunk,
} from '../store/chunks.js';
import type { Store } from '../store/db.js';

export interface ResultadoIndexarLote {
  readonly indexados: number;
  /** Familia procesada cuando la lista era homogenea; 'mixto' si habia ambas. */
  readonly familia: FamiliaContenido | 'mixto';
  /** Modelo usado para texto (si hubo chunks de texto). */
  readonly modelo?: string;
  readonly dim?: number;
}

/** content_types que se procesan como familia 'code'. */
const CONTENT_TYPES_CODIGO = new Set<RegistroChunk['contentType']>(['code']);

function familiaDelChunk(c: RegistroChunk): FamiliaContenido {
  return CONTENT_TYPES_CODIGO.has(c.contentType) ? 'code' : 'text';
}

/**
 * Indexa un lote de chunks. Agrupa por familia (text/code) y envía un
 * solo batch por familia al backend correspondiente del router.
 *
 * La persistencia de vectores y metadatos se hace dentro de una
 * transacción por familia: si el backend falla, no quedan estados
 * parciales en el store.
 *
 * @param store - Store abierto. Su `dimEmbeddings()` debe coincidir con la
 *   dimensión que produce el backend activo del router.
 * @param router - `EmbeddingsRouter` de fase 1 ya configurado.
 * @param chunks - Lista de chunks a indexar. Puede ser vacía (devuelve
 *   `{ indexados: 0, familia: 'text' }` sin llamar al router).
 * @returns Resumen del lote: número de chunks indexados, familia, modelo y dimensión.
 * @throws Error si el router devuelve un número de vectores distinto al de
 *   chunks del lote.
 *
 * @example
 * const resultado = await indexarLote(store, embeddingsRouter, misChunks);
 * console.log(`${resultado.indexados} chunks con ${resultado.modelo ?? 'mock'}`);
 */
export async function indexarLote(
  store: Store,
  router: EmbeddingsRouter,
  chunks: ReadonlyArray<RegistroChunk>,
): Promise<ResultadoIndexarLote> {
  if (chunks.length === 0) {
    return { indexados: 0, familia: 'text' };
  }
  const grupos = new Map<FamiliaContenido, RegistroChunk[]>();
  for (const c of chunks) {
    const fam = familiaDelChunk(c);
    let g = grupos.get(fam);
    if (g === undefined) {
      g = [];
      grupos.set(fam, g);
    }
    g.push(c);
  }

  let indexados = 0;
  let modelo: string | undefined;
  let dim: number | undefined;
  for (const [familia, lista] of grupos) {
    if (lista.length === 0) continue;
    const respuesta = await router.embeddear({
      textos: lista.map((c) => c.content),
      familia,
    });
    if (respuesta.vectores.length !== lista.length) {
      throw new Error(
        `Backend devolvio ${respuesta.vectores.length} vectores para ${lista.length} chunks`,
      );
    }
    const ahora = new Date().toISOString();
    // Persistir en transaccion para evitar estados parciales.
    const conexion = store.conexion();
    conexion.transaction(() => {
      for (let i = 0; i < lista.length; i++) {
        const chunk = lista[i];
        const vector = respuesta.vectores[i];
        if (chunk === undefined || vector === undefined) continue;
        insertarEmbedding(store, chunk.id, vector as ReadonlyArray<number>);
        actualizarEmbeddingMetadatos(store, chunk.id, {
          modelo: respuesta.modelo,
          dim: respuesta.dim,
          embeddedAt: ahora,
        });
        indexados++;
      }
    })();
    if (familia === 'text') {
      modelo = respuesta.modelo;
      dim = respuesta.dim;
    } else if (modelo === undefined) {
      modelo = respuesta.modelo;
      dim = respuesta.dim;
    }
  }

  const familiaFinal: FamiliaContenido | 'mixto' =
    grupos.size > 1 ? 'mixto' : ([...grupos.keys()][0] ?? 'text');
  return {
    indexados,
    familia: familiaFinal,
    ...(modelo !== undefined && { modelo }),
    ...(dim !== undefined && { dim }),
  };
}
