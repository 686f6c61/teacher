-- =============================================================================
-- ROLLBACK 010 — eliminar tabla `imagenes` (fase 10)
-- Motor: SQLite 3.45+ STRICT · better-sqlite3@12.9.0
-- Precondición: schema_version = '010' en tabla meta
-- Postcondición: schema_version = '009' en tabla meta
--
-- Objetivo:
--   Eliminar la tabla `imagenes` y sus índices. Rollback puramente
--   destructivo: los datos guardados (filas con descripciones y
--   referencias a blobs) se pierden. Los blobs en disco bajo
--   `data/asignaturas/{id}/imagenes/` NO se tocan; quedan huérfanos
--   hasta una limpieza manual.
--
-- Estrategia:
--   1. DROP INDEX IF EXISTS *.
--   2. DROP TABLE IF EXISTS imagenes.
--   3. UPDATE meta SET schema_version='009'.
-- =============================================================================

DROP INDEX IF EXISTS ux_imagenes_hash_source;
DROP INDEX IF EXISTS ix_imagenes_asignatura_id;
DROP INDEX IF EXISTS ix_imagenes_source_id;

DROP TABLE IF EXISTS imagenes;

UPDATE meta
    SET value      = '009',
        updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
WHERE key = 'schema_version';
