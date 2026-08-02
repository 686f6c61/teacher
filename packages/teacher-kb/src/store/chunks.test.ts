/**
 * Tests del repositorio de `chunks` y de la persistencia en `chunks_vec`
 * (sqlite-vec). Demuestra que el ciclo de indexado funciona:
 *
 *   1. Insertar fuente.
 *   2. Insertar chunk.
 *   3. Persistir vector en chunks_vec.
 *   4. Buscar el chunk por similitud (vec_distance_cosine).
 *
 * HU-37 (almacenamiento), HU-38 (busqueda hibrida -- aqui solo la rama
 * vectorial; FTS5 ya queda lista por la migracion).
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  actualizarEmbeddingMetadatos,
  buscarChunkPorId,
  buscarChunksPorFingerprint,
  buscarChunksPorSimilitud,
  contarChunks,
  insertarChunk,
  insertarEmbedding,
  type RegistroChunk,
} from './chunks.js';
import { abrirStore, type Store } from './db.js';
import { insertarSource, type RegistroSource } from './sources.js';

function fuenteEjemplo(over: Partial<RegistroSource> = {}): RegistroSource {
  return {
    id: 'src-1',
    ruta: '/tmp/x.pdf',
    tipo: 'pdf-digital',
    fingerprint: '1'.repeat(64),
    fechaIngesta: '2026-05-11T18:00:00Z',
    status: 'processing',
    metadata: {},
    ...over,
  };
}

function chunkEjemplo(over: Partial<RegistroChunk> = {}): RegistroChunk {
  return {
    id: `c-${'a'.repeat(62)}`,
    sourceId: 'src-1',
    chunkIdx: 0,
    fingerprint: 'c'.repeat(64),
    content: 'Formula importante: E = m c^2',
    contentType: 'text',
    lang: 'es',
    page: 1,
    sectionPath: '1.1',
    needsReview: false,
    metadata: {},
    ...over,
  };
}

describe('chunks repo', () => {
  let store: Store;
  beforeEach(() => {
    store = abrirStore({ ruta: ':memory:', dimEmbeddings: 4 });
    insertarSource(store, fuenteEjemplo());
  });
  afterEach(() => {
    store.cerrar();
  });

  it('inserta un chunk y lo recupera por id', () => {
    const c = chunkEjemplo();
    insertarChunk(store, c);
    const leido = buscarChunkPorId(store, c.id);
    expect(leido?.content).toBe(c.content);
    expect(leido?.contentType).toBe('text');
    expect(leido?.page).toBe(1);
  });

  it('cuenta chunks por source_id', () => {
    insertarChunk(store, chunkEjemplo({ id: 'c1', chunkIdx: 0, fingerprint: 'a'.repeat(64) }));
    insertarChunk(store, chunkEjemplo({ id: 'c2', chunkIdx: 1, fingerprint: 'b'.repeat(64) }));
    expect(contarChunks(store, 'src-1')).toBe(2);
    expect(contarChunks(store, 'src-otro')).toBe(0);
  });

  it('insertEmbedding persiste el vector en chunks_vec', () => {
    const c = chunkEjemplo();
    insertarChunk(store, c);
    insertarEmbedding(store, c.id, [0.1, 0.2, 0.3, 0.4]);
    const fila = store
      .conexion()
      .prepare('SELECT chunk_id FROM chunks_vec WHERE chunk_id = ?')
      .get(c.id) as { chunk_id: string } | undefined;
    expect(fila?.chunk_id).toBe(c.id);
  });

  it('rechaza vectores cuya dimension no coincide con la del store', () => {
    const c = chunkEjemplo();
    insertarChunk(store, c);
    expect(() => insertarEmbedding(store, c.id, [0.1, 0.2, 0.3])).toThrow();
    expect(() => insertarEmbedding(store, c.id, [0.1, 0.2, 0.3, 0.4, 0.5])).toThrow();
  });

  it('actualizarEmbeddingMetadatos rellena modelo/dim/embedded_at', () => {
    const c = chunkEjemplo();
    insertarChunk(store, c);
    actualizarEmbeddingMetadatos(store, c.id, {
      modelo: 'paraphrase-multilingual-MiniLM-L12-v2',
      dim: 384,
      embeddedAt: '2026-05-11T19:00:00Z',
    });
    const leido = buscarChunkPorId(store, c.id);
    expect(leido?.modelEmbedding).toBe('paraphrase-multilingual-MiniLM-L12-v2');
    expect(leido?.dim).toBe(384);
    expect(leido?.embeddedAt).toBe('2026-05-11T19:00:00Z');
  });

  it('busca chunks por similitud vectorial (top-k)', () => {
    const c1 = chunkEjemplo({ id: `c-a${'a'.repeat(60)}`, fingerprint: 'a'.repeat(64) });
    const c2 = chunkEjemplo({
      id: `c-b${'b'.repeat(60)}`,
      chunkIdx: 1,
      fingerprint: 'b'.repeat(64),
      content: 'Otro chunk muy distinto',
    });
    insertarChunk(store, c1);
    insertarChunk(store, c2);
    insertarEmbedding(store, c1.id, [1, 0, 0, 0]);
    insertarEmbedding(store, c2.id, [0, 1, 0, 0]);

    const resultados = buscarChunksPorSimilitud(store, [1, 0, 0, 0], 2);
    expect(resultados).toHaveLength(2);
    // c1 debe ser el mas cercano
    expect(resultados[0]?.chunkId).toBe(c1.id);
    // las distancias son no negativas
    expect(resultados[0]?.distancia).toBeGreaterThanOrEqual(0);
  });

  it('busca chunks por fingerprint (sin colisiones tras UNIQUE)', () => {
    const c = chunkEjemplo({ fingerprint: 'd'.repeat(64) });
    insertarChunk(store, c);
    const matches = buscarChunksPorFingerprint(store, 'd'.repeat(64));
    expect(matches).toHaveLength(1);
    expect(matches[0]?.id).toBe(c.id);
  });
});

describe('sanitizarQueryFts (TM2-20, TM2-21)', () => {
  it('extrae solo letras unicode, dígitos, espacios y guion', async () => {
    const { sanitizarQueryFts } = await import('./chunks.js');
    const r = sanitizarQueryFts('función ordenar');
    expect(r.aplicable).toBe(true);
    expect(r.tokens).toContain('función');
    expect(r.tokens).toContain('ordenar');
  });

  it('descarta operadores FTS5 (MATCH, OR, comillas) tratándolos como tokens normales', async () => {
    const { sanitizarQueryFts } = await import('./chunks.js');
    const r = sanitizarQueryFts('MATCH "OR 1=1"');
    expect(r.aplicable).toBe(true);
    // 1=1 ya no tiene caracteres especiales tras sanitizar, queda como tokens
    // de letras/numeros separados; cualquier operador FTS5 se elimina o se
    // trata como literal en la expresión MATCH final.
    expect(r.expresionFts).not.toContain(':');
    expect(r.expresionFts).not.toContain('NEAR');
    // El resultado se compone con tokens entre comillas dobles → inyección bloqueada.
    expect(r.expresionFts).toMatch(/^"[^"]+"( OR "[^"]+")*$/);
  });

  it('marca aplicable=false si la query queda vacía tras sanitización', async () => {
    const { sanitizarQueryFts } = await import('./chunks.js');
    const r = sanitizarQueryFts('"():*?');
    expect(r.aplicable).toBe(false);
  });

  it('marca aplicable=false si la query es solo espacios', async () => {
    const { sanitizarQueryFts } = await import('./chunks.js');
    const r = sanitizarQueryFts('   ');
    expect(r.aplicable).toBe(false);
  });

  it('trunca queries de más de 1024 chars (TM2-21)', async () => {
    const { sanitizarQueryFts } = await import('./chunks.js');
    const queryLarga = 'a'.repeat(2000);
    const r = sanitizarQueryFts(queryLarga);
    expect(r.truncada).toBe(true);
    expect(r.queryNormalizada.length).toBeLessThanOrEqual(1024);
  });

  it('limita el número de tokens a 8 máximo (TM2-21)', async () => {
    const { sanitizarQueryFts } = await import('./chunks.js');
    const queryMuchosTokens = 't01 t02 t03 t04 t05 t06 t07 t08 t09 t10 t11 t12';
    const r = sanitizarQueryFts(queryMuchosTokens);
    expect(r.tokens.length).toBeLessThanOrEqual(8);
    expect(r.recortada).toBe(true);
  });

  it('descarta tokens demasiado cortos (< 3 chars) y demasiado largos (> 63 chars)', async () => {
    const { sanitizarQueryFts } = await import('./chunks.js');
    const r = sanitizarQueryFts(`a bb ccc ${'x'.repeat(70)} válido`);
    expect(r.tokens).toContain('ccc');
    expect(r.tokens).toContain('válido');
    expect(r.tokens).not.toContain('a');
    expect(r.tokens).not.toContain('bb');
    // El token de 70 chars excede 63 y se descarta.
    expect(r.tokens.some((t) => t.length > 63)).toBe(false);
  });
});

describe('buscarHibrido (HU-38, TM2-22, SF-HU38-01)', () => {
  let store: Store;
  beforeEach(() => {
    store = abrirStore({ ruta: ':memory:', dimEmbeddings: 4 });
    insertarSource(store, fuenteEjemplo());
    const variantes: ReadonlyArray<{
      id: string;
      content: string;
      fingerprint: string;
      vector: ReadonlyArray<number>;
    }> = [
      {
        id: 'c-func-ord',
        content: 'función ordenar permite reorganizar elementos de una lista',
        fingerprint: 'a'.repeat(64),
        vector: [0.9, 0.1, 0.0, 0.0],
      },
      {
        id: 'c-func-bus',
        content: 'función buscar localiza un elemento dentro de un arreglo',
        fingerprint: 'b'.repeat(64),
        vector: [0.8, 0.2, 0.0, 0.0],
      },
      {
        id: 'c-clase-x',
        content: 'la clase abstracta define un contrato sin implementación',
        fingerprint: 'c'.repeat(64),
        vector: [0.0, 0.0, 1.0, 0.0],
      },
      {
        id: 'c-otro',
        content: 'sin relación temática alguna con el tema solicitado',
        fingerprint: 'd'.repeat(64),
        vector: [0.0, 0.0, 0.0, 1.0],
      },
    ];
    for (let i = 0; i < variantes.length; i++) {
      const v = variantes[i];
      if (v === undefined) continue;
      insertarChunk(store, {
        id: v.id,
        sourceId: 'src-1',
        chunkIdx: i,
        fingerprint: v.fingerprint,
        content: v.content,
        contentType: 'text',
        lang: 'es',
        needsReview: false,
        metadata: {},
      });
      insertarEmbedding(store, v.id, v.vector);
    }
  });
  afterEach(() => {
    store.cerrar();
  });

  it('caso feliz: query "función ordenar" sitúa el chunk relevante en el top', async () => {
    const { buscarHibrido } = await import('./chunks.js');
    const r = await buscarHibrido(store, {
      query: 'función ordenar',
      queryEmbedding: [1, 0, 0, 0],
      topK: 3,
    });
    expect(r.resultados.length).toBeGreaterThan(0);
    expect(r.resultados[0]?.chunkId).toBe('c-func-ord');
    expect(r.decisiones.ftsAplicado).toBe(true);
    expect(r.decisiones.vectorAplicado).toBe(true);
  });

  it('sanitiza inputs maliciosos sin inyección (TM2-20: MATCH "OR 1=1")', async () => {
    const { buscarHibrido } = await import('./chunks.js');
    const r = await buscarHibrido(store, {
      query: 'MATCH "OR 1=1"',
      queryEmbedding: [1, 0, 0, 0],
      topK: 2,
    });
    // No lanza ni rompe; degrada o devuelve resultados normales.
    expect(Array.isArray(r.resultados)).toBe(true);
  });

  it('alpha=1.0 → solo vectorial (scoreCombinado == scoreVec)', async () => {
    const { buscarHibrido } = await import('./chunks.js');
    const r = await buscarHibrido(store, {
      query: 'función ordenar',
      queryEmbedding: [1, 0, 0, 0],
      topK: 3,
      alpha: 1.0,
    });
    for (const item of r.resultados) {
      expect(item.score).toBeCloseTo(item.scoreVec, 5);
    }
  });

  it('alpha=0.0 → solo léxico (scoreCombinado == scoreFts)', async () => {
    const { buscarHibrido } = await import('./chunks.js');
    const r = await buscarHibrido(store, {
      query: 'función',
      queryEmbedding: [1, 0, 0, 0],
      topK: 3,
      alpha: 0.0,
    });
    for (const item of r.resultados) {
      expect(item.score).toBeCloseTo(item.scoreFts, 5);
    }
  });

  it('rechaza topK > 100 (TM2-22b → KB_BUSQUEDA_TOPK_INVALIDO)', async () => {
    const { buscarHibrido } = await import('./chunks.js');
    const { CODIGOS_ERROR, esErrorTipado } = await import('@uni-686f6c61/core');
    try {
      await buscarHibrido(store, {
        query: 'función',
        queryEmbedding: [1, 0, 0, 0],
        topK: 500,
      });
      throw new Error('No deberia llegar aqui');
    } catch (e) {
      expect(esErrorTipado(e)).toBe(true);
      if (esErrorTipado(e)) expect(e.codigo).toBe(CODIGOS_ERROR.KB_BUSQUEDA_TOPK_INVALIDO);
    }
  });

  it('rechaza topK no entero (TM2-22b)', async () => {
    const { buscarHibrido } = await import('./chunks.js');
    const { CODIGOS_ERROR, esErrorTipado } = await import('@uni-686f6c61/core');
    try {
      await buscarHibrido(store, {
        query: 'función',
        queryEmbedding: [1, 0, 0, 0],
        topK: 3.5,
      });
      throw new Error('No deberia llegar aqui');
    } catch (e) {
      expect(esErrorTipado(e)).toBe(true);
      if (esErrorTipado(e)) expect(e.codigo).toBe(CODIGOS_ERROR.KB_BUSQUEDA_TOPK_INVALIDO);
    }
  });

  it('rechaza alpha NaN (TM2-22a → KB_BUSQUEDA_ALPHA_INVALIDO)', async () => {
    const { buscarHibrido } = await import('./chunks.js');
    const { CODIGOS_ERROR, esErrorTipado } = await import('@uni-686f6c61/core');
    try {
      await buscarHibrido(store, {
        query: 'función',
        queryEmbedding: [1, 0, 0, 0],
        topK: 3,
        alpha: Number.NaN,
      });
      throw new Error('No deberia llegar aqui');
    } catch (e) {
      expect(esErrorTipado(e)).toBe(true);
      if (esErrorTipado(e)) expect(e.codigo).toBe(CODIGOS_ERROR.KB_BUSQUEDA_ALPHA_INVALIDO);
    }
  });

  it('rechaza alpha Infinity (TM2-22a)', async () => {
    const { buscarHibrido } = await import('./chunks.js');
    const { CODIGOS_ERROR, esErrorTipado } = await import('@uni-686f6c61/core');
    try {
      await buscarHibrido(store, {
        query: 'función',
        queryEmbedding: [1, 0, 0, 0],
        topK: 3,
        alpha: Number.POSITIVE_INFINITY,
      });
      throw new Error('No deberia llegar aqui');
    } catch (e) {
      expect(esErrorTipado(e)).toBe(true);
      if (esErrorTipado(e)) expect(e.codigo).toBe(CODIGOS_ERROR.KB_BUSQUEDA_ALPHA_INVALIDO);
    }
  });

  it('rechaza alpha fuera de [0,1] (TM2-22a)', async () => {
    const { buscarHibrido } = await import('./chunks.js');
    const { CODIGOS_ERROR, esErrorTipado } = await import('@uni-686f6c61/core');
    try {
      await buscarHibrido(store, {
        query: 'función',
        queryEmbedding: [1, 0, 0, 0],
        topK: 3,
        alpha: 1.5,
      });
      throw new Error('No deberia llegar aqui');
    } catch (e) {
      expect(esErrorTipado(e)).toBe(true);
      if (esErrorTipado(e)) expect(e.codigo).toBe(CODIGOS_ERROR.KB_BUSQUEDA_ALPHA_INVALIDO);
    }
  });

  it('query patológica con >>32 tokens se trunca/recorta y no rompe', async () => {
    const { buscarHibrido } = await import('./chunks.js');
    const queryPatologica = Array.from({ length: 60 }, (_, i) => `tok${i}`).join(' ');
    const r = await buscarHibrido(store, {
      query: queryPatologica,
      queryEmbedding: [1, 0, 0, 0],
      topK: 3,
    });
    expect(r.decisiones.queryRecortada).toBe(true);
    expect(Array.isArray(r.resultados)).toBe(true);
  });

  it('query vacía → solo vectorial (degrada con decisiones.fallback="query_invalida")', async () => {
    const { buscarHibrido } = await import('./chunks.js');
    const r = await buscarHibrido(store, {
      query: '',
      queryEmbedding: [1, 0, 0, 0],
      topK: 3,
    });
    expect(r.decisiones.ftsAplicado).toBe(false);
    expect(r.decisiones.vectorAplicado).toBe(true);
    expect(r.decisiones.fallback).toBe('query_invalida');
  });

  it('query con caracteres especiales (sin tokens válidos) → solo vectorial', async () => {
    const { buscarHibrido } = await import('./chunks.js');
    const r = await buscarHibrido(store, {
      query: '"():*?',
      queryEmbedding: [1, 0, 0, 0],
      topK: 3,
    });
    expect(r.decisiones.ftsAplicado).toBe(false);
    expect(r.decisiones.fallback).toBe('query_invalida');
  });

  it('FTS5 sin resultados → cae a solo vectorial con fallback=fts_sin_resultados', async () => {
    const { buscarHibrido } = await import('./chunks.js');
    const r = await buscarHibrido(store, {
      query: 'palabraquenoexisteennada',
      queryEmbedding: [1, 0, 0, 0],
      topK: 3,
    });
    expect(r.decisiones.vectorAplicado).toBe(true);
    expect(r.decisiones.fallback).toBe('fts_sin_resultados');
  });

  it('respeta topK en el límite inferior topK=1', async () => {
    const { buscarHibrido } = await import('./chunks.js');
    const r = await buscarHibrido(store, {
      query: 'función',
      queryEmbedding: [1, 0, 0, 0],
      topK: 1,
    });
    expect(r.resultados.length).toBeLessThanOrEqual(1);
  });

  it('respeta topK en el límite superior topK=100', async () => {
    const { buscarHibrido } = await import('./chunks.js');
    const r = await buscarHibrido(store, {
      query: 'función',
      queryEmbedding: [1, 0, 0, 0],
      topK: 100,
    });
    expect(Array.isArray(r.resultados)).toBe(true);
  });

  it('expone scoreVec y scoreFts normalizados a [0,1]', async () => {
    const { buscarHibrido } = await import('./chunks.js');
    const r = await buscarHibrido(store, {
      query: 'función ordenar',
      queryEmbedding: [1, 0, 0, 0],
      topK: 3,
    });
    for (const item of r.resultados) {
      expect(item.scoreVec).toBeGreaterThanOrEqual(0);
      expect(item.scoreVec).toBeLessThanOrEqual(1);
      expect(item.scoreFts).toBeGreaterThanOrEqual(0);
      expect(item.scoreFts).toBeLessThanOrEqual(1);
      expect(item.score).toBeGreaterThanOrEqual(0);
      expect(item.score).toBeLessThanOrEqual(1);
    }
  });

  it('expone fingerprint y contentPreview (camelCase) en cada resultado', async () => {
    const { buscarHibrido } = await import('./chunks.js');
    const r = await buscarHibrido(store, {
      query: 'función ordenar',
      queryEmbedding: [1, 0, 0, 0],
      topK: 1,
    });
    expect(r.resultados[0]?.fingerprint.length).toBeGreaterThan(0);
    expect(typeof r.resultados[0]?.contentPreview).toBe('string');
    expect(r.resultados[0]?.contentPreview.length).toBeGreaterThan(0);
  });
});

describe('buscarHibrido — filtros (PRD §5.1)', () => {
  let store: Store;

  beforeEach(() => {
    store = abrirStore({ ruta: ':memory:', dimEmbeddings: 4 });
    insertarSource(store, fuenteEjemplo());
    // 4 chunks heterogéneos cubriendo (lang, content_type) y vinculados a temas
    // distintos para validar los tres filtros: topicId, contentType, lang.
    const fixtures: ReadonlyArray<{
      id: string;
      content: string;
      contentType: RegistroChunk['contentType'];
      lang: string;
      fp: string;
      vector: ReadonlyArray<number>;
      topicId: string;
    }> = [
      {
        id: 'c-es-text',
        content: 'función ordenar en español texto plano',
        contentType: 'text',
        lang: 'es',
        fp: 'a'.repeat(64),
        vector: [1, 0, 0, 0],
        topicId: 'tema-03-funciones',
      },
      {
        id: 'c-es-code',
        content: 'función ordenar bloque de código fuente',
        contentType: 'code',
        lang: 'es',
        fp: 'b'.repeat(64),
        vector: [0.9, 0.1, 0, 0],
        topicId: 'tema-03-funciones',
      },
      {
        id: 'c-en-text',
        content: 'función inglés sort algorithm overview',
        contentType: 'text',
        lang: 'en',
        fp: 'c'.repeat(64),
        vector: [0.8, 0.2, 0, 0],
        topicId: 'tema-04-algoritmos',
      },
      {
        id: 'c-otro',
        content: 'función concepto general distinto',
        contentType: 'text',
        lang: 'es',
        fp: 'd'.repeat(64),
        vector: [0.7, 0.3, 0, 0],
        topicId: 'tema-05-otro',
      },
    ];
    // Creamos temas y vínculos topic_chunks.
    const db = store.conexion();
    db.prepare(
      "INSERT INTO topics (id, title, status, position, created_at) VALUES ('tema-03-funciones', 'funciones', 'validated', 0, '2026-05-12T10:00:00Z')",
    ).run();
    db.prepare(
      "INSERT INTO topics (id, title, status, position, created_at) VALUES ('tema-04-algoritmos', 'algoritmos', 'validated', 1, '2026-05-12T10:00:00Z')",
    ).run();
    db.prepare(
      "INSERT INTO topics (id, title, status, position, created_at) VALUES ('tema-05-otro', 'otro', 'validated', 2, '2026-05-12T10:00:00Z')",
    ).run();
    for (const f of fixtures) {
      insertarChunk(store, {
        id: f.id,
        sourceId: 'src-1',
        chunkIdx: 0,
        fingerprint: f.fp,
        content: f.content,
        contentType: f.contentType,
        lang: f.lang,
        needsReview: false,
        metadata: {},
      });
      insertarEmbedding(store, f.id, f.vector);
      db.prepare('INSERT INTO topic_chunks (topic_id, chunk_id) VALUES (?, ?)').run(
        f.topicId,
        f.id,
      );
    }
  });

  afterEach(() => {
    store.cerrar();
  });

  it('filtra por topicId (devuelve solo chunks vinculados a ese tema)', async () => {
    const { buscarHibrido } = await import('./chunks.js');
    const r = await buscarHibrido(store, {
      query: 'función',
      queryEmbedding: [1, 0, 0, 0],
      topK: 5,
      filtros: { topicId: 'tema-03-funciones' },
    });
    const ids = r.resultados.map((it) => it.chunkId).sort();
    expect(ids).toEqual(['c-es-code', 'c-es-text']);
  });

  it('filtra por contentType (devuelve solo chunks del tipo)', async () => {
    const { buscarHibrido } = await import('./chunks.js');
    const r = await buscarHibrido(store, {
      query: 'función',
      queryEmbedding: [1, 0, 0, 0],
      topK: 5,
      filtros: { contentType: 'code' },
    });
    const ids = r.resultados.map((it) => it.chunkId);
    expect(ids).toEqual(['c-es-code']);
  });

  it('filtra por lang (devuelve solo chunks del idioma)', async () => {
    const { buscarHibrido } = await import('./chunks.js');
    const r = await buscarHibrido(store, {
      query: 'función',
      queryEmbedding: [1, 0, 0, 0],
      topK: 5,
      filtros: { lang: 'en' },
    });
    const ids = r.resultados.map((it) => it.chunkId);
    expect(ids).toEqual(['c-en-text']);
  });

  it('combina filtros topicId + contentType (AND)', async () => {
    const { buscarHibrido } = await import('./chunks.js');
    const r = await buscarHibrido(store, {
      query: 'función',
      queryEmbedding: [1, 0, 0, 0],
      topK: 5,
      filtros: { topicId: 'tema-03-funciones', contentType: 'text' },
    });
    const ids = r.resultados.map((it) => it.chunkId);
    expect(ids).toEqual(['c-es-text']);
  });

  it('combina filtros topicId + contentType + lang (AND, criterio del PRD §5.1)', async () => {
    const { buscarHibrido } = await import('./chunks.js');
    const r = await buscarHibrido(store, {
      query: 'función',
      queryEmbedding: [1, 0, 0, 0],
      topK: 5,
      filtros: { topicId: 'tema-03-funciones', contentType: 'code', lang: 'es' },
    });
    const ids = r.resultados.map((it) => it.chunkId);
    expect(ids).toEqual(['c-es-code']);
  });

  it('sin filtros (filtros indefinido) se comporta como antes (sin restricciones)', async () => {
    const { buscarHibrido } = await import('./chunks.js');
    const r = await buscarHibrido(store, {
      query: 'función',
      queryEmbedding: [1, 0, 0, 0],
      topK: 5,
    });
    expect(r.resultados.length).toBeGreaterThanOrEqual(3);
  });

  it('filtros con combinación sin coincidencias devuelve resultados vacíos sin lanzar', async () => {
    const { buscarHibrido } = await import('./chunks.js');
    const r = await buscarHibrido(store, {
      query: 'función',
      queryEmbedding: [1, 0, 0, 0],
      topK: 5,
      filtros: { topicId: 'tema-03-funciones', lang: 'en' },
    });
    expect(r.resultados).toEqual([]);
    expect(r.decisiones.vectorAplicado).toBeDefined();
  });
});

describe('normalización de vectores (invariante coseno sobre vec0 L2)', () => {
  let store: Store;

  beforeEach(() => {
    store = abrirStore({ ruta: ':memory:', dimEmbeddings: 4 });
    insertarSource(store, fuenteEjemplo());
  });

  afterEach(() => {
    store.cerrar();
  });

  it('insertarEmbedding normaliza: un vector escalado y su unitario rankean igual', () => {
    const a = chunkEjemplo({ id: `c-${'a'.repeat(62)}`, fingerprint: 'a'.repeat(64) });
    insertarChunk(store, a);
    // Vector NO normalizado (norma 5): si se almacena tal cual, la
    // distancia L2 contra el unitario [0.6, 0.8, 0, 0] sería 4, no ~0.
    insertarEmbedding(store, a.id, [3, 4, 0, 0]);

    const r = buscarChunksPorSimilitud(store, [0.6, 0.8, 0, 0], 1);

    expect(r).toHaveLength(1);
    expect(r[0]?.chunkId).toBe(a.id);
    expect(r[0]?.distancia ?? 99).toBeLessThan(1e-5);
  });

  it('buscarChunksPorSimilitud normaliza la query: escalas distintas no cambian el ranking', () => {
    const a = chunkEjemplo({ id: `c-${'a'.repeat(62)}`, fingerprint: 'a'.repeat(64) });
    const b = chunkEjemplo({ id: `c-${'b'.repeat(62)}`, fingerprint: 'b'.repeat(64) });
    insertarChunk(store, a);
    insertarChunk(store, b);
    insertarEmbedding(store, a.id, [1, 0, 0, 0]);
    insertarEmbedding(store, b.id, [0, 1, 0, 0]);

    const conUnitario = buscarChunksPorSimilitud(store, [0.9, 0.1, 0, 0], 2);
    const conEscalado = buscarChunksPorSimilitud(store, [9, 1, 0, 0], 2);

    expect(conUnitario.map((x) => x.chunkId)).toEqual(conEscalado.map((x) => x.chunkId));
    expect(conUnitario[0]?.chunkId).toBe(a.id);
  });

  it('rechaza el vector cero (no es normalizable)', () => {
    const a = chunkEjemplo({ id: `c-${'a'.repeat(62)}`, fingerprint: 'a'.repeat(64) });
    insertarChunk(store, a);
    expect(() => insertarEmbedding(store, a.id, [0, 0, 0, 0])).toThrow(/cero|norma/iu);
  });
});

describe('buscarHibrido con fusión RRF (C5)', () => {
  let store: Store;
  beforeEach(() => {
    store = abrirStore({ ruta: ':memory:', dimEmbeddings: 4 });
    insertarSource(store, fuenteEjemplo());
    const datos = [
      { id: `c-${'r1'.padEnd(62, '0')}`, content: 'función ordenar listas', v: [0.9, 0.1, 0, 0] },
      { id: `c-${'r2'.padEnd(62, '0')}`, content: 'función buscar elementos', v: [0.8, 0.2, 0, 0] },
      { id: `c-${'r3'.padEnd(62, '0')}`, content: 'clase abstracta contrato', v: [0, 0, 1, 0] },
    ];
    for (let i = 0; i < datos.length; i++) {
      const d = datos[i];
      if (d === undefined) continue;
      insertarChunk(store, {
        id: d.id,
        sourceId: 'src-1',
        chunkIdx: i,
        fingerprint: `${String(i)}`.padEnd(64, 'f'),
        content: d.content,
        contentType: 'text',
        lang: 'es',
        needsReview: false,
        metadata: {},
      });
      insertarEmbedding(store, d.id, d.v);
    }
  });
  afterEach(() => {
    store.cerrar();
  });

  it('acepta fusion rrf, lo reporta en decisiones y rankea por rangos recíprocos', async () => {
    const { buscarHibrido } = await import('./chunks.js');
    const r = await buscarHibrido(store, {
      query: 'función ordenar',
      queryEmbedding: [1, 0, 0, 0],
      topK: 3,
      fusion: 'rrf',
    });
    expect(r.decisiones.fusion).toBe('rrf');
    expect(r.resultados[0]?.chunkId).toBe(`c-${'r1'.padEnd(62, '0')}`);
    // Con K=60: el primero de ambas ramas obtiene alpha/61 + (1-alpha)/61.
    const esperado = 0.7 / 61 + 0.3 / 61;
    expect(r.resultados[0]?.score).toBeCloseTo(esperado, 6);
  });

  it('sin opción de fusión mantiene minmax y lo reporta', async () => {
    const { buscarHibrido } = await import('./chunks.js');
    const r = await buscarHibrido(store, {
      query: 'función ordenar',
      queryEmbedding: [1, 0, 0, 0],
      topK: 3,
    });
    expect(r.decisiones.fusion).toBe('minmax');
  });
});
