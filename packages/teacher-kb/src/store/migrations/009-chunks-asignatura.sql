-- =============================================================================
-- MIGRACIÓN 009 — vincular chunks a asignatura (HU-49, deuda HU-48)
-- Motor: SQLite 3.45+ STRICT · better-sqlite3@12.9.0
-- Precondición: schema_version = '005' en tabla meta
-- Postcondición: schema_version = '009' en tabla meta
--
-- Objetivo:
--   Añadir la columna `asignatura_id` a la tabla `chunks` para que
--   `reindexarConCifrado` y consultas multi-asignatura puedan filtrar
--   sus candidatos sin recurrir al invariante operativo
--   "1 store = 1 asignatura". Cierra el riesgo documentado en
--   reindexarConCifrado de cifrar chunks ajenos con la subclave
--   equivocada cuando un store alberga varias asignaturas.
--
--   Esta migración es PURAMENTE ADITIVA sobre `chunks`:
--     - Añade columna `asignatura_id TEXT` (nullable, retrocompatible).
--     - Añade CHECK constraint sobre el formato del identificador
--       (length entre 1 y 64) coherente con `keystore.ts`.
--     - Añade índice `ix_chunks_asignatura_id` para filtrado por
--       asignatura en `reindexarConCifrado` y consultas relacionadas.
--
--   No recrea la tabla, no toca datos existentes, no rompe nada. Los
--   chunks legacy quedan con `asignatura_id = NULL`, que sigue siendo
--   válido para el comportamiento previo.
--
-- Estrategia (aditiva, sin RENAME):
--   1. ALTER TABLE chunks ADD COLUMN asignatura_id TEXT
--      con CHECK (NULL o length entre 1 y 64).
--   2. CREATE INDEX IF NOT EXISTS ix_chunks_asignatura_id.
--   3. Actualizar schema_version a '009'.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Añadir columna asignatura_id a chunks.
--
--    Coherente con keystore.ts REGEX_ASIGNATURA_ID = /^[a-zA-Z0-9_-]{1,64}$/.
--    El CHECK solo valida la longitud (1..64); la validación de caracteres
--    se hace en la capa de aplicación (`insertarChunk`) porque SQLite no
--    dispone de regex POSIX en STRICT mode sin extensión adicional.
--
--    Nullable para retrocompatibilidad: los chunks insertados antes de
--    esta migración o por código legacy `insertarChunk(store, c)` quedan
--    con `asignatura_id = NULL`. El comportamiento previo se preserva.
-- -----------------------------------------------------------------------------

ALTER TABLE chunks
    ADD COLUMN asignatura_id TEXT
        CHECK (
            asignatura_id IS NULL
            OR (length(asignatura_id) BETWEEN 1 AND 64)
        );

-- -----------------------------------------------------------------------------
-- 2. Índice para filtrado por asignatura.
--
--    Patrón principal: `WHERE asignatura_id = ?` en `reindexarConCifrado`
--    y consultas multi-asignatura. IF NOT EXISTS para idempotencia
--    cíclica tras rollback + re-forward.
-- -----------------------------------------------------------------------------

CREATE INDEX IF NOT EXISTS ix_chunks_asignatura_id
    ON chunks (asignatura_id)
    WHERE asignatura_id IS NOT NULL;

-- -----------------------------------------------------------------------------
-- 3. Actualización de schema_version.
-- -----------------------------------------------------------------------------

UPDATE meta
    SET value      = '009',
        updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
WHERE key = 'schema_version';
