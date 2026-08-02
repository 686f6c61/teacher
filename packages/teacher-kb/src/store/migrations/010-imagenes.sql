-- =============================================================================
-- MIGRACIÓN 010 — tabla `imagenes` para el pipeline multimodal (fase 10)
-- Motor: SQLite 3.45+ STRICT · better-sqlite3@12.9.0
-- Precondición: schema_version = '009' en tabla meta
-- Postcondición: schema_version = '010' en tabla meta
--
-- Objetivo:
--   Persistir cada imagen embebida en un PDF como fila propia, vinculada
--   a su source (PDF), su chunk de descripción (texto generado por LLM
--   multimodal), su asignatura, y opcionalmente a un embedding multimodal
--   (Voyage o CLIP). El blob binario NO se guarda en la tabla; se guarda
--   en disco bajo `data/asignaturas/{id}/imagenes/{hash}.{ext}` y se
--   referencia desde `blob_ref`.
--
--   Esta migración es PURAMENTE ADITIVA: CREATE TABLE IF NOT EXISTS,
--   índices con IF NOT EXISTS, no toca otras tablas. Idempotente bajo
--   re-aplicación.
--
-- Estrategia (aditiva):
--   1. CREATE TABLE IF NOT EXISTS imagenes (...) STRICT.
--   2. CREATE INDEX IF NOT EXISTS sobre source_id, asignatura_id, hash.
--   3. UPDATE meta SET schema_version='010'.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Tabla `imagenes` (fase 10, ADR pendiente; vinculado al ADR-043 y al
--    diseño del pipeline multimodal del bloque A6).
--
--    Campos:
--      - id                  UUID/textual de la fila.
--      - source_id           FK -> sources(id) ON DELETE CASCADE.
--                            Al borrar el PDF se eliminan sus imágenes.
--      - asignatura_id       Asignatura propietaria (formato regex
--                            validado en capa de aplicación; CHECK
--                            de longitud aquí).
--      - page                Página 1-indexed dentro del PDF.
--                            CHECK page > 0.
--      - bbox_x/y/w/h        Bounding box en user space PDF (puntos
--                            con origen abajo-izquierda). CHECK w>0,
--                            h>0; x, y pueden ser cualquier real.
--      - descripcion_chunk_id  FK -> chunks(id) ON DELETE SET NULL.
--                            Apunta al chunk con la descripción textual
--                            (content_type='figure_caption'). NULL si
--                            la descripción aún no se ha generado o ha
--                            fallado.
--      - embedding_modelo    Texto: 'voyage-multimodal-3.5' o
--                            'clip-vit-base-patch32'. NULL si todavía no
--                            se ha embebido.
--      - embedding_vec       BLOB con el vector serializado (Float32 LE).
--                            NULL si no hay embedding. La dimensión la
--                            interpreta el caller según embedding_modelo
--                            (Voyage = variable, CLIP = 512).
--      - blob_ref            Ruta relativa al fichero blob en disco
--                            (p. ej. 'imagenes/<hash>.png').
--      - mime                MIME del blob ('image/png' habitual).
--      - hash                SHA-256 hex (64 chars) del blob,
--                            determinista. UNIQUE por (source_id, hash)
--                            para idempotencia bajo reingestión.
--      - error               Texto opcional con el código de error si
--                            la descripción o embedding falló
--                            (p. ej. 'KB_LLM_VISION_TIMEOUT'). NULL
--                            en el caso feliz.
--      - created_at          ISO8601 UTC.
-- -----------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS imagenes (
    id                    TEXT NOT NULL PRIMARY KEY,
    source_id             TEXT NOT NULL
                          REFERENCES sources (id) ON DELETE CASCADE ON UPDATE CASCADE,
    asignatura_id         TEXT
                          CHECK (
                              asignatura_id IS NULL
                              OR (length(asignatura_id) BETWEEN 1 AND 64)
                          ),
    page                  INTEGER NOT NULL CHECK (page > 0),
    bbox_x                REAL NOT NULL,
    bbox_y                REAL NOT NULL,
    bbox_w                REAL NOT NULL CHECK (bbox_w > 0),
    bbox_h                REAL NOT NULL CHECK (bbox_h > 0),
    descripcion_chunk_id  TEXT
                          REFERENCES chunks (id) ON DELETE SET NULL ON UPDATE CASCADE,
    embedding_modelo      TEXT,
    embedding_vec         BLOB,
    blob_ref              TEXT,
    mime                  TEXT NOT NULL,
    hash                  TEXT NOT NULL
                          CHECK (length(hash) BETWEEN 1 AND 128),
    error                 TEXT,
    created_at            TEXT NOT NULL
) STRICT;

-- -----------------------------------------------------------------------------
-- 2. Índices.
--
--    - ix_imagenes_source_id: consultas "todas las imágenes de un PDF".
--    - ix_imagenes_asignatura_id (parcial): filtrado multi-asignatura.
--    - ux_imagenes_hash_source UNIQUE: idempotencia bajo reingestión
--      (misma imagen extraída dos veces del mismo PDF no se duplica).
-- -----------------------------------------------------------------------------

CREATE INDEX IF NOT EXISTS ix_imagenes_source_id
    ON imagenes (source_id);

CREATE INDEX IF NOT EXISTS ix_imagenes_asignatura_id
    ON imagenes (asignatura_id)
    WHERE asignatura_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS ux_imagenes_hash_source
    ON imagenes (source_id, hash);

-- -----------------------------------------------------------------------------
-- 3. Actualización de schema_version.
--    INSERT OR REPLACE para que la re-aplicación sobre una base ya en '010'
--    sea no-op funcional (idempotencia bajo doble forward).
-- -----------------------------------------------------------------------------

UPDATE meta
    SET value      = '010',
        updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
WHERE key = 'schema_version';
