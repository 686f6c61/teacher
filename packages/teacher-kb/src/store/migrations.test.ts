/**
 * @module @uni-686f6c61/teacher-kb/store/migrations.test
 *
 * Tests de la migración 002 (ADR-021, HU-39 + HU-40):
 *   - forward: aplica sobre 001 y deja las columnas e índices nuevos.
 *   - DEFAULTs correctos en filas nuevas tras 002.
 *   - rollback: elimina columnas e índices y restaura schema_version='001'.
 *   - ciclo 001 -> 002 -> rollback -> 002 sin errores.
 *   - rollback no rompe integridad con datos en tablas no afectadas.
 */

import BetterSqlite3 from 'better-sqlite3';
import * as sqliteVec from 'sqlite-vec';
import { describe, expect, it } from 'vitest';
import {
  sqlCrearChunksVec,
  sqlMigracion001,
  sqlMigracion002,
  sqlMigracion003,
  sqlMigracion004,
  sqlMigracion005,
  sqlMigracion009,
  sqlMigracion010,
  sqlRollbackMigracion002,
  sqlRollbackMigracion003,
  sqlRollbackMigracion004,
  sqlRollbackMigracion005,
  sqlRollbackMigracion009,
  sqlRollbackMigracion010,
  VERSIONES_SCHEMA,
} from './migrations.js';

interface FilaInfo {
  readonly cid: number;
  readonly name: string;
  readonly type: string;
  readonly notnull: number;
  readonly dflt_value: string | null;
  readonly pk: number;
}

function abrirBaseFria(): BetterSqlite3.Database {
  const db = new BetterSqlite3(':memory:');
  db.pragma('foreign_keys = ON');
  sqliteVec.load(db);
  return db;
}

function aplicar001(db: BetterSqlite3.Database): void {
  db.transaction(() => {
    db.exec(sqlMigracion001(384));
  })();
  db.exec(sqlCrearChunksVec(384));
}

function aplicar002(db: BetterSqlite3.Database): void {
  db.transaction(() => {
    db.exec(sqlMigracion002());
  })();
}

function aplicarRollback002(db: BetterSqlite3.Database): void {
  db.transaction(() => {
    db.exec(sqlRollbackMigracion002());
  })();
}

function aplicar003(db: BetterSqlite3.Database): void {
  db.transaction(() => {
    db.exec(sqlMigracion003());
  })();
}

function aplicarRollback003(db: BetterSqlite3.Database): void {
  db.transaction(() => {
    db.exec(sqlRollbackMigracion003());
  })();
}

function aplicar004(db: BetterSqlite3.Database): void {
  db.transaction(() => {
    db.exec(sqlMigracion004());
  })();
}

function aplicarRollback004(db: BetterSqlite3.Database): void {
  db.transaction(() => {
    db.exec(sqlRollbackMigracion004());
  })();
}

function columnasDe(db: BetterSqlite3.Database, tabla: string): ReadonlyArray<string> {
  const filas = db.prepare(`PRAGMA table_info(${tabla})`).all() as ReadonlyArray<FilaInfo>;
  return filas.map((f) => f.name);
}

function leerVersion(db: BetterSqlite3.Database): string {
  const fila = db.prepare("SELECT value FROM meta WHERE key='schema_version'").get() as
    | { value: string }
    | undefined;
  return fila?.value ?? 'desconocida';
}

function indiceExiste(db: BetterSqlite3.Database, nombre: string): boolean {
  const fila = db
    .prepare("SELECT 1 AS x FROM sqlite_master WHERE type='index' AND name=?")
    .get(nombre) as { x: number } | undefined;
  return fila !== undefined;
}

function tablaExiste(db: BetterSqlite3.Database, nombre: string): boolean {
  const fila = db
    .prepare("SELECT 1 AS x FROM sqlite_master WHERE type='table' AND name=?")
    .get(nombre) as { x: number } | undefined;
  return fila !== undefined;
}

function triggerExiste(db: BetterSqlite3.Database, nombre: string): boolean {
  const fila = db
    .prepare("SELECT 1 AS x FROM sqlite_master WHERE type='trigger' AND name=?")
    .get(nombre) as { x: number } | undefined;
  return fila !== undefined;
}

describe('VERSIONES_SCHEMA', () => {
  it('incluye 001..005, 009 y 010 en orden', () => {
    expect(VERSIONES_SCHEMA).toEqual(['001', '002', '003', '004', '005', '009', '010']);
  });
});

describe('migracion 002 - forward', () => {
  it('anade status y score a topic_prerequisites', () => {
    const db = abrirBaseFria();
    aplicar001(db);
    aplicar002(db);
    const cols = columnasDe(db, 'topic_prerequisites');
    expect(cols).toContain('status');
    expect(cols).toContain('score');
    db.close();
  });

  it('anade position a topic_chunks', () => {
    const db = abrirBaseFria();
    aplicar001(db);
    aplicar002(db);
    const cols = columnasDe(db, 'topic_chunks');
    expect(cols).toContain('position');
    db.close();
  });

  it('anade taxonomy_id a topics', () => {
    const db = abrirBaseFria();
    aplicar001(db);
    aplicar002(db);
    const cols = columnasDe(db, 'topics');
    expect(cols).toContain('taxonomy_id');
    db.close();
  });

  it('crea los tres indices nuevos', () => {
    const db = abrirBaseFria();
    aplicar001(db);
    aplicar002(db);
    expect(indiceExiste(db, 'ix_topic_prerequisites_status')).toBe(true);
    expect(indiceExiste(db, 'ix_topic_chunks_topic_position')).toBe(true);
    expect(indiceExiste(db, 'ix_topics_taxonomy_id')).toBe(true);
    db.close();
  });

  it('actualiza schema_version a "002"', () => {
    const db = abrirBaseFria();
    aplicar001(db);
    expect(leerVersion(db)).toBe('001');
    aplicar002(db);
    expect(leerVersion(db)).toBe('002');
    db.close();
  });

  it('los DEFAULT son correctos en filas nuevas', () => {
    const db = abrirBaseFria();
    aplicar001(db);
    aplicar002(db);
    const ahora = new Date().toISOString();
    db.prepare(
      "INSERT INTO topics (id, title, status, position, created_at, metadata_json) VALUES ('t1', 'a', 'proposed', 0, ?, '{}')",
    ).run(ahora);
    db.prepare(
      "INSERT INTO topics (id, title, status, position, created_at, metadata_json) VALUES ('t2', 'b', 'proposed', 1, ?, '{}')",
    ).run(ahora);
    db.prepare(
      "INSERT INTO topic_prerequisites (topic_id, prerequisite_id, kind) VALUES ('t2', 't1', 'hard')",
    ).run();
    const fila = db
      .prepare("SELECT status, score FROM topic_prerequisites WHERE topic_id='t2'")
      .get() as { status: string; score: number };
    expect(fila.status).toBe('detected');
    expect(fila.score).toBe(1.0);
    db.close();
  });
});

describe('migracion 002 - rollback', () => {
  it('elimina las columnas y restaura schema_version a 001', () => {
    const db = abrirBaseFria();
    aplicar001(db);
    aplicar002(db);
    expect(leerVersion(db)).toBe('002');
    aplicarRollback002(db);
    expect(leerVersion(db)).toBe('001');
    expect(columnasDe(db, 'topic_prerequisites')).not.toContain('status');
    expect(columnasDe(db, 'topic_prerequisites')).not.toContain('score');
    expect(columnasDe(db, 'topic_chunks')).not.toContain('position');
    expect(columnasDe(db, 'topics')).not.toContain('taxonomy_id');
    expect(indiceExiste(db, 'ix_topic_prerequisites_status')).toBe(false);
    expect(indiceExiste(db, 'ix_topic_chunks_topic_position')).toBe(false);
    expect(indiceExiste(db, 'ix_topics_taxonomy_id')).toBe(false);
    db.close();
  });

  it('permite reaplicar 002 despues del rollback', () => {
    const db = abrirBaseFria();
    aplicar001(db);
    aplicar002(db);
    aplicarRollback002(db);
    aplicar002(db);
    expect(leerVersion(db)).toBe('002');
    expect(columnasDe(db, 'topic_prerequisites')).toContain('status');
    db.close();
  });

  it('preserva datos en tablas no afectadas tras rollback', () => {
    const db = abrirBaseFria();
    aplicar001(db);
    aplicar002(db);
    const ahora = new Date().toISOString();
    db.prepare(
      "INSERT INTO topics (id, title, status, position, created_at, metadata_json) VALUES ('t1', 'tema-uno', 'proposed', 0, ?, '{}')",
    ).run(ahora);
    aplicarRollback002(db);
    const fila = db.prepare("SELECT id, title FROM topics WHERE id='t1'").get() as
      | { id: string; title: string }
      | undefined;
    expect(fila?.title).toBe('tema-uno');
    db.close();
  });
});

describe('abrirStore aplica 002..010 automaticamente', () => {
  it('tras abrirStore, schema_version es 010 y todas las columnas/tablas existen', async () => {
    const { abrirStore } = await import('./db.js');
    const store = abrirStore({ ruta: ':memory:', dimEmbeddings: 384 });
    const db = store.conexion();
    expect(leerVersion(db)).toBe('010');
    expect(columnasDe(db, 'topic_prerequisites')).toContain('status');
    expect(columnasDe(db, 'topic_chunks')).toContain('position');
    expect(columnasDe(db, 'topics')).toContain('taxonomy_id');
    expect(columnasDe(db, 'chunks')).toContain('content_cipher');
    expect(columnasDe(db, 'chunks')).toContain('iv');
    expect(columnasDe(db, 'chunks')).toContain('auth_tag');
    expect(columnasDe(db, 'chunks')).toContain('encryption_version');
    expect(columnasDe(db, 'chunks')).toContain('asignatura_id');
    expect(tablaExiste(db, 'asignaturas')).toBe(true);
    expect(indiceExiste(db, 'ix_chunks_asignatura_id')).toBe(true);
    // Fase 10: tabla imagenes y sus índices.
    expect(tablaExiste(db, 'imagenes')).toBe(true);
    expect(indiceExiste(db, 'ix_imagenes_source_id')).toBe(true);
    expect(indiceExiste(db, 'ux_imagenes_hash_source')).toBe(true);
    store.cerrar();
  });
});

describe('migracion 003 - forward', () => {
  it('crea la tabla manifest_artifacts con sus columnas', () => {
    const db = abrirBaseFria();
    aplicar001(db);
    aplicar002(db);
    aplicar003(db);
    expect(tablaExiste(db, 'manifest_artifacts')).toBe(true);
    const cols = columnasDe(db, 'manifest_artifacts');
    expect(cols).toContain('id');
    expect(cols).toContain('artifact_id');
    expect(cols).toContain('kind');
    expect(cols).toContain('source_module');
    expect(cols).toContain('created_at');
    expect(cols).toContain('stale_since');
    db.close();
  });

  it('anade stale_since a manifests', () => {
    const db = abrirBaseFria();
    aplicar001(db);
    aplicar002(db);
    aplicar003(db);
    const cols = columnasDe(db, 'manifests');
    expect(cols).toContain('stale_since');
    db.close();
  });

  it('crea los indices de manifest_artifacts', () => {
    const db = abrirBaseFria();
    aplicar001(db);
    aplicar002(db);
    aplicar003(db);
    expect(indiceExiste(db, 'ux_manifest_artifacts_artifact_id')).toBe(true);
    expect(indiceExiste(db, 'ix_manifest_artifacts_kind')).toBe(true);
    expect(indiceExiste(db, 'ix_manifest_artifacts_stale')).toBe(true);
    expect(indiceExiste(db, 'ix_manifests_stale')).toBe(true);
    db.close();
  });

  it('crea el trigger tr_manifests_stale_on_chunk_update', () => {
    const db = abrirBaseFria();
    aplicar001(db);
    aplicar002(db);
    aplicar003(db);
    expect(triggerExiste(db, 'tr_manifests_stale_on_chunk_update')).toBe(true);
    db.close();
  });

  it('actualiza schema_version a "003"', () => {
    const db = abrirBaseFria();
    aplicar001(db);
    aplicar002(db);
    expect(leerVersion(db)).toBe('002');
    aplicar003(db);
    expect(leerVersion(db)).toBe('003');
    db.close();
  });

  it('UNIQUE en manifest_artifacts.artifact_id rechaza duplicados', () => {
    const db = abrirBaseFria();
    aplicar001(db);
    aplicar002(db);
    aplicar003(db);
    const ahora = new Date().toISOString();
    db.prepare(
      "INSERT INTO manifest_artifacts (id, artifact_id, kind, source_module, created_at) VALUES ('mfa1', 'art-1', 'test', 'fase4/generador', ?)",
    ).run(ahora);
    expect(() => {
      db.prepare(
        "INSERT INTO manifest_artifacts (id, artifact_id, kind, source_module, created_at) VALUES ('mfa2', 'art-1', 'test', 'fase4/generador', ?)",
      ).run(ahora);
    }).toThrow();
    db.close();
  });
});

describe('migracion 003 - rollback', () => {
  it('elimina manifest_artifacts, columna stale_since, trigger e indices', () => {
    const db = abrirBaseFria();
    aplicar001(db);
    aplicar002(db);
    aplicar003(db);
    expect(leerVersion(db)).toBe('003');
    aplicarRollback003(db);
    expect(leerVersion(db)).toBe('002');
    expect(tablaExiste(db, 'manifest_artifacts')).toBe(false);
    expect(triggerExiste(db, 'tr_manifests_stale_on_chunk_update')).toBe(false);
    expect(indiceExiste(db, 'ux_manifest_artifacts_artifact_id')).toBe(false);
    expect(indiceExiste(db, 'ix_manifest_artifacts_kind')).toBe(false);
    expect(indiceExiste(db, 'ix_manifest_artifacts_stale')).toBe(false);
    expect(indiceExiste(db, 'ix_manifests_stale')).toBe(false);
    expect(columnasDe(db, 'manifests')).not.toContain('stale_since');
    db.close();
  });

  it('permite reaplicar 003 despues del rollback (idempotencia ciclica)', () => {
    const db = abrirBaseFria();
    aplicar001(db);
    aplicar002(db);
    aplicar003(db);
    aplicarRollback003(db);
    aplicar003(db);
    expect(leerVersion(db)).toBe('003');
    expect(tablaExiste(db, 'manifest_artifacts')).toBe(true);
    expect(triggerExiste(db, 'tr_manifests_stale_on_chunk_update')).toBe(true);
    db.close();
  });
});

describe('migracion 004 - CHECK constraints (TM2-23 defensa en profundidad)', () => {
  // SQLite no soporta ALTER TABLE ADD CONSTRAINT, así que la 004 recrea la
  // tabla manifest_artifacts con CHECK sobre kind y source_module. La
  // migración preserva todos los datos existentes vía INSERT SELECT.

  it('actualiza schema_version a "004"', () => {
    const db = abrirBaseFria();
    aplicar001(db);
    aplicar002(db);
    aplicar003(db);
    aplicar004(db);
    expect(leerVersion(db)).toBe('004');
    db.close();
  });

  it('mantiene la tabla manifest_artifacts con sus columnas tras la migración', () => {
    const db = abrirBaseFria();
    aplicar001(db);
    aplicar002(db);
    aplicar003(db);
    aplicar004(db);
    expect(tablaExiste(db, 'manifest_artifacts')).toBe(true);
    const cols = columnasDe(db, 'manifest_artifacts');
    expect(cols).toContain('id');
    expect(cols).toContain('artifact_id');
    expect(cols).toContain('kind');
    expect(cols).toContain('source_module');
    expect(cols).toContain('created_at');
    expect(cols).toContain('stale_since');
    db.close();
  });

  it('preserva los datos previos al recrear la tabla (INSERT SELECT)', () => {
    const db = abrirBaseFria();
    aplicar001(db);
    aplicar002(db);
    aplicar003(db);
    const ahora = new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
    db.prepare(
      "INSERT INTO manifest_artifacts (id, artifact_id, kind, source_module, created_at) VALUES ('mfa1', 'art-preserva', 'test', 'fase4/generador', ?)",
    ).run(ahora);
    aplicar004(db);
    const fila = db
      .prepare(
        "SELECT id, artifact_id, kind, source_module FROM manifest_artifacts WHERE artifact_id='art-preserva'",
      )
      .get() as { id: string; artifact_id: string; kind: string; source_module: string };
    expect(fila.id).toBe('mfa1');
    expect(fila.kind).toBe('test');
    expect(fila.source_module).toBe('fase4/generador');
    db.close();
  });

  it('rechaza INSERT con kind fuera de la lista cerrada (CHECK SQL)', () => {
    const db = abrirBaseFria();
    aplicar001(db);
    aplicar002(db);
    aplicar003(db);
    aplicar004(db);
    const ahora = new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
    expect(() => {
      db.prepare(
        "INSERT INTO manifest_artifacts (id, artifact_id, kind, source_module, created_at) VALUES ('mfa2', 'art-2', 'inventado', 'fase4/generador', ?)",
      ).run(ahora);
    }).toThrow(/CHECK constraint failed/);
    db.close();
  });

  it('rechaza INSERT con source_module fuera de la lista cerrada (CHECK SQL)', () => {
    const db = abrirBaseFria();
    aplicar001(db);
    aplicar002(db);
    aplicar003(db);
    aplicar004(db);
    const ahora = new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
    expect(() => {
      db.prepare(
        "INSERT INTO manifest_artifacts (id, artifact_id, kind, source_module, created_at) VALUES ('mfa3', 'art-3', 'test', 'modulo-inventado', ?)",
      ).run(ahora);
    }).toThrow(/CHECK constraint failed/);
    db.close();
  });

  it('rechaza INSERT con source_module vacío (CHECK longitud > 0)', () => {
    const db = abrirBaseFria();
    aplicar001(db);
    aplicar002(db);
    aplicar003(db);
    aplicar004(db);
    const ahora = new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
    expect(() => {
      db.prepare(
        "INSERT INTO manifest_artifacts (id, artifact_id, kind, source_module, created_at) VALUES ('mfa4', 'art-4', 'test', '', ?)",
      ).run(ahora);
    }).toThrow(/CHECK constraint failed/);
    db.close();
  });

  it('mantiene UNIQUE sobre artifact_id tras recrear la tabla', () => {
    const db = abrirBaseFria();
    aplicar001(db);
    aplicar002(db);
    aplicar003(db);
    aplicar004(db);
    const ahora = new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
    db.prepare(
      "INSERT INTO manifest_artifacts (id, artifact_id, kind, source_module, created_at) VALUES ('mfa1', 'art-unique', 'test', 'fase4/generador', ?)",
    ).run(ahora);
    expect(() => {
      db.prepare(
        "INSERT INTO manifest_artifacts (id, artifact_id, kind, source_module, created_at) VALUES ('mfa2', 'art-unique', 'test', 'fase4/generador', ?)",
      ).run(ahora);
    }).toThrow();
    db.close();
  });

  it('reconstruye los índices de manifest_artifacts (no degrada lookup)', () => {
    const db = abrirBaseFria();
    aplicar001(db);
    aplicar002(db);
    aplicar003(db);
    aplicar004(db);
    expect(indiceExiste(db, 'ux_manifest_artifacts_artifact_id')).toBe(true);
    expect(indiceExiste(db, 'ix_manifest_artifacts_kind')).toBe(true);
    expect(indiceExiste(db, 'ix_manifest_artifacts_stale')).toBe(true);
    db.close();
  });

  it('rollback 004 restaura el esquema previo (sin CHECK) y schema_version=003', () => {
    const db = abrirBaseFria();
    aplicar001(db);
    aplicar002(db);
    aplicar003(db);
    aplicar004(db);
    aplicarRollback004(db);
    expect(leerVersion(db)).toBe('003');
    expect(tablaExiste(db, 'manifest_artifacts')).toBe(true);
    // Tras rollback, el CHECK ya no aplica: el insert "inventado" pasa.
    const ahora = new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
    expect(() => {
      db.prepare(
        "INSERT INTO manifest_artifacts (id, artifact_id, kind, source_module, created_at) VALUES ('mfa9', 'art-9', 'inventado', 'fase4/generador', ?)",
      ).run(ahora);
    }).not.toThrow();
    db.close();
  });

  it('permite reaplicar 004 tras rollback (idempotencia cíclica)', () => {
    const db = abrirBaseFria();
    aplicar001(db);
    aplicar002(db);
    aplicar003(db);
    aplicar004(db);
    aplicarRollback004(db);
    aplicar004(db);
    expect(leerVersion(db)).toBe('004');
    expect(tablaExiste(db, 'manifest_artifacts')).toBe(true);
    db.close();
  });
});

// =============================================================================
// Migración 005 — HU-48 cifrado en reposo AES-256-GCM por chunk.
//
// La 005 recrea chunks con `content` nullable y añade content_cipher, iv,
// auth_tag, encryption_version. Crea la tabla asignaturas con flag
// `cifrado_en_reposo`. Recreación destructiva-no-pérdida + recrea índices
// y triggers FTS5.
// =============================================================================

function aplicar005(db: BetterSqlite3.Database): void {
  db.transaction(() => {
    db.exec(sqlMigracion005());
  })();
}

function aplicarRollback005(db: BetterSqlite3.Database): void {
  db.transaction(() => {
    db.exec(sqlRollbackMigracion005());
  })();
}

describe('migracion 005 - forward (HU-48 cifrado en reposo)', () => {
  it('actualiza schema_version a "005"', () => {
    const db = abrirBaseFria();
    aplicar001(db);
    aplicar002(db);
    aplicar003(db);
    aplicar004(db);
    expect(leerVersion(db)).toBe('004');
    aplicar005(db);
    expect(leerVersion(db)).toBe('005');
    db.close();
  });

  it('añade columnas de cifrado a chunks', () => {
    const db = abrirBaseFria();
    aplicar001(db);
    aplicar002(db);
    aplicar003(db);
    aplicar004(db);
    aplicar005(db);
    const cols = columnasDe(db, 'chunks');
    expect(cols).toContain('content_cipher');
    expect(cols).toContain('iv');
    expect(cols).toContain('auth_tag');
    expect(cols).toContain('encryption_version');
    db.close();
  });

  it('content pasa de NOT NULL a nullable tras 005', () => {
    const db = abrirBaseFria();
    aplicar001(db);
    aplicar002(db);
    aplicar003(db);
    aplicar004(db);
    aplicar005(db);
    // Insertamos una fila con content_cipher y content NULL (escenario
    // chunk cifrado). El CHECK exige content_cipher NOT NULL si content
    // es NULL.
    db.prepare(
      "INSERT INTO sources (id, ruta, tipo, fingerprint, fecha_ingesta, status) VALUES ('src-1', '/x', 'pdf-digital', 'fp-1', '2026-01-01T00:00:00Z', 'indexed')",
    ).run();
    expect(() => {
      db.prepare(
        "INSERT INTO chunks (id, source_id, chunk_idx, fingerprint, content, content_cipher, iv, auth_tag, encryption_version) VALUES ('c1', 'src-1', 0, 'fp-c1', NULL, X'01', X'02', X'03', 1)",
      ).run();
    }).not.toThrow();
    db.close();
  });

  it('CHECK rechaza fila con content y content_cipher ambos NULL', () => {
    const db = abrirBaseFria();
    aplicar001(db);
    aplicar002(db);
    aplicar003(db);
    aplicar004(db);
    aplicar005(db);
    db.prepare(
      "INSERT INTO sources (id, ruta, tipo, fingerprint, fecha_ingesta, status) VALUES ('src-1', '/x', 'pdf-digital', 'fp-1', '2026-01-01T00:00:00Z', 'indexed')",
    ).run();
    expect(() => {
      db.prepare(
        "INSERT INTO chunks (id, source_id, chunk_idx, fingerprint, content, content_cipher) VALUES ('c1', 'src-1', 0, 'fp-c1', NULL, NULL)",
      ).run();
    }).toThrow(/CHECK constraint failed/);
    db.close();
  });

  it('CHECK rechaza content_cipher sin iv', () => {
    const db = abrirBaseFria();
    aplicar001(db);
    aplicar002(db);
    aplicar003(db);
    aplicar004(db);
    aplicar005(db);
    db.prepare(
      "INSERT INTO sources (id, ruta, tipo, fingerprint, fecha_ingesta, status) VALUES ('src-1', '/x', 'pdf-digital', 'fp-1', '2026-01-01T00:00:00Z', 'indexed')",
    ).run();
    expect(() => {
      db.prepare(
        "INSERT INTO chunks (id, source_id, chunk_idx, fingerprint, content, content_cipher, iv, auth_tag) VALUES ('c1', 'src-1', 0, 'fp-c1', NULL, X'01', NULL, X'02')",
      ).run();
    }).toThrow(/CHECK constraint failed/);
    db.close();
  });

  it('crea tabla asignaturas con cifrado_en_reposo', () => {
    const db = abrirBaseFria();
    aplicar001(db);
    aplicar002(db);
    aplicar003(db);
    aplicar004(db);
    aplicar005(db);
    expect(tablaExiste(db, 'asignaturas')).toBe(true);
    const cols = columnasDe(db, 'asignaturas');
    expect(cols).toContain('cifrado_en_reposo');
    expect(cols).toContain('curso');
    db.close();
  });

  it('preserva chunks insertados antes de la 005 (recreación no destructiva)', () => {
    const db = abrirBaseFria();
    aplicar001(db);
    aplicar002(db);
    aplicar003(db);
    aplicar004(db);
    db.prepare(
      "INSERT INTO sources (id, ruta, tipo, fingerprint, fecha_ingesta, status) VALUES ('src-1', '/x', 'pdf-digital', 'fp-1', '2026-01-01T00:00:00Z', 'indexed')",
    ).run();
    db.prepare(
      "INSERT INTO chunks (id, source_id, chunk_idx, fingerprint, content, lang, content_type, needs_review, metadata_json) VALUES ('c1', 'src-1', 0, 'fp-c1', 'texto plano original', 'es', 'text', 0, '{}')",
    ).run();
    aplicar005(db);
    const fila = db.prepare("SELECT content FROM chunks WHERE id='c1'").get() as
      | { content: string | null }
      | undefined;
    expect(fila?.content).toBe('texto plano original');
    db.close();
  });

  it('recrea triggers FTS5 con COALESCE para content NULL', () => {
    const db = abrirBaseFria();
    aplicar001(db);
    aplicar002(db);
    aplicar003(db);
    aplicar004(db);
    aplicar005(db);
    expect(triggerExiste(db, 'chunks_fts_ai')).toBe(true);
    expect(triggerExiste(db, 'chunks_fts_ad')).toBe(true);
    expect(triggerExiste(db, 'chunks_fts_au')).toBe(true);
    db.close();
  });

  it('asignaturas.cifrado_en_reposo CHECK rechaza valores fuera de {0,1}', () => {
    const db = abrirBaseFria();
    aplicar001(db);
    aplicar002(db);
    aplicar003(db);
    aplicar004(db);
    aplicar005(db);
    expect(() => {
      db.prepare(
        "INSERT INTO asignaturas (id, nombre, cifrado_en_reposo, created_at, updated_at) VALUES ('asig-1', 'Test', 2, '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')",
      ).run();
    }).toThrow(/CHECK constraint failed/);
    db.close();
  });
});

describe('migracion 005 - rollback', () => {
  it('elimina columnas de cifrado y restaura schema_version a "004"', () => {
    const db = abrirBaseFria();
    aplicar001(db);
    aplicar002(db);
    aplicar003(db);
    aplicar004(db);
    aplicar005(db);
    expect(leerVersion(db)).toBe('005');
    aplicarRollback005(db);
    expect(leerVersion(db)).toBe('004');
    const cols = columnasDe(db, 'chunks');
    expect(cols).not.toContain('content_cipher');
    expect(cols).not.toContain('iv');
    expect(cols).not.toContain('auth_tag');
    expect(cols).not.toContain('encryption_version');
    db.close();
  });

  it('reaplicar 005 tras rollback exige DROP TABLE asignaturas previo (documentado)', () => {
    // El rollback 005 NO elimina la tabla `asignaturas` por diseño
    // (preserva configuración). Por tanto, un re-forward directo sin
    // DROP TABLE choca con "table asignaturas already exists". Esto
    // está documentado en el rollback SQL (sección "advertencia
    // crítica") y reflejado aquí como contrato explícito.
    const db = abrirBaseFria();
    aplicar001(db);
    aplicar002(db);
    aplicar003(db);
    aplicar004(db);
    aplicar005(db);
    aplicarRollback005(db);
    // Re-forward directo falla:
    expect(() => aplicar005(db)).toThrow(/table asignaturas already exists/);
    // Con DROP manual previo, re-forward funciona:
    db.exec('DROP TABLE asignaturas');
    aplicar005(db);
    expect(leerVersion(db)).toBe('005');
    const cols = columnasDe(db, 'chunks');
    expect(cols).toContain('content_cipher');
    db.close();
  });

  it('preserva la tabla asignaturas tras rollback (no destructivo)', () => {
    const db = abrirBaseFria();
    aplicar001(db);
    aplicar002(db);
    aplicar003(db);
    aplicar004(db);
    aplicar005(db);
    db.prepare(
      "INSERT INTO asignaturas (id, nombre, cifrado_en_reposo, created_at, updated_at) VALUES ('asig-1', 'Algebra', 0, '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')",
    ).run();
    aplicarRollback005(db);
    expect(tablaExiste(db, 'asignaturas')).toBe(true);
    const fila = db.prepare("SELECT id, nombre FROM asignaturas WHERE id='asig-1'").get() as
      | { id: string; nombre: string }
      | undefined;
    expect(fila?.nombre).toBe('Algebra');
    db.close();
  });
});

// =============================================================================
// Migración 009 — HU-49 vincular chunks a asignatura (cierre deuda HU-48).
//
// Aditiva sobre la 005: añade chunks.asignatura_id (nullable) con CHECK de
// longitud (1..64) y un índice parcial WHERE asignatura_id IS NOT NULL.
// =============================================================================

function aplicar009(db: BetterSqlite3.Database): void {
  db.transaction(() => {
    db.exec(sqlMigracion009());
  })();
}

function aplicarRollback009(db: BetterSqlite3.Database): void {
  db.transaction(() => {
    db.exec(sqlRollbackMigracion009());
  })();
}

describe('migracion 009 - forward (HU-49 vincular chunks a asignatura)', () => {
  it('actualiza schema_version a "009"', () => {
    const db = abrirBaseFria();
    aplicar001(db);
    aplicar002(db);
    aplicar003(db);
    aplicar004(db);
    aplicar005(db);
    expect(leerVersion(db)).toBe('005');
    aplicar009(db);
    expect(leerVersion(db)).toBe('009');
    db.close();
  });

  it('añade columna asignatura_id (TEXT, nullable) a chunks', () => {
    const db = abrirBaseFria();
    aplicar001(db);
    aplicar002(db);
    aplicar003(db);
    aplicar004(db);
    aplicar005(db);
    aplicar009(db);
    expect(columnasDe(db, 'chunks')).toContain('asignatura_id');
    db.close();
  });

  it('crea el índice parcial ix_chunks_asignatura_id', () => {
    const db = abrirBaseFria();
    aplicar001(db);
    aplicar002(db);
    aplicar003(db);
    aplicar004(db);
    aplicar005(db);
    aplicar009(db);
    expect(indiceExiste(db, 'ix_chunks_asignatura_id')).toBe(true);
    db.close();
  });

  it('CHECK rechaza asignatura_id con longitud > 64', () => {
    const db = abrirBaseFria();
    aplicar001(db);
    aplicar002(db);
    aplicar003(db);
    aplicar004(db);
    aplicar005(db);
    aplicar009(db);
    db.prepare(
      "INSERT INTO sources (id, ruta, tipo, fingerprint, fecha_ingesta, status) VALUES ('src-1', '/x', 'pdf-digital', 'fp-1', '2026-01-01T00:00:00Z', 'indexed')",
    ).run();
    const idDemasiadoLargo = 'a'.repeat(65);
    expect(() => {
      db.prepare(
        "INSERT INTO chunks (id, source_id, chunk_idx, fingerprint, content, lang, content_type, needs_review, metadata_json, asignatura_id) VALUES ('c1', 'src-1', 0, 'fp-c1', 'x', 'es', 'text', 0, '{}', ?)",
      ).run(idDemasiadoLargo);
    }).toThrow(/CHECK constraint failed/);
    db.close();
  });

  it('CHECK rechaza asignatura_id vacío', () => {
    const db = abrirBaseFria();
    aplicar001(db);
    aplicar002(db);
    aplicar003(db);
    aplicar004(db);
    aplicar005(db);
    aplicar009(db);
    db.prepare(
      "INSERT INTO sources (id, ruta, tipo, fingerprint, fecha_ingesta, status) VALUES ('src-1', '/x', 'pdf-digital', 'fp-1', '2026-01-01T00:00:00Z', 'indexed')",
    ).run();
    expect(() => {
      db.prepare(
        "INSERT INTO chunks (id, source_id, chunk_idx, fingerprint, content, lang, content_type, needs_review, metadata_json, asignatura_id) VALUES ('c1', 'src-1', 0, 'fp-c1', 'x', 'es', 'text', 0, '{}', '')",
      ).run();
    }).toThrow(/CHECK constraint failed/);
    db.close();
  });

  it('acepta asignatura_id NULL (retrocompatibilidad legacy)', () => {
    const db = abrirBaseFria();
    aplicar001(db);
    aplicar002(db);
    aplicar003(db);
    aplicar004(db);
    aplicar005(db);
    aplicar009(db);
    db.prepare(
      "INSERT INTO sources (id, ruta, tipo, fingerprint, fecha_ingesta, status) VALUES ('src-1', '/x', 'pdf-digital', 'fp-1', '2026-01-01T00:00:00Z', 'indexed')",
    ).run();
    expect(() => {
      db.prepare(
        "INSERT INTO chunks (id, source_id, chunk_idx, fingerprint, content, lang, content_type, needs_review, metadata_json) VALUES ('c1', 'src-1', 0, 'fp-c1', 'x', 'es', 'text', 0, '{}')",
      ).run();
    }).not.toThrow();
    const fila = db.prepare("SELECT asignatura_id FROM chunks WHERE id='c1'").get() as {
      asignatura_id: string | null;
    };
    expect(fila.asignatura_id).toBeNull();
    db.close();
  });

  it('preserva chunks insertados antes de la 009 (migración aditiva sin recrear)', () => {
    const db = abrirBaseFria();
    aplicar001(db);
    aplicar002(db);
    aplicar003(db);
    aplicar004(db);
    aplicar005(db);
    db.prepare(
      "INSERT INTO sources (id, ruta, tipo, fingerprint, fecha_ingesta, status) VALUES ('src-1', '/x', 'pdf-digital', 'fp-1', '2026-01-01T00:00:00Z', 'indexed')",
    ).run();
    db.prepare(
      "INSERT INTO chunks (id, source_id, chunk_idx, fingerprint, content, lang, content_type, needs_review, metadata_json) VALUES ('c1', 'src-1', 0, 'fp-c1', 'texto previo a 009', 'es', 'text', 0, '{}')",
    ).run();
    aplicar009(db);
    const fila = db.prepare("SELECT content, asignatura_id FROM chunks WHERE id='c1'").get() as
      | { content: string | null; asignatura_id: string | null }
      | undefined;
    expect(fila?.content).toBe('texto previo a 009');
    expect(fila?.asignatura_id).toBeNull();
    db.close();
  });
});

describe('migracion 009 - rollback', () => {
  it('elimina columna asignatura_id e índice; restaura schema_version a "005"', () => {
    const db = abrirBaseFria();
    aplicar001(db);
    aplicar002(db);
    aplicar003(db);
    aplicar004(db);
    aplicar005(db);
    aplicar009(db);
    expect(leerVersion(db)).toBe('009');
    aplicarRollback009(db);
    expect(leerVersion(db)).toBe('005');
    expect(columnasDe(db, 'chunks')).not.toContain('asignatura_id');
    expect(indiceExiste(db, 'ix_chunks_asignatura_id')).toBe(false);
    db.close();
  });

  it('permite reaplicar 009 tras rollback (idempotencia cíclica)', () => {
    const db = abrirBaseFria();
    aplicar001(db);
    aplicar002(db);
    aplicar003(db);
    aplicar004(db);
    aplicar005(db);
    aplicar009(db);
    aplicarRollback009(db);
    aplicar009(db);
    expect(leerVersion(db)).toBe('009');
    expect(columnasDe(db, 'chunks')).toContain('asignatura_id');
    expect(indiceExiste(db, 'ix_chunks_asignatura_id')).toBe(true);
    db.close();
  });
});

// =============================================================================
// Migración 010 — fase 10 bloque A7: tabla `imagenes` para el pipeline
// multimodal. Crea tabla con FKs a sources/chunks/asignaturas + índices.
// Aditiva (CREATE TABLE IF NOT EXISTS), idempotente, sin tocar tablas
// existentes.
// =============================================================================

function aplicar010(db: BetterSqlite3.Database): void {
  db.transaction(() => {
    db.exec(sqlMigracion010());
  })();
}

function aplicarRollback010(db: BetterSqlite3.Database): void {
  db.transaction(() => {
    db.exec(sqlRollbackMigracion010());
  })();
}

function aplicarBase010(db: BetterSqlite3.Database): void {
  aplicar001(db);
  aplicar002(db);
  aplicar003(db);
  aplicar004(db);
  aplicar005(db);
  aplicar009(db);
}

describe('migracion 010 - forward (fase 10, tabla imagenes)', () => {
  it('actualiza schema_version a "010"', () => {
    const db = abrirBaseFria();
    aplicarBase010(db);
    expect(leerVersion(db)).toBe('009');
    aplicar010(db);
    expect(leerVersion(db)).toBe('010');
    db.close();
  });

  it('crea la tabla imagenes con todas las columnas esperadas', () => {
    const db = abrirBaseFria();
    aplicarBase010(db);
    aplicar010(db);
    const cols = columnasDe(db, 'imagenes');
    for (const esperada of [
      'id',
      'source_id',
      'asignatura_id',
      'page',
      'bbox_x',
      'bbox_y',
      'bbox_w',
      'bbox_h',
      'descripcion_chunk_id',
      'embedding_modelo',
      'embedding_vec',
      'blob_ref',
      'mime',
      'hash',
      'error',
      'created_at',
    ]) {
      expect(cols).toContain(esperada);
    }
    db.close();
  });

  it('crea los índices ix_imagenes_source_id, ix_imagenes_asignatura_id y ux_imagenes_hash_source', () => {
    const db = abrirBaseFria();
    aplicarBase010(db);
    aplicar010(db);
    expect(indiceExiste(db, 'ix_imagenes_source_id')).toBe(true);
    expect(indiceExiste(db, 'ix_imagenes_asignatura_id')).toBe(true);
    expect(indiceExiste(db, 'ux_imagenes_hash_source')).toBe(true);
    db.close();
  });

  it('FK a sources con ON DELETE CASCADE: borrar source elimina imágenes', () => {
    const db = abrirBaseFria();
    aplicarBase010(db);
    aplicar010(db);
    db.exec(
      "INSERT INTO sources (id, ruta, tipo, fingerprint, fecha_ingesta, status) VALUES ('src-x', '/x.pdf', 'pdf-digital', 'fp-x', '2026-05-12T00:00:00Z', 'indexed')",
    );
    db.prepare(
      `INSERT INTO imagenes
        (id, source_id, page, bbox_x, bbox_y, bbox_w, bbox_h, mime, hash, created_at)
      VALUES ('img-1', 'src-x', 1, 0, 0, 100, 100, 'image/png', 'h1', '2026-05-12T00:00:00Z')`,
    ).run();
    expect((db.prepare('SELECT count(*) AS c FROM imagenes').get() as { c: number }).c).toBe(1);
    db.exec("DELETE FROM sources WHERE id='src-x'");
    expect((db.prepare('SELECT count(*) AS c FROM imagenes').get() as { c: number }).c).toBe(0);
    db.close();
  });

  it('FK a chunks con ON DELETE SET NULL: borrar chunk de descripción no destruye fila', () => {
    const db = abrirBaseFria();
    aplicarBase010(db);
    aplicar010(db);
    db.exec(
      "INSERT INTO sources (id, ruta, tipo, fingerprint, fecha_ingesta, status) VALUES ('src-x', '/x', 'pdf-digital', 'fp-x', '2026-05-12T00:00:00Z', 'indexed')",
    );
    db.exec(
      "INSERT INTO chunks (id, source_id, chunk_idx, fingerprint, content, lang, content_type, needs_review, metadata_json) VALUES ('c-1', 'src-x', 0, 'fp-c1', 'descripción', 'es', 'figure_caption', 0, '{}')",
    );
    db.prepare(
      `INSERT INTO imagenes
        (id, source_id, page, bbox_x, bbox_y, bbox_w, bbox_h, descripcion_chunk_id, mime, hash, created_at)
      VALUES ('img-1', 'src-x', 1, 0, 0, 100, 100, 'c-1', 'image/png', 'h1', '2026-05-12T00:00:00Z')`,
    ).run();
    db.exec("DELETE FROM chunks WHERE id='c-1'");
    const fila = db
      .prepare('SELECT descripcion_chunk_id FROM imagenes WHERE id=?')
      .get('img-1') as { descripcion_chunk_id: string | null };
    expect(fila.descripcion_chunk_id).toBeNull();
    db.close();
  });

  it('UNIQUE (source_id, hash): rechaza duplicado mismo hash en misma source', () => {
    const db = abrirBaseFria();
    aplicarBase010(db);
    aplicar010(db);
    db.exec(
      "INSERT INTO sources (id, ruta, tipo, fingerprint, fecha_ingesta, status) VALUES ('src-x', '/x', 'pdf-digital', 'fp-x', '2026-05-12T00:00:00Z', 'indexed')",
    );
    db.prepare(
      `INSERT INTO imagenes
        (id, source_id, page, bbox_x, bbox_y, bbox_w, bbox_h, mime, hash, created_at)
      VALUES ('img-1', 'src-x', 1, 0, 0, 100, 100, 'image/png', 'h-dup', '2026-05-12T00:00:00Z')`,
    ).run();
    expect(() => {
      db.prepare(
        `INSERT INTO imagenes
          (id, source_id, page, bbox_x, bbox_y, bbox_w, bbox_h, mime, hash, created_at)
        VALUES ('img-2', 'src-x', 2, 0, 0, 100, 100, 'image/png', 'h-dup', '2026-05-12T00:00:00Z')`,
      ).run();
    }).toThrow(/UNIQUE/);
    db.close();
  });

  it('UNIQUE (source_id, hash): MISMO hash en source DISTINTA sí se permite', () => {
    const db = abrirBaseFria();
    aplicarBase010(db);
    aplicar010(db);
    db.exec(
      "INSERT INTO sources (id, ruta, tipo, fingerprint, fecha_ingesta, status) VALUES ('src-a', '/a', 'pdf-digital', 'fp-a', '2026-05-12T00:00:00Z', 'indexed')",
    );
    db.exec(
      "INSERT INTO sources (id, ruta, tipo, fingerprint, fecha_ingesta, status) VALUES ('src-b', '/b', 'pdf-digital', 'fp-b', '2026-05-12T00:00:00Z', 'indexed')",
    );
    db.prepare(
      `INSERT INTO imagenes (id, source_id, page, bbox_x, bbox_y, bbox_w, bbox_h, mime, hash, created_at)
       VALUES ('img-a', 'src-a', 1, 0, 0, 50, 50, 'image/png', 'compartido', '2026-05-12T00:00:00Z')`,
    ).run();
    expect(() => {
      db.prepare(
        `INSERT INTO imagenes (id, source_id, page, bbox_x, bbox_y, bbox_w, bbox_h, mime, hash, created_at)
         VALUES ('img-b', 'src-b', 1, 0, 0, 50, 50, 'image/png', 'compartido', '2026-05-12T00:00:00Z')`,
      ).run();
    }).not.toThrow();
    db.close();
  });

  it('CHECK rechaza bbox con dimensiones negativas (w<=0 o h<=0)', () => {
    const db = abrirBaseFria();
    aplicarBase010(db);
    aplicar010(db);
    db.exec(
      "INSERT INTO sources (id, ruta, tipo, fingerprint, fecha_ingesta, status) VALUES ('src-x', '/x', 'pdf-digital', 'fp-x', '2026-05-12T00:00:00Z', 'indexed')",
    );
    expect(() => {
      db.prepare(
        `INSERT INTO imagenes (id, source_id, page, bbox_x, bbox_y, bbox_w, bbox_h, mime, hash, created_at)
         VALUES ('img-bad', 'src-x', 1, 0, 0, -10, 50, 'image/png', 'h', '2026-05-12T00:00:00Z')`,
      ).run();
    }).toThrow(/CHECK constraint failed/);
    expect(() => {
      db.prepare(
        `INSERT INTO imagenes (id, source_id, page, bbox_x, bbox_y, bbox_w, bbox_h, mime, hash, created_at)
         VALUES ('img-bad2', 'src-x', 1, 0, 0, 50, 0, 'image/png', 'h2', '2026-05-12T00:00:00Z')`,
      ).run();
    }).toThrow(/CHECK constraint failed/);
    db.close();
  });

  it('CHECK rechaza page <= 0', () => {
    const db = abrirBaseFria();
    aplicarBase010(db);
    aplicar010(db);
    db.exec(
      "INSERT INTO sources (id, ruta, tipo, fingerprint, fecha_ingesta, status) VALUES ('src-x', '/x', 'pdf-digital', 'fp-x', '2026-05-12T00:00:00Z', 'indexed')",
    );
    expect(() => {
      db.prepare(
        `INSERT INTO imagenes (id, source_id, page, bbox_x, bbox_y, bbox_w, bbox_h, mime, hash, created_at)
         VALUES ('img-bad', 'src-x', 0, 0, 0, 50, 50, 'image/png', 'h', '2026-05-12T00:00:00Z')`,
      ).run();
    }).toThrow(/CHECK constraint failed/);
    db.close();
  });

  it('admite descripcion_chunk_id NULL y embedding_vec NULL (degradación ordenada)', () => {
    const db = abrirBaseFria();
    aplicarBase010(db);
    aplicar010(db);
    db.exec(
      "INSERT INTO sources (id, ruta, tipo, fingerprint, fecha_ingesta, status) VALUES ('src-x', '/x', 'pdf-digital', 'fp-x', '2026-05-12T00:00:00Z', 'indexed')",
    );
    expect(() => {
      db.prepare(
        `INSERT INTO imagenes (id, source_id, page, bbox_x, bbox_y, bbox_w, bbox_h, mime, hash, error, created_at)
         VALUES ('img-degr', 'src-x', 1, 0, 0, 50, 50, 'image/png', 'h', 'KB_LLM_VISION_TIMEOUT', '2026-05-12T00:00:00Z')`,
      ).run();
    }).not.toThrow();
    db.close();
  });

  it('aplicar 010 dos veces sin rollback es idempotente (CREATE IF NOT EXISTS)', () => {
    const db = abrirBaseFria();
    aplicarBase010(db);
    aplicar010(db);
    // Una segunda aplicación de los CREATE no debe fallar; la versión
    // ya está en '010' así que el UPDATE es no-op funcional.
    expect(() => aplicar010(db)).not.toThrow();
    expect(leerVersion(db)).toBe('010');
    db.close();
  });
});

describe('migracion 010 - rollback', () => {
  it('elimina la tabla imagenes y restaura schema_version a "009"', () => {
    const db = abrirBaseFria();
    aplicarBase010(db);
    aplicar010(db);
    expect(leerVersion(db)).toBe('010');
    expect(tablaExiste(db, 'imagenes')).toBe(true);
    aplicarRollback010(db);
    expect(leerVersion(db)).toBe('009');
    expect(tablaExiste(db, 'imagenes')).toBe(false);
    db.close();
  });

  it('permite reaplicar 010 tras rollback (idempotencia cíclica)', () => {
    const db = abrirBaseFria();
    aplicarBase010(db);
    aplicar010(db);
    aplicarRollback010(db);
    aplicar010(db);
    expect(leerVersion(db)).toBe('010');
    expect(tablaExiste(db, 'imagenes')).toBe(true);
    db.close();
  });
});
