/**
 * Tests de integracion del pipeline completo: proponerTaxonomia ->
 * revisarTaxonomia con store real + router mock + ui mock.
 */

import { CODIGOS_ERROR, crearEventBus } from '@uni-686f6c61/core';
import type { RespuestaRouter, Router } from '@uni-686f6c61/teacher-llm-router';
import { describe, expect, it } from 'vitest';
import { kbTaxonomiaValidada, proponerTaxonomia, revisarTaxonomia } from './api.js';
import { comoFase2 } from './events/topics.js';
import { abrirStore } from './store/db.js';

function crearRouterMockTitulado(titulos: ReadonlyArray<string>): Router {
  let i = 0;
  const presup = {
    acumuladoUsd: 0,
    maxUsd: 5,
    ratio: 0,
    excedido: false,
    aviso80Disparado: false,
  };
  return {
    async chat() {
      const titulo = titulos[i % titulos.length] ?? 'tema generico';
      i += 1;
      const resp = {
        texto: JSON.stringify({
          titulo,
          descripcion: 'fundamentos suficientes',
          confianza: 0.9,
        }),
        tokensEntrada: 0,
        tokensSalida: 0,
        modeloUsado: 'mock',
        proveedorUsado: 'ollama-local' as const,
        proveedoresIntentados: ['ollama-local' as const],
        fallbacksAplicados: 0,
        costeUsd: 0,
        modeloDeFacturacion: { entrada_por_1M: 0, salida_por_1M: 0 },
        fecha: '2026-05-11T00:00:00Z',
        decisiones: [],
        presupuesto: presup,
      };
      return resp as unknown as RespuestaRouter;
    },
    estadoPresupuesto() {
      return presup;
    },
  } as unknown as Router;
}

function fixtureKb(): { storeAbierto: ReturnType<typeof abrirStore>; numChunks: number } {
  const store = abrirStore({ ruta: ':memory:', dimEmbeddings: 384 });
  const db = store.conexion();
  db.prepare(
    "INSERT INTO sources (id, ruta, tipo, fingerprint, fecha_ingesta) VALUES ('src-1', '/dev/null', 'pdf-digital', 'f0', strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))",
  ).run();
  // 9 chunks en 3 clusters claros: vectores muy similares dentro de cada cluster.
  const stmt = db.prepare(
    "INSERT INTO chunks (id, source_id, chunk_idx, fingerprint, content, content_type, lang, model_embedding, dim, embedded_at, needs_review, metadata_json) VALUES (?, 'src-1', ?, ?, ?, 'text', 'es', 'mock', 384, '2026-05-11T00:00:00Z', 0, '{}')",
  );
  const stmtVec = db.prepare('INSERT INTO chunks_vec (chunk_id, embedding) VALUES (?, ?)');
  function v(centro: number, ruido: number, dim: number): Float32Array {
    const out = new Float32Array(dim);
    out[centro] = 1.0;
    if (centro + 1 < dim) out[centro + 1] = ruido * 0.01;
    return out;
  }
  for (let i = 0; i < 9; i++) {
    const cluster = Math.floor(i / 3);
    const id = `c${i + 1}`;
    stmt.run(id, i, `fp${i}`, `texto clase ${cluster} item ${i % 3}`);
    const buf = v(cluster, i % 3, 384);
    stmtVec.run(id, Buffer.from(buf.buffer));
  }
  return { storeAbierto: store, numChunks: 9 };
}

describe('proponerTaxonomia + revisarTaxonomia - pipeline completo', () => {
  it('pipeline E2E: propone y luego valida con decisiones precanonadas', async () => {
    const { storeAbierto: store } = fixtureKb();
    const bus = comoFase2(crearEventBus());
    const router = crearRouterMockTitulado([
      'logica proposicional',
      'logica de predicados',
      'teoria de conjuntos',
    ]);

    const propuesta = await proponerTaxonomia({
      asignaturaId: 'asig-1',
      cursoId: 'curso-1',
      deps: { store, bus, llmRouter: router },
      parametrosHdbscan: { minClusterSize: 3, minSamples: 3, seed: 42 },
    });
    expect(propuesta.temas.length).toBeGreaterThanOrEqual(1);

    // Validacion headless: aceptar todos los temas.
    const decisiones = propuesta.temas.map((t) => ({ kind: 'aceptar' as const, topicId: t.id }));
    const validada = await revisarTaxonomia({
      taxonomiaId: propuesta.taxonomiaId,
      decisiones,
      deps: { store, bus },
    });
    expect(validada.taxonomiaValidada).toBe(true);
    store.cerrar();
  });
});

describe('kbTaxonomiaValidada', () => {
  it('false para taxonomia proposed', async () => {
    const { storeAbierto: store } = fixtureKb();
    const bus = comoFase2(crearEventBus());
    const router = crearRouterMockTitulado(['tema uno', 'tema dos', 'tema tres']);
    const propuesta = await proponerTaxonomia({
      asignaturaId: 'a1',
      cursoId: 'c1',
      deps: { store, bus, llmRouter: router },
    });
    expect(kbTaxonomiaValidada(store, propuesta.taxonomiaId)).toBe(false);
    store.cerrar();
  });

  it('true tras validar', async () => {
    const { storeAbierto: store } = fixtureKb();
    const bus = comoFase2(crearEventBus());
    const router = crearRouterMockTitulado(['tema uno', 'tema dos', 'tema tres']);
    const propuesta = await proponerTaxonomia({
      asignaturaId: 'a1',
      cursoId: 'c1',
      deps: { store, bus, llmRouter: router },
    });
    await revisarTaxonomia({
      taxonomiaId: propuesta.taxonomiaId,
      decisiones: propuesta.temas.map((t) => ({ kind: 'aceptar', topicId: t.id })),
      deps: { store, bus },
    });
    expect(kbTaxonomiaValidada(store, propuesta.taxonomiaId)).toBe(true);
    store.cerrar();
  });

  it('false si la taxonomia no existe', async () => {
    const { storeAbierto: store } = fixtureKb();
    expect(kbTaxonomiaValidada(store, 'inexistente')).toBe(false);
    store.cerrar();
  });

  it('strict: lanza KB_TAXONOMIA_NO_VALIDADA si la taxonomia existe pero está proposed', async () => {
    const { storeAbierto: store } = fixtureKb();
    const bus = comoFase2(crearEventBus());
    const router = crearRouterMockTitulado(['tema uno', 'tema dos', 'tema tres']);
    const propuesta = await proponerTaxonomia({
      asignaturaId: 'a1',
      cursoId: 'c1',
      deps: { store, bus, llmRouter: router },
    });
    expect(() => kbTaxonomiaValidada(store, propuesta.taxonomiaId, { strict: true })).toThrowError(
      expect.objectContaining({ codigo: CODIGOS_ERROR.KB_TAXONOMIA_NO_VALIDADA }),
    );
    store.cerrar();
  });

  it('strict: lanza KB_TAXONOMIA_NO_VALIDADA también cuando la taxonomia no existe', async () => {
    const { storeAbierto: store } = fixtureKb();
    expect(() => kbTaxonomiaValidada(store, 'inexistente', { strict: true })).toThrowError(
      expect.objectContaining({ codigo: CODIGOS_ERROR.KB_TAXONOMIA_NO_VALIDADA }),
    );
    store.cerrar();
  });
});

describe('buscarConocimiento / registrarArtefacto / consultarArtefacto (HU-38 + HU-44)', () => {
  it('buscarConocimiento envuelve buscarHibrido y respeta sus decisiones', async () => {
    const store = abrirStore({ ruta: ':memory:', dimEmbeddings: 4 });
    // Insertar 2 chunks indexados a la vez en chunks_vec y FTS.
    const { insertarSource } = await import('./store/sources.js');
    const { insertarChunk, insertarEmbedding } = await import('./store/chunks.js');
    const { buscarConocimiento } = await import('./api.js');
    insertarSource(store, {
      id: 'src-1',
      ruta: '/tmp/x.pdf',
      tipo: 'pdf-digital',
      fingerprint: '1'.repeat(64),
      fechaIngesta: '2026-05-12T00:00:00Z',
      status: 'indexed',
      metadata: {},
    });
    insertarChunk(store, {
      id: 'c-a',
      sourceId: 'src-1',
      chunkIdx: 0,
      fingerprint: 'a'.repeat(64),
      content: 'función ordenar la lista de elementos',
      contentType: 'text',
      lang: 'es',
      needsReview: false,
      metadata: {},
    });
    insertarChunk(store, {
      id: 'c-b',
      sourceId: 'src-1',
      chunkIdx: 1,
      fingerprint: 'b'.repeat(64),
      content: 'sin relación temática alguna',
      contentType: 'text',
      lang: 'es',
      needsReview: false,
      metadata: {},
    });
    insertarEmbedding(store, 'c-a', [1, 0, 0, 0]);
    insertarEmbedding(store, 'c-b', [0, 1, 0, 0]);
    const r = await buscarConocimiento({
      query: 'función ordenar',
      queryEmbedding: [1, 0, 0, 0],
      topK: 2,
      deps: { store },
    });
    expect(r.resultados[0]?.chunkId).toBe('c-a');
    expect(r.decisiones.alphaEfectivo).toBeCloseTo(0.7);
    store.cerrar();
  });

  it('registrarArtefacto + consultarArtefacto: round-trip funcional', async () => {
    const store = abrirStore({ ruta: ':memory:', dimEmbeddings: 4 });
    const { insertarSource } = await import('./store/sources.js');
    const { insertarChunk } = await import('./store/chunks.js');
    const { registrarArtefacto, consultarArtefacto } = await import('./api.js');
    insertarSource(store, {
      id: 'src-1',
      ruta: '/tmp/x.pdf',
      tipo: 'pdf-digital',
      fingerprint: '1'.repeat(64),
      fechaIngesta: '2026-05-12T00:00:00Z',
      status: 'indexed',
      metadata: {},
    });
    insertarChunk(store, {
      id: 'ch-x',
      sourceId: 'src-1',
      chunkIdx: 0,
      fingerprint: 'a'.repeat(64),
      content: 'contenido x',
      contentType: 'text',
      lang: 'es',
      needsReview: false,
      metadata: {},
    });
    const uuid = '44444444-4444-4444-8444-444444444444';
    const reg = registrarArtefacto({
      artifactId: uuid,
      kind: 'test',
      sourceModule: 'fase4/generador',
      chunkIds: ['ch-x'],
      deps: { store },
    });
    expect(reg.artifactId).toBe(uuid);
    const consulta = consultarArtefacto({ artifactId: uuid, deps: { store } });
    expect(consulta.artefacto.artifactId).toBe(uuid);
    expect(consulta.chunks).toHaveLength(1);
    store.cerrar();
  });

  it('consultarArtefacto lanza KB_MANIFIESTO_ARTEFACTO_NO_ENCONTRADO si el artefacto no existe', async () => {
    const store = abrirStore({ ruta: ':memory:', dimEmbeddings: 4 });
    const { consultarArtefacto } = await import('./api.js');
    expect(() =>
      consultarArtefacto({
        artifactId: '55555555-5555-4555-8555-555555555555',
        deps: { store },
      }),
    ).toThrowError(
      expect.objectContaining({
        codigo: CODIGOS_ERROR.KB_MANIFIESTO_ARTEFACTO_NO_ENCONTRADO,
      }),
    );
    store.cerrar();
  });
});
