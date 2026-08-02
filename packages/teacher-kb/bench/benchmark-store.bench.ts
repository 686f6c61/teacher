/**
 * @bench @uni-686f6c61/teacher-kb/store
 *
 * Benchmarks de latencia del almacen SQLite + sqlite-vec.
 *
 * Escenarios:
 * 1. apertura_store           — abrirStore en disco (pragma + migracion 001 + chunks_vec).
 * 2. insercion_individual     — insertarChunk + insertarEmbedding sin transaccion explícita.
 * 3. insercion_batch_10       — lote de 10 chunks en una transaccion.
 * 4. insercion_batch_50       — lote de 50 chunks en una transaccion.
 * 5. insercion_batch_100      — lote de 100 chunks en una transaccion.
 * 6. busqueda_top5_50vecs     — buscarChunksPorSimilitud, corpus 50 vectores.
 * 7. busqueda_top10_500vecs   — buscarChunksPorSimilitud, corpus 500 vectores.
 * 8. busqueda_top10_1000vecs  — buscarChunksPorSimilitud, corpus 1000 vectores.
 * 9. busqueda_top50_1000vecs  — mismo corpus, k=50.
 *
 * Umbrales esperados (medidos en este entorno):
 *   - abrirStore:              < 10 ms
 *   - insercion individual:    < 0.5 ms/chunk
 *   - insercion batch 100:     < 10 ms total
 *   - busqueda top-10 (1000):  < 2 ms
 *
 * Ejecucion:
 *   pnpm exec vitest bench --run
 */

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, bench, describe } from 'vitest';
import { fingerprintTextoNormalizado } from '../src/ingest/fingerprint.js';
import {
  buscarChunksPorSimilitud,
  insertarChunk,
  insertarEmbedding,
  type RegistroChunk,
} from '../src/store/chunks.js';
import { abrirStore, type Store } from '../src/store/db.js';
import { insertarSource } from '../src/store/sources.js';

const DIM = 384;

// Vector determinista de dimensión 384.
function vectorSin(semilla: number): number[] {
  return Array.from({ length: DIM }, (_, i) => Math.sin(semilla + i * 0.01));
}

function vectorCos(semilla: number): number[] {
  return Array.from({ length: DIM }, (_, i) => Math.cos(semilla + i * 0.01));
}

function registroChunk(id: string, sourceId: string, idx: number): RegistroChunk {
  return {
    id,
    sourceId,
    chunkIdx: idx,
    fingerprint: fingerprintTextoNormalizado(`bench-${id}`),
    content: `Contenido academico del chunk ${idx} del corpus de referencia para benchmark de rendimiento.`,
    contentType: 'text',
    lang: 'es',
    needsReview: false,
    metadata: {},
  };
}

// ---------------------------------------------------------------------------
// 1. Apertura del store (incluye pragma + migracion 001 + chunks_vec)
// ---------------------------------------------------------------------------

describe('Store — apertura y migracion', () => {
  const dirs: string[] = [];

  afterAll(() => {
    for (const d of dirs) {
      rmSync(d, { recursive: true, force: true });
    }
  });

  bench('abrirStore en disco (pragma + migracion 001 + chunks_vec)', () => {
    const dir = mkdtempSync(join(tmpdir(), 'bench-open-'));
    dirs.push(dir);
    const store = abrirStore({ ruta: join(dir, 'kb.sqlite'), dimEmbeddings: DIM });
    store.cerrar();
  });

  bench('abrirStore en :memory:', () => {
    const store = abrirStore({ ruta: ':memory:', dimEmbeddings: DIM });
    store.cerrar();
  });
});

// ---------------------------------------------------------------------------
// 2. Inserciones: individual vs batch
// ---------------------------------------------------------------------------

describe('Store — inserciones chunk + embedding', () => {
  let store: Store;
  let dir: string;
  let insertCounter = 0;

  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'bench-insert-'));
    store = abrirStore({ ruta: join(dir, 'kb.sqlite'), dimEmbeddings: DIM });
    insertarSource(store, {
      id: 'src-bench',
      ruta: '/bench/corpus.pdf',
      tipo: 'pdf-digital',
      fingerprint: 'fp-bench-insert',
      fechaIngesta: new Date().toISOString(),
      status: 'processing',
      metadata: {},
    });
  });

  afterAll(() => {
    store.cerrar();
    rmSync(dir, { recursive: true, force: true });
  });

  bench('insercion individual: 1 chunk + embedding (sin transaccion)', () => {
    const id = `c-solo-${insertCounter++}`;
    insertarChunk(store, registroChunk(id, 'src-bench', insertCounter));
    insertarEmbedding(store, id, vectorSin(insertCounter));
  });

  bench('insercion batch: lote de 10 chunks en 1 transaccion', () => {
    const base = insertCounter;
    insertCounter += 10;
    store.conexion().transaction(() => {
      for (let i = 0; i < 10; i++) {
        const id = `c-b10-${base + i}`;
        insertarChunk(store, registroChunk(id, 'src-bench', base + i));
        insertarEmbedding(store, id, vectorSin(base + i));
      }
    })();
  });

  bench('insercion batch: lote de 50 chunks en 1 transaccion', () => {
    const base = insertCounter;
    insertCounter += 50;
    store.conexion().transaction(() => {
      for (let i = 0; i < 50; i++) {
        const id = `c-b50-${base + i}`;
        insertarChunk(store, registroChunk(id, 'src-bench', base + i));
        insertarEmbedding(store, id, vectorSin(base + i));
      }
    })();
  });

  bench('insercion batch: lote de 100 chunks en 1 transaccion', () => {
    const base = insertCounter;
    insertCounter += 100;
    store.conexion().transaction(() => {
      for (let i = 0; i < 100; i++) {
        const id = `c-b100-${base + i}`;
        insertarChunk(store, registroChunk(id, 'src-bench', base + i));
        insertarEmbedding(store, id, vectorSin(base + i));
      }
    })();
  });
});

// ---------------------------------------------------------------------------
// 3. Busqueda vectorial con distintos tamaños de corpus
// ---------------------------------------------------------------------------

describe('Store — busqueda vectorial top-K (sqlite-vec)', () => {
  let store50: Store;
  let store500: Store;
  let store1000: Store;
  let dirs: string[] = [];
  const queryVec = vectorCos(42);

  function poblarStore(store: Store, n: number, sourceId: string): void {
    insertarSource(store, {
      id: sourceId,
      ruta: '/bench/corpus.pdf',
      tipo: 'pdf-digital',
      fingerprint: `fp-${sourceId}`,
      fechaIngesta: new Date().toISOString(),
      status: 'indexed',
      metadata: {},
    });
    store.conexion().transaction(() => {
      for (let i = 0; i < n; i++) {
        const id = `c-${sourceId}-${i}`;
        insertarChunk(store, registroChunk(id, sourceId, i));
        insertarEmbedding(store, id, vectorSin(i));
      }
    })();
  }

  beforeAll(() => {
    const d50 = mkdtempSync(join(tmpdir(), 'bench-s50-'));
    const d500 = mkdtempSync(join(tmpdir(), 'bench-s500-'));
    const d1000 = mkdtempSync(join(tmpdir(), 'bench-s1000-'));
    dirs = [d50, d500, d1000];

    store50 = abrirStore({ ruta: join(d50, 'kb.sqlite'), dimEmbeddings: DIM });
    store500 = abrirStore({ ruta: join(d500, 'kb.sqlite'), dimEmbeddings: DIM });
    store1000 = abrirStore({ ruta: join(d1000, 'kb.sqlite'), dimEmbeddings: DIM });

    poblarStore(store50, 50, 'src-50');
    poblarStore(store500, 500, 'src-500');
    poblarStore(store1000, 1000, 'src-1000');
  });

  afterAll(() => {
    store50.cerrar();
    store500.cerrar();
    store1000.cerrar();
    for (const d of dirs) {
      rmSync(d, { recursive: true, force: true });
    }
  });

  bench('busqueda top-5 sobre corpus de 50 vectores', () => {
    buscarChunksPorSimilitud(store50, queryVec, 5);
  });

  bench('busqueda top-10 sobre corpus de 500 vectores', () => {
    buscarChunksPorSimilitud(store500, queryVec, 10);
  });

  bench('busqueda top-10 sobre corpus de 1000 vectores', () => {
    buscarChunksPorSimilitud(store1000, queryVec, 10);
  });

  bench('busqueda top-50 sobre corpus de 1000 vectores', () => {
    buscarChunksPorSimilitud(store1000, queryVec, 50);
  });
});
