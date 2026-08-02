-- =============================================================================
-- MIGRACIÓN 005 — cifrado en reposo AES-256-GCM por chunk (HU-48, TM2-05)
-- Motor: SQLite 3.45+ STRICT · better-sqlite3@12.9.0
-- Precondición: schema_version = '004' en tabla meta
-- Postcondición: schema_version = '005' en tabla meta
--
-- Objetivo:
--   Añadir soporte de cifrado por fila en la tabla `chunks` y crear la
--   tabla `asignaturas` con el flag de control `cifrado_en_reposo`.
--
--   Esta migración es PURAMENTE ADITIVA sobre `chunks`:
--     - No altera columnas existentes (content sigue siendo TEXT NOT NULL
--       a nivel de esquema; la capa de aplicación lo pone a NULL cuando
--       el chunk se cifra, lo cual es válido con NOT NULL solo si se
--       elimina la restricción — ver nota A).
--
--   NOTA A: La columna `chunks.content` se define originalmente como
--   NOT NULL en la migración 001. Para permitir que quede NULL cuando el
--   chunk se cifra es necesario relajar esa restricción. SQLite no admite
--   ALTER TABLE DROP NOT NULL directamente, así que se usa la secuencia
--   estándar: renombrar tabla, crear nueva sin NOT NULL, copiar datos,
--   eliminar antigua. Este es el único cambio destructivo y es seguro
--   porque todos los datos se preservan.
--
--   El CHECK constraint garantiza la integridad del trío cifrado:
--   si content_cipher no es NULL, iv y auth_tag tampoco pueden serlo.
--   Adicionalmente, si content es NULL, content_cipher debe ser no NULL
--   (no se permiten filas sin ningún contenido accesible).
--
-- Estrategia para relajar NOT NULL en chunks.content:
--   1. Eliminar triggers que referencian chunks (se recrean al final).
--   2. Eliminar índices de chunks (se recrean al final).
--   3. Renombrar chunks a chunks_v004.
--   4. Crear chunks nueva con content TEXT (nullable) y columnas cifrado.
--   5. Copiar todos los datos de chunks_v004 a chunks.
--   6. Eliminar chunks_v004.
--   7. Recrear índices.
--   8. Recrear triggers FTS5.
--   9. Recrear trigger de staleness de manifests.
--  10. Crear tabla asignaturas (nueva, no existía).
--  11. Actualizar schema_version a '005'.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Eliminar triggers que referencian chunks (FTS5 y staleness).
--    SQLite llevaría las referencias al nombre renombrado; los recreamos
--    al final apuntando a la tabla nueva.
-- -----------------------------------------------------------------------------

DROP TRIGGER IF EXISTS chunks_fts_ai;
DROP TRIGGER IF EXISTS chunks_fts_ad;
DROP TRIGGER IF EXISTS chunks_fts_au;
DROP TRIGGER IF EXISTS tr_manifests_stale_on_chunk_update;

-- -----------------------------------------------------------------------------
-- 2. Eliminar índices de chunks (se pierden automáticamente en DROP TABLE
--    pero los eliminamos antes del RENAME para tener nombres limpios).
-- -----------------------------------------------------------------------------

DROP INDEX IF EXISTS ux_chunks_fingerprint;
DROP INDEX IF EXISTS ix_chunks_source_id;
DROP INDEX IF EXISTS ix_chunks_lang_content_type;
DROP INDEX IF EXISTS ix_chunks_embedding_pending;
DROP INDEX IF EXISTS ix_chunks_needs_review;

-- -----------------------------------------------------------------------------
-- 3. Renombrar la tabla actual.
-- -----------------------------------------------------------------------------

ALTER TABLE chunks RENAME TO chunks_v004;

-- -----------------------------------------------------------------------------
-- 4. Crear la tabla chunks con content nullable y columnas de cifrado.
--
--    Columnas de cifrado:
--      content_cipher    BLOB  — ciphertext AES-256-GCM (cifrado de content)
--      iv                BLOB  — nonce de 12 bytes (NIST SP 800-38D §8.2)
--      auth_tag          BLOB  — authentication tag de 16 bytes (GCM)
--      encryption_version INTEGER — versión del algoritmo (1 = AES-256-GCM)
--                                   permite rotación futura sin migración nueva
--
--    CHECK constraints:
--      - Si content_cipher IS NOT NULL → iv IS NOT NULL AND auth_tag IS NOT NULL
--        (no puede haber ciphertext sin nonce ni tag)
--      - Si content IS NULL → content_cipher IS NOT NULL
--        (no puede haber fila sin contenido accesible en ninguna forma)
--
--    La tabla sigue siendo STRICT; BLOB es un tipo válido en STRICT mode
--    de SQLite 3.37+. SQLite 3.45+ está garantizado por el proyecto.
-- -----------------------------------------------------------------------------

CREATE TABLE chunks (
    id              TEXT    NOT NULL PRIMARY KEY,
    source_id       TEXT    NOT NULL
                    REFERENCES sources (id) ON DELETE CASCADE ON UPDATE CASCADE,
    page            INTEGER,
    section_path    TEXT,
    chunk_idx       INTEGER NOT NULL,
    fingerprint     TEXT    NOT NULL,
    -- content puede ser NULL cuando el chunk está cifrado en reposo.
    -- El valor descifrado se obtiene de content_cipher mediante la API
    -- de encryption.ts. Nunca nulo si content_cipher es nulo.
    content         TEXT,
    lang            TEXT    NOT NULL DEFAULT 'es',
    content_type    TEXT    NOT NULL DEFAULT 'text'
                    CHECK (content_type IN ('text','formula','table','code','list','figure_caption')),
    model_embedding TEXT,
    dim             INTEGER,
    embedded_at     TEXT,
    needs_review    INTEGER NOT NULL DEFAULT 0 CHECK (needs_review IN (0, 1)),
    metadata_json   TEXT    NOT NULL DEFAULT '{}',
    -- Columnas de cifrado en reposo (HU-48).
    -- Nullable: NULL en chunks no cifrados (legacy y asignaturas sin cifrado).
    content_cipher      BLOB,
    iv                  BLOB,
    auth_tag            BLOB,
    -- Versión del algoritmo de cifrado. Permite rotar a AES-256-GCM-v2 u
    -- otro algoritmo en el futuro con una nueva migración, sin tocar los
    -- registros cifrados con la versión anterior.
    -- NULL en chunks no cifrados. 1 = AES-256-GCM (esta mini-iteración).
    encryption_version  INTEGER,
    -- Integridad del trío cifrado: si hay ciphertext, iv y auth_tag son
    -- obligatorios. Nunca se puede tener content_cipher sin los demás.
    CHECK (
        content_cipher IS NULL
        OR (iv IS NOT NULL AND auth_tag IS NOT NULL)
    ),
    -- Integridad de disponibilidad: cada fila debe tener al menos una
    -- forma de acceder al contenido (plaintext o cifrado). Una fila con
    -- content = NULL y content_cipher = NULL es un registro corrupto.
    CHECK (
        content IS NOT NULL
        OR content_cipher IS NOT NULL
    )
) STRICT;

-- -----------------------------------------------------------------------------
-- 5. Copiar todos los datos existentes.
--    Los chunks existentes tienen content NOT NULL, por lo que encajan sin
--    problema. Las columnas nuevas quedan NULL (comportamiento por defecto).
-- -----------------------------------------------------------------------------

INSERT INTO chunks (
    id, source_id, page, section_path, chunk_idx, fingerprint,
    content, lang, content_type, model_embedding, dim, embedded_at,
    needs_review, metadata_json
)
SELECT
    id, source_id, page, section_path, chunk_idx, fingerprint,
    content, lang, content_type, model_embedding, dim, embedded_at,
    needs_review, metadata_json
FROM chunks_v004;

-- -----------------------------------------------------------------------------
-- 6. Eliminar la tabla temporal.
-- -----------------------------------------------------------------------------

DROP TABLE chunks_v004;

-- -----------------------------------------------------------------------------
-- 7. Recrear índices de chunks.
--
--    Se recrean idénticos a los de la migración 001, más los nuevos
--    índices para acceso eficiente por estado de cifrado.
-- -----------------------------------------------------------------------------

CREATE UNIQUE INDEX ux_chunks_fingerprint
    ON chunks (fingerprint);

CREATE INDEX ix_chunks_source_id
    ON chunks (source_id);

CREATE INDEX ix_chunks_lang_content_type
    ON chunks (lang, content_type);

CREATE INDEX ix_chunks_embedding_pending
    ON chunks (source_id, chunk_idx)
    WHERE model_embedding IS NULL;

CREATE INDEX ix_chunks_needs_review
    ON chunks (needs_review, source_id)
    WHERE needs_review = 1;

-- Índice para localizar rápidamente chunks sin cifrar dentro de una
-- asignatura durante reindexarConCifrado (fullscan por source_id no es
-- aceptable en asignaturas grandes). La capa de aplicación filtra por
-- asignatura vía JOIN con sources.
CREATE INDEX ix_chunks_cifrado_pendiente
    ON chunks (source_id)
    WHERE content IS NOT NULL AND content_cipher IS NULL;

-- Índice para verificación post-migración: localizar rápidamente chunks
-- cifrados (usado en la comprobación de integridad de reindexarConCifrado).
CREATE INDEX ix_chunks_cifrados
    ON chunks (source_id)
    WHERE content IS NULL AND content_cipher IS NOT NULL;

-- -----------------------------------------------------------------------------
-- 8. Recrear triggers FTS5 de sincronización de chunks_fts.
--
--    Los triggers se adaptan a la nueva realidad: cuando el chunk está
--    cifrado (content = NULL), FTS5 indexa cadena vacía. Esta es la
--    decisión documentada como camino A en el PRD §3: el índice FTS5
--    queda en claro para chunks no cifrados y sin contenido para chunks
--    cifrados. La búsqueda full-text sobre corpus cifrado queda
--    degradada (limitación conocida, deuda abierta TM2-05 parcial).
--
--    ADVERTENCIA: esto significa que chunks_fts NO protege el corpus
--    para asignaturas con cifrado_en_reposo = 1. Quien lea el fichero
--    SQLite en bruto no encontrará plaintext en chunks.content pero sí
--    en chunks_fts (si el chunk fue insertado antes de activar cifrado
--    y no se repobló FTS5). reindexarConCifrado actualiza FTS5 a '' para
--    los chunks migrados. Ver limitaciones en data-model-hu48.md.
-- -----------------------------------------------------------------------------

CREATE TRIGGER chunks_fts_ai
    AFTER INSERT ON chunks
BEGIN
    INSERT INTO chunks_fts (rowid, content, lang, content_type)
    VALUES (
        new.rowid,
        COALESCE(new.content, ''),
        new.lang,
        new.content_type
    );
END;

CREATE TRIGGER chunks_fts_ad
    AFTER DELETE ON chunks
BEGIN
    INSERT INTO chunks_fts (chunks_fts, rowid, content, lang, content_type)
    VALUES (
        'delete',
        old.rowid,
        COALESCE(old.content, ''),
        old.lang,
        old.content_type
    );
END;

CREATE TRIGGER chunks_fts_au
    AFTER UPDATE OF content, lang, content_type ON chunks
BEGIN
    INSERT INTO chunks_fts (chunks_fts, rowid, content, lang, content_type)
    VALUES (
        'delete',
        old.rowid,
        COALESCE(old.content, ''),
        old.lang,
        old.content_type
    );
    INSERT INTO chunks_fts (rowid, content, lang, content_type)
    VALUES (
        new.rowid,
        COALESCE(new.content, ''),
        new.lang,
        new.content_type
    );
END;

-- -----------------------------------------------------------------------------
-- 9. Recrear trigger de staleness de manifests (migración 004).
-- -----------------------------------------------------------------------------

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

-- -----------------------------------------------------------------------------
-- 10. Crear tabla asignaturas.
--
--     Esta tabla NO existía en el esquema previo. Se crea nueva.
--
--     El campo `cifrado_en_reposo` es el flag de control por asignatura
--     descrito en el PRD §3: 0 = plaintext, 1 = cifrado activo.
--
--     El campo `curso` es opcional; permite agrupar asignaturas por año
--     académico sin necesidad de una tabla adicional en esta fase.
--
--     updated_at se gestiona a nivel de aplicación (no hay trigger de
--     auto-update en SQLite sin un trigger explícito, que no añadimos
--     aquí para mantener la migración mínima).
-- -----------------------------------------------------------------------------

CREATE TABLE asignaturas (
    id                  TEXT    NOT NULL PRIMARY KEY,
    nombre              TEXT    NOT NULL,
    -- 0 = chunks en plaintext (comportamiento por defecto y retrocompatible).
    -- 1 = cifrado en reposo activo: insertarChunk cifra antes de persistir.
    -- Solo se puede pasar de 0 a 1 mediante reindexarConCifrado.
    cifrado_en_reposo   INTEGER NOT NULL DEFAULT 0
                        CHECK (cifrado_en_reposo IN (0, 1)),
    curso               TEXT,
    created_at          TEXT    NOT NULL,
    updated_at          TEXT    NOT NULL
) STRICT;

-- Índice para listar asignaturas por curso (consulta frecuente en la API).
CREATE INDEX ix_asignaturas_curso
    ON asignaturas (curso)
    WHERE curso IS NOT NULL;

-- Índice para listar asignaturas con cifrado activo (usado por
-- reindexarConCifrado al verificar el estado global del corpus).
CREATE INDEX ix_asignaturas_cifrado
    ON asignaturas (cifrado_en_reposo)
    WHERE cifrado_en_reposo = 1;

-- -----------------------------------------------------------------------------
-- 11. Actualización de schema_version.
-- -----------------------------------------------------------------------------

UPDATE meta
    SET value      = '005',
        updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
WHERE key = 'schema_version';
