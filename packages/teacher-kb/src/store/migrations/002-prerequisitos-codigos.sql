-- =============================================================================
-- MIGRACIÓN 002 — taxonomy-status-score-position (ADR-021, HU-39 + HU-40)
-- Motor: SQLite 3.45+ STRICT · better-sqlite3@12.9.0
-- Precondición: schema_version = '001' en tabla meta
-- Postcondición: schema_version = '002' en tabla meta
-- Todas las operaciones son aditivas. Sin DROP. Sin cambio de tipo.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. topic_prerequisites — añadir status y score
-- -----------------------------------------------------------------------------

ALTER TABLE topic_prerequisites
    ADD COLUMN status TEXT NOT NULL DEFAULT 'detected'
    CHECK (status IN ('detected', 'confirmed'));

ALTER TABLE topic_prerequisites
    ADD COLUMN score REAL NOT NULL DEFAULT 1.0
    CHECK (score >= 0.0 AND score <= 1.0);

CREATE INDEX IF NOT EXISTS ix_topic_prerequisites_status
    ON topic_prerequisites (topic_id, status);

-- -----------------------------------------------------------------------------
-- 2. topic_chunks — añadir position
-- -----------------------------------------------------------------------------

ALTER TABLE topic_chunks
    ADD COLUMN position INTEGER NOT NULL DEFAULT 0;

CREATE INDEX IF NOT EXISTS ix_topic_chunks_topic_position
    ON topic_chunks (topic_id, position);

-- -----------------------------------------------------------------------------
-- 3. topics — añadir taxonomy_id
-- -----------------------------------------------------------------------------

ALTER TABLE topics
    ADD COLUMN taxonomy_id TEXT;

CREATE INDEX IF NOT EXISTS ix_topics_taxonomy_id
    ON topics (taxonomy_id, status)
    WHERE taxonomy_id IS NOT NULL;

-- -----------------------------------------------------------------------------
-- 4. Actualización de schema_version
-- -----------------------------------------------------------------------------

UPDATE meta
    SET value      = '002',
        updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
WHERE key = 'schema_version';
