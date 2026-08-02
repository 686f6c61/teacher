/**
 * @module @uni-686f6c61/teacher-kb/store/manifests
 *
 * Repositorio de manifiestos bidireccionales (HU-44, ADR-026).
 *
 * Estructura:
 *   - `manifest_artifacts`: una fila por artefacto (test, práctica,
 *     rúbrica, etc.) con su `artifact_id` UNIQUE, `kind`,
 *     `source_module`, `created_at` y `stale_since` opcional.
 *   - `manifests` (tabla 001): N filas por artefacto, una por chunk
 *     justificador con `weight` y `stale_since` opcional.
 *
 * Diseño:
 *   - `manifest_artifacts` NO tiene FK hacia chunks (R-44-2): cuando
 *     `ON DELETE CASCADE` borra filas de `manifests`, el artefacto
 *     sobrevive y `manifestosHuerfanos` lo detecta.
 *   - Validación de entradas en aplicación (TM2-23): `artifactId` UUID v4,
 *     `kind` y `sourceModule` contra listas cerradas, pertenencia de
 *     chunks comprobada antes de insertar dentro de una transacción.
 *   - Staleness: el trigger SQL `tr_manifests_stale_on_chunk_update`
 *     marca `manifests.stale_since` automáticamente al cambiar
 *     `chunks.fingerprint` (TM2-24). La función `marcarStaleSiChunkCambia`
 *     es el camino canónico desde aplicación con clock inyectable, y
 *     propaga el stale a `manifest_artifacts`.
 *
 */

import { randomUUID } from 'node:crypto';
import { CODIGOS_ERROR, ErrorTipado } from '@uni-686f6c61/core';
import type { Store } from './db.js';

/**
 * Lista cerrada de `kind` permitidos (TM2-23). Fragmentar este listado
 * silenciosamente por mayúsculas/sinónimos rompe `buscarPorChunk` y
 * `listarArtefactosPorTipo`. Si una fase futura necesita un valor nuevo,
 * se amplía aquí y se documenta en `architecture-hu38-hu44.md`.
 */
export const KIND_ARTEFACTO_VALIDOS = [
  'test',
  'practica',
  'rubrica',
  'foro',
  'foro_post',
  'correccion',
  'export',
  'plan',
  'otro',
] as const;
export type KindArtefacto = (typeof KIND_ARTEFACTO_VALIDOS)[number];

/**
 * Lista cerrada de `source_module` permitidos (TM2-23). Convención
 * `fase<N>/<componente>`.
 */
export const SOURCE_MODULE_VALIDOS = [
  'fase4/generador',
  'fase4/generador-tests',
  'fase5/foro',
  'fase5/correccion',
  'fase5/corrector',
  'fase6/export',
  'fase6/exporter',
  'smoke',
  'otro',
] as const;
export type SourceModule = (typeof SOURCE_MODULE_VALIDOS)[number];

const REGEX_UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const KIND_SET: ReadonlySet<string> = new Set<string>(KIND_ARTEFACTO_VALIDOS);
const SOURCE_SET: ReadonlySet<string> = new Set<string>(SOURCE_MODULE_VALIDOS);

/** Registro canónico de un artefacto en `manifest_artifacts`. */
export interface RegistroArtefacto {
  /**
   * Identificador interno de la fila en `manifest_artifacts`. Formato:
   * `mfa_<21 chars>` (nano-id derivado de un UUID v4 sin guiones).
   *
   * IMPORTANTE: este campo NO es un UUID v4 y los consumidores no deben
   * validarlo como tal. Se usa exclusivamente como clave técnica de la
   * fila (PRIMARY KEY de `manifest_artifacts`) para joins internos y
   * trazabilidad de logs. El identificador de negocio que sí es UUID v4
   * y debe usar el caller es `artifactId`.
   */
  readonly id: string;
  /**
   * Identificador de negocio del artefacto. UUID v4 obligatorio,
   * validado en `registrarManifiesto`. Es el único identificador
   * que las fases 4-6 deben usar como clave de búsqueda externa.
   */
  readonly artifactId: string;
  readonly kind: KindArtefacto;
  readonly sourceModule: SourceModule;
  readonly createdAt: string;
  readonly staleSince: string | null;
}

/** Entrada por chunk en `registrarManifiesto`. Acepta ID solo o ID + weight. */
export type EntradaChunkManifest = string | { readonly chunkId: string; readonly weight?: number };

export interface OpcionesRegistrarManifiesto {
  readonly artifactId: string;
  readonly kind: KindArtefacto;
  readonly sourceModule: SourceModule;
  readonly chunkIds: ReadonlyArray<EntradaChunkManifest>;
  /** Tema opcional (preservado por compatibilidad con stub previo). */
  readonly topicId?: string;
}

export interface ChunkDeManifest {
  readonly chunkId: string;
  readonly weight: number;
  readonly staleSince: string | null;
}

export interface RegistroArtefactoConChunks {
  readonly artefacto: RegistroArtefacto;
  readonly chunks: ReadonlyArray<ChunkDeManifest>;
}

export interface ManifestPorChunk {
  readonly artifactId: string;
  readonly kind: KindArtefacto;
  readonly sourceModule: SourceModule;
  readonly weight: number;
  readonly staleSince: string | null;
}

export interface ReporteHuerfanos {
  readonly artefactosSinChunks: ReadonlyArray<RegistroArtefacto>;
  readonly chunksSinArtefacto: ReadonlyArray<string>;
}

export interface ResultadoMarcadoStale {
  readonly manifestsMarcados: number;
  readonly artefactosMarcados: ReadonlyArray<string>;
  readonly staleSince: string;
}

/** Reloj inyectable para pruebas deterministas. */
export interface RelojInyectable {
  ahora(): string;
}

interface FilaArtefacto {
  readonly id: string;
  readonly artifact_id: string;
  readonly kind: string;
  readonly source_module: string;
  readonly created_at: string;
  readonly stale_since: string | null;
}

function relojDefecto(): string {
  return new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
}

function aRegistro(f: FilaArtefacto): RegistroArtefacto {
  if (!KIND_SET.has(f.kind)) {
    throw new Error(`kind desconocido en BD: ${f.kind}`);
  }
  if (!SOURCE_SET.has(f.source_module)) {
    throw new Error(`source_module desconocido en BD: ${f.source_module}`);
  }
  return {
    id: f.id,
    artifactId: f.artifact_id,
    kind: f.kind as KindArtefacto,
    sourceModule: f.source_module as SourceModule,
    createdAt: f.created_at,
    staleSince: f.stale_since,
  };
}

function validarArtifactId(artifactId: string): void {
  if (typeof artifactId !== 'string' || artifactId.length === 0) {
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.ID_INVALIDO,
      mensaje: 'artifactId requerido (cadena no vacía con formato UUID v4)',
    });
  }
  if (!REGEX_UUID_V4.test(artifactId)) {
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.ID_INVALIDO,
      mensaje: `artifactId no es UUID v4: ${artifactId}`,
      metadatos: { artifactId },
    });
  }
}

function validarKind(kind: string): void {
  if (!KIND_SET.has(kind)) {
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.KB_MANIFIESTO_KIND_INVALIDO,
      mensaje: `kind fuera de la lista cerrada: ${kind}`,
      metadatos: { kind, validos: [...KIND_ARTEFACTO_VALIDOS] },
    });
  }
}

function validarSourceModule(sourceModule: string): void {
  if (!SOURCE_SET.has(sourceModule)) {
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.KB_MANIFIESTO_SOURCE_MODULE_INVALIDO,
      mensaje: `sourceModule fuera de la lista cerrada: ${sourceModule}`,
      metadatos: { sourceModule, validos: [...SOURCE_MODULE_VALIDOS] },
    });
  }
}

function normalizarEntradaChunk(e: EntradaChunkManifest): { chunkId: string; weight: number } {
  if (typeof e === 'string') {
    return { chunkId: e, weight: 1.0 };
  }
  const w = e.weight;
  if (w !== undefined && (!Number.isFinite(w) || w < 0 || w > 1)) {
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.ID_INVALIDO,
      mensaje: `weight fuera de [0, 1] o no finito: ${String(w)}`,
      metadatos: { chunkId: e.chunkId, weight: w },
    });
  }
  return { chunkId: e.chunkId, weight: w ?? 1.0 };
}

/**
 * Registra un artefacto (`manifest_artifacts`) y sus filas N:N
 * (`manifests`) en una sola transacción.
 *
 * Valida (TM2-23):
 *   - `artifactId` UUID v4.
 *   - `kind` y `sourceModule` contra listas cerradas.
 *   - `chunkIds` no vacío.
 *   - Cada `chunkId` debe existir en `chunks`. Si alguno no existe, se
 *     lanza `KB_MANIFIESTO_CHUNK_INEXISTENTE` y la transacción se
 *     revierte (no quedan filas parciales).
 *   - `artifactId` no debe estar ya registrado (UNIQUE en SQL +
 *     verificación previa) → `KB_MANIFIESTO_DUPLICADO`.
 *
 * @throws ErrorTipado con código `ID_INVALIDO`,
 *   `KB_MANIFIESTO_KIND_INVALIDO`, `KB_MANIFIESTO_CHUNK_INEXISTENTE` o
 *   `KB_MANIFIESTO_DUPLICADO`.
 */
export function registrarManifiesto(
  store: Store,
  opciones: OpcionesRegistrarManifiesto,
  reloj: RelojInyectable = { ahora: relojDefecto },
): RegistroArtefacto {
  validarArtifactId(opciones.artifactId);
  validarKind(opciones.kind);
  validarSourceModule(opciones.sourceModule);
  if (opciones.chunkIds.length === 0) {
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.KB_MANIFIESTO_CHUNK_INEXISTENTE,
      mensaje: 'chunkIds vacío: un manifiesto debe citar al menos un chunk',
    });
  }

  const entradas = opciones.chunkIds.map(normalizarEntradaChunk);
  const db = store.conexion();
  const now = reloj.ahora();
  const idInterno = `mfa_${randomUUID().replace(/-/g, '').slice(0, 21)}`;
  const topicId = opciones.topicId ?? 'tema-00-libre';

  // Comprobación previa de duplicado para devolver un código tipado claro
  // antes de chocar con la UNIQUE constraint de SQLite.
  const yaExiste = db
    .prepare('SELECT 1 AS x FROM manifest_artifacts WHERE artifact_id = ?')
    .get(opciones.artifactId) as { x: number } | undefined;
  if (yaExiste !== undefined) {
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.KB_MANIFIESTO_DUPLICADO,
      mensaje: `artifact_id ya registrado: ${opciones.artifactId}`,
      metadatos: { artifactId: opciones.artifactId },
    });
  }

  // Comprobación previa de pertenencia de chunks. Más barato que
  // depender solo de la FK porque permite un error tipado con el chunk
  // concreto que falta.
  const stmtChunk = db.prepare('SELECT 1 AS x FROM chunks WHERE id = ?');
  for (const e of entradas) {
    const fila = stmtChunk.get(e.chunkId) as { x: number } | undefined;
    if (fila === undefined) {
      throw new ErrorTipado({
        codigo: CODIGOS_ERROR.KB_MANIFIESTO_CHUNK_INEXISTENTE,
        mensaje: `chunk_id no existe: ${e.chunkId}`,
        metadatos: { artifactId: opciones.artifactId, chunkId: e.chunkId },
      });
    }
  }

  // Inserción transaccional.
  const insertArtefacto = db.prepare(
    'INSERT INTO manifest_artifacts (id, artifact_id, kind, source_module, created_at) VALUES (?, ?, ?, ?, ?)',
  );
  const insertManifest = db.prepare(
    'INSERT INTO manifests (id, artifact_id, artifact_kind, topic_id, chunk_id, weight, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
  );
  db.transaction(() => {
    insertArtefacto.run(idInterno, opciones.artifactId, opciones.kind, opciones.sourceModule, now);
    for (const e of entradas) {
      const idFila = `mf_${randomUUID().replace(/-/g, '').slice(0, 21)}`;
      insertManifest.run(
        idFila,
        opciones.artifactId,
        opciones.kind,
        topicId,
        e.chunkId,
        e.weight,
        now,
      );
    }
  })();

  return {
    id: idInterno,
    artifactId: opciones.artifactId,
    kind: opciones.kind,
    sourceModule: opciones.sourceModule,
    createdAt: now,
    staleSince: null,
  };
}

const SQL_ARTEFACTO_POR_ID = `
SELECT id, artifact_id, kind, source_module, created_at, stale_since
FROM manifest_artifacts WHERE artifact_id = ?
`.trim();

const SQL_CHUNKS_POR_ARTEFACTO = `
SELECT chunk_id, weight, stale_since
FROM manifests WHERE artifact_id = ? ORDER BY chunk_id
`.trim();

/**
 * Devuelve el artefacto y la lista de chunks que lo justifican.
 *
 * @returns `null` si el artefacto no existe; objeto con `artefacto` y
 *   `chunks` (cada uno con `chunkId`, `weight`, `staleSince`) si existe.
 */
export function buscarPorArtefacto(
  store: Store,
  artifactId: string,
): RegistroArtefactoConChunks | null {
  const db = store.conexion();
  const filaArt = db.prepare(SQL_ARTEFACTO_POR_ID).get(artifactId) as FilaArtefacto | undefined;
  if (filaArt === undefined) {
    return null;
  }
  const filasChunks = db.prepare(SQL_CHUNKS_POR_ARTEFACTO).all(artifactId) as ReadonlyArray<{
    chunk_id: string;
    weight: number;
    stale_since: string | null;
  }>;
  return {
    artefacto: aRegistro(filaArt),
    chunks: filasChunks.map((f) => ({
      chunkId: f.chunk_id,
      weight: f.weight,
      staleSince: f.stale_since,
    })),
  };
}

const SQL_ARTEFACTOS_POR_CHUNK = `
SELECT m.artifact_id, ma.kind, ma.source_module, m.weight, m.stale_since
FROM manifests m JOIN manifest_artifacts ma ON ma.artifact_id = m.artifact_id
WHERE m.chunk_id = ? ORDER BY m.artifact_id
`.trim();

/**
 * Lista los artefactos que citan un `chunkId` dado (consulta inversa).
 * Devuelve array vacío si el chunk no está citado.
 */
export function buscarPorChunk(store: Store, chunkId: string): ReadonlyArray<ManifestPorChunk> {
  const filas = store.conexion().prepare(SQL_ARTEFACTOS_POR_CHUNK).all(chunkId) as ReadonlyArray<{
    artifact_id: string;
    kind: string;
    source_module: string;
    weight: number;
    stale_since: string | null;
  }>;
  return filas.map((f) => {
    if (!KIND_SET.has(f.kind)) {
      throw new Error(`kind desconocido en BD: ${f.kind}`);
    }
    if (!SOURCE_SET.has(f.source_module)) {
      throw new Error(`source_module desconocido en BD: ${f.source_module}`);
    }
    return {
      artifactId: f.artifact_id,
      kind: f.kind as KindArtefacto,
      sourceModule: f.source_module as SourceModule,
      weight: f.weight,
      staleSince: f.stale_since,
    };
  });
}

const SQL_ARTEFACTOS_POR_TEMA = `
SELECT DISTINCT ma.id, ma.artifact_id, ma.kind, ma.source_module,
                ma.created_at, ma.stale_since
FROM manifest_artifacts ma
JOIN manifests m ON m.artifact_id = ma.artifact_id
WHERE m.topic_id = ?
ORDER BY ma.created_at, ma.artifact_id
`.trim();

/**
 * Lista los artefactos cuyos manifiestos referencian el `topicId` dado
 * (consulta inversa por tema). PRD §3.2, criterio de aceptación §5.2.
 *
 * El SELECT DISTINCT garantiza que un mismo artefacto con varios chunks
 * bajo el mismo tema aparece una sola vez. Devuelve array vacío si el
 * tema no tiene manifiestos asociados (no lanza).
 *
 * @param store - Store abierto.
 * @param topicId - Identificador del tema (`topic_id` en `manifests`).
 * @returns Lista de `RegistroArtefacto` ordenada por `created_at` y
 *   desempate por `artifact_id` para resultados deterministas.
 */
export function buscarPorTema(store: Store, topicId: string): ReadonlyArray<RegistroArtefacto> {
  const filas = store
    .conexion()
    .prepare(SQL_ARTEFACTOS_POR_TEMA)
    .all(topicId) as ReadonlyArray<FilaArtefacto>;
  return filas.map(aRegistro);
}

const SQL_ARTEFACTOS_HUERFANOS = `
SELECT ma.id, ma.artifact_id, ma.kind, ma.source_module, ma.created_at, ma.stale_since
FROM manifest_artifacts ma
WHERE NOT EXISTS (
  SELECT 1 FROM manifests m WHERE m.artifact_id = ma.artifact_id
)
ORDER BY ma.created_at
`.trim();

/**
 * Detecta inconsistencias de trazabilidad:
 *
 *   - `artefactosSinChunks`: filas de `manifest_artifacts` cuyos
 *     `manifests` ya no existen (eliminados en cascada al borrar
 *     `chunks`). Es el caso típico tras re-ingestas que descartan
 *     chunks viejos.
 *   - `chunksSinArtefacto`: por simplicidad de mini-iteración,
 *     siempre vacío (los chunks nuevos sin manifest son normales, no
 *     se consideran huérfanos por defecto; criterio § 5.4 del PRD).
 */
export function manifestosHuerfanos(store: Store): ReporteHuerfanos {
  const filas = store
    .conexion()
    .prepare(SQL_ARTEFACTOS_HUERFANOS)
    .all() as ReadonlyArray<FilaArtefacto>;
  return {
    artefactosSinChunks: filas.map(aRegistro),
    chunksSinArtefacto: [],
  };
}

const SQL_ARTEFACTOS_STALE = `
SELECT id, artifact_id, kind, source_module, created_at, stale_since
FROM manifest_artifacts
WHERE stale_since IS NOT NULL
ORDER BY stale_since DESC
`.trim();

/** Lista los artefactos marcados stale. */
export function listarArtefactosStale(store: Store): ReadonlyArray<RegistroArtefacto> {
  const filas = store
    .conexion()
    .prepare(SQL_ARTEFACTOS_STALE)
    .all() as ReadonlyArray<FilaArtefacto>;
  return filas.map(aRegistro);
}

/**
 * Marca staleness explícita en `manifests` y propaga a `manifest_artifacts`.
 *
 * Útil para:
 *   - Forzar la marca con un clock inyectado en tests (el trigger SQL
 *     usa `strftime('now')` y no se puede inyectar reloj allí).
 *   - Asegurar que `manifest_artifacts.stale_since` queda sincronizado
 *     cuando el caller no quiere depender del trigger (p. ej. en
 *     flujos batch que pre-calculan stale antes del UPDATE).
 *
 * Idempotente: si la marca ya existía, no la sobreescribe.
 */
export function marcarStaleSiChunkCambia(
  store: Store,
  chunkId: string,
  _nuevoFingerprint: string,
  options: { readonly ahora?: () => string } = {},
): ResultadoMarcadoStale {
  const ahora = options.ahora?.() ?? relojDefecto();
  const db = store.conexion();
  let manifestsMarcados = 0;
  let artefactosAfectados: ReadonlyArray<string> = [];
  db.transaction(() => {
    const upMan = db
      .prepare('UPDATE manifests SET stale_since = ? WHERE chunk_id = ? AND stale_since IS NULL')
      .run(ahora, chunkId);
    manifestsMarcados = upMan.changes;
    const filasArt = db
      .prepare('SELECT DISTINCT artifact_id FROM manifests WHERE chunk_id = ?')
      .all(chunkId) as ReadonlyArray<{ artifact_id: string }>;
    artefactosAfectados = filasArt.map((f) => f.artifact_id);
    const upArt = db.prepare(
      'UPDATE manifest_artifacts SET stale_since = ? WHERE artifact_id = ? AND stale_since IS NULL',
    );
    for (const aid of artefactosAfectados) {
      upArt.run(ahora, aid);
    }
  })();
  return {
    manifestsMarcados,
    artefactosMarcados: artefactosAfectados,
    staleSince: ahora,
  };
}
