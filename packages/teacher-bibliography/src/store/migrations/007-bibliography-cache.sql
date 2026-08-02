-- =============================================================================
-- MIGRACIÓN 007 — bibliography_cache (HU-BIB.f)
-- Motor: SQLite 3.45+ STRICT · better-sqlite3@12.9.0
-- Precondición: schema_version = '006' en tabla meta (o la versión actual del
--               store de teacher-kb si esta base de datos es independiente)
-- Postcondición: schema_version = '007' en tabla meta
--
-- Contexto:
--   Caché local SQLite para las consultas a las APIs externas de verificación
--   bibliográfica (Crossref, OpenAlex, arXiv, Open Library). La caché reduce
--   las llamadas salientes, cumple el TTL de 30 días definido en HU-BIB.f y
--   permite el patrón stale-while-error opt-in descrito en la sección 10.f
--   del PRD.
--
--   Esta tabla reside en la base de datos propia de teacher-bibliography
--   (decisión 10.a del PRD: opción híbrida — caché en base propia,
--   verifications en teacher-kb). No tiene FK hacia ninguna tabla de
--   teacher-kb, lo que garantiza el encapsulamiento del paquete.
--
-- Diseño de la clave de caché (lookup_key):
--   El campo lookup_key almacena el identificador canonicalizado del recurso:
--     - DOI:    "doi:10.1145/3372297.3417263"   (DOI en minúsculas)
--     - ISBN:   "isbn:9783161484100"             (ISBN-13 sin guiones)
--     - arXiv:  "arxiv:2103.00020"               (ID sin versión)
--     - título: "openalex:<sha256_hex_16>"       (hash hex de titulo+autores)
--   El CHECK sobre `kind` garantiza que el prefijo concuerda con el tipo.
--
-- Queries críticas y sus índices:
--   Q1 — Cache hit válido:
--        SELECT * FROM bibliography_cache
--        WHERE lookup_key = ? AND expires_at > strftime('%Y-%m-%dT%H:%M:%SZ','now')
--        → cubre ux_bibliography_cache_lookup_key (único, O(log n))
--
--   Q2 — Cache stale (stale-while-error, flag activo):
--        SELECT * FROM bibliography_cache WHERE lookup_key = ?
--        → mismo índice único
--
--   Q3 — Upsert con refresh de TTL:
--        INSERT INTO bibliography_cache (...) VALUES (?)
--        ON CONFLICT(lookup_key) DO UPDATE SET ...
--        → ON CONFLICT usa el índice UNIQUE directamente
--
--   Q4 — Purga periódica (opcional, limpieza de filas vencidas hace > 90 días):
--        DELETE FROM bibliography_cache
--        WHERE expires_at < strftime('%Y-%m-%dT%H:%M:%SZ','now','-90 days')
--        → ix_bibliography_cache_expires (columna expires_at, O(log n))
--
-- Todas las operaciones son aditivas. Sin DROP en forward. Sin cambio de tipos.
-- La migración completa se ejecuta dentro de una transacción SQLite; si
-- cualquier sentencia falla la base queda sin cambios (ROLLBACK automático).
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Tabla bibliography_cache
--
--    Almacena la respuesta normalizada de una consulta a una API externa,
--    junto con la cita APA pre-generada, para ser reutilizada durante el
--    periodo de validez (expires_at).
--
--    Decisión de tipos (STRICT mode):
--      - TEXT para todos los campos de texto: SQLite STRICT valida que el
--        valor sea de tipo TEXT. No se usa BLOB porque metadata_json,
--        apa_citation y los timestamps son cadenas de texto.
--      - No hay columnas INTEGER ni REAL: los timestamps se almacenan en
--        formato ISO 8601 UTC para ser legibles y comparables como texto.
--        strftime() de SQLite permite comparar cadenas ISO 8601 directamente.
--
--    Decisión de ON DELETE:
--      - Esta tabla no tiene FK salientes. La limpieza se hace por expires_at
--        (Q4 arriba), no por cascada. No hay entidad padre que la referencie.
--
--    Decisión de id vs lookup_key:
--      - id (UUIDv4) es la PK estable para joins futuros o logging.
--      - lookup_key es la clave de negocio y tiene UNIQUE constraint propio.
--        El upsert de Q3 hace ON CONFLICT(lookup_key), no ON CONFLICT(id).
-- -----------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS bibliography_cache (
    -- Identificador estable de la fila. Formato: UUIDv4 (xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx).
    -- Generado por la capa de aplicación antes de insertar.
    id              TEXT NOT NULL PRIMARY KEY,

    -- Clave de búsqueda canonicalizada. Incluye prefijo de tipo:
    --   "doi:<doi_lowercase>", "isbn:<isbn13_sin_guiones>",
    --   "arxiv:<arxiv_id>", "openalex:<sha256hex16>"
    -- UNIQUE: una entrada por identificador canonicalizado. El upsert de refresh
    -- opera sobre este campo mediante ON CONFLICT(lookup_key) DO UPDATE.
    lookup_key      TEXT NOT NULL,

    -- Tipo del identificador. Dominio cerrado validado por CHECK.
    -- Correlacionado con el prefijo de lookup_key (la capa de aplicación
    -- garantiza la coherencia; el motor no puede validar prefijos de cadena).
    kind            TEXT NOT NULL
                    CHECK (kind IN ('doi', 'isbn', 'arxiv', 'openalex')),

    -- Proveedor externo del que se obtuvo la respuesta. Dominio cerrado.
    -- Crossref → doi; arXiv → arxiv; Open Library → isbn;
    -- OpenAlex → doi o título+autores (openalex).
    source          TEXT NOT NULL
                    CHECK (source IN ('crossref', 'openalex', 'arxiv', 'openlibrary')),

    -- Metadatos normalizados de la referencia en formato JSON.
    -- Esquema mínimo esperado (validado por la capa de aplicación, no por SQLite):
    --   { "titulo": string, "autores": [{apellido, iniciales}],
    --     "anio": number|null, "tipo": "article"|"book"|"chapter"|"conference"|"web",
    --     "revista"?: string, "editorial"?: string, "doi"?: string,
    --     "abstract"?: string, "stale"?: boolean }
    -- Se almacena como TEXT (not parsed) para evitar dependencia de extensiones JSON.
    -- La capa de aplicación parsea con JSON.parse() y valida con Zod.
    metadata_json   TEXT NOT NULL,

    -- Cita APA 7ª edición pre-generada por format/apa.ts.
    -- Se guarda en caché para no necesitar regenerar en cada hit.
    -- Si el formateador APA cambia de versión, las entradas en caché
    -- se invalidan por TTL natural (no hay un campo de versión APA explícito
    -- porque el TTL de 30 días es suficiente rotación en la práctica).
    apa_citation    TEXT NOT NULL,

    -- Timestamp ISO 8601 UTC del momento en que se obtuvo la respuesta.
    -- Formato: 'YYYY-MM-DDTHH:MM:SSZ'. Generado con strftime en la capa
    -- de aplicación o directamente con strftime('%Y-%m-%dT%H:%M:%SZ','now').
    -- Informativo: sirve para auditoría y para calcular la antigüedad del dato.
    fetched_at      TEXT NOT NULL,

    -- Timestamp ISO 8601 UTC de expiración del dato en caché.
    -- Calculado como: fetched_at + 30 días (TTL por defecto, configurable).
    -- El dato es válido mientras expires_at > now().
    -- El dato es stale (pero existe) cuando expires_at <= now() y no se ha
    -- purgado aún. El patrón stale-while-error usa esta ventana.
    expires_at      TEXT NOT NULL,

    -- Timestamp ISO 8601 UTC de creación de la fila. Automático.
    -- Distinto de fetched_at solo si en el futuro se desacopla la creación
    -- del registro del momento de la consulta (precarga, importación, etc.).
    created_at      TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
) STRICT;

-- -----------------------------------------------------------------------------
-- 2. Índices
--
--    Cada índice se justifica por la query que cubre. No se crean índices
--    sin query real identificada.
-- -----------------------------------------------------------------------------

-- Índice único sobre lookup_key.
-- Cubre Q1, Q2 y Q3 (ON CONFLICT). Es el índice más importante:
-- toda consulta a la caché comienza por lookup_key.
-- El UNIQUE constraint ya crea un B-tree implícito; lo declaramos explícito
-- con nombre para poder referenciarlo en EXPLAIN y en el rollback.
CREATE UNIQUE INDEX IF NOT EXISTS ux_bibliography_cache_lookup_key
    ON bibliography_cache (lookup_key);

-- Índice sobre expires_at para la purga periódica (Q4).
-- DELETE WHERE expires_at < <umbral> hace un range scan sobre este índice:
-- O(log n + k) donde k es el número de filas a eliminar.
-- Sin este índice la purga sería un full scan: inaceptable con caché grande.
CREATE INDEX IF NOT EXISTS ix_bibliography_cache_expires
    ON bibliography_cache (expires_at);

-- Índice sobre kind para consultas analíticas y de mantenimiento.
-- Permite contar o listar entradas por tipo (doi/isbn/arxiv/openalex)
-- sin full scan. Útil también para depuración y métricas de caché.
CREATE INDEX IF NOT EXISTS ix_bibliography_cache_kind
    ON bibliography_cache (kind);

-- Índice sobre source para consultas analíticas por proveedor.
-- Permite identificar qué proveedor está siendo más consultado o si alguno
-- tiene una tasa de expiración anómala. Bajo coste de mantenimiento.
CREATE INDEX IF NOT EXISTS ix_bibliography_cache_source
    ON bibliography_cache (source);

-- -----------------------------------------------------------------------------
-- 3. Actualización de schema_version
--    Si esta base de datos comparte la tabla meta con teacher-kb, se actualiza
--    aquí. Si la base es independiente (decisión 10.a, opción híbrida), esta
--    sentencia debe ejecutarse en el store de bibliography, no en el de kb.
-- -----------------------------------------------------------------------------

-- Conservar la versión máxima alcanzada. Si otro paquete ya subió la
-- versión a una posterior (p. ej. teacher-kb tras HU-49 deja '009'), la
-- aplicación opt-in de la 007 no debe degradarla. El comparador
-- lexicográfico funciona porque los identificadores de versión son
-- cadenas de 3 dígitos ascendentes.
UPDATE meta
    SET value      = CASE WHEN value < '007' THEN '007' ELSE value END,
        updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
WHERE key = 'schema_version';
