-- =============================================================================
-- MIGRACIÓN 008 — concept_graph_nodes + concept_graph_edges (teacher-graph 0.1.0)
-- Motor: SQLite 3.45+ STRICT · better-sqlite3@12.9.0
-- Precondición: schema_version = '007' en tabla meta
-- Postcondición: schema_version = '008' en tabla meta
--
-- Objetivo:
--   Introducir el modelo de grafo conceptual intra-tema que persiste los nodos
--   (conceptos detectados en los chunks de un tema) y las aristas tipadas entre
--   ellos. Este modelo es la capa de almacenamiento del paquete teacher-graph
--   (HU-GRAPH.i, sección 3.2 del PRD teacher-graph).
--
--   Tablas nuevas:
--     - concept_graph_nodes : un nodo por concepto detectado en un tema
--     - concept_graph_edges : aristas tipadas entre nodos
--
--   Esta migración es PURAMENTE ADITIVA:
--     - No modifica ninguna tabla, índice ni trigger existente.
--     - Las tablas previas (verifications, manifests, chunks, asignaturas, etc.)
--       no se tocan. Los datos existentes se preservan en su totalidad.
--     - No requiere downtime. Impacto estimado: < 50 ms en cualquier entorno.
--
--   Idempotencia:
--     - Se usan CREATE TABLE IF NOT EXISTS y CREATE INDEX IF NOT EXISTS.
--     - Aplicar dos veces no produce error ni corrupción.
--
--   FK hacia topics:
--     - concept_graph_nodes.topic_id referencia topics(id) ON DELETE CASCADE.
--       Si el tema se elimina, todos sus nodos (y sus aristas, por CASCADE en
--       concept_graph_edges) desaparecen limpiamente.
--     - Se asume que la tabla topics existe desde la migración 001. Si el
--       store no la tiene (base de datos aislada de teacher-graph en tests),
--       se puede omitir la FK: la columna topic_id sigue siendo NOT NULL y
--       el CHECK garantiza longitud máxima. Ver nota B.
--
--   NOTA B — FK condicional en tests:
--     En tests de integración que usen un store mínimo (sin migraciones
--     001-007 previas), la FK hacia topics generará error al crear la tabla.
--     La solución es: (a) aplicar migraciones en orden en todos los tests,
--     o (b) usar PRAGMA foreign_keys = OFF en el store de test. La opción (a)
--     es la recomendada y coherente con el patrón existente en teacher-kb.
--
--   Tipos de arista (kind):
--     Los cinco valores del enum AristaKind definido en model.ts:
--       'prerequisito'   — A es requisito previo para entender B
--       'ejemplo_de'     — A es un ejemplo concreto de B
--       'aplicacion_de'  — A es una aplicación de B a un dominio
--       'relacionado'    — A y B comparten terminología (overlap TF-IDF)
--       'contrasta_con'  — A y B son contrastados explícitamente en el texto
--
--   chunks_json en nodes:
--     Almacena un JSON array de strings con los chunk IDs que soportan el nodo.
--     SQLite no valida el JSON interno; la capa de aplicación (persistencia.ts)
--     valida con JSON.parse() + Zod al leer. El campo NO puede ser NULL: si un
--     nodo no tiene chunks asociados se almacena '[]' (array vacío).
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Tabla concept_graph_nodes
--
--    Un nodo representa un concepto detectado automáticamente en los chunks
--    de un tema. La granularidad (qué constituye "un concepto") es
--    responsabilidad de extraerGrafo() en extraer.ts.
--
--    Columnas:
--      id               — identificador estable generado por la aplicación
--                         (UUIDv4 o slug derivado del label normalizado).
--                         PK TEXT, elegido sobre ROWID para estabilidad entre
--                         bases de datos y serialización JSON sin conversión.
--      topic_id         — FK hacia topics(id). ON DELETE CASCADE: si el tema
--                         desaparece, sus nodos desaparecen.
--      label            — nombre legible del concepto (≤ 200 caracteres).
--                         CHECK de longitud defensivo contra inserciones desde
--                         código que no haya pasado por la validación Zod.
--      definicion       — texto de la definición extraída del chunk
--                         (≤ 4096 caracteres, aligned con PRD §3.1).
--      ejemplo_canonico — texto del ejemplo canónico, NULL si no se detectó.
--      chunks_json      — JSON array de strings (chunk IDs que soportan el
--                         nodo). NOT NULL, mínimo '[]'.
--      created_at       — ISO 8601 UTC de inserción. Automático.
--
--    Nota sobre STRICT mode:
--      SQLite 3.45+ STRICT limita los tipos a INT, INTEGER, REAL, TEXT, BLOB,
--      ANY. No existe BOOLEAN ni VARCHAR(n). El CHECK de longitud reemplaza
--      VARCHAR(200).
-- -----------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS concept_graph_nodes (
    id               TEXT    NOT NULL PRIMARY KEY,
    topic_id         TEXT    NOT NULL
                     REFERENCES topics (id) ON DELETE CASCADE,
    label            TEXT    NOT NULL
                     CHECK (length(label) > 0 AND length(label) <= 200),
    definicion       TEXT    NOT NULL
                     CHECK (length(definicion) > 0 AND length(definicion) <= 4096),
    ejemplo_canonico TEXT,
    -- JSON array de strings: chunk IDs que soportan este nodo.
    -- La capa de aplicación garantiza JSON válido. SQLite almacena como TEXT.
    -- Valor mínimo válido: '[]' (nodo sin chunks; no debería persistirse pero
    -- se acepta para no bloquear casos de test con datos sintéticos).
    chunks_json      TEXT    NOT NULL
                     CHECK (length(chunks_json) >= 2),
    created_at       TEXT    NOT NULL
                     DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
) STRICT;

-- -----------------------------------------------------------------------------
-- 2. Tabla concept_graph_edges
--
--    Una arista representa una relación tipada entre dos nodos del grafo.
--    Las aristas son dirigidas (source -> target). El motor no impone
--    restricciones sobre la dirección semántica; es la capa de aplicación
--    la que interpreta 'prerequisito' como "source debe conocerse antes que
--    target".
--
--    Columnas:
--      id             — UUIDv4 generado por la aplicación. PK estable.
--      source_node_id — FK hacia concept_graph_nodes(id) ON DELETE CASCADE.
--      target_node_id — FK hacia concept_graph_nodes(id) ON DELETE CASCADE.
--      kind           — tipo de relación. Dominio cerrado (CHECK enumerado).
--      score          — confianza de la relación [0.0, 1.0]. Default 1.0
--                       para aristas de alta confianza (prerequisito inter-tema
--                       procedente de prerequisites.ts). Las aristas heurísticas
--                       intra-tema tienen score < 1.0 según el umbral de la
--                       heurística.
--      created_at     — ISO 8601 UTC de inserción. Automático.
--
--    UNIQUE(source_node_id, target_node_id, kind):
--      No pueden existir dos aristas del mismo tipo entre los mismos nodos.
--      Permite upserts con ON CONFLICT y evita duplicados por reextracción.
--      El mismo par (A, B) puede tener aristas de distinto kind (por ejemplo,
--      'ejemplo_de' y 'relacionado' coexisten si ambas heurísticas las detectan,
--      aunque la prioridad de aplicación en extraer.ts elimine este caso en la
--      práctica).
--
--    ON DELETE CASCADE en ambas FK:
--      Si se borra un nodo (por borrado en cascada desde topics o directamente),
--      todas sus aristas entrantes y salientes desaparecen. Esto garantiza que
--      no quedan aristas huérfanas apuntando a nodos inexistentes.
--
--    ON DELETE explícito (hard-gate):
--      Toda FK tiene ON DELETE definido explícitamente. No se delega al motor
--      la decisión por defecto (que en SQLite sin PRAGMA foreign_keys = ON
--      sería ignorar la FK silenciosamente).
-- -----------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS concept_graph_edges (
    id             TEXT    NOT NULL PRIMARY KEY,
    source_node_id TEXT    NOT NULL
                   REFERENCES concept_graph_nodes (id) ON DELETE CASCADE,
    target_node_id TEXT    NOT NULL
                   REFERENCES concept_graph_nodes (id) ON DELETE CASCADE,
    -- Dominio cerrado de tipos de arista. Alineado con AristaKind en model.ts.
    kind           TEXT    NOT NULL
                   CHECK (kind IN (
                       'prerequisito',
                       'ejemplo_de',
                       'aplicacion_de',
                       'relacionado',
                       'contrasta_con'
                   )),
    -- Confianza de la detección heurística [0.0, 1.0].
    -- 1.0 = arista de alta confianza (inter-tema via prerequisites.ts).
    -- < 1.0 = arista heurística intra-tema (overlap TF-IDF, marcadores léxicos).
    score          REAL    NOT NULL DEFAULT 1.0
                   CHECK (score >= 0.0 AND score <= 1.0),
    created_at     TEXT    NOT NULL
                   DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
    -- Garantía de unicidad por triplete (source, target, kind).
    -- Dos aristas del mismo tipo entre los mismos nodos son un duplicado.
    UNIQUE (source_node_id, target_node_id, kind)
) STRICT;

-- -----------------------------------------------------------------------------
-- 3. Índices
--
--    Regla de indexación: toda columna usada en WHERE o JOIN tiene índice.
--    Los índices de FK son obligatorios en SQLite: el motor no los crea
--    automáticamente (a diferencia de PostgreSQL/MySQL).
-- -----------------------------------------------------------------------------

-- Consultas cubiertas por ix_concept_graph_nodes_topic:
--   Q1: cargarGrafo(topicId) — carga todos los nodos de un tema
--       SELECT * FROM concept_graph_nodes WHERE topic_id = ?
--   Q2: borrarGrafo(topicId) — elimina todos los nodos de un tema
--       DELETE FROM concept_graph_nodes WHERE topic_id = ?
--   Q3: conteo de nodos por tema (métricas / smoke)
--       SELECT COUNT(*) FROM concept_graph_nodes WHERE topic_id = ?
CREATE INDEX IF NOT EXISTS ix_concept_graph_nodes_topic
    ON concept_graph_nodes (topic_id);

-- Consultas cubiertas por ix_concept_graph_edges_source:
--   Q4: aristas salientes de un nodo (adyacencia forward)
--       SELECT * FROM concept_graph_edges WHERE source_node_id = ?
--   Q5: detectarCiclos — recorrido DFS por aristas salientes
--   Q6: renderizarMermaid — recorrido de aristas por nodo
CREATE INDEX IF NOT EXISTS ix_concept_graph_edges_source
    ON concept_graph_edges (source_node_id);

-- Consultas cubiertas por ix_concept_graph_edges_target:
--   Q7: aristas entrantes de un nodo (adyacencia backward / grado entrante)
--       SELECT * FROM concept_graph_edges WHERE target_node_id = ?
--   Q8: conceptosHuerfanos — nodos con grado entrante = 0
--   Q9: ON DELETE CASCADE desde concept_graph_nodes necesita localizar
--       aristas donde el nodo borrado es target_node_id
CREATE INDEX IF NOT EXISTS ix_concept_graph_edges_target
    ON concept_graph_edges (target_node_id);

-- Consultas cubiertas por ix_concept_graph_edges_kind:
--   Q10: detectarCiclos restringido a kind='prerequisito'
--        SELECT * FROM concept_graph_edges WHERE kind = 'prerequisito'
--   Q11: cadenasPrereqProfundas — recorrido solo por aristas prerequisito
--   Q12: guardarGrafo con ciclo en prerequisito — validación previa
CREATE INDEX IF NOT EXISTS ix_concept_graph_edges_kind
    ON concept_graph_edges (kind);

-- -----------------------------------------------------------------------------
-- 4. Actualización de schema_version
-- -----------------------------------------------------------------------------

-- Conservar la versión máxima alcanzada (ver nota en migración 007 de
-- teacher-bibliography).
UPDATE meta
    SET value      = CASE WHEN value < '008' THEN '008' ELSE value END,
        updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
WHERE key = 'schema_version';
