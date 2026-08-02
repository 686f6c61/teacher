-- =============================================================================
-- ROLLBACK 005 — cifrado en reposo AES-256-GCM por chunk (HU-48, TM2-05)
-- Motor: SQLite 3.45+ STRICT · better-sqlite3@12.9.0
-- Precondición: schema_version = '005' en tabla meta
-- Postcondición: schema_version = '004' en tabla meta
--
-- ADVERTENCIA CRÍTICA — pérdida de datos de cifrado:
--   Este rollback ELIMINA las columnas content_cipher, iv, auth_tag y
--   encryption_version de todos los chunks. Si algún chunk tiene
--   content = NULL y content_cipher NOT NULL (es decir, el chunk está
--   cifrado y el plaintext no existe en la base), ese contenido queda
--   INACCESIBLE tras el rollback. El CHECK constraint que exige
--   content IS NOT NULL OR content_cipher IS NOT NULL no se puede
--   satisfacer en la tabla restaurada para esas filas.
--
--   PROCEDIMIENTO OBLIGATORIO ANTES DE EJECUTAR EL ROLLBACK:
--     1. Verificar que no hay chunks cifrados sin plaintext:
--        SELECT COUNT(*) FROM chunks WHERE content IS NULL AND content_cipher IS NOT NULL;
--        Si el resultado es > 0, NO ejecutar este rollback sin antes
--        desencriptar esos chunks a nivel de aplicación.
--     2. Hacer backup del fichero SQLite.
--     3. Ejecutar este script solo si el COUNT anterior devuelve 0.
--
--   El rollback NO elimina la tabla asignaturas. Los datos de asignaturas
--   se preservan. La columna cifrado_en_reposo queda huérfana (sin la
--   funcionalidad que la interpreta), pero los datos no se pierden.
--   Esto permite un re-forward posterior sin pérdida de configuración.
--
-- Estrategia (misma que el forward: recrear la tabla con la forma anterior):
--   1. Eliminar triggers de chunks.
--   2. Eliminar índices de chunks.
--   3. Renombrar chunks a chunks_v005.
--   4. Crear chunks con content TEXT NOT NULL (como en migración 001/004).
--   5. Copiar datos preservando solo las columnas originales.
--      NOTA: filas con content = NULL se convierten en '' para cumplir
--      NOT NULL. Esto es un compromiso para no perder la fila. Si esa
--      fila es valiosa, el operador debe desencriptarla antes del rollback.
--   6. Eliminar chunks_v005.
--   7. Recrear índices.
--   8. Recrear triggers FTS5 (forma original sin COALESCE).
--   9. Recrear trigger de staleness de manifests.
--  10. Actualizar schema_version a '004'.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Eliminar triggers.
-- -----------------------------------------------------------------------------

DROP TRIGGER IF EXISTS chunks_fts_ai;
DROP TRIGGER IF EXISTS chunks_fts_ad;
DROP TRIGGER IF EXISTS chunks_fts_au;
DROP TRIGGER IF EXISTS tr_manifests_stale_on_chunk_update;

-- -----------------------------------------------------------------------------
-- 2. Eliminar índices (incluidos los nuevos de la migración 005).
-- -----------------------------------------------------------------------------

DROP INDEX IF EXISTS ux_chunks_fingerprint;
DROP INDEX IF EXISTS ix_chunks_source_id;
DROP INDEX IF EXISTS ix_chunks_lang_content_type;
DROP INDEX IF EXISTS ix_chunks_embedding_pending;
DROP INDEX IF EXISTS ix_chunks_needs_review;
DROP INDEX IF EXISTS ix_chunks_cifrado_pendiente;
DROP INDEX IF EXISTS ix_chunks_cifrados;

-- -----------------------------------------------------------------------------
-- 3. Renombrar la tabla actual.
-- -----------------------------------------------------------------------------

ALTER TABLE chunks RENAME TO chunks_v005;

-- -----------------------------------------------------------------------------
-- 4. Crear chunks con content TEXT NOT NULL (forma de la migración 001).
--    Sin columnas de cifrado.
-- -----------------------------------------------------------------------------

CREATE TABLE chunks (
    id              TEXT    NOT NULL PRIMARY KEY,
    source_id       TEXT    NOT NULL
                    REFERENCES sources (id) ON DELETE CASCADE ON UPDATE CASCADE,
    page            INTEGER,
    section_path    TEXT,
    chunk_idx       INTEGER NOT NULL,
    fingerprint     TEXT    NOT NULL,
    content         TEXT    NOT NULL,
    lang            TEXT    NOT NULL DEFAULT 'es',
    content_type    TEXT    NOT NULL DEFAULT 'text'
                    CHECK (content_type IN ('text','formula','table','code','list','figure_caption')),
    model_embedding TEXT,
    dim             INTEGER,
    embedded_at     TEXT,
    needs_review    INTEGER NOT NULL DEFAULT 0 CHECK (needs_review IN (0, 1)),
    metadata_json   TEXT    NOT NULL DEFAULT '{}'
) STRICT;

-- -----------------------------------------------------------------------------
-- 5. Copiar datos.
--    Filas donde content es NULL (chunks que estaban cifrados y con
--    plaintext eliminado) se insertan con content = '' para no violar
--    NOT NULL. El operador debe haber desencriptado esas filas antes
--    de ejecutar este rollback (ver advertencia crítica en el encabezado).
-- -----------------------------------------------------------------------------

INSERT INTO chunks (
    id, source_id, page, section_path, chunk_idx, fingerprint,
    content, lang, content_type, model_embedding, dim, embedded_at,
    needs_review, metadata_json
)
SELECT
    id, source_id, page, section_path, chunk_idx, fingerprint,
    COALESCE(content, ''),
    lang, content_type, model_embedding, dim, embedded_at,
    needs_review, metadata_json
FROM chunks_v005;

-- -----------------------------------------------------------------------------
-- 6. Eliminar la tabla temporal.
-- -----------------------------------------------------------------------------

DROP TABLE chunks_v005;

-- -----------------------------------------------------------------------------
-- 7. Recrear índices (forma de la migración 001).
-- -----------------------------------------------------------------------------

CREATE UNIQUE INDEX ux_chunks_fingerprint
    ON chunks (fingerprint);

CREATE INDEX ix_chunks_source_id
    ON chunks (source_id);

CREATE INDEX ix_chunks_lang_content_type
    ON chunks (lang, content_type);

CREATE INDEX ix_chunks_embedding_pending
    ON chunks (source_id, chunk_idx)
    WHERE model_embedding IS NULL;

CREATE INDEX ix_chunks_needs_review
    ON chunks (needs_review, source_id)
    WHERE needs_review = 1;

-- -----------------------------------------------------------------------------
-- 8. Recrear triggers FTS5 (forma original de la migración 001,
--    sin COALESCE porque content es NOT NULL).
-- -----------------------------------------------------------------------------

CREATE TRIGGER chunks_fts_ai
    AFTER INSERT ON chunks
BEGIN
    INSERT INTO chunks_fts (rowid, content, lang, content_type)
    VALUES (new.rowid, new.content, new.lang, new.content_type);
END;

CREATE TRIGGER chunks_fts_ad
    AFTER DELETE ON chunks
BEGIN
    INSERT INTO chunks_fts (chunks_fts, rowid, content, lang, content_type)
    VALUES ('delete', old.rowid, old.content, old.lang, old.content_type);
END;

CREATE TRIGGER chunks_fts_au
    AFTER UPDATE OF content, lang, content_type ON chunks
BEGIN
    INSERT INTO chunks_fts (chunks_fts, rowid, content, lang, content_type)
    VALUES ('delete', old.rowid, old.content, old.lang, old.content_type);
    INSERT INTO chunks_fts (rowid, content, lang, content_type)
    VALUES (new.rowid, new.content, new.lang, new.content_type);
END;

-- -----------------------------------------------------------------------------
-- 9. Recrear trigger de staleness de manifests (migración 004).
-- -----------------------------------------------------------------------------

CREATE TRIGGER tr_manifests_stale_on_chunk_update
    AFTER UPDATE OF fingerprint ON chunks
    WHEN OLD.fingerprint != NEW.fingerprint
BEGIN
    UPDATE manifests
    SET stale_since = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
    WHERE chunk_id = NEW.id
      AND stale_since IS NULL;

    UPDATE manifest_artifacts
    SET stale_since = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
    WHERE artifact_id IN (
        SELECT artifact_id
        FROM manifests
        WHERE chunk_id = NEW.id
    )
      AND stale_since IS NULL;
END;

-- -----------------------------------------------------------------------------
-- 10. Actualización de schema_version.
--     La tabla asignaturas NO se elimina (ver advertencia en encabezado).
-- -----------------------------------------------------------------------------

UPDATE meta
    SET value      = '004',
        updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
WHERE key = 'schema_version';
