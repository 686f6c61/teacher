/**
 * Tests del orquestador de embeddings (HU-36).
 *
 * Toma un array de chunks, llama al `teacher-embeddings-router` por
 * familia (text/code) y persiste los vectores en `chunks_vec` mas
 * los metadatos en `chunks`. Idempotencia: re-llamar sobre los mismos
 * chunks sobrescribe vectores en `chunks_vec` (eso ya es responsabilidad
 * del consumidor; este modulo asume que solo se llama una vez por chunk).
 */

import {
  crearBackendVoyageMock,
  crearEmbeddingsRouter,
} from '@uni-686f6c61/teacher-embeddings-router';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { insertarChunk, type RegistroChunk } from '../store/chunks.js';
import { abrirStore, type Store } from '../store/db.js';
import { insertarSource } from '../store/sources.js';
import { indexarLote } from './batch.js';

function chunkEjemplo(
  idx: number,
  contentType: RegistroChunk['contentType'] = 'text',
): RegistroChunk {
  const id = `chunk-${idx.toString().padStart(60, '0')}`;
  return {
    id,
    sourceId: 'src-1',
    chunkIdx: idx,
    fingerprint: id,
    content: `contenido del chunk ${idx}`,
    contentType,
    lang: 'es',
    sectionPath: 'Tema 1',
    needsReview: false,
    metadata: {},
  };
}

describe('indexarLote', () => {
  let store: Store;

  beforeEach(() => {
    store = abrirStore({ ruta: ':memory:', dimEmbeddings: 1024 });
    insertarSource(store, {
      id: 'src-1',
      ruta: '/tmp/x.pdf',
      tipo: 'pdf-digital',
      fingerprint: '0'.repeat(64),
      fechaIngesta: '2026-05-11T18:00:00Z',
      status: 'processing',
      metadata: {},
    });
  });
  afterEach(() => store.cerrar());

  it('indexa N chunks de texto con el backend de family=text', async () => {
    const chunks = [chunkEjemplo(0), chunkEjemplo(1), chunkEjemplo(2)];
    for (const c of chunks) insertarChunk(store, c);
    const router = crearEmbeddingsRouter({
      asignaturaId: 'mate-1',
      backendTexto: 'voyage-4-large',
      crearBackendPersonalizado: () => crearBackendVoyageMock({ modelo: 'voyage-4-large' }),
    });
    const res = await indexarLote(store, router, chunks);
    expect(res.indexados).toBe(3);
    const total = store.conexion().prepare('SELECT COUNT(*) AS n FROM chunks_vec').get() as {
      n: number;
    };
    expect(total.n).toBe(3);
  });

  it('rellena chunks.model_embedding, dim y embedded_at', async () => {
    const c = chunkEjemplo(0);
    insertarChunk(store, c);
    const router = crearEmbeddingsRouter({
      asignaturaId: 'mate-1',
      backendTexto: 'voyage-4-large',
      crearBackendPersonalizado: () => crearBackendVoyageMock({ modelo: 'voyage-4-large' }),
    });
    await indexarLote(store, router, [c]);
    const fila = store
      .conexion()
      .prepare('SELECT model_embedding, dim, embedded_at FROM chunks WHERE id = ?')
      .get(c.id) as { model_embedding: string; dim: number; embedded_at: string };
    expect(fila.model_embedding).toBe('voyage-4-large');
    expect(fila.dim).toBe(1024);
    expect(fila.embedded_at).toMatch(/^2/);
  });

  it('admite array vacio sin lanzar y devuelve indexados=0', async () => {
    const router = crearEmbeddingsRouter({
      asignaturaId: 'mate-1',
      backendTexto: 'voyage-4-large',
      crearBackendPersonalizado: () => crearBackendVoyageMock({ modelo: 'voyage-4-large' }),
    });
    const res = await indexarLote(store, router, []);
    expect(res.indexados).toBe(0);
  });

  it('separa por familia: chunks code van al backend code', async () => {
    const c0 = chunkEjemplo(0, 'text');
    const c1 = chunkEjemplo(1, 'code');
    insertarChunk(store, c0);
    insertarChunk(store, c1);
    const router = crearEmbeddingsRouter({
      asignaturaId: 'mate-1',
      backendTexto: 'voyage-4-large',
      backendCodigo: 'voyage-code-3',
      crearBackendPersonalizado: (id) =>
        id === 'voyage-code-3'
          ? crearBackendVoyageMock({ modelo: 'voyage-code-3' })
          : crearBackendVoyageMock({ modelo: 'voyage-4-large' }),
    });
    const res = await indexarLote(store, router, [c0, c1]);
    expect(res.indexados).toBe(2);
    const fila = store.conexion().prepare('SELECT COUNT(*) AS n FROM chunks_vec').get() as {
      n: number;
    };
    expect(fila.n).toBe(2);
  });
});
