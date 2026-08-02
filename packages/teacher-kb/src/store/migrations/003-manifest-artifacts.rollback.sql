-- =============================================================================
-- ROLLBACK MIGRACIÓN 003 — manifest-artifacts (HU-38 + HU-44)
-- Motor: SQLite 3.45+
-- Precondición: schema_version = '003' en tabla meta
-- Postcondición: schema_version = '002' en tabla meta
--
-- ADVERTENCIA: este rollback elimina la tabla manifest_artifacts y todos
-- sus datos, la columna manifests.stale_since y el trigger de invalidación.
-- Los datos de artefactos registrados se perderán de forma irreversible.
-- Ejecutar solo con confirmación explícita del mantenedor y con copia de
-- seguridad previa (cp kb.sqlite kb.sqlite.bak-YYYYMMDD-HHMM).
--
-- El rollback NO pierde datos en manifests más allá de la columna stale_since.
-- Los manifests (filas de trazabilidad artefacto↔chunk) se conservan íntegros.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Eliminar trigger antes que las tablas y columnas que referencia.
--    Si el trigger no existe (no se llegó a crear), IF EXISTS lo ignora.
-- -----------------------------------------------------------------------------

DROP TRIGGER IF EXISTS tr_manifests_stale_on_chunk_update;

-- -----------------------------------------------------------------------------
-- 2. Eliminar índices de manifest_artifacts antes de eliminar la tabla.
--    SQLite eliminaría los índices automáticamente con DROP TABLE, pero el
--    orden explícito documenta qué índices existían.
-- -----------------------------------------------------------------------------

DROP INDEX IF EXISTS ux_manifest_artifacts_artifact_id;
DROP INDEX IF EXISTS ix_manifest_artifacts_kind;
DROP INDEX IF EXISTS ix_manifest_artifacts_stale;

-- -----------------------------------------------------------------------------
-- 3. Eliminar tabla manifest_artifacts.
-- -----------------------------------------------------------------------------

DROP TABLE IF EXISTS manifest_artifacts;

-- -----------------------------------------------------------------------------
-- 4. Eliminar índice parcial en manifests antes de eliminar la columna.
--    SQLite 3.45+ requiere eliminar el índice antes de DROP COLUMN cuando
--    el índice referencia la columna a eliminar.
-- -----------------------------------------------------------------------------

DROP INDEX IF EXISTS ix_manifests_stale;

-- -----------------------------------------------------------------------------
-- 5. Eliminar columna stale_since de manifests.
--    Requiere SQLite >= 3.35 (DROP COLUMN). El proyecto exige 3.45+.
--    ADVERTENCIA: elimina el valor stale_since de todas las filas de manifests.
-- -----------------------------------------------------------------------------

ALTER TABLE manifests DROP COLUMN stale_since;

-- -----------------------------------------------------------------------------
-- 6. Restaurar schema_version a 002.
-- -----------------------------------------------------------------------------

UPDATE meta
    SET value      = '002',
        updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
WHERE key = 'schema_version';
