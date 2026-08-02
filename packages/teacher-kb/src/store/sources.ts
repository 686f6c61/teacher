/**
 * @module @uni-686f6c61/teacher-kb/store/sources
 *
 * Repositorio de la tabla `sources`. Solo encapsula CRUD basico
 * suficiente para el slice vertical de fase 2 (insertar, leer por id,
 * leer por fingerprint, actualizar status).
 *
 * Cualquier validacion de negocio (idempotencia, idioma) la realiza la
 * capa superior (orquestador de ingesta).
 *
 */

import type { Store } from './db.js';

/** Tipos de fuente soportados por el dispatcher. */
export type TipoSource =
  | 'pdf-digital'
  | 'pdf-scanned'
  | 'ipynb'
  | 'pptx'
  | 'text'
  | 'code'
  | 'url'
  | 'video';

/** Estados validos para `sources.status` (CHECK del esquema). */
export type StatusSource = 'pending' | 'processing' | 'indexed' | 'superseded' | 'error';

/**
 * Forma canonica de una fila de `sources`. `metadata` se serializa a JSON
 * al persistir.
 */
export interface RegistroSource {
  readonly id: string;
  readonly ruta: string;
  readonly tipo: TipoSource;
  readonly fingerprint: string;
  readonly idioma?: string;
  readonly titulo?: string;
  readonly autores?: string;
  readonly fechaDocumento?: string;
  readonly fechaIngesta: string;
  readonly status: StatusSource;
  readonly metadata: Readonly<Record<string, unknown>>;
}

interface FilaSource {
  readonly id: string;
  readonly ruta: string;
  readonly tipo: string;
  readonly fingerprint: string;
  readonly idioma: string | null;
  readonly titulo: string | null;
  readonly autores: string | null;
  readonly fecha_documento: string | null;
  readonly fecha_ingesta: string;
  readonly status: string;
  readonly metadata_json: string;
}

const TIPOS_VALIDOS: ReadonlySet<TipoSource> = new Set([
  'pdf-digital',
  'pdf-scanned',
  'ipynb',
  'pptx',
  'text',
  'code',
  'url',
  'video',
]);

const STATUS_VALIDOS: ReadonlySet<StatusSource> = new Set([
  'pending',
  'processing',
  'indexed',
  'superseded',
  'error',
]);

function aRegistro(f: FilaSource): RegistroSource {
  if (!TIPOS_VALIDOS.has(f.tipo as TipoSource)) {
    throw new Error(`Tipo de fuente desconocido en BD: ${f.tipo}`);
  }
  if (!STATUS_VALIDOS.has(f.status as StatusSource)) {
    throw new Error(`Status de fuente desconocido en BD: ${f.status}`);
  }
  const parsed = JSON.parse(f.metadata_json) as Record<string, unknown>;
  const registro: RegistroSource = {
    id: f.id,
    ruta: f.ruta,
    tipo: f.tipo as TipoSource,
    fingerprint: f.fingerprint,
    fechaIngesta: f.fecha_ingesta,
    status: f.status as StatusSource,
    metadata: parsed,
    ...(f.idioma !== null && { idioma: f.idioma }),
    ...(f.titulo !== null && { titulo: f.titulo }),
    ...(f.autores !== null && { autores: f.autores }),
    ...(f.fecha_documento !== null && { fechaDocumento: f.fecha_documento }),
  };
  return registro;
}

const SQL_INSERT = `
INSERT INTO sources (
  id, ruta, tipo, fingerprint, idioma, titulo, autores, fecha_documento,
  fecha_ingesta, status, metadata_json
) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
`.trim();

const SQL_SELECT_POR_ID = `
SELECT id, ruta, tipo, fingerprint, idioma, titulo, autores, fecha_documento,
       fecha_ingesta, status, metadata_json
FROM sources WHERE id = ?
`.trim();

const SQL_SELECT_POR_FINGERPRINT = `
SELECT id, ruta, tipo, fingerprint, idioma, titulo, autores, fecha_documento,
       fecha_ingesta, status, metadata_json
FROM sources WHERE fingerprint = ?
`.trim();

const SQL_UPDATE_STATUS = 'UPDATE sources SET status = ? WHERE id = ?';

/**
 * Inserta una fila en la tabla `sources`.
 *
 * @param store - Store abierto con `abrirStore`.
 * @param reg - Datos de la fuente. `tipo` y `status` deben pertenecer a sus
 *   respectivos conjuntos de valores válidos.
 * @throws Error si el `id` o el `fingerprint` ya existen en la tabla
 *   (clave primaria y restricción UNIQUE, respectivamente).
 * @throws Error si `reg.tipo` o `reg.status` no son valores permitidos.
 *
 * @example
 * insertarSource(store, {
 *   id: crypto.randomUUID(),
 *   ruta: 'sources/capitulo3.pdf',
 *   tipo: 'pdf-digital',
 *   fingerprint: '9a3c...8f',
 *   fechaIngesta: new Date().toISOString(),
 *   status: 'pending',
 *   metadata: {},
 * });
 */
export function insertarSource(store: Store, reg: RegistroSource): void {
  if (!TIPOS_VALIDOS.has(reg.tipo)) {
    throw new Error(`Tipo de fuente invalido: ${String(reg.tipo)}`);
  }
  if (!STATUS_VALIDOS.has(reg.status)) {
    throw new Error(`Status de fuente invalido: ${String(reg.status)}`);
  }
  const stmt = store.conexion().prepare(SQL_INSERT);
  stmt.run(
    reg.id,
    reg.ruta,
    reg.tipo,
    reg.fingerprint,
    reg.idioma ?? null,
    reg.titulo ?? null,
    reg.autores ?? null,
    reg.fechaDocumento ?? null,
    reg.fechaIngesta,
    reg.status,
    JSON.stringify(reg.metadata),
  );
}

/**
 * Lee una fila de `sources` por su id.
 *
 * @param store - Store abierto.
 * @param id - UUID de la fuente.
 * @returns El registro de la fuente, o `undefined` si no existe.
 */
export function buscarSourcePorId(store: Store, id: string): RegistroSource | undefined {
  const fila = store.conexion().prepare(SQL_SELECT_POR_ID).get(id) as FilaSource | undefined;
  return fila === undefined ? undefined : aRegistro(fila);
}

/**
 * Lee una fila de `sources` por su fingerprint.
 *
 * El índice `ux_sources_fingerprint` es UNIQUE, por lo que el resultado
 * es como máximo una fila. Usada internamente por `yaIngerida`.
 *
 * @param store - Store abierto.
 * @param fingerprint - SHA-256 hex del contenido binario del fichero.
 * @returns El registro de la fuente, o `undefined` si no existe.
 */
export function buscarSourcePorFingerprint(
  store: Store,
  fingerprint: string,
): RegistroSource | undefined {
  const fila = store.conexion().prepare(SQL_SELECT_POR_FINGERPRINT).get(fingerprint) as
    | FilaSource
    | undefined;
  return fila === undefined ? undefined : aRegistro(fila);
}

/**
 * Cambia el campo `status` de una fuente.
 *
 * @param store - Store abierto.
 * @param id - UUID de la fuente a actualizar.
 * @param nuevoStatus - Nuevo estado. Debe pertenecer a `StatusSource`.
 * @throws Error si `nuevoStatus` no es un valor válido de `StatusSource`.
 *
 * @example
 * // Marcar como indexada al completar el pipeline:
 * actualizarStatusSource(store, sourceId, 'indexed');
 */
export function actualizarStatusSource(store: Store, id: string, nuevoStatus: StatusSource): void {
  if (!STATUS_VALIDOS.has(nuevoStatus)) {
    throw new Error(`Status invalido: ${String(nuevoStatus)}`);
  }
  store.conexion().prepare(SQL_UPDATE_STATUS).run(nuevoStatus, id);
}
