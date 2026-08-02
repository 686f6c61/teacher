/**
 * @module @uni-686f6c61/teacher-kb/store/imagenes
 *
 * Repositorio de la tabla `imagenes` (fase 10 bloque A6). Capa fina
 * sobre better-sqlite3: insert, upsert por (source_id, hash) y
 * consultas básicas.
 *
 * El **blob binario NO se guarda en SQLite**. Se guarda en disco bajo
 * `data/asignaturas/{id}/imagenes/{hash}.{ext}` y se referencia desde
 * la columna `blob_ref`. La capa de persistencia en disco vive en
 * `extraction/pipeline-multimodal.ts`.
 *
 * El campo `embedding_vec` SÍ se guarda como BLOB en SQLite (es el
 * vector multimodal serializado a Float32 little-endian). La
 * dimensión depende del backend (Voyage variable, CLIP fija 512).
 *
 * @see packages/teacher-kb/src/store/migrations/010-imagenes.sql
 */

import { CODIGOS_ERROR, ErrorTipado } from '@uni-686f6c61/core';
import type { Store } from './db.js';

/** Mismo regex que `keystore.ts` para `asignaturaId`. */
const REGEX_ASIGNATURA_ID = /^[a-zA-Z0-9_-]{1,64}$/;

export interface BboxImagen {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

export interface RegistroImagen {
  readonly id: string;
  readonly sourceId: string;
  readonly asignaturaId?: string;
  readonly page: number;
  readonly bbox: BboxImagen;
  readonly mime: string;
  readonly hash: string;
  readonly blobRef?: string;
  readonly descripcionChunkId?: string;
  readonly embeddingModelo?: string;
  readonly embeddingVec?: Uint8Array;
  readonly error?: string;
  readonly createdAt: string;
}

interface FilaImagen {
  readonly id: string;
  readonly source_id: string;
  readonly asignatura_id: string | null;
  readonly page: number;
  readonly bbox_x: number;
  readonly bbox_y: number;
  readonly bbox_w: number;
  readonly bbox_h: number;
  readonly descripcion_chunk_id: string | null;
  readonly embedding_modelo: string | null;
  readonly embedding_vec: Uint8Array | null;
  readonly blob_ref: string | null;
  readonly mime: string;
  readonly hash: string;
  readonly error: string | null;
  readonly created_at: string;
}

function validarAsignaturaIdImagen(id: string): void {
  if (!REGEX_ASIGNATURA_ID.test(id)) {
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.ID_INVALIDO,
      mensaje:
        'asignaturaId no cumple el formato esperado (alfanumérico, guión, guión bajo, 1..64).',
      metadatos: { asignaturaId: id },
    });
  }
}

const SQL_INSERT = `
INSERT INTO imagenes (
  id, source_id, asignatura_id, page,
  bbox_x, bbox_y, bbox_w, bbox_h,
  descripcion_chunk_id, embedding_modelo, embedding_vec,
  blob_ref, mime, hash, error, created_at
) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
`;

const SQL_UPDATE_DESCR_EMB = `
UPDATE imagenes
   SET descripcion_chunk_id = COALESCE(?, descripcion_chunk_id),
       embedding_modelo     = COALESCE(?, embedding_modelo),
       embedding_vec        = COALESCE(?, embedding_vec),
       blob_ref             = COALESCE(?, blob_ref),
       error                = ?
 WHERE id = ?
`;

const SQL_SELECT_POR_HASH = `
SELECT * FROM imagenes WHERE source_id = ? AND hash = ?
`;

const SQL_SELECT_POR_SOURCE = `
SELECT * FROM imagenes WHERE source_id = ? ORDER BY page, id
`;

function aRegistro(fila: FilaImagen): RegistroImagen {
  const reg: {
    -readonly [K in keyof RegistroImagen]: RegistroImagen[K];
  } = {
    id: fila.id,
    sourceId: fila.source_id,
    page: fila.page,
    bbox: { x: fila.bbox_x, y: fila.bbox_y, w: fila.bbox_w, h: fila.bbox_h },
    mime: fila.mime,
    hash: fila.hash,
    createdAt: fila.created_at,
  };
  if (fila.asignatura_id !== null) reg.asignaturaId = fila.asignatura_id;
  if (fila.descripcion_chunk_id !== null) reg.descripcionChunkId = fila.descripcion_chunk_id;
  if (fila.embedding_modelo !== null) reg.embeddingModelo = fila.embedding_modelo;
  if (fila.embedding_vec !== null) reg.embeddingVec = fila.embedding_vec;
  if (fila.blob_ref !== null) reg.blobRef = fila.blob_ref;
  if (fila.error !== null) reg.error = fila.error;
  return reg;
}

/**
 * Inserta una nueva imagen. Lanza si ya existe por (source_id, hash).
 * Para flujos idempotentes, usar `upsertImagen`.
 */
export function insertarImagen(store: Store, img: RegistroImagen): void {
  if (img.asignaturaId !== undefined) {
    validarAsignaturaIdImagen(img.asignaturaId);
  }
  store
    .conexion()
    .prepare(SQL_INSERT)
    .run(
      img.id,
      img.sourceId,
      img.asignaturaId ?? null,
      img.page,
      img.bbox.x,
      img.bbox.y,
      img.bbox.w,
      img.bbox.h,
      img.descripcionChunkId ?? null,
      img.embeddingModelo ?? null,
      img.embeddingVec ?? null,
      img.blobRef ?? null,
      img.mime,
      img.hash,
      img.error ?? null,
      img.createdAt,
    );
}

export interface ResultadoUpsert {
  readonly accion: 'insertado' | 'actualizado';
  /** Id de la fila resultante (el original si hubo update). */
  readonly idExistente: string;
}

/**
 * Inserta o actualiza por (source_id, hash). Si ya existe una imagen
 * con el mismo hash en la misma source, conserva el id original y
 * actualiza los campos opcionales: `descripcion_chunk_id`,
 * `embedding_modelo`, `embedding_vec`, `blob_ref`, `error`. Esto da
 * idempotencia bajo reingestión.
 */
export function upsertImagen(store: Store, img: RegistroImagen): ResultadoUpsert {
  if (img.asignaturaId !== undefined) {
    validarAsignaturaIdImagen(img.asignaturaId);
  }
  const existente = buscarImagenPorHash(store, img.sourceId, img.hash);
  if (existente === undefined) {
    insertarImagen(store, img);
    return { accion: 'insertado', idExistente: img.id };
  }
  store
    .conexion()
    .prepare(SQL_UPDATE_DESCR_EMB)
    .run(
      img.descripcionChunkId ?? null,
      img.embeddingModelo ?? null,
      img.embeddingVec ?? null,
      img.blobRef ?? null,
      img.error ?? null,
      existente.id,
    );
  return { accion: 'actualizado', idExistente: existente.id };
}

export function buscarImagenPorHash(
  store: Store,
  sourceId: string,
  hash: string,
): RegistroImagen | undefined {
  const fila = store.conexion().prepare(SQL_SELECT_POR_HASH).get(sourceId, hash) as
    | FilaImagen
    | undefined;
  return fila === undefined ? undefined : aRegistro(fila);
}

export function buscarImagenesPorSource(
  store: Store,
  sourceId: string,
): ReadonlyArray<RegistroImagen> {
  const filas = store
    .conexion()
    .prepare(SQL_SELECT_POR_SOURCE)
    .all(sourceId) as ReadonlyArray<FilaImagen>;
  return filas.map(aRegistro);
}
