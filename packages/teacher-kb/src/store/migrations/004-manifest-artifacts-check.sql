-- =============================================================================
-- MIGRACIÓN 004 — CHECK SQL sobre manifest_artifacts (TM2-23 defensa en profundidad)
-- Motor: SQLite 3.45+ STRICT · better-sqlite3@12.9.0
-- Precondición: schema_version = '003' en tabla meta
-- Postcondición: schema_version = '004' en tabla meta
--
-- Objetivo:
--   Cerrar el hallazgo IMPORTANTE del code review QA HU-38/HU-44 §3.3:
--   añadir restricciones CHECK a nivel de motor para `kind` y
--   `source_module` en `manifest_artifacts`. Sin estas restricciones, un
--   INSERT directo en SQL que evite `registrarManifiesto` puede introducir
--   valores fuera de la lista cerrada definida en TypeScript. La defensa
--   en profundidad exige que la base de datos también rechace estos valores.
--
-- Estrategia (SQLite no soporta ALTER TABLE ADD CONSTRAINT):
--   1. Renombrar la tabla actual a un nombre temporal.
--   2. Crear `manifest_artifacts` desde cero con las restricciones CHECK.
--   3. Copiar todos los datos previos con INSERT ... SELECT.
--   4. Eliminar la tabla temporal.
--   5. Recrear los índices (DROP TABLE elimina los índices asociados).
--
-- Los valores válidos coinciden 1:1 con `KIND_ARTEFACTO_VALIDOS` y
-- `SOURCE_MODULE_VALIDOS` definidos en `src/store/manifests.ts`. Si una
-- fase futura necesita ampliar la lista, se hace una nueva migración 005
-- (DROP + CREATE) — nunca un INSERT en runtime sin migración.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Eliminar el trigger que referencia manifest_artifacts.
--    SQLite actualiza automáticamente las referencias de un trigger al
--    renombrar la tabla, lo que lo dejaría apuntando a la tabla temporal
--    que vamos a borrar. Lo recreamos al final apuntando a la tabla nueva.
-- -----------------------------------------------------------------------------

DROP TRIGGER IF EXISTS tr_manifests_stale_on_chunk_update;

-- -----------------------------------------------------------------------------
-- 2. Renombrar la tabla actual.
--    Después de RENAME, los índices siguen apuntando a la tabla renombrada
--    pero los recreamos al final apuntando a la nueva `manifest_artifacts`
--    para evitar nombres colisionando.
-- -----------------------------------------------------------------------------

DROP INDEX IF EXISTS ux_manifest_artifacts_artifact_id;
DROP INDEX IF EXISTS ix_manifest_artifacts_kind;
DROP INDEX IF EXISTS ix_manifest_artifacts_stale;

ALTER TABLE manifest_artifacts RENAME TO manifest_artifacts_v003;

-- -----------------------------------------------------------------------------
-- 2. Crear la tabla nueva con CHECK constraints sobre kind y source_module.
--    La columna `source_module` además exige `length(...) > 0` para evitar
--    cadenas vacías que pasen el set check de TypeScript (que no permite
--    cadena vacía pero un INSERT directo sí podría introducirla).
-- -----------------------------------------------------------------------------

CREATE TABLE manifest_artifacts (
    id              TEXT NOT NULL PRIMARY KEY,
    artifact_id     TEXT NOT NULL,
    kind            TEXT NOT NULL
                    CHECK (kind IN (
                        'test',
                        'practica',
                        'rubrica',
                        'foro',
                        'foro_post',
                        'correccion',
                        'export',
                        'plan',
                        'otro'
                    )),
    source_module   TEXT NOT NULL
                    CHECK (length(source_module) > 0
                           AND source_module IN (
                               'fase4/generador',
                               'fase4/generador-tests',
                               'fase5/foro',
                               'fase5/correccion',
                               'fase5/corrector',
                               'fase6/export',
                               'fase6/exporter',
                               'smoke',
                               'otro'
                           )),
    created_at      TEXT NOT NULL,
    stale_since     TEXT
) STRICT;

-- -----------------------------------------------------------------------------
-- 3. Copiar los datos previos. INSERT OR IGNORE no es necesario: si había
--    filas que violan los CHECK, la migración falla limpiamente y deja todo
--    como estaba antes de la transacción gracias al rollback automático.
-- -----------------------------------------------------------------------------

INSERT INTO manifest_artifacts (id, artifact_id, kind, source_module, created_at, stale_since)
SELECT id, artifact_id, kind, source_module, created_at, stale_since
FROM manifest_artifacts_v003;

-- -----------------------------------------------------------------------------
-- 4. Eliminar la tabla temporal.
-- -----------------------------------------------------------------------------

DROP TABLE manifest_artifacts_v003;

-- -----------------------------------------------------------------------------
-- 5. Recrear índices. La definición es idéntica a la migración 003 para no
--    perder rendimiento en consultas existentes.
-- -----------------------------------------------------------------------------

CREATE UNIQUE INDEX ux_manifest_artifacts_artifact_id
    ON manifest_artifacts (artifact_id);

CREATE INDEX ix_manifest_artifacts_kind
    ON manifest_artifacts (kind, source_module, created_at);

CREATE INDEX ix_manifest_artifacts_stale
    ON manifest_artifacts (stale_since)
    WHERE stale_since IS NOT NULL;

-- -----------------------------------------------------------------------------
-- 6. Recrear el trigger tr_manifests_stale_on_chunk_update.
--    Misma definición que la migración 003: marca stale_since en manifests
--    y manifest_artifacts cuando cambia el fingerprint de un chunk. La
--    referencia a manifest_artifacts ahora apunta a la tabla con CHECK.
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
-- 7. Actualización de schema_version.
-- -----------------------------------------------------------------------------

UPDATE meta
    SET value      = '004',
        updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
WHERE key = 'schema_version';
