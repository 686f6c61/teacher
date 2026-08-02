/**
 * @module @uni-686f6c61/teacher-kb/store/migrations
 *
 * Definición de las migraciones del store SQLite.
 *
 *   - Migración 001: esquema inicial (sqlMigracion001). El SQL es 1:1
 *     con `(documentación interna retirada)` § 2.3, con la única
 *     diferencia de que la `CREATE VIRTUAL TABLE chunks_vec` se
 *     construye dinámicamente con la dimensión del backend activo
 *     (parámetro `dimEmbeddings`).
 *   - Migración 002 (ADR-021, HU-39 + HU-40): añade `status` y `score`
 *     a `topic_prerequisites`, `position` a `topic_chunks` y
 *     `taxonomy_id` a `topics`. SQL real cargado desde
 *     `migrations/002-prerequisitos-codigos.sql`. Rollback documentado
 *     en `migrations/002-prerequisitos-codigos.rollback.sql`.
 *
 * La aplicación de la 001 es idempotente:
 *   - Todas las CREATE usan `IF NOT EXISTS`.
 *   - sqlite-vec no soporta `IF NOT EXISTS` en `CREATE VIRTUAL TABLE`,
 *     por lo que `chunks_vec` se omite si ya existe.
 *
 * La 002 NO es idempotente por sí sola (ALTER TABLE ADD COLUMN falla
 * si la columna ya existe). La idempotencia se garantiza en `db.ts`
 * comprobando `meta.schema_version` antes de aplicarla.
 *
 */

import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Identificadores de versión de esquema en orden de aplicación.
 *
 * Nota sobre el salto 005 → 009: las migraciones `006`, `007` y `008`
 * pertenecen a paquetes externos (`teacher-bibliography` y
 * `teacher-graph`) que comparten el mismo fichero SQLite pero gestionan
 * su propio esquema sin escribir en `meta.schema_version` del store
 * `teacher-kb`. Por eso este array no las lista: solo recoge las
 * versiones que el store de `teacher-kb` aplica y registra como suyas.
 */
export const VERSIONES_SCHEMA: ReadonlyArray<string> = [
  '001',
  '002',
  '003',
  '004',
  '005',
  '009',
  '010',
] as const;

const __dirnameCompat = dirname(fileURLToPath(import.meta.url));

function leerSqlEmbebido(nombreFichero: string): string {
  return readFileSync(join(__dirnameCompat, 'migrations', nombreFichero), 'utf8');
}

/** SQL aplicado dentro de una `BEGIN ... COMMIT` por la capa `db.ts`. */
export function sqlMigracion001(dimEmbeddings: number): string {
  if (!Number.isInteger(dimEmbeddings) || dimEmbeddings <= 0) {
    throw new RangeError(
      `dimEmbeddings debe ser entero positivo, recibido: ${String(dimEmbeddings)}`,
    );
  }
  return `
-- 1. meta
CREATE TABLE IF NOT EXISTS meta (
    key         TEXT NOT NULL PRIMARY KEY,
    value       TEXT NOT NULL,
    updated_at  TEXT NOT NULL
) STRICT;

INSERT OR IGNORE INTO meta (key, value, updated_at)
VALUES ('schema_version', '001', strftime('%Y-%m-%dT%H:%M:%SZ', 'now'));

INSERT OR REPLACE INTO meta (key, value, updated_at)
VALUES ('embedding_dim', '${dimEmbeddings}', strftime('%Y-%m-%dT%H:%M:%SZ', 'now'));

-- 2. sources
CREATE TABLE IF NOT EXISTS sources (
    id              TEXT NOT NULL PRIMARY KEY,
    ruta            TEXT NOT NULL,
    tipo            TEXT NOT NULL,
    fingerprint     TEXT NOT NULL,
    idioma          TEXT,
    titulo          TEXT,
    autores         TEXT,
    fecha_documento TEXT,
    fecha_ingesta   TEXT NOT NULL,
    status          TEXT NOT NULL DEFAULT 'pending'
                    CHECK (status IN ('pending','processing','indexed','superseded','error')),
    metadata_json   TEXT NOT NULL DEFAULT '{}'
) STRICT;

CREATE UNIQUE INDEX IF NOT EXISTS ux_sources_fingerprint ON sources (fingerprint);
CREATE INDEX IF NOT EXISTS ix_sources_status ON sources (status);
CREATE INDEX IF NOT EXISTS ix_sources_ruta ON sources (ruta);

-- 3. chunks
CREATE TABLE IF NOT EXISTS chunks (
    id              TEXT NOT NULL PRIMARY KEY,
    source_id       TEXT NOT NULL
                    REFERENCES sources (id) ON DELETE CASCADE ON UPDATE CASCADE,
    page            INTEGER,
    section_path    TEXT,
    chunk_idx       INTEGER NOT NULL,
    fingerprint     TEXT NOT NULL,
    content         TEXT NOT NULL,
    lang            TEXT NOT NULL DEFAULT 'es',
    content_type    TEXT NOT NULL DEFAULT 'text'
                    CHECK (content_type IN ('text','formula','table','code','list','figure_caption')),
    model_embedding TEXT,
    dim             INTEGER,
    embedded_at     TEXT,
    needs_review    INTEGER NOT NULL DEFAULT 0 CHECK (needs_review IN (0, 1)),
    metadata_json   TEXT NOT NULL DEFAULT '{}'
) STRICT;

CREATE UNIQUE INDEX IF NOT EXISTS ux_chunks_fingerprint ON chunks (fingerprint);
CREATE INDEX IF NOT EXISTS ix_chunks_source_id ON chunks (source_id);
CREATE INDEX IF NOT EXISTS ix_chunks_lang_content_type ON chunks (lang, content_type);
CREATE INDEX IF NOT EXISTS ix_chunks_embedding_pending
    ON chunks (source_id, chunk_idx)
    WHERE model_embedding IS NULL;
CREATE INDEX IF NOT EXISTS ix_chunks_needs_review
    ON chunks (needs_review, source_id)
    WHERE needs_review = 1;

-- 5. chunks_fts (FTS5 sobre chunks)
CREATE VIRTUAL TABLE IF NOT EXISTS chunks_fts USING fts5(
    content,
    lang          UNINDEXED,
    content_type  UNINDEXED,
    content='chunks',
    content_rowid='rowid',
    tokenize='unicode61 remove_diacritics 1'
);

CREATE TRIGGER IF NOT EXISTS chunks_fts_ai
    AFTER INSERT ON chunks
BEGIN
    INSERT INTO chunks_fts (rowid, content, lang, content_type)
    VALUES (new.rowid, new.content, new.lang, new.content_type);
END;

CREATE TRIGGER IF NOT EXISTS chunks_fts_ad
    AFTER DELETE ON chunks
BEGIN
    INSERT INTO chunks_fts (chunks_fts, rowid, content, lang, content_type)
    VALUES ('delete', old.rowid, old.content, old.lang, old.content_type);
END;

CREATE TRIGGER IF NOT EXISTS chunks_fts_au
    AFTER UPDATE OF content, lang, content_type ON chunks
BEGIN
    INSERT INTO chunks_fts (chunks_fts, rowid, content, lang, content_type)
    VALUES ('delete', old.rowid, old.content, old.lang, old.content_type);
    INSERT INTO chunks_fts (rowid, content, lang, content_type)
    VALUES (new.rowid, new.content, new.lang, new.content_type);
END;

-- 6. topics
CREATE TABLE IF NOT EXISTS topics (
    id            TEXT NOT NULL PRIMARY KEY,
    title         TEXT NOT NULL,
    description   TEXT,
    status        TEXT NOT NULL DEFAULT 'proposed'
                  CHECK (status IN ('proposed','validated','frozen')),
    parent_id     TEXT REFERENCES topics (id) ON DELETE SET NULL ON UPDATE CASCADE,
    position      INTEGER NOT NULL DEFAULT 0,
    created_at    TEXT NOT NULL,
    validated_at  TEXT,
    metadata_json TEXT NOT NULL DEFAULT '{}'
) STRICT;

CREATE INDEX IF NOT EXISTS ix_topics_status ON topics (status, position);
CREATE INDEX IF NOT EXISTS ix_topics_parent_id ON topics (parent_id) WHERE parent_id IS NOT NULL;

-- 7. topic_chunks
CREATE TABLE IF NOT EXISTS topic_chunks (
    topic_id TEXT NOT NULL REFERENCES topics (id) ON DELETE CASCADE ON UPDATE CASCADE,
    chunk_id TEXT NOT NULL REFERENCES chunks (id) ON DELETE CASCADE ON UPDATE CASCADE,
    PRIMARY KEY (topic_id, chunk_id)
) STRICT;
CREATE INDEX IF NOT EXISTS ix_topic_chunks_chunk_id ON topic_chunks (chunk_id, topic_id);

-- 8. topic_prerequisites
CREATE TABLE IF NOT EXISTS topic_prerequisites (
    topic_id        TEXT NOT NULL REFERENCES topics (id) ON DELETE CASCADE ON UPDATE CASCADE,
    prerequisite_id TEXT NOT NULL REFERENCES topics (id) ON DELETE CASCADE ON UPDATE CASCADE,
    kind            TEXT NOT NULL DEFAULT 'hard'
                    CHECK (kind IN ('hard','soft','related')),
    PRIMARY KEY (topic_id, prerequisite_id)
) STRICT;
CREATE INDEX IF NOT EXISTS ix_topic_prerequisites_prerequisite_id
    ON topic_prerequisites (prerequisite_id, topic_id);

-- 9. calendar_sessions
CREATE TABLE IF NOT EXISTS calendar_sessions (
    id            TEXT NOT NULL PRIMARY KEY,
    fecha         TEXT NOT NULL,
    kind          TEXT NOT NULL DEFAULT 'teoria'
                  CHECK (kind IN ('teoria','laboratorio','examen','tutoria','otro')),
    summary       TEXT,
    source_format TEXT NOT NULL DEFAULT 'yaml'
                  CHECK (source_format IN ('yaml','ical')),
    metadata_json TEXT NOT NULL DEFAULT '{}'
) STRICT;
CREATE INDEX IF NOT EXISTS ix_calendar_sessions_fecha ON calendar_sessions (fecha);
CREATE INDEX IF NOT EXISTS ix_calendar_sessions_kind ON calendar_sessions (kind, fecha);

-- 10. calendar_bindings
CREATE TABLE IF NOT EXISTS calendar_bindings (
    session_id TEXT NOT NULL REFERENCES calendar_sessions (id) ON DELETE CASCADE ON UPDATE CASCADE,
    topic_id   TEXT NOT NULL REFERENCES topics (id) ON DELETE CASCADE ON UPDATE CASCADE,
    position   INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (session_id, topic_id)
) STRICT;
CREATE INDEX IF NOT EXISTS ix_calendar_bindings_topic_id ON calendar_bindings (topic_id, session_id);

-- 11. manifests
CREATE TABLE IF NOT EXISTS manifests (
    id            TEXT NOT NULL PRIMARY KEY,
    artifact_id   TEXT NOT NULL,
    artifact_kind TEXT NOT NULL,
    topic_id      TEXT NOT NULL,
    chunk_id      TEXT NOT NULL REFERENCES chunks (id) ON DELETE CASCADE ON UPDATE CASCADE,
    weight        REAL NOT NULL DEFAULT 1.0 CHECK (weight >= 0.0 AND weight <= 1.0),
    created_at    TEXT NOT NULL
) STRICT;
CREATE INDEX IF NOT EXISTS ix_manifests_artifact_id ON manifests (artifact_id, chunk_id, weight);
CREATE INDEX IF NOT EXISTS ix_manifests_chunk_id ON manifests (chunk_id, artifact_id);
CREATE INDEX IF NOT EXISTS ix_manifests_topic_artifact
    ON manifests (topic_id, artifact_kind, artifact_id);

-- 12. verifications
CREATE TABLE IF NOT EXISTS verifications (
    id            TEXT NOT NULL PRIMARY KEY,
    target_kind   TEXT NOT NULL CHECK (target_kind IN ('chunk','artifact','source')),
    target_id     TEXT NOT NULL,
    kind          TEXT NOT NULL
                  CHECK (kind IN ('math','code','tabla','cita_interna','ocr_quality','prompt_inject')),
    status        TEXT NOT NULL CHECK (status IN ('ok','fallo','needs_review')),
    evidence_json TEXT NOT NULL DEFAULT '{}',
    created_at    TEXT NOT NULL
) STRICT;
CREATE INDEX IF NOT EXISTS ix_verifications_target
    ON verifications (target_kind, target_id, created_at);
CREATE INDEX IF NOT EXISTS ix_verifications_status
    ON verifications (status, kind, created_at)
    WHERE status IN ('fallo','needs_review');
CREATE INDEX IF NOT EXISTS ix_verifications_kind ON verifications (kind, status);

-- 13. taxonomies
CREATE TABLE IF NOT EXISTS taxonomies (
    id           TEXT NOT NULL PRIMARY KEY,
    status       TEXT NOT NULL DEFAULT 'proposed'
                 CHECK (status IN ('proposed','validated','superseded','rejected')),
    generated_at TEXT NOT NULL,
    validated_at TEXT,
    content_yaml TEXT NOT NULL
) STRICT;
CREATE INDEX IF NOT EXISTS ix_taxonomies_status ON taxonomies (status, generated_at);
`.trim();
}

/**
 * Sentencia (sin transacción wrap) que crea la virtual table `chunks_vec`
 * con la dimensión dada. sqlite-vec no soporta `IF NOT EXISTS`, por lo que
 * la capa de aplicación debe comprobar existencia antes de ejecutar.
 */
export function sqlCrearChunksVec(dimEmbeddings: number): string {
  if (!Number.isInteger(dimEmbeddings) || dimEmbeddings <= 0) {
    throw new RangeError(
      `dimEmbeddings debe ser entero positivo, recibido: ${String(dimEmbeddings)}`,
    );
  }
  return `CREATE VIRTUAL TABLE chunks_vec USING vec0(
    chunk_id  TEXT PRIMARY KEY,
    embedding FLOAT[${dimEmbeddings}]
);`;
}

/**
 * SQL forward de la migración 002 (ADR-021, HU-39 + HU-40).
 *
 * Lee el fichero `migrations/002-prerequisitos-codigos.sql` en disco para
 * mantener el SQL como fuente única revisable por humanos.
 *
 * El SQL se aplica dentro de una transacción gestionada por `db.ts`. NO es
 * idempotente: si las columnas ya existen, SQLite lanza error de "duplicate
 * column". La idempotencia se garantiza en `db.ts` comprobando
 * `meta.schema_version` antes de la aplicación.
 *
 * @returns Bloque SQL completo de la migración 002 (forward).
 */
export function sqlMigracion002(): string {
  return leerSqlEmbebido('002-prerequisitos-codigos.sql');
}

/**
 * SQL rollback de la migración 002.
 *
 * Elimina los índices y columnas añadidos por la 002 y restaura
 * `meta.schema_version` a `'001'`. ADVERTENCIA: destruye los datos de las
 * columnas eliminadas. Ejecutar sólo si no hay datos producidos por
 * HU-39/HU-40 que deban conservarse.
 *
 * Requiere SQLite ≥ 3.35 para `ALTER TABLE DROP COLUMN`. El proyecto
 * exige 3.45+.
 *
 * @returns Bloque SQL del rollback 002.
 */
export function sqlRollbackMigracion002(): string {
  return leerSqlEmbebido('002-prerequisitos-codigos.rollback.sql');
}

/**
 * SQL forward de la migración 003 (ADR-025/ADR-026, HU-38 + HU-44).
 *
 * Añade la tabla `manifest_artifacts`, la columna `manifests.stale_since`,
 * los índices asociados y el trigger `tr_manifests_stale_on_chunk_update`
 * que marca staleness automáticamente al cambiar el fingerprint del chunk.
 *
 * El SQL se aplica dentro de una transacción gestionada por `db.ts`. La
 * idempotencia se garantiza en `db.ts` comprobando `meta.schema_version`
 * antes de la aplicación, igual que la 002.
 *
 * @returns Bloque SQL completo de la migración 003 (forward).
 */
export function sqlMigracion003(): string {
  return leerSqlEmbebido('003-manifest-artifacts.sql');
}

/**
 * SQL rollback de la migración 003.
 *
 * Elimina el trigger, la tabla `manifest_artifacts`, los índices nuevos y
 * la columna `manifests.stale_since`. Restaura `meta.schema_version` a
 * `'002'`. ADVERTENCIA: destruye los datos de `manifest_artifacts` y los
 * valores de `manifests.stale_since`. Ejecutar sólo si la mini-iteración
 * HU-38/HU-44 se revierte completamente.
 *
 * @returns Bloque SQL del rollback 003.
 */
export function sqlRollbackMigracion003(): string {
  return leerSqlEmbebido('003-manifest-artifacts.rollback.sql');
}

/**
 * SQL forward de la migración 004 (defensa en profundidad TM2-23).
 *
 * Añade restricciones CHECK SQL a `manifest_artifacts.kind` y
 * `manifest_artifacts.source_module` para impedir inserciones directas
 * en SQL con valores fuera de las listas cerradas. SQLite no soporta
 * `ALTER TABLE ADD CONSTRAINT`, por lo que la migración recrea la
 * tabla preservando los datos vía `INSERT ... SELECT`.
 *
 * Idempotencia: garantizada por `db.ts` comprobando
 * `meta.schema_version < '004'` antes de aplicar. Si la versión ya es
 * '004' no se aplica de nuevo.
 *
 * @returns Bloque SQL completo de la migración 004 (forward).
 */
export function sqlMigracion004(): string {
  return leerSqlEmbebido('004-manifest-artifacts-check.sql');
}

/**
 * SQL rollback de la migración 004.
 *
 * Recrea `manifest_artifacts` sin restricciones CHECK preservando los
 * datos existentes. Restaura `meta.schema_version` a `'003'`. La columna
 * `stale_since`, los índices y los datos se mantienen íntegros: solo
 * desaparecen las restricciones de motor.
 *
 * @returns Bloque SQL del rollback 004.
 */
export function sqlRollbackMigracion004(): string {
  return leerSqlEmbebido('004-manifest-artifacts-check.rollback.sql');
}

/**
 * SQL forward de la migración 005 (HU-48, TM2-05): cifrado en reposo
 * AES-256-GCM por chunk.
 *
 * Recrea la tabla `chunks` con `content` nullable, añade las columnas de
 * cifrado (`content_cipher`, `iv`, `auth_tag`, `encryption_version`) y
 * crea la tabla `asignaturas` con el flag `cifrado_en_reposo`. Recreación
 * destructiva-no-pérdida (rename + create + insert + drop) porque SQLite
 * no soporta DROP NOT NULL directamente. Recrea índices y triggers FTS5.
 *
 * Idempotencia: garantizada por `db.ts` comprobando
 * `meta.schema_version < '005'` antes de aplicar. NO es idempotente por
 * sí sola.
 *
 * @returns Bloque SQL completo de la migración 005 (forward).
 */
export function sqlMigracion005(): string {
  return leerSqlEmbebido('005-cifrado-en-reposo.sql');
}

/**
 * SQL rollback de la migración 005.
 *
 * Recrea `chunks` con `content TEXT NOT NULL` (forma migración 001/004).
 * ADVERTENCIA CRÍTICA: las filas con `content = NULL` y
 * `content_cipher NOT NULL` (chunks cifrados sin plaintext) se convierten
 * a `content = ''`, perdiendo el contenido cifrado. Procedimiento previo
 * obligatorio: desencriptar a nivel de aplicación antes de invocar este
 * rollback.
 *
 * La tabla `asignaturas` NO se elimina (preserva configuración para un
 * re-forward posterior sin pérdida).
 *
 * @returns Bloque SQL del rollback 005.
 */
export function sqlRollbackMigracion005(): string {
  return leerSqlEmbebido('005-cifrado-en-reposo.rollback.sql');
}

/**
 * SQL forward de la migración 009 (HU-49, cierre de deuda HU-48).
 *
 * Añade la columna `chunks.asignatura_id` (TEXT, nullable) con CHECK de
 * longitud (1..64) coherente con `keystore.ts` y un índice
 * `ix_chunks_asignatura_id` parcial (WHERE asignatura_id IS NOT NULL)
 * para acelerar el filtrado por asignatura en `reindexarConCifrado`.
 *
 * Migración estrictamente ADITIVA: no recrea la tabla, no toca datos
 * existentes y no rompe el comportamiento legacy. Los chunks insertados
 * antes de esta migración quedan con `asignatura_id = NULL`, lo que
 * mantiene el modo de operación previo (cifrar todos los chunks
 * plaintext del store con la subclave de una sola asignatura).
 *
 * Idempotencia: garantizada por `db.ts` comprobando
 * `meta.schema_version < '009'` antes de aplicar. `ALTER TABLE ADD
 * COLUMN` no soporta `IF NOT EXISTS`; el `CREATE INDEX IF NOT EXISTS` sí
 * es idempotente intrínsecamente.
 *
 * @returns Bloque SQL completo de la migración 009 (forward).
 */
export function sqlMigracion009(): string {
  return leerSqlEmbebido('009-chunks-asignatura.sql');
}

/**
 * SQL rollback de la migración 009.
 *
 * Elimina el índice `ix_chunks_asignatura_id` y la columna
 * `chunks.asignatura_id` mediante `ALTER TABLE DROP COLUMN` (SQLite
 * 3.35+). Restaura `meta.schema_version` a `'005'`. Los valores
 * almacenados en la columna se pierden, pero el resto de chunks queda
 * intacto.
 *
 * @returns Bloque SQL del rollback 009.
 */
export function sqlRollbackMigracion009(): string {
  return leerSqlEmbebido('009-chunks-asignatura.rollback.sql');
}

/**
 * SQL forward de la migración 010 (fase 10 bloque A7): tabla `imagenes`
 * para el pipeline multimodal.
 *
 * Crea la tabla con FKs a `sources(id)` (ON DELETE CASCADE), `chunks(id)`
 * (ON DELETE SET NULL) y los índices `ix_imagenes_source_id`,
 * `ix_imagenes_asignatura_id`, `ux_imagenes_hash_source`. Aditiva, no
 * recrea tablas existentes. Idempotente bajo re-aplicación porque
 * `CREATE TABLE IF NOT EXISTS` y `CREATE INDEX IF NOT EXISTS` son
 * no-op si el objeto ya existe.
 *
 * @returns Bloque SQL completo de la migración 010 (forward).
 */
export function sqlMigracion010(): string {
  return leerSqlEmbebido('010-imagenes.sql');
}

/**
 * SQL rollback de la migración 010.
 *
 * Elimina la tabla `imagenes` y sus índices. Restaura
 * `meta.schema_version` a `'009'`. ADVERTENCIA: destruye todas las
 * filas registradas (descripciones y referencias a blobs). Los blobs
 * en disco bajo `data/asignaturas/{id}/imagenes/` NO se tocan;
 * quedan huérfanos hasta una limpieza manual posterior.
 *
 * @returns Bloque SQL del rollback 010.
 */
export function sqlRollbackMigracion010(): string {
  return leerSqlEmbebido('010-imagenes.rollback.sql');
}
