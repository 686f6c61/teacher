-- =============================================================================
-- ROLLBACK 009 — vincular chunks a asignatura (HU-49, deuda HU-48)
-- Motor: SQLite 3.45+ STRICT · better-sqlite3@12.9.0
-- Precondición: schema_version = '009' en tabla meta
-- Postcondición: schema_version = '005' en tabla meta
--
-- Objetivo:
--   Eliminar la columna `asignatura_id` y su índice. El rollback es
--   plenamente seguro porque la columna es aditiva: cualquier dato
--   almacenado en ella se pierde, pero los chunks quedan íntegros.
--
-- Requiere SQLite ≥ 3.35 para `ALTER TABLE DROP COLUMN`. El proyecto
-- exige 3.45+.
--
-- Estrategia:
--   1. DROP INDEX IF EXISTS ix_chunks_asignatura_id.
--   2. ALTER TABLE chunks DROP COLUMN asignatura_id.
--   3. Restaurar schema_version a '005'.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Eliminar el índice asociado a la columna.
-- -----------------------------------------------------------------------------

DROP INDEX IF EXISTS ix_chunks_asignatura_id;

-- -----------------------------------------------------------------------------
-- 2. Eliminar la columna.
--    SQLite 3.35+ soporta ALTER TABLE DROP COLUMN directamente.
-- -----------------------------------------------------------------------------

ALTER TABLE chunks DROP COLUMN asignatura_id;

-- -----------------------------------------------------------------------------
-- 3. Restaurar schema_version.
-- -----------------------------------------------------------------------------

UPDATE meta
    SET value      = '005',
        updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
WHERE key = 'schema_version';
