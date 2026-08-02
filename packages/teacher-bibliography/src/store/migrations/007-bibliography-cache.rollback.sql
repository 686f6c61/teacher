-- =============================================================================
-- ROLLBACK 007 — bibliography_cache (HU-BIB.f)
-- Motor: SQLite 3.45+ STRICT · better-sqlite3@12.9.0
-- Precondición: schema_version = '007' en tabla meta
-- Postcondición: schema_version = '006' en tabla meta (o versión anterior)
--
-- ADVERTENCIA — pérdida de datos:
--   Este rollback ELIMINA completamente la tabla bibliography_cache y todos
--   sus índices. Todos los datos en caché (respuestas de Crossref, OpenAlex,
--   arXiv, Open Library) se pierden de forma irreversible.
--
--   CONSECUENCIA OPERATIVA:
--     Tras el rollback, las siguientes llamadas a verifyReference() que
--     hubieran tenido cache hit provocarán llamadas reales a las APIs externas.
--     Si las APIs tienen rate limiting estricto, se puede alcanzar el límite.
--
--   PROCEDIMIENTO ANTES DE EJECUTAR:
--     1. Evaluar si hay datos en caché que conviene preservar fuera de SQLite.
--        SELECT COUNT(*), MIN(expires_at), MAX(expires_at) FROM bibliography_cache;
--     2. Si se desea preservar los datos, exportarlos antes del rollback:
--        .mode csv
--        .output bibliography_cache_backup_YYYYMMDD.csv
--        SELECT * FROM bibliography_cache;
--        .output stdout
--     3. Hacer backup del fichero SQLite.
--     4. Ejecutar este script.
--
-- Estrategia:
--   La tabla bibliography_cache es nueva en la migración 007 (no existía
--   antes). El rollback es un DROP TABLE + DROP INDEX limpio. No hay
--   datos previos que preservar ni tabla temporal necesaria.
--   Es la operación de rollback más sencilla posible: sin RENAME, sin copia.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Eliminar índices explícitamente antes de DROP TABLE.
--    Aunque DROP TABLE también elimina los índices asociados en SQLite,
--    eliminamos los índices por nombre explícito para:
--      a) Ser coherentes con el patrón establecido en las migraciones 003-005.
--      b) Evitar sorpresas si en el futuro el nombre de la tabla cambia.
--      c) Documentar qué índices existían (auditoría).
--    IF EXISTS hace la operación idempotente: segura si se ejecuta dos veces.
-- -----------------------------------------------------------------------------

DROP INDEX IF EXISTS ux_bibliography_cache_lookup_key;
DROP INDEX IF EXISTS ix_bibliography_cache_expires;
DROP INDEX IF EXISTS ix_bibliography_cache_kind;
DROP INDEX IF EXISTS ix_bibliography_cache_source;

-- -----------------------------------------------------------------------------
-- 2. Eliminar la tabla.
--    IF EXISTS hace el rollback idempotente: si la migración 007 forward
--    falló a medias y la tabla no existe, el rollback no lanza error.
-- -----------------------------------------------------------------------------

DROP TABLE IF EXISTS bibliography_cache;

-- -----------------------------------------------------------------------------
-- 3. Actualización de schema_version
-- -----------------------------------------------------------------------------

UPDATE meta
    SET value      = '006',
        updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
WHERE key = 'schema_version';
