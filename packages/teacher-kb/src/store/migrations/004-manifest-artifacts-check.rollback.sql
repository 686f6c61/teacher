-- =============================================================================
-- ROLLBACK MIGRACIÓN 004 — CHECK SQL sobre manifest_artifacts
-- Motor: SQLite 3.45+
-- Precondición: schema_version = '004' en tabla meta
-- Postcondición: schema_version = '003' en tabla meta
--
-- Objetivo:
--   Revertir las restricciones CHECK añadidas en la 004. Útil si se detecta
--   que un caller legítimo necesita un kind/source_module no anticipado y
--   se prefiere ampliar la lista mediante una nueva migración en vez de
--   restablecer la flexibilidad anterior.
--
-- Estrategia: misma técnica que la forward — renombrar, crear sin CHECK,
-- copiar, eliminar temporal, recrear índices.
-- =============================================================================

DROP TRIGGER IF EXISTS tr_manifests_stale_on_chunk_update;

DROP INDEX IF EXISTS ux_manifest_artifacts_artifact_id;
DROP INDEX IF EXISTS ix_manifest_artifacts_kind;
DROP INDEX IF EXISTS ix_manifest_artifacts_stale;

ALTER TABLE manifest_artifacts RENAME TO manifest_artifacts_v004;

CREATE TABLE manifest_artifacts (
    id              TEXT NOT NULL PRIMARY KEY,
    artifact_id     TEXT NOT NULL,
    kind            TEXT NOT NULL,
    source_module   TEXT NOT NULL,
    created_at      TEXT NOT NULL,
    stale_since     TEXT
) STRICT;

INSERT INTO manifest_artifacts (id, artifact_id, kind, source_module, created_at, stale_since)
SELECT id, artifact_id, kind, source_module, created_at, stale_since
FROM manifest_artifacts_v004;

DROP TABLE manifest_artifacts_v004;

CREATE UNIQUE INDEX ux_manifest_artifacts_artifact_id
    ON manifest_artifacts (artifact_id);

CREATE INDEX ix_manifest_artifacts_kind
    ON manifest_artifacts (kind, source_module, created_at);

CREATE INDEX ix_manifest_artifacts_stale
    ON manifest_artifacts (stale_since)
    WHERE stale_since IS NOT NULL;

-- Recrear el trigger igual que en la migración 003 (apuntando ya a la tabla
-- sin CHECK que acabamos de recrear).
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

UPDATE meta
    SET value      = '003',
        updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
WHERE key = 'schema_version';
