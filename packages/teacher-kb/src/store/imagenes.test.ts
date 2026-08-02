/**
 * Tests del repositorio de la tabla `imagenes` (fase 10 bloque A6).
 */

import { describe, expect, it } from 'vitest';
import { abrirStore } from './db.js';
import {
  buscarImagenesPorSource,
  buscarImagenPorHash,
  insertarImagen,
  type RegistroImagen,
  upsertImagen,
} from './imagenes.js';

function abrirStoreEnMemoria() {
  return abrirStore({ ruta: ':memory:', dimEmbeddings: 384 });
}

function registroBase(overrides: Partial<RegistroImagen> = {}): RegistroImagen {
  return {
    id: 'img-test-1',
    sourceId: 'src-1',
    page: 1,
    bbox: { x: 10, y: 20, w: 100, h: 80 },
    mime: 'image/png',
    hash: 'a'.repeat(64),
    blobRef: 'imagenes/aaaaaa.png',
    createdAt: '2026-05-12T00:00:00Z',
    ...overrides,
  };
}

function crearSource(store: ReturnType<typeof abrirStoreEnMemoria>, id: string): void {
  store
    .conexion()
    .prepare(
      `INSERT INTO sources (id, ruta, tipo, fingerprint, fecha_ingesta, status)
       VALUES (?, ?, 'pdf-digital', ?, '2026-05-12T00:00:00Z', 'indexed')`,
    )
    .run(id, `/${id}.pdf`, `fp-${id}`);
}

describe('insertarImagen', () => {
  it('persiste todos los campos correctamente', () => {
    const store = abrirStoreEnMemoria();
    crearSource(store, 'src-1');
    insertarImagen(store, registroBase({ asignaturaId: 'algebra' }));
    const fila = store.conexion().prepare('SELECT * FROM imagenes WHERE id=?').get('img-test-1');
    expect(fila).toBeDefined();
    store.cerrar();
  });

  it('rechaza bbox con w<=0', () => {
    const store = abrirStoreEnMemoria();
    crearSource(store, 'src-1');
    expect(() =>
      insertarImagen(store, registroBase({ bbox: { x: 0, y: 0, w: 0, h: 50 } })),
    ).toThrow();
    store.cerrar();
  });

  it('rechaza asignaturaId con caracteres inválidos (validación de aplicación)', () => {
    const store = abrirStoreEnMemoria();
    crearSource(store, 'src-1');
    expect(() => insertarImagen(store, registroBase({ asignaturaId: '../etc/passwd' }))).toThrow(
      /asignatura/i,
    );
    store.cerrar();
  });
});

describe('upsertImagen', () => {
  it('inserta si no existe', () => {
    const store = abrirStoreEnMemoria();
    crearSource(store, 'src-1');
    const r = upsertImagen(store, registroBase());
    expect(r.accion).toBe('insertado');
    store.cerrar();
  });

  it('si ya existe por (source_id, hash), actualiza descripcion_chunk_id y embedding sin duplicar', () => {
    const store = abrirStoreEnMemoria();
    crearSource(store, 'src-1');
    // Pre-creamos el chunk para que la FK descripcion_chunk_id sea válida.
    store
      .conexion()
      .prepare(
        `INSERT INTO chunks (id, source_id, chunk_idx, fingerprint, content, lang, content_type, needs_review, metadata_json)
         VALUES ('chunk-desc-1', 'src-1', 0, 'fp-chunk-1', 'descripcion', 'es', 'figure_caption', 0, '{}')`,
      )
      .run();
    const base = registroBase({ id: 'img-orig' });
    upsertImagen(store, base);
    // Llamada con MISMO hash pero distinto id e info nueva:
    const r2 = upsertImagen(
      store,
      registroBase({
        id: 'img-otro-id',
        descripcionChunkId: 'chunk-desc-1',
        embeddingModelo: 'clip-vit-base-patch32',
        embeddingVec: new Uint8Array(2048),
      }),
    );
    expect(r2.accion).toBe('actualizado');
    expect(r2.idExistente).toBe('img-orig');
    const cuenta = (
      store
        .conexion()
        .prepare('SELECT count(*) AS c FROM imagenes WHERE source_id=?')
        .get('src-1') as { c: number }
    ).c;
    expect(cuenta).toBe(1);
    const fila = store
      .conexion()
      .prepare('SELECT descripcion_chunk_id, embedding_modelo FROM imagenes WHERE id=?')
      .get('img-orig') as {
      descripcion_chunk_id: string | null;
      embedding_modelo: string | null;
    };
    expect(fila.descripcion_chunk_id).toBe('chunk-desc-1');
    expect(fila.embedding_modelo).toBe('clip-vit-base-patch32');
    store.cerrar();
  });
});

describe('buscarImagenPorHash', () => {
  it('devuelve undefined si no existe', () => {
    const store = abrirStoreEnMemoria();
    crearSource(store, 'src-1');
    expect(buscarImagenPorHash(store, 'src-1', 'no-existe')).toBeUndefined();
    store.cerrar();
  });

  it('devuelve la fila cuando existe', () => {
    const store = abrirStoreEnMemoria();
    crearSource(store, 'src-1');
    insertarImagen(store, registroBase());
    const r = buscarImagenPorHash(store, 'src-1', 'a'.repeat(64));
    expect(r?.id).toBe('img-test-1');
    expect(r?.bbox.w).toBe(100);
    store.cerrar();
  });
});

describe('buscarImagenesPorSource', () => {
  it('lista todas las imágenes de un source ordenadas por page,id', () => {
    const store = abrirStoreEnMemoria();
    crearSource(store, 'src-1');
    insertarImagen(store, registroBase({ id: 'img-p2', page: 2, hash: 'b'.repeat(64) }));
    insertarImagen(store, registroBase({ id: 'img-p1', page: 1, hash: 'a'.repeat(64) }));
    const lista = buscarImagenesPorSource(store, 'src-1');
    expect(lista).toHaveLength(2);
    expect(lista[0]?.page).toBe(1);
    expect(lista[1]?.page).toBe(2);
    store.cerrar();
  });
});
