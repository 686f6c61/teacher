-- =============================================================================
-- MIGRACIÓN 003 — manifest-artifacts (HU-38 + HU-44)
-- Motor: SQLite 3.45+ STRICT · better-sqlite3@12.9.0
-- Precondición: schema_version = '002' en tabla meta
-- Postcondición: schema_version = '003' en tabla meta
--
-- Cambios:
--   1. Tabla nueva: manifest_artifacts (registro de artefactos generados)
--   2. Columna nueva: manifests.stale_since (invalidación a nivel de chunk)
--   3. Índices nuevos: ux_manifest_artifacts_artifact_id,
--      ix_manifest_artifacts_kind, ix_manifest_artifacts_stale,
--      ix_manifests_stale
--   4. Trigger nuevo: tr_manifests_stale_on_chunk_update (ADR-022)
--
-- Diseño de ON DELETE:
--   - manifest_artifacts NO tiene FK hacia chunks. Es intencional (R-44-2):
--     cuando todos los chunks de un artefacto desaparecen en cascada desde
--     manifests, la fila del artefacto sobrevive en manifest_artifacts.
--     Esto es lo que permite manifestosHuerfanos() detectar artefactos sin
--     soporte. La integridad artifact_id es responsabilidad de la aplicación.
--   - manifests.artifact_id ya existe sin FK en la 001 (referencia lógica).
--     La nueva columna stale_since se añade por ALTER TABLE.
--
-- Todas las operaciones son aditivas. Sin DROP en forward. Sin cambio de tipos.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Tabla manifest_artifacts
--    Registro de artefactos generados (tests, prácticas, rúbricas, etc.)
--    con metadatos de autoría y estado de vigencia.
--
--    Decisión de separación: manifest_artifacts contiene UNO por artefacto;
--    manifests contiene N filas (una por chunk justificador). Esta separación
--    evita repetir kind y source_module en cada fila de manifests y permite
--    marcar stale a nivel de artefacto de forma atómica.
-- -----------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS manifest_artifacts (
    -- Identificador de la fila del artefacto. Formato: "mfa_" + nanoid(21).
    id              TEXT NOT NULL PRIMARY KEY,

    -- Identificador del artefacto generado. Opaco, definido por la fase
    -- productora. Ej: "test-tema-03-set-01", "practica-funciones-001".
    -- UNIQUE: un artefacto tiene exactamente una entrada en esta tabla.
    artifact_id     TEXT NOT NULL,

    -- Tipo del artefacto. Alineado con artifact_kind en manifests.
    -- Valores: "test", "ejercicio", "rubrica", "vocabulario",
    --          "laboratorio", "figura", "bibliografia", "practica",
    --          "examen", "foro_respuesta", "exportacion".
    -- No se usa CHECK enumerado: los tipos de artefacto pueden crecer en
    -- fases superiores sin necesitar una migración de esquema.
    kind            TEXT NOT NULL,

    -- Módulo de la aplicación que generó el artefacto.
    -- Ej: "fase4/generador-tests", "fase5/corrector", "fase6/export".
    -- Para trazabilidad de origen y para filtrar por módulo en auditorías.
    source_module   TEXT NOT NULL,

    -- ISO8601 UTC de creación del registro de artefacto.
    created_at      TEXT NOT NULL,

    -- ISO8601 UTC desde cuándo el artefacto está desactualizado.
    -- NULL mientras el artefacto sigue siendo válido.
    -- Se escribe por el trigger tr_manifests_stale_on_chunk_update cuando
    -- un chunk fuente cambia su fingerprint, o manualmente via
    -- marcarStaleSiChunkCambia() si el trigger no está activo.
    -- El timestamp es UTC en formato 'YYYY-MM-DDTHH:MM:SSZ'.
    stale_since     TEXT
) STRICT;

-- Unicidad por artifact_id: un artefacto = una entrada.
-- También acelera registrarManifiesto (upsert) y buscarPorArtefacto.
CREATE UNIQUE INDEX IF NOT EXISTS ux_manifest_artifacts_artifact_id
    ON manifest_artifacts (artifact_id);

-- Búsqueda por tipo + módulo + fecha.
-- Cubre: listarArtefactosPorTipo, listarArtefactosPorModulo, informes.
-- El orden created_at DESC dentro del índice acelera listar los más recientes.
CREATE INDEX IF NOT EXISTS ix_manifest_artifacts_kind
    ON manifest_artifacts (kind, source_module, created_at);

-- Índice parcial para artefactos stale (la query más frecuente de HU-44.4).
-- Solo incluye filas con stale_since NOT NULL: menos entradas, más rápido.
-- listarArtefactosStale() usa este índice directamente.
CREATE INDEX IF NOT EXISTS ix_manifest_artifacts_stale
    ON manifest_artifacts (stale_since)
    WHERE stale_since IS NOT NULL;

-- -----------------------------------------------------------------------------
-- 2. Columna stale_since en manifests
--    Invalidación a nivel de chunk individual (granularidad fina).
--    Permite saber qué filas concretas de un manifiesto se volvieron
--    obsoletas, complementando el stale_since a nivel de artefacto.
--
--    Nota SQLite STRICT + ADD COLUMN: admitido porque la columna es nullable
--    (sin NOT NULL sin DEFAULT no-NULL). Filas existentes quedan con NULL,
--    que es el valor correcto (no stale hasta que ocurra un cambio).
-- -----------------------------------------------------------------------------

ALTER TABLE manifests ADD COLUMN stale_since TEXT;

-- Índice parcial en manifests para localizar filas stale.
-- marcarStaleSiChunkCambia() y el trigger lo usan como lookup secundario.
CREATE INDEX IF NOT EXISTS ix_manifests_stale
    ON manifests (artifact_id, stale_since)
    WHERE stale_since IS NOT NULL;

-- -----------------------------------------------------------------------------
-- 3. Trigger: tr_manifests_stale_on_chunk_update (ADR-022)
--
--    Se dispara AFTER UPDATE OF fingerprint ON chunks.
--    Solo actúa cuando el fingerprint cambia (WHEN OLD.fingerprint != NEW.fingerprint).
--    Si el fingerprint es idéntico (re-ingesta sin cambio de contenido),
--    el trigger no hace nada: stale_since permanece NULL.
--
--    Acción:
--      a) Actualiza stale_since en las filas de manifests vinculadas al chunk.
--      b) Actualiza stale_since en manifest_artifacts para los artefactos
--         afectados (busca artifact_id de las filas de manifests tocadas).
--
--    El timestamp se fija con strftime ISO8601 UTC para determinismo en tests:
--    se puede verificar el valor exacto fijando clock en la transacción.
--
--    Coste en re-ingestas batch (R-44-1):
--      N chunks actualizados → N ejecuciones del trigger. Cada ejecución
--      hace 2 UPDATEs indexados. Con 1.000 chunks y los índices correctos,
--      el coste total es O(N) sobre índices B-tree, no O(N*M).
--      El bench en bench/busqueda-hibrida.bench.ts debe validar este límite.
-- -----------------------------------------------------------------------------

CREATE TRIGGER IF NOT EXISTS tr_manifests_stale_on_chunk_update
    AFTER UPDATE OF fingerprint ON chunks
    WHEN OLD.fingerprint != NEW.fingerprint
BEGIN
    -- a) Marcar stale las filas de manifests que citan este chunk.
    UPDATE manifests
    SET stale_since = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
    WHERE chunk_id = NEW.id
      AND stale_since IS NULL;

    -- b) Marcar stale el artefacto en manifest_artifacts si aún no lo está.
    --    Busca los artifact_id desde manifests para no necesitar FK directa.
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
-- 4. Actualización de schema_version
-- -----------------------------------------------------------------------------

UPDATE meta
    SET value      = '003',
        updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
WHERE key = 'schema_version';
