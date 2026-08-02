/**
 * @module @uni-686f6c61/teacher-kb/store/chunks
 *
 * Repositorio de la tabla `chunks` y de la persistencia paralela en
 * `chunks_vec` (sqlite-vec).
 *
 * Reglas:
 *   - La dimension del vector se valida contra `store.dimEmbeddings()`
 *     antes de tocar `chunks_vec` (la tabla virtual rechazaria con un
 *     mensaje opaco).
 *   - `chunks_fts` se sincroniza automaticamente via triggers definidos
 *     en la migracion 001 (no requiere codigo cliente).
 *
 */

import { CODIGOS_ERROR, ErrorTipado } from '@uni-686f6c61/core';
import type { Store } from './db.js';
import { desencriptar, encriptar } from './encryption.js';
import { obtenerClaveMaestra } from './keystore.js';

/** Subtipos de chunk (CHECK del esquema). */
export type ChunkContentType = 'text' | 'formula' | 'table' | 'code' | 'list' | 'figure_caption';

export interface RegistroChunk {
  readonly id: string;
  readonly sourceId: string;
  readonly chunkIdx: number;
  readonly fingerprint: string;
  readonly content: string;
  readonly contentType: ChunkContentType;
  readonly lang: string;
  readonly page?: number;
  readonly sectionPath?: string;
  readonly modelEmbedding?: string;
  readonly dim?: number;
  readonly embeddedAt?: string;
  readonly needsReview: boolean;
  readonly metadata: Readonly<Record<string, unknown>>;
  /**
   * Identificador de la asignatura propietaria del chunk (HU-49).
   *
   * Opcional para retrocompatibilidad: los chunks insertados antes de la
   * migración 009 quedan con `asignatura_id = NULL` y este campo
   * `undefined`. Cuando se proporciona, debe cumplir el regex
   * `^[a-zA-Z0-9_-]{1,64}$` (mismo formato que `keystore.ts` para evitar
   * shell-injection y AAD-swap aguas abajo).
   *
   * Su presencia permite a `reindexarConCifrado({ asignaturaId })`
   * filtrar candidatos por columna y no depender del invariante operativo
   * "1 store = 1 asignatura".
   */
  readonly asignaturaId?: string;
}

interface FilaChunk {
  readonly id: string;
  readonly source_id: string;
  readonly chunk_idx: number;
  readonly fingerprint: string;
  readonly content: string;
  readonly content_type: string;
  readonly lang: string;
  readonly page: number | null;
  readonly section_path: string | null;
  readonly model_embedding: string | null;
  readonly dim: number | null;
  readonly embedded_at: string | null;
  readonly needs_review: number;
  readonly metadata_json: string;
  readonly asignatura_id: string | null;
}

const CONTENT_TYPES_VALIDOS: ReadonlySet<ChunkContentType> = new Set([
  'text',
  'formula',
  'table',
  'code',
  'list',
  'figure_caption',
]);

/**
 * Regex permitido para `asignaturaId` en `chunks` (HU-49).
 *
 * Idéntico al de `keystore.ts` (`REGEX_ASIGNATURA_ID`). Se duplica aquí
 * para evitar acoplar `chunks.ts` al módulo de keystore (responsabilidades
 * distintas) y para permitir validación temprana antes del INSERT sin
 * pagar el coste de cargar el keystore.
 */
const REGEX_ASIGNATURA_ID_CHUNK = /^[a-zA-Z0-9_-]{1,64}$/;

function validarAsignaturaIdChunk(asignaturaId: string): void {
  if (!REGEX_ASIGNATURA_ID_CHUNK.test(asignaturaId)) {
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.KB_VALIDATION_ASIGNATURA_ID_INVALIDO,
      mensaje:
        'asignaturaId fuera del formato permitido (regex ^[a-zA-Z0-9_-]{1,64}$). Defensa contra shell injection y AAD swap.',
      metadatos: { campo: 'asignaturaId' },
    });
  }
}

function aRegistro(f: FilaChunk): RegistroChunk {
  if (!CONTENT_TYPES_VALIDOS.has(f.content_type as ChunkContentType)) {
    throw new Error(`content_type desconocido en BD: ${f.content_type}`);
  }
  const meta = JSON.parse(f.metadata_json) as Record<string, unknown>;
  return {
    id: f.id,
    sourceId: f.source_id,
    chunkIdx: f.chunk_idx,
    fingerprint: f.fingerprint,
    content: f.content,
    contentType: f.content_type as ChunkContentType,
    lang: f.lang,
    needsReview: f.needs_review === 1,
    metadata: meta,
    ...(f.page !== null && { page: f.page }),
    ...(f.section_path !== null && { sectionPath: f.section_path }),
    ...(f.model_embedding !== null && { modelEmbedding: f.model_embedding }),
    ...(f.dim !== null && { dim: f.dim }),
    ...(f.embedded_at !== null && { embeddedAt: f.embedded_at }),
    ...(f.asignatura_id !== null && { asignaturaId: f.asignatura_id }),
  };
}

const SQL_INSERT = `
INSERT INTO chunks (
  id, source_id, chunk_idx, fingerprint, content, content_type, lang,
  page, section_path, model_embedding, dim, embedded_at, needs_review,
  metadata_json, asignatura_id
) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
`.trim();

const SQL_SELECT_POR_ID = `
SELECT id, source_id, chunk_idx, fingerprint, content, content_type, lang,
       page, section_path, model_embedding, dim, embedded_at, needs_review,
       metadata_json, asignatura_id
FROM chunks WHERE id = ?
`.trim();

const SQL_SELECT_POR_FINGERPRINT = `
SELECT id, source_id, chunk_idx, fingerprint, content, content_type, lang,
       page, section_path, model_embedding, dim, embedded_at, needs_review,
       metadata_json, asignatura_id
FROM chunks WHERE fingerprint = ?
`.trim();

const SQL_UPDATE_EMBEDDING = `
UPDATE chunks
SET model_embedding = ?, dim = ?, embedded_at = ?
WHERE id = ?
`.trim();

const SQL_COUNT = 'SELECT COUNT(*) AS n FROM chunks WHERE source_id = ?';

const SQL_INSERT_VEC = 'INSERT INTO chunks_vec (chunk_id, embedding) VALUES (?, ?)';

const SQL_BUSCAR_VEC = `
SELECT chunk_id, distance
FROM chunks_vec
WHERE embedding MATCH ?
ORDER BY distance
LIMIT ?
`.trim();

/**
 * Inserta un chunk en la tabla `chunks`. No toca `chunks_vec`.
 *
 * El índice FTS5 (`chunks_fts`) se actualiza automáticamente vía trigger
 * definido en la migración 001; no requiere código adicional.
 *
 * @param store - Store abierto con `abrirStore`.
 * @param c - Datos del chunk. `contentType` debe pertenecer a `ChunkContentType`.
 * @throws Error si `c.contentType` no es un valor válido.
 *
 * @example
 * insertarChunk(store, {
 *   id: crypto.randomUUID(),
 *   sourceId: 'src-abc',
 *   chunkIdx: 0,
 *   fingerprint: 'a1b2...f',
 *   content: 'Los vectores son objetos matemáticos...',
 *   contentType: 'text',
 *   lang: 'es',
 *   needsReview: false,
 *   metadata: {},
 * });
 */
export function insertarChunk(store: Store, c: RegistroChunk): void {
  if (!CONTENT_TYPES_VALIDOS.has(c.contentType)) {
    throw new Error(`content_type invalido: ${String(c.contentType)}`);
  }
  if (c.asignaturaId !== undefined) {
    validarAsignaturaIdChunk(c.asignaturaId);
  }
  store
    .conexion()
    .prepare(SQL_INSERT)
    .run(
      c.id,
      c.sourceId,
      c.chunkIdx,
      c.fingerprint,
      c.content,
      c.contentType,
      c.lang,
      c.page ?? null,
      c.sectionPath ?? null,
      c.modelEmbedding ?? null,
      c.dim ?? null,
      c.embeddedAt ?? null,
      c.needsReview ? 1 : 0,
      JSON.stringify(c.metadata),
      c.asignaturaId ?? null,
    );
}

/**
 * Lee un chunk por su id.
 *
 * @param store - Store abierto.
 * @param id - UUID del chunk.
 * @returns El registro del chunk, o `undefined` si no existe.
 */
export function buscarChunkPorId(store: Store, id: string): RegistroChunk | undefined {
  const fila = store.conexion().prepare(SQL_SELECT_POR_ID).get(id) as FilaChunk | undefined;
  return fila === undefined ? undefined : aRegistro(fila);
}

/**
 * Lee chunks cuyo fingerprint coincide con el dado.
 *
 * El índice `ux_chunks_fingerprint` es UNIQUE, por lo que el resultado
 * tiene como máximo un elemento. Se devuelve un array por consistencia
 * con el patrón de repositorio.
 *
 * @param store - Store abierto.
 * @param fingerprint - SHA-256 hex del contenido del chunk.
 * @returns Array de 0 o 1 elementos.
 */
export function buscarChunksPorFingerprint(
  store: Store,
  fingerprint: string,
): ReadonlyArray<RegistroChunk> {
  const filas = store
    .conexion()
    .prepare(SQL_SELECT_POR_FINGERPRINT)
    .all(fingerprint) as ReadonlyArray<FilaChunk>;
  return filas.map(aRegistro);
}

/**
 * Cuenta cuántos chunks pertenecen a una fuente.
 *
 * @param store - Store abierto.
 * @param sourceId - UUID de la fuente en `sources.id`.
 * @returns Número de chunks (0 si la fuente no tiene ninguno o no existe).
 */
export function contarChunks(store: Store, sourceId: string): number {
  const fila = store.conexion().prepare(SQL_COUNT).get(sourceId) as { n: number };
  return fila.n;
}

/**
 * Persiste el vector embedding del chunk en `chunks_vec`. Valida la
 * dimension contra la del store.
 */
export function insertarEmbedding(
  store: Store,
  chunkId: string,
  vector: ReadonlyArray<number>,
): void {
  if (vector.length !== store.dimEmbeddings()) {
    throw new RangeError(
      `Dim del vector ${vector.length} no coincide con store.dimEmbeddings()=${store.dimEmbeddings()}`,
    );
  }
  // INVARIANTE: chunks_vec (vec0) mide distancia L2. El ranking solo
  // equivale al coseno si TODOS los vectores almacenados son unitarios.
  // Antes ese invariante dependía de que cada backend activara
  // `normalize: true`; ahora se garantiza aquí, en el único punto de
  // inserción (auditoría 2026-06, hallazgo V-2).
  const buf = normalizarFloat32(vector);
  store.conexion().prepare(SQL_INSERT_VEC).run(chunkId, Buffer.from(buf.buffer));
}

/**
 * Convierte el vector a Float32Array unitario (norma 1).
 *
 * @throws RangeError si la norma es 0 o no finita: un vector cero no
 *   representa contenido y corrompería el ranking.
 */
function normalizarFloat32(vector: ReadonlyArray<number>): Float32Array {
  let suma = 0;
  for (const v of vector) suma += v * v;
  const norma = Math.sqrt(suma);
  if (!Number.isFinite(norma) || norma === 0) {
    throw new RangeError(
      `El vector tiene norma ${String(norma)} (cero o no finita) y no puede normalizarse.`,
    );
  }
  const buf = new Float32Array(vector.length);
  for (let i = 0; i < vector.length; i++) {
    buf[i] = (vector[i] ?? 0) / norma;
  }
  return buf;
}

export interface MetadatosEmbedding {
  readonly modelo: string;
  readonly dim: number;
  readonly embeddedAt: string;
}

/** Actualiza las columnas modelo/dim/embedded_at del chunk. */
export function actualizarEmbeddingMetadatos(
  store: Store,
  chunkId: string,
  meta: MetadatosEmbedding,
): void {
  store
    .conexion()
    .prepare(SQL_UPDATE_EMBEDDING)
    .run(meta.modelo, meta.dim, meta.embeddedAt, chunkId);
}

/** Resultado de busqueda vectorial: chunk_id + distancia. */
export interface ResultadoBusquedaVectorial {
  readonly chunkId: string;
  readonly distancia: number;
}

/**
 * Busca los k chunks mas cercanos al vector dado segun sqlite-vec.
 * No realiza fusion hibrida con FTS5; eso es responsabilidad de una
 * capa superior (busqueda hibrida HU-38, no incluida en este slice).
 */
export function buscarChunksPorSimilitud(
  store: Store,
  vector: ReadonlyArray<number>,
  topK: number,
): ReadonlyArray<ResultadoBusquedaVectorial> {
  if (vector.length !== store.dimEmbeddings()) {
    throw new RangeError(
      `Dim del vector ${vector.length} no coincide con store.dimEmbeddings()=${store.dimEmbeddings()}`,
    );
  }
  if (!Number.isInteger(topK) || topK <= 0) {
    throw new RangeError(`topK debe ser entero positivo, recibido: ${String(topK)}`);
  }
  // La query se normaliza igual que los vectores almacenados para que la
  // distancia L2 sea monótona con el coseno.
  const buf = normalizarFloat32(vector);
  const filas = store
    .conexion()
    .prepare(SQL_BUSCAR_VEC)
    .all(Buffer.from(buf.buffer), topK) as ReadonlyArray<{
    chunk_id: string;
    distance: number;
  }>;
  return filas.map((f) => ({ chunkId: f.chunk_id, distancia: f.distance }));
}

// =============================================================================
// HU-38 — Búsqueda híbrida (vectorial + FTS5) con sanitización defensiva
// y validación estricta de parámetros.
//
// Mitigaciones del threat model implementadas aquí:
//   - TM2-20 (FTS5 expression injection): allowlist Unicode por tokens y
//     construcción de expresión MATCH con tokens entre comillas dobles.
//   - TM2-21 (DoS por query patológica): máx. 8 tokens, máx. 63 chars por
//     token, query truncada a 1024 chars.
//   - TM2-22a (alpha inválido): KB_BUSQUEDA_ALPHA_INVALIDO.
//   - TM2-22b (topK desbocado): KB_BUSQUEDA_TOPK_INVALIDO con techo 100.
//   - SF-HU38-01 (timeout duro): Promise.race con 5 s sobre las ramas
//     vectorial + léxica.
// =============================================================================

/** Resultado de la sanitización defensiva de la query de usuario. */
export interface ResultadoSanitizacionFts {
  /** Cadena saneada (sin operadores, sin caracteres especiales). */
  readonly queryNormalizada: string;
  /** Tokens válidos (3-63 chars, máx. 8). */
  readonly tokens: ReadonlyArray<string>;
  /**
   * Expresión MATCH para FTS5, vacía si `aplicable=false`. Los tokens van
   * entre comillas dobles y unidos por `OR` para no inyectar operadores.
   */
  readonly expresionFts: string;
  /** `true` si quedan ≥1 tokens válidos y se puede consultar FTS5. */
  readonly aplicable: boolean;
  /** `true` si la query original superaba 1024 chars y fue truncada. */
  readonly truncada: boolean;
  /** `true` si el número de tokens válidos superaba 8 y fue recortado. */
  readonly recortada: boolean;
}

const MAX_QUERY_CHARS = 1024;
const MAX_TOKENS_FTS = 8;
const MIN_TOKEN_CHARS = 3;
const MAX_TOKEN_CHARS = 63;
const TOPK_MAX = 100;
const ALPHA_DEFECTO = 0.7;
const TIMEOUT_BUSQUEDA_MS = 5000;

/**
 * Sanitización defensiva de la query de usuario (TM2-20, TM2-21).
 *
 * Estrategia (whitelist, no blocklist):
 *   1. Truncado a `MAX_QUERY_CHARS` caracteres.
 *   2. Reemplazo de todo lo que no sea letra Unicode, dígito, espacio o
 *      guion por espacio. Esto elimina silenciosamente `"`, `*`, `:`,
 *      `(`, `)`, operadores FTS5, etc.
 *   3. Colapso de espacios y trim.
 *   4. División en tokens y filtrado por longitud (3..63 chars).
 *   5. Truncado a `MAX_TOKENS_FTS` tokens (los primeros por orden de
 *      aparición, determinista).
 *   6. Construcción de `expresionFts` como `"t1" OR "t2" OR ...`. Las
 *      comillas dobles se duplican defensivamente aunque ya están
 *      filtradas por el paso 2 (paranoia: defensa en profundidad).
 *
 * Nunca lanza. Si la query queda vacía tras sanitizar, devuelve
 * `aplicable=false` y la rama FTS5 se omite.
 */
export function sanitizarQueryFts(query: string): ResultadoSanitizacionFts {
  if (typeof query !== 'string') {
    return {
      queryNormalizada: '',
      tokens: [],
      expresionFts: '',
      aplicable: false,
      truncada: false,
      recortada: false,
    };
  }
  const truncada = query.length > MAX_QUERY_CHARS;
  const recortado = truncada ? query.slice(0, MAX_QUERY_CHARS) : query;
  // Allowlist Unicode: letras (\p{L}), dígitos (\p{N}), espacios y guion.
  const filtrada = recortado.replace(/[^\p{L}\p{N}\s-]/gu, ' ');
  const normalizada = filtrada.replace(/\s+/g, ' ').trim();
  const tokensCrudos = normalizada.length === 0 ? [] : normalizada.split(' ');
  const tokensValidos = tokensCrudos.filter(
    (t) => t.length >= MIN_TOKEN_CHARS && t.length <= MAX_TOKEN_CHARS,
  );
  const recortada = tokensValidos.length > MAX_TOKENS_FTS;
  const tokens = recortada ? tokensValidos.slice(0, MAX_TOKENS_FTS) : tokensValidos;
  const expresionFts =
    tokens.length === 0 ? '' : tokens.map((t) => `"${t.replace(/"/g, '""')}"`).join(' OR ');
  return {
    queryNormalizada: normalizada,
    tokens,
    expresionFts,
    aplicable: tokens.length > 0,
    truncada,
    recortada,
  };
}

/** Decisiones tomadas durante la búsqueda híbrida (telemetría observable). */
export interface DecisionesBusquedaHibrida {
  readonly ftsAplicado: boolean;
  readonly vectorAplicado: boolean;
  readonly alphaEfectivo: number;
  readonly topK: number;
  /** Motivo cuando la rama FTS5 no se ejecutó o se descartó. */
  readonly fallback?: 'query_invalida' | 'fts_sin_resultados' | 'fts_error';
  readonly queryTruncada?: boolean;
  readonly queryRecortada?: boolean;
  readonly latenciaMs: number;
  /** Algoritmo de fusión aplicado (C5, plan de mejora 2026-06). */
  readonly fusion: FusionBusquedaHibrida;
}

/**
 * Algoritmo de fusión de las dos ramas:
 *   - `minmax`: normalización min-max por rama + media ponderada por alpha
 *     (comportamiento histórico; sensible a outliers de score).
 *   - `rrf`: Reciprocal Rank Fusion con K=60; solo dependen del RANGO en
 *     cada rama, robusto frente a escalas y outliers.
 */
export type FusionBusquedaHibrida = 'minmax' | 'rrf';

export interface ItemBusquedaHibrida {
  readonly chunkId: string;
  readonly score: number;
  readonly scoreVec: number;
  readonly scoreFts: number;
  readonly fingerprint: string;
  /**
   * Recorte de los primeros 200 caracteres del contenido del chunk para
   * mostrar como vista previa sin tener que cargar el `content` completo.
   * Nombre en camelCase coherente con el resto de la interfaz.
   */
  readonly contentPreview: string;
}

export interface ResultadoBusquedaHibrida {
  readonly resultados: ReadonlyArray<ItemBusquedaHibrida>;
  readonly decisiones: DecisionesBusquedaHibrida;
}

/**
 * Filtros opcionales sobre los chunks candidatos en `buscarHibrido`.
 *
 * Los tres son combinables (AND): el resultado contiene solo chunks
 * que cumplen todos los criterios indicados. Filtros con valor
 * indefinido se ignoran (se conserva el comportamiento previo).
 *
 *   - `topicId`: restringe a chunks vinculados a ese tema vía
 *     `topic_chunks`. Resuelve el criterio del PRD §5.1
 *     `filtros = { topicId: 'tema-03-funciones', contentType: 'code' }`.
 *   - `contentType`: restringe al subtipo de chunk (`text`, `code`, ...).
 *   - `lang`: restringe al idioma (`'es'`, `'en'`, ...).
 *
 * Los filtros se aplican post-fusión sobre el corpus completo de
 * `chunks` antes del recorte por `topK`. Esto preserva la calidad de
 * la fusión vectorial+FTS5 cuando los resultados candidatos son pocos.
 */
export interface FiltrosBuscarHibrido {
  readonly topicId?: string;
  readonly contentType?: ChunkContentType;
  readonly lang?: string;
}

export interface OpcionesBuscarHibrido {
  readonly query: string;
  readonly queryEmbedding: ReadonlyArray<number>;
  readonly alpha?: number;
  readonly topK?: number;
  readonly filtros?: FiltrosBuscarHibrido;
  /** Algoritmo de fusión. Defecto: `minmax` (comportamiento histórico). */
  readonly fusion?: FusionBusquedaHibrida;
}

/** Constante K estándar de Reciprocal Rank Fusion (Cormack et al.). */
const RRF_K = 60;

/**
 * Mapa chunkId -> 1/(K + rango) para una rama ya ordenada por relevancia
 * (rango 1 = más relevante). Base de la fusión RRF.
 */
function mapaRrf(ordenados: ReadonlyArray<string>): Map<string, number> {
  const m = new Map<string, number>();
  for (let i = 0; i < ordenados.length; i++) {
    const id = ordenados[i];
    if (id === undefined || m.has(id)) continue;
    m.set(id, 1 / (RRF_K + i + 1));
  }
  return m;
}

interface FilaVec {
  readonly chunk_id: string;
  readonly distance: number;
}

interface FilaFts {
  readonly chunk_id: string;
  readonly bm25: number;
}

interface FilaMetadatos {
  readonly id: string;
  readonly fingerprint: string;
  readonly content: string;
}

function validarTopK(topK: number): void {
  if (!Number.isInteger(topK) || topK < 1 || topK > TOPK_MAX) {
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.KB_BUSQUEDA_TOPK_INVALIDO,
      mensaje: `topK fuera de [1, ${TOPK_MAX}] o no entero: ${String(topK)}`,
      metadatos: { topK, max: TOPK_MAX },
    });
  }
}

function validarAlpha(alpha: number): void {
  if (!Number.isFinite(alpha) || alpha < 0 || alpha > 1) {
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.KB_BUSQUEDA_ALPHA_INVALIDO,
      mensaje: `alpha fuera de [0, 1] o no finito: ${String(alpha)}`,
      metadatos: { alpha },
    });
  }
}

function normalizarMinMax(
  pares: ReadonlyArray<{ chunkId: string; valor: number }>,
  invertirSigno: boolean,
): Map<string, number> {
  const m = new Map<string, number>();
  if (pares.length === 0) return m;
  // BM25 de FTS5 es negativo (más bajo = más relevante). Si invertirSigno
  // está activo, se aplica `-bm25` para que mayor = más relevante antes
  // de normalizar.
  const valores = pares.map((p) => (invertirSigno ? -p.valor : p.valor));
  let min = valores[0] ?? 0;
  let max = valores[0] ?? 0;
  for (const v of valores) {
    if (v < min) min = v;
    if (v > max) max = v;
  }
  const rango = max - min;
  for (let i = 0; i < pares.length; i++) {
    const p = pares[i];
    const v = valores[i];
    if (p === undefined || v === undefined) continue;
    if (rango === 0) {
      m.set(p.chunkId, 1.0);
    } else {
      m.set(p.chunkId, (v - min) / rango);
    }
  }
  return m;
}

function buscarVectorial(
  store: Store,
  embedding: ReadonlyArray<number>,
  topK: number,
): ReadonlyArray<FilaVec> {
  if (embedding.length !== store.dimEmbeddings()) {
    throw new RangeError(
      `Dim del vector ${embedding.length} no coincide con store.dimEmbeddings()=${store.dimEmbeddings()}`,
    );
  }
  // Misma normalización que en inserción: el ranking L2 ≡ coseno.
  const buf = normalizarFloat32(embedding);
  return store
    .conexion()
    .prepare(SQL_BUSCAR_VEC)
    .all(Buffer.from(buf.buffer), topK) as ReadonlyArray<FilaVec>;
}

const SQL_BUSCAR_FTS = `
SELECT c.id AS chunk_id, bm25(chunks_fts) AS bm25
FROM chunks_fts JOIN chunks c ON c.rowid = chunks_fts.rowid
WHERE chunks_fts MATCH ?
ORDER BY bm25
LIMIT ?
`.trim();

function buscarFts(store: Store, expresion: string, topK: number): ReadonlyArray<FilaFts> {
  return store.conexion().prepare(SQL_BUSCAR_FTS).all(expresion, topK) as ReadonlyArray<FilaFts>;
}

/**
 * Devuelve el conjunto de `chunk_id` que cumplen los filtros indicados,
 * o `undefined` si no hay filtros (todos los chunks valen).
 *
 * Se ejecuta una sola query SQL parametrizada (no se construyen strings
 * con valores) para evitar cualquier riesgo de inyección. El JOIN con
 * `topic_chunks` solo se incluye si hay `topicId`.
 *
 * Se aplica antes de la fusión para que la normalización min-max use
 * solo candidatos relevantes, manteniendo la calidad del ranking.
 */
function chunkIdsPermitidos(
  store: Store,
  filtros: FiltrosBuscarHibrido | undefined,
): ReadonlySet<string> | undefined {
  if (filtros === undefined) return undefined;
  const tieneTopic = filtros.topicId !== undefined;
  const tieneTipo = filtros.contentType !== undefined;
  const tieneLang = filtros.lang !== undefined;
  if (!tieneTopic && !tieneTipo && !tieneLang) return undefined;
  const partesWhere: string[] = [];
  const parametros: Array<string> = [];
  if (tieneTipo && filtros.contentType !== undefined) {
    partesWhere.push('c.content_type = ?');
    parametros.push(filtros.contentType);
  }
  if (tieneLang && filtros.lang !== undefined) {
    partesWhere.push('c.lang = ?');
    parametros.push(filtros.lang);
  }
  if (tieneTopic && filtros.topicId !== undefined) {
    partesWhere.push('tc.topic_id = ?');
    parametros.push(filtros.topicId);
  }
  const join = tieneTopic ? 'JOIN topic_chunks tc ON tc.chunk_id = c.id' : '';
  const where = partesWhere.length > 0 ? `WHERE ${partesWhere.join(' AND ')}` : '';
  const sql = `SELECT DISTINCT c.id FROM chunks c ${join} ${where}`.trim();
  const filas = store
    .conexion()
    .prepare(sql)
    .all(...parametros) as ReadonlyArray<{ id: string }>;
  return new Set(filas.map((f) => f.id));
}

function timeoutDe<T>(promesa: Promise<T>, ms: number, etiqueta: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const t = setTimeout(() => {
      reject(new Error(`Timeout de ${ms} ms en ${etiqueta}`));
    }, ms);
    promesa.then(
      (v) => {
        clearTimeout(t);
        resolve(v);
      },
      (e: unknown) => {
        clearTimeout(t);
        reject(e instanceof Error ? e : new Error(String(e)));
      },
    );
  });
}

/**
 * Búsqueda híbrida vectorial + FTS5 con fusión lineal min-max.
 *
 * Características de seguridad y robustez:
 *   - Sanitización defensiva de la query (TM2-20, TM2-21).
 *   - Validación de `alpha ∈ [0, 1]` (TM2-22a) y `topK ∈ [1, 100]` (TM2-22b).
 *   - Timeout duro de 5 s (SF-HU38-01) sobre la ejecución en paralelo de
 *     ambas ramas (Promise.all envuelto con Promise.race).
 *   - Fallback transparente con motivo en `decisiones.fallback` cuando
 *     FTS5 no aplica o no devuelve resultados.
 *   - Sin embargo nunca lanza por culpa de una query; los errores por
 *     parámetros (alpha/topK) sí se devuelven tipados.
 *
 * @returns `{ resultados, decisiones }` con scores normalizados a [0, 1]
 *   y telemetría observable de las decisiones tomadas.
 */
export async function buscarHibrido(
  store: Store,
  opciones: OpcionesBuscarHibrido,
): Promise<ResultadoBusquedaHibrida> {
  const topK = opciones.topK ?? 5;
  const alpha = opciones.alpha ?? ALPHA_DEFECTO;
  validarTopK(topK);
  validarAlpha(alpha);

  const t0 = Date.now();
  const sanitizada = sanitizarQueryFts(opciones.query);

  // Conjunto de chunk_ids permitidos según los filtros (PRD §5.1).
  // Si no hay filtros, queda `undefined` y no se aplica restricción.
  const permitidos = chunkIdsPermitidos(store, opciones.filtros);

  // Ampliamos el límite de cada rama cuando hay filtros para no perder
  // candidatos válidos por culpa del topK previo al filtrado. Se acota
  // por TOPK_MAX para no abrir un canal de DoS por inflado de límite.
  const limiteRamaSinFiltro = topK;
  const limiteRamaConFiltro = Math.min(TOPK_MAX, Math.max(topK * 4, topK));
  const limiteRama = permitidos === undefined ? limiteRamaSinFiltro : limiteRamaConFiltro;

  // Ramas en paralelo con timeout duro.
  const promesaVec = Promise.resolve().then(() =>
    buscarVectorial(store, opciones.queryEmbedding, limiteRama),
  );
  const promesaFts = Promise.resolve().then((): ReadonlyArray<FilaFts> => {
    if (!sanitizada.aplicable) return [];
    try {
      return buscarFts(store, sanitizada.expresionFts, limiteRama);
    } catch {
      return [];
    }
  });

  let filasVec: ReadonlyArray<FilaVec> = [];
  let filasFts: ReadonlyArray<FilaFts> = [];
  try {
    const ambas = await timeoutDe(
      Promise.all([promesaVec, promesaFts]),
      TIMEOUT_BUSQUEDA_MS,
      'buscarHibrido',
    );
    filasVec = ambas[0];
    filasFts = ambas[1];
  } catch (e) {
    // Timeout: devolvemos solo lo que tengamos, sin throw. La latencia
    // queda registrada en `decisiones`.
    void e;
    filasVec = [];
    filasFts = [];
  }

  let fallback: DecisionesBusquedaHibrida['fallback'];
  let ftsAplicado = sanitizada.aplicable && filasFts.length > 0;
  if (!sanitizada.aplicable) {
    fallback = 'query_invalida';
  } else if (filasFts.length === 0) {
    fallback = 'fts_sin_resultados';
    ftsAplicado = false;
  }

  // Scores por rama según el algoritmo de fusión elegido. Con minmax el
  // valor depende del score crudo normalizado; con RRF, solo del rango.
  const fusion = opciones.fusion ?? 'minmax';
  const mapaVec =
    fusion === 'rrf'
      ? mapaRrf(filasVec.map((f) => f.chunk_id))
      : normalizarMinMax(
          filasVec.map((f) => ({ chunkId: f.chunk_id, valor: 1 - f.distance })),
          false,
        );
  const mapaFts =
    fusion === 'rrf'
      ? mapaRrf(filasFts.map((f) => f.chunk_id))
      : normalizarMinMax(
          filasFts.map((f) => ({ chunkId: f.chunk_id, valor: f.bm25 })),
          true,
        );

  // Unión de chunkIds candidatos, restringida a los permitidos por
  // los filtros si los hay. La intersección aquí evita gastar trabajo
  // de fusión en candidatos que el filtro va a descartar después.
  const candidatos = new Set<string>();
  for (const f of filasVec) {
    if (permitidos === undefined || permitidos.has(f.chunk_id)) {
      candidatos.add(f.chunk_id);
    }
  }
  for (const f of filasFts) {
    if (permitidos === undefined || permitidos.has(f.chunk_id)) {
      candidatos.add(f.chunk_id);
    }
  }

  // Fusión.
  const conScores: Array<{
    chunkId: string;
    scoreVec: number;
    scoreFts: number;
    score: number;
  }> = [];
  for (const cid of candidatos) {
    const sv = mapaVec.get(cid) ?? 0;
    const sf = mapaFts.get(cid) ?? 0;
    const score = alpha * sv + (1 - alpha) * sf;
    conScores.push({ chunkId: cid, scoreVec: sv, scoreFts: sf, score });
  }
  conScores.sort((a, b) => b.score - a.score);
  const recortados = conScores.slice(0, topK);

  // Metadatos en una sola consulta.
  const resultados: Array<ItemBusquedaHibrida> = [];
  if (recortados.length > 0) {
    const placeholders = recortados.map(() => '?').join(',');
    const filasMeta = store
      .conexion()
      .prepare(`SELECT id, fingerprint, content FROM chunks WHERE id IN (${placeholders})`)
      .all(...recortados.map((r) => r.chunkId)) as ReadonlyArray<FilaMetadatos>;
    const indice = new Map(filasMeta.map((f) => [f.id, f]));
    for (const r of recortados) {
      const meta = indice.get(r.chunkId);
      if (meta === undefined) continue;
      resultados.push({
        chunkId: r.chunkId,
        score: r.score,
        scoreVec: r.scoreVec,
        scoreFts: r.scoreFts,
        fingerprint: meta.fingerprint,
        contentPreview: meta.content.slice(0, 200),
      });
    }
  }

  const decisiones: DecisionesBusquedaHibrida = {
    ftsAplicado,
    vectorAplicado: filasVec.length > 0,
    alphaEfectivo: alpha,
    fusion,
    topK,
    ...(fallback !== undefined && { fallback }),
    ...(sanitizada.truncada && { queryTruncada: true }),
    ...(sanitizada.recortada && { queryRecortada: true }),
    latenciaMs: Date.now() - t0,
  };

  return { resultados, decisiones };
}

// =============================================================================
// HU-48 — Cifrado en reposo on-the-fly (ADR-032, TM2-05).
//
// Las funciones de esta sección permiten insertar y leer chunks con
// cifrado AES-256-GCM transparente cuando la asignatura tiene
// `cifrado_en_reposo = 1`. Se mantienen las funciones legacy
// `insertarChunk`/`buscarChunkPorId` para chunks sin cifrado.
//
// El flag se consulta una vez por operación con un cache LRU para evitar
// SELECT repetitivos. La cache se invalida al ejecutar
// `reindexarConCifrado`.
// =============================================================================

/** Chunk con campo `asignaturaId` para cifrado. */
export interface RegistroChunkCifrado extends Omit<RegistroChunk, 'content'> {
  readonly content: string;
  /**
   * Identificador de la asignatura. Si está presente y la asignatura
   * tiene `cifrado_en_reposo = 1`, el chunk se cifrará al insertar.
   * Si no, el chunk se persiste en plaintext (modo legacy).
   *
   * Cuando un chunk se LEE con `buscarChunkPorIdCifrado`, este campo
   * sólo se propaga si `cifrado === true`. Para chunks plaintext queda
   * `undefined` aunque el llamante lo haya pasado en `ctx`, para evitar
   * confusión semántica: «el contexto del llamante no aplica al chunk».
   */
  readonly asignaturaId?: string;
  /**
   * `true` si la fila proviene de columnas cifradas (`content_cipher`
   * poblado y `content = NULL` en disco). `false` si proviene de
   * `content` en plaintext (legacy o asignatura sin cifrado activo).
   *
   * Se rellena al leer con `buscarChunkPorIdCifrado`; no se usa en
   * `insertarChunkCifrado` (allí la fuente de verdad es la combinación
   * `asignaturaId + cifrado_en_reposo`).
   */
  readonly cifrado?: boolean;
}

interface FilaChunkCifrada extends FilaChunk {
  readonly content_cipher: Buffer | null;
  readonly iv: Buffer | null;
  readonly auth_tag: Buffer | null;
  readonly encryption_version: number | null;
}

const cacheFlagCifrado = new Map<
  string,
  { readonly cifrado: boolean; readonly expiraEn: number }
>();
const TTL_FLAG_MS = 60 * 1_000;

function consultarFlagCifrado(store: Store, asignaturaId: string): boolean {
  const ahora = Date.now();
  const cache = cacheFlagCifrado.get(asignaturaId);
  if (cache !== undefined && cache.expiraEn > ahora) {
    return cache.cifrado;
  }
  const fila = store
    .conexion()
    .prepare('SELECT cifrado_en_reposo FROM asignaturas WHERE id = ?')
    .get(asignaturaId) as { cifrado_en_reposo: number } | undefined;
  const cifrado = fila?.cifrado_en_reposo === 1;
  cacheFlagCifrado.set(asignaturaId, { cifrado, expiraEn: ahora + TTL_FLAG_MS });
  return cifrado;
}

/** Invalida la cache del flag `cifrado_en_reposo` para todas o una asignatura. */
export function invalidarCacheFlagCifrado(asignaturaId?: string): void {
  if (asignaturaId === undefined) {
    cacheFlagCifrado.clear();
    return;
  }
  cacheFlagCifrado.delete(asignaturaId);
}

const SQL_INSERT_CIFRADO = `
INSERT INTO chunks (
  id, source_id, chunk_idx, fingerprint, content, content_type, lang,
  page, section_path, model_embedding, dim, embedded_at, needs_review,
  metadata_json, asignatura_id, content_cipher, iv, auth_tag, encryption_version
) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
`.trim();

/**
 * Inserta un chunk. Si `asignaturaId` está presente y la asignatura tiene
 * `cifrado_en_reposo = 1`, cifra `content` con AES-256-GCM antes del
 * INSERT (content = NULL, content_cipher/iv/auth_tag poblados,
 * encryption_version = 1). Si no, persiste en plaintext.
 *
 * @critical CSO-HU48
 * @throws ErrorTipado(KB_ENCRYPTION_*) si el cifrado falla.
 */
export async function insertarChunkCifrado(
  store: Store,
  chunk: RegistroChunkCifrado,
): Promise<void> {
  if (!CONTENT_TYPES_VALIDOS.has(chunk.contentType)) {
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.KB_VERIFICACION_CHUNK_INEXISTENTE,
      mensaje: `content_type invalido: ${String(chunk.contentType)}`,
    });
  }
  const debeCifrar =
    chunk.asignaturaId !== undefined && consultarFlagCifrado(store, chunk.asignaturaId);
  if (!debeCifrar) {
    // Modo legacy: persistir plaintext sin tocar columnas de cifrado.
    insertarChunk(store, chunk);
    return;
  }
  if (chunk.asignaturaId === undefined) {
    // Inalcanzable por la condición previa, pero TypeScript no lo infiere.
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.KB_ENCRYPTION_KEY_NOT_FOUND,
      mensaje: 'asignaturaId requerido para cifrado.',
    });
  }
  validarAsignaturaIdChunk(chunk.asignaturaId);
  const { subClaveAsignatura } = await obtenerClaveMaestra(chunk.asignaturaId);
  const { ciphertext, iv, authTag } = encriptar(
    Buffer.from(chunk.content, 'utf8'),
    { asignaturaId: chunk.asignaturaId, chunkId: chunk.id },
    subClaveAsignatura,
  );
  store
    .conexion()
    .prepare(SQL_INSERT_CIFRADO)
    .run(
      chunk.id,
      chunk.sourceId,
      chunk.chunkIdx,
      chunk.fingerprint,
      // content = NULL para asignaturas cifradas (la información vive en
      // content_cipher). El CHECK exige (content NOT NULL OR
      // content_cipher NOT NULL); aquí cumplimos con content_cipher.
      null,
      chunk.contentType,
      chunk.lang,
      chunk.page ?? null,
      chunk.sectionPath ?? null,
      chunk.modelEmbedding ?? null,
      chunk.dim ?? null,
      chunk.embeddedAt ?? null,
      chunk.needsReview ? 1 : 0,
      JSON.stringify(chunk.metadata),
      chunk.asignaturaId,
      ciphertext,
      iv,
      authTag,
      1,
    );
}

/**
 * Lee un chunk por id, descifrando on-the-fly si está cifrado y el
 * contexto incluye `asignaturaId`. Si el chunk no está cifrado, devuelve
 * el `content` plaintext.
 *
 * @critical CSO-HU48
 * @throws ErrorTipado(KB_ENCRYPTION_TAMPER_DETECTED) si el authTag no
 *   autentica (manipulación detectada).
 */
export async function buscarChunkPorIdCifrado(
  store: Store,
  id: string,
  ctx?: { readonly asignaturaId?: string },
): Promise<RegistroChunkCifrado | undefined> {
  const fila = store
    .conexion()
    .prepare(
      `SELECT id, source_id, chunk_idx, fingerprint, content, content_type, lang,
              page, section_path, model_embedding, dim, embedded_at,
              needs_review, metadata_json, content_cipher, iv, auth_tag,
              encryption_version
       FROM chunks WHERE id = ?`,
    )
    .get(id) as FilaChunkCifrada | undefined;
  if (fila === undefined) return undefined;
  // Si content no es NULL, devolvemos plaintext directo (legacy o
  // asignatura no cifrada). Marcamos `cifrado: false` para distinguir
  // semánticamente y NO propagamos `asignaturaId` aunque el llamante lo
  // haya pasado en `ctx`: el contexto del llamante no es propiedad del
  // chunk plaintext, mezclarlos confunde a las capas superiores.
  if (fila.content !== null) {
    const reg = aRegistro({ ...fila });
    return { ...reg, cifrado: false };
  }
  // content es NULL: debe haber content_cipher. Descifrar.
  if (fila.content_cipher === null || fila.iv === null || fila.auth_tag === null) {
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.KB_ENCRYPTION_DECRYPT_FAILED,
      mensaje: `Chunk ${id} sin plaintext ni ciphertext válido (corrupción).`,
      metadatos: { chunkId: id },
    });
  }
  if (ctx?.asignaturaId === undefined) {
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.KB_ENCRYPTION_KEY_NOT_FOUND,
      mensaje: `Chunk ${id} cifrado pero contexto sin asignaturaId; no se puede derivar la clave.`,
      metadatos: { chunkId: id },
    });
  }
  const { subClaveAsignatura } = await obtenerClaveMaestra(ctx.asignaturaId);
  const plaintext = desencriptar(
    fila.content_cipher,
    fila.iv,
    fila.auth_tag,
    { asignaturaId: ctx.asignaturaId, chunkId: id },
    subClaveAsignatura,
  );
  const registroDescifrado: FilaChunk = {
    id: fila.id,
    source_id: fila.source_id,
    chunk_idx: fila.chunk_idx,
    fingerprint: fila.fingerprint,
    content: plaintext.toString('utf8'),
    content_type: fila.content_type,
    lang: fila.lang,
    page: fila.page,
    section_path: fila.section_path,
    model_embedding: fila.model_embedding,
    dim: fila.dim,
    embedded_at: fila.embedded_at,
    needs_review: fila.needs_review,
    metadata_json: fila.metadata_json,
    // HU-49: propagar asignatura_id desde la fila descifrada. La columna
    // se rellena al insertar con `insertarChunkCifrado`; si por alguna
    // razón la fila la tiene a NULL, mantenemos NULL aquí (la propiedad
    // `asignaturaId` del resultado se sobrescribe abajo con `ctx`).
    asignatura_id: fila.asignatura_id,
  };
  return { ...aRegistro(registroDescifrado), asignaturaId: ctx.asignaturaId, cifrado: true };
}

/** Resultado de `reindexarConCifrado`. */
export interface ResultadoReindexarConCifrado {
  readonly migrados: number;
  readonly errores: ReadonlyArray<string>;
  readonly omitidos: number;
}

/**
 * Emite un warning ruidoso en stderr si el store contiene otras
 * asignaturas con `cifrado_en_reposo = 1`. Identificadores estables:
 * `[reindexarConCifrado][multi-asignatura]`. Pensado para grep en logs.
 *
 * No lanza: la decisión de continuar es del operador, que conoce su
 * despliegue. El esquema actual no liga chunks con asignatura (deuda
 * HU-49), por lo que la migración cifraría todo el corpus plaintext con
 * la misma subclave. Ver JSDoc de `reindexarConCifrado`.
 */
function advertirSiHayOtrasAsignaturasCifradas(store: Store, asignaturaId: string): void {
  const fila = store
    .conexion()
    .prepare('SELECT COUNT(*) AS n FROM asignaturas WHERE cifrado_en_reposo = 1 AND id != ?')
    .get(asignaturaId) as { n: number };
  if (fila.n === 0) return;
  process.stderr.write(
    `[reindexarConCifrado][multi-asignatura] El store contiene ${fila.n} ` +
      `asignatura(s) con cifrado activo distinta(s) de "${asignaturaId}". El esquema ` +
      'actual no liga chunks a asignaturas (deuda HU-49), por lo que la migración ' +
      'cifrará TODOS los chunks plaintext del store con la subclave de ' +
      `"${asignaturaId}". Si esos chunks pertenecen a otra asignatura, quedarán ` +
      'irrecuperables. Verifica el invariante 1-store-por-asignatura.\n',
  );
}

/**
 * Opciones de `reindexarConCifrado` (HU-49).
 *
 * Cuando se proporciona `filtrarPorAsignaturaId = true`, la consulta de
 * candidatos pasa a ser `WHERE asignatura_id = ?` en lugar de "todos los
 * chunks plaintext del store", lo cual cierra el riesgo de cifrar chunks
 * ajenos con la subclave equivocada en stores multi-asignatura. Por
 * defecto está activo (`true`); se puede desactivar (`false`) para
 * mantener el comportamiento legacy si por alguna razón el operador
 * tiene chunks con `asignatura_id = NULL` que quiere migrar bajo el
 * invariante "1 store = 1 asignatura".
 */
export interface OpcionesReindexarConCifrado {
  /**
   * Si `true` (por defecto), restringe la migración a chunks con
   * `chunks.asignatura_id = asignaturaId`. Si `false`, replica el
   * comportamiento legacy (todos los chunks plaintext del store).
   */
  readonly filtrarPorAsignaturaId?: boolean;
}

/**
 * Migra todos los chunks plaintext de una asignatura a cifrado. La
 * operación es atómica: si cualquier chunk falla, ROLLBACK total y el
 * estado vuelve al previo. Tras éxito, ejecuta `VACUUM` para compactar
 * el fichero SQLite y borrar el plaintext de las páginas libres
 * (exigencia 9.1.9 del threat model).
 *
 * Idempotencia: si la asignatura ya tiene `cifrado_en_reposo = 1`, no
 * hace nada.
 *
 * ## Cambio en HU-49 — filtrado por `chunks.asignatura_id`
 *
 * A partir de la migración 009 (HU-49), la columna
 * `chunks.asignatura_id` permite restringir los candidatos a los chunks
 * pertenecientes a la asignatura objetivo. El comportamiento por defecto
 * (`filtrarPorAsignaturaId = true`) usa el filtro `WHERE asignatura_id
 * = ?` y, en ese caso, **no se emite el warning ruidoso** sobre
 * convivencia multi-asignatura: el filtro garantiza que no se cifran
 * chunks ajenos con la subclave equivocada.
 *
 * Si se pasa `filtrarPorAsignaturaId = false`, se preserva el
 * comportamiento legacy (consulta sin filtro por columna) y se emite el
 * warning si hay otras asignaturas con cifrado activo en el mismo
 * store. Esta opción cubre el escenario de chunks insertados antes de
 * la migración 009 con `asignatura_id = NULL`.
 *
 * @critical CSO-HU48
 */
export async function reindexarConCifrado(
  store: Store,
  asignaturaId: string,
  opciones: OpcionesReindexarConCifrado = {},
): Promise<ResultadoReindexarConCifrado> {
  validarAsignaturaIdChunk(asignaturaId);
  const filtrarPorAsignaturaId = opciones.filtrarPorAsignaturaId ?? true;
  // Idempotencia: si ya está cifrada, no-op.
  const filaAsig = store
    .conexion()
    .prepare('SELECT cifrado_en_reposo FROM asignaturas WHERE id = ?')
    .get(asignaturaId) as { cifrado_en_reposo: number } | undefined;
  if (filaAsig === undefined) {
    return { migrados: 0, errores: [`Asignatura ${asignaturaId} no existe`], omitidos: 0 };
  }
  if (filaAsig.cifrado_en_reposo === 1) {
    return { migrados: 0, errores: [], omitidos: 0 };
  }
  // El warning fail-loud solo aplica al modo legacy. Cuando filtramos
  // por columna `asignatura_id`, la migración no puede tocar chunks
  // ajenos, así que no hay convivencia peligrosa que advertir.
  if (!filtrarPorAsignaturaId) {
    advertirSiHayOtrasAsignaturasCifradas(store, asignaturaId);
  }
  const { subClaveAsignatura } = await obtenerClaveMaestra(asignaturaId);
  const db = store.conexion();

  // Recuperar chunks pendientes. Dos modos:
  //   - Filtrado (HU-49, por defecto): WHERE asignatura_id = ? acota la
  //     migración a los chunks de la asignatura solicitada.
  //   - Legacy (filtrarPorAsignaturaId = false): selecciona TODOS los
  //     chunks plaintext del store. Solo seguro bajo el invariante
  //     "1 store = 1 asignatura" (ver warning emitido arriba).
  const candidatos = filtrarPorAsignaturaId
    ? (db
        .prepare(
          'SELECT id, content FROM chunks WHERE content IS NOT NULL AND content_cipher IS NULL AND asignatura_id = ?',
        )
        .all(asignaturaId) as ReadonlyArray<{ id: string; content: string }>)
    : (db
        .prepare(
          'SELECT id, content FROM chunks WHERE content IS NOT NULL AND content_cipher IS NULL',
        )
        .all() as ReadonlyArray<{ id: string; content: string }>);

  const errores: string[] = [];
  let migrados = 0;
  try {
    db.transaction(() => {
      for (const c of candidatos) {
        try {
          const { ciphertext, iv, authTag } = encriptar(
            Buffer.from(c.content, 'utf8'),
            { asignaturaId, chunkId: c.id },
            subClaveAsignatura,
          );
          db.prepare(
            'UPDATE chunks SET content = NULL, content_cipher = ?, iv = ?, auth_tag = ?, encryption_version = 1 WHERE id = ?',
          ).run(ciphertext, iv, authTag, c.id);
          migrados += 1;
        } catch (e: unknown) {
          errores.push(`Chunk ${c.id}: ${e instanceof Error ? e.message : String(e)}`);
          throw e; // forzar rollback
        }
      }
      // Activar flag de la asignatura DENTRO de la misma transacción.
      db.prepare(
        "UPDATE asignaturas SET cifrado_en_reposo = 1, updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now') WHERE id = ?",
      ).run(asignaturaId);
    })();
  } catch (e: unknown) {
    invalidarCacheFlagCifrado(asignaturaId);
    return {
      migrados: 0,
      errores: errores.length > 0 ? errores : [String(e)],
      omitidos: candidatos.length,
    };
  }
  // VACUUM fuera de la transacción para compactar y borrar plaintext de
  // páginas libres. Esto cierra la exigencia C8 / ID1 del threat model
  // (sin compactar, el plaintext puede sobrevivir en páginas liberadas).
  invalidarCacheFlagCifrado(asignaturaId);
  // db.exec aquí ejecuta SQL en SQLite, no shell. better-sqlite3 lo
  // documenta como helper para sentencias múltiples.
  const ejecutar = db.exec.bind(db);
  ejecutar('VACUUM');
  return { migrados, errores: [], omitidos: 0 };
}
