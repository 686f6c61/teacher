-- =============================================================================
-- ROLLBACK MIGRACIÓN 002 — taxonomy-status-score-position
-- Motor: SQLite 3.45+
-- Precondición: schema_version = '002' en tabla meta
-- Postcondición: schema_version = '001' en tabla meta
-- ADVERTENCIA: DROP COLUMN elimina los datos de las columnas afectadas.
-- =============================================================================

DROP INDEX IF EXISTS ix_topic_prerequisites_status;
DROP INDEX IF EXISTS ix_topic_chunks_topic_position;
DROP INDEX IF EXISTS ix_topics_taxonomy_id;

ALTER TABLE topic_prerequisites DROP COLUMN status;
ALTER TABLE topic_prerequisites DROP COLUMN score;

ALTER TABLE topic_chunks DROP COLUMN position;

ALTER TABLE topics DROP COLUMN taxonomy_id;

UPDATE meta
    SET value      = '001',
        updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
WHERE key = 'schema_version';
