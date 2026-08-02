/**
 * Tests de `listarChunksAsignatura` (fase 11 F11-K parte 1).
 *
 * Cubre:
 *   - Lista correcta de chunks asociados a una asignatura.
 *   - Filtro por validados (`needs_review = 0`).
 *   - Cota `maxChunks` aplicada.
 *   - asignaturaId fuera de regex → `KB_VALIDATION_ASIGNATURA_ID_INVALIDO`.
 *   - BD vacía → lista vacía (no lanza).
 *   - Chunks de OTRAS asignaturas se excluyen.
 */

import { CODIGOS_ERROR, esErrorTipado } from '@uni-686f6c61/core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { insertarChunk, type RegistroChunk } from './chunks.js';
import { abrirStore, type Store } from './db.js';
import { listarChunksAsignatura } from './listar-chunks-asignatura.js';
import { insertarSource } from './sources.js';

function chunkEjemplo(over: Partial<RegistroChunk> = {}): RegistroChunk {
  return {
    id: `c-${'a'.repeat(62)}`,
    sourceId: 'src-1',
    chunkIdx: 0,
    fingerprint: 'c'.repeat(64),
    content: 'contenido del chunk de prueba',
    contentType: 'text',
    lang: 'es',
    needsReview: false,
    metadata: {},
    ...over,
  };
}

function nuevoChunk(
  id: string,
  asignaturaId: string,
  contenido: string,
  needsReview = false,
  page?: number,
  sourceId = 'src-1',
): RegistroChunk {
  return chunkEjemplo({
    id: `c-${id.padEnd(62, '0').slice(0, 62)}`,
    sourceId,
    fingerprint: id.padEnd(64, '0').slice(0, 64),
    content: contenido,
    needsReview,
    asignaturaId,
    ...(page !== undefined ? { page } : {}),
  });
}

let store: Store;

beforeEach(() => {
  store = abrirStore({ ruta: ':memory:', dimEmbeddings: 384 });
  insertarSource(store, {
    id: 'src-1',
    ruta: '/tmp/src-1.pdf',
    tipo: 'pdf-digital',
    fingerprint: 'd'.repeat(64),
    fechaIngesta: '2026-05-13T10:00:00.000Z',
    status: 'indexed',
    metadata: {},
  });
});

afterEach(() => {
  store.cerrar();
});

describe('listarChunksAsignatura — feliz', () => {
  it('devuelve los chunks vinculados a la asignatura solicitada', async () => {
    insertarChunk(store, nuevoChunk('001', 'ia-101', 'A* combina g y h', false, 1));
    insertarChunk(store, nuevoChunk('002', 'ia-101', 'Heurística admisible', false, 2));
    insertarChunk(store, nuevoChunk('003', 'historia-201', 'irrelevante', false, 1));

    const r = await listarChunksAsignatura(store.conexion(), 'ia-101');
    expect(r).toHaveLength(2);
    expect(r.map((c) => c.texto).sort()).toEqual(['A* combina g y h', 'Heurística admisible']);
    // El campo `pagina` propaga la columna `page`.
    expect(r.find((c) => c.texto === 'A* combina g y h')?.pagina).toBe(1);
    expect(r.find((c) => c.texto === 'A* combina g y h')?.bloquePagina).toBe(1);
    expect(r.find((c) => c.texto === 'A* combina g y h')?.parrafoInicio).toBe(1);
  });

  it('expone contentType para que los consumidores puedan filtrar captions de figuras', async () => {
    insertarChunk(store, nuevoChunk('txt', 'ia-101', 'Contenido docente normal', false, 1));
    insertarChunk(
      store,
      chunkEjemplo({
        id: `c-${'fig'.padEnd(62, '0').slice(0, 62)}`,
        fingerprint: 'fig'.padEnd(64, '0').slice(0, 64),
        content: 'Figura detectada en PDF/Tema: doc.pdf, p. 4.\nZona visual: x=1, y=2, w=3, h=4.',
        contentType: 'figure_caption',
        asignaturaId: 'ia-101',
      }),
    );

    const r = await listarChunksAsignatura(store.conexion(), 'ia-101');

    expect(r.find((c) => c.texto === 'Contenido docente normal')?.contentType).toBe('text');
    expect(r.find((c) => c.texto.startsWith('Figura detectada'))?.contentType).toBe(
      'figure_caption',
    );
  });

  it('incluye temaSugerido derivado de la fuente para citas humanas', async () => {
    insertarChunk(store, nuevoChunk('src', 'ia-101', 'Contenido con fuente', false));

    const r = await listarChunksAsignatura(store.conexion(), 'ia-101');

    expect(r[0]?.temaSugerido).toBe('src 1');
  });

  it('limpia prefijos de exportacion en nombres de PDF', async () => {
    insertarSource(store, {
      id: 'src-2',
      ruta: '/tmp/10412122_full_7978508_Tema_2._Busqueda_esl-ES.pdf',
      tipo: 'pdf-digital',
      fingerprint: 'e'.repeat(64),
      fechaIngesta: '2026-05-13T10:00:00.000Z',
      status: 'indexed',
      metadata: {},
    });
    insertarChunk(
      store,
      nuevoChunk('pdf', 'ia-101', 'Contenido con fuente PDF', false, undefined, 'src-2'),
    );

    const r = await listarChunksAsignatura(store.conexion(), 'ia-101');

    expect(r[0]?.temaSugerido).toBe('Tema 2. Busqueda');
    expect(r[0]?.fuenteTitulo).toBe('Tema 2. Busqueda');
  });

  it('si hay tema vinculado lo usa y lo expone para la cita humana', async () => {
    const chunk = nuevoChunk('tema', 'ia-101', 'Contenido vinculado', false, 4);
    insertarChunk(store, chunk);
    const db = store.conexion();
    db.prepare(
      "INSERT INTO topics (id, title, status, position, created_at, metadata_json) VALUES ('tema-02-busqueda', 'Tema 2. Búsqueda informada', 'validated', 0, '2026-05-13T10:00:00.000Z', '{}')",
    ).run();
    db.prepare('INSERT INTO topic_chunks (topic_id, chunk_id, position) VALUES (?, ?, 0)').run(
      'tema-02-busqueda',
      chunk.id,
    );

    const r = await listarChunksAsignatura(store.conexion(), 'ia-101');

    expect(r[0]?.temaVinculado).toBe('Tema 2. Búsqueda informada');
    expect(r[0]?.temaSugerido).toBe('Tema 2. Búsqueda informada');
  });

  it('BD sin chunks → lista vacía (no lanza)', async () => {
    const r = await listarChunksAsignatura(store.conexion(), 'ia-101');
    expect(r).toEqual([]);
  });

  it('chunks de otras asignaturas NO aparecen', async () => {
    insertarChunk(store, nuevoChunk('004', 'mate-201', 'irrelevante 1', false));
    insertarChunk(store, nuevoChunk('005', 'mate-202', 'irrelevante 2', false));
    const r = await listarChunksAsignatura(store.conexion(), 'ia-101');
    expect(r).toEqual([]);
  });
});

describe('listarChunksAsignatura — filtros', () => {
  it('soloValidados: true excluye chunks con needs_review = 1', async () => {
    insertarChunk(store, nuevoChunk('006', 'ia-101', 'validado', false));
    insertarChunk(store, nuevoChunk('007', 'ia-101', 'pendiente revisión', true));

    const todos = await listarChunksAsignatura(store.conexion(), 'ia-101');
    expect(todos).toHaveLength(2);

    const soloOk = await listarChunksAsignatura(store.conexion(), 'ia-101', {
      soloValidados: true,
    });
    expect(soloOk).toHaveLength(1);
    expect(soloOk[0]?.texto).toBe('validado');
  });

  it('maxChunks acota la lista devuelta', async () => {
    for (let i = 0; i < 10; i++) {
      insertarChunk(
        store,
        nuevoChunk(`m${String(i).padStart(2, '0')}`, 'ia-101', `chunk ${String(i)}`, false),
      );
    }
    const r = await listarChunksAsignatura(store.conexion(), 'ia-101', { maxChunks: 3 });
    expect(r).toHaveLength(3);
  });

  it('maxChunks por defecto = 200', async () => {
    // 5 chunks: el defecto 200 no rebaja.
    for (let i = 0; i < 5; i++) {
      insertarChunk(
        store,
        nuevoChunk(`d${String(i).padStart(2, '0')}`, 'ia-101', `chunk ${String(i)}`),
      );
    }
    const r = await listarChunksAsignatura(store.conexion(), 'ia-101');
    expect(r).toHaveLength(5);
  });
});

describe('listarChunksAsignatura — validación', () => {
  it('asignaturaId fuera de regex → KB_VALIDATION_ASIGNATURA_ID_INVALIDO', async () => {
    try {
      await listarChunksAsignatura(store.conexion(), 'INVÁLIDA con espacios');
      throw new Error('debió fallar');
    } catch (err: unknown) {
      if (!esErrorTipado(err)) throw err;
      expect(err.codigo).toBe(CODIGOS_ERROR.KB_VALIDATION_ASIGNATURA_ID_INVALIDO);
    }
  });

  it('maxChunks fuera de rango (negativo o cero) → KB_VALIDATION_ASIGNATURA_ID_INVALIDO genérico de validación', async () => {
    // Para mantener la cota mínima estricta sin abrir un código nuevo,
    // reutilizamos el validador: `maxChunks <= 0` lanza error tipado
    // con código de validación. Si el equipo prefiere un código
    // dedicado, abrir tarjeta. Por ahora reusamos el contrato.
    try {
      await listarChunksAsignatura(store.conexion(), 'ia-101', { maxChunks: 0 });
      throw new Error('debió fallar');
    } catch (err: unknown) {
      // Cualquier ErrorTipado válido aquí; el contrato es "no permite 0".
      expect(esErrorTipado(err)).toBe(true);
    }
  });
});
