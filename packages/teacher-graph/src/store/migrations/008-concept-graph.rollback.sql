-- =============================================================================
-- ROLLBACK 008 — concept_graph_nodes + concept_graph_edges (teacher-graph 0.1.0)
-- Motor: SQLite 3.45+ STRICT · better-sqlite3@12.9.0
-- Precondición: schema_version = '008' en tabla meta
-- Postcondición: schema_version = '007' en tabla meta
--
-- ADVERTENCIA — pérdida de datos del grafo conceptual:
--   Este rollback elimina completamente concept_graph_nodes y
--   concept_graph_edges con todos sus datos. La pérdida es de datos
--   derivados (grafos extraídos automáticamente), no de datos fuente
--   (chunks, topics, verifications, manifests y resto de tablas permanecen
--   intactos). El sistema puede regenerar los grafos volviendo a aplicar
--   la migración 008 y ejecutando extraerGrafo() sobre cada tema.
--
-- Procedimiento obligatorio antes de ejecutar el rollback:
--
--   1. Evaluar el volumen de datos que se perderá:
--      SELECT
--          (SELECT COUNT(*) FROM concept_graph_nodes) AS nodos,
--          (SELECT COUNT(*) FROM concept_graph_edges) AS aristas;
--
--   2. Si se desea preservar los grafos extraídos (por ejemplo, para
--      depuración), exportar antes del rollback:
--      sqlite3 kb.db ".mode json" ".output grafo_backup_YYYYMMDD.json" \
--        "SELECT * FROM concept_graph_nodes;" ".output stdout"
--      sqlite3 kb.db ".mode json" ".output aristas_backup_YYYYMMDD.json" \
--        "SELECT * FROM concept_graph_edges;" ".output stdout"
--
--   3. Confirmar que no hay dependencias de aplicación activas contra estas
--      tablas antes de ejecutar el rollback en producción.
--
-- Tablas NO afectadas (verificar post-rollback que permanecen intactas):
--   - chunks, sources, topics, topic_chunks, topic_prerequisites
--   - verifications, manifests, manifest_artifacts
--   - asignaturas, bibliography_cache
--   - meta (solo se actualiza schema_version, el resto de filas se preservan)
--
-- Idempotencia:
--   - DROP INDEX IF EXISTS y DROP TABLE IF EXISTS hacen el rollback reentrante.
--   - Si la migración 008 forward falló antes de crear algún objeto, el
--     rollback no lanza error.
--
-- Estrategia (puramente aditiva inversa: solo DROP de objetos nuevos):
--   1. Eliminar índices de concept_graph_edges (dependientes de la tabla).
--   2. Eliminar índices de concept_graph_nodes (dependientes de la tabla).
--   3. Eliminar concept_graph_edges (tiene FK hacia concept_graph_nodes;
--      debe borrarse antes que su tabla padre para evitar FK violations
--      con PRAGMA foreign_keys = ON).
--   4. Eliminar concept_graph_nodes.
--   5. Actualizar schema_version a '007'.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Eliminar índices de concept_graph_edges.
--    Se eliminan antes de la tabla para limpieza explícita por nombre.
--    SQLite eliminaría los índices al hacer DROP TABLE, pero la eliminación
--    explícita es más robusta si el rollback se aplica parcialmente.
-- -----------------------------------------------------------------------------

DROP INDEX IF EXISTS ix_concept_graph_edges_kind;
DROP INDEX IF EXISTS ix_concept_graph_edges_target;
DROP INDEX IF EXISTS ix_concept_graph_edges_source;

-- -----------------------------------------------------------------------------
-- 2. Eliminar índice de concept_graph_nodes.
-- -----------------------------------------------------------------------------

DROP INDEX IF EXISTS ix_concept_graph_nodes_topic;

-- -----------------------------------------------------------------------------
-- 3. Eliminar concept_graph_edges.
--
--    Se elimina antes que concept_graph_nodes porque tiene FK hacia ella.
--    Con PRAGMA foreign_keys = ON activo, intentar eliminar concept_graph_nodes
--    primero violaría la FK (aunque ON DELETE CASCADE en la definición lo
--    gestiona automáticamente, el orden explícito evita cualquier ambigüedad
--    de implementación entre versiones de SQLite).
-- -----------------------------------------------------------------------------

DROP TABLE IF EXISTS concept_graph_edges;

-- -----------------------------------------------------------------------------
-- 4. Eliminar concept_graph_nodes.
--    En este punto concept_graph_edges ya no existe, por lo que no hay
--    referencias pendientes desde otras tablas hacia concept_graph_nodes.
--    La FK desde concept_graph_nodes hacia topics(id) no impide el DROP
--    (las FK en SQLite son restricciones en la tabla hija, no en la padre).
-- -----------------------------------------------------------------------------

DROP TABLE IF EXISTS concept_graph_nodes;

-- -----------------------------------------------------------------------------
-- 5. Actualización de schema_version.
--    Se revierte a '007' (última migración del ciclo teacher-bibliography).
--    El resto de filas de meta (db_created_at, etc.) no se tocan.
-- -----------------------------------------------------------------------------

UPDATE meta
    SET value      = '007',
        updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
WHERE key = 'schema_version';
