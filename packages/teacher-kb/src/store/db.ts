/**
 * @module @uni-686f6c61/teacher-kb/store/db
 *
 * Apertura del almacen SQLite con `better-sqlite3@12.9.0`, carga de la
 * extension `sqlite-vec@0.1.9` y aplicacion idempotente de la migracion 001.
 *
 * Contrato:
 *   - El metodo `conexion()` devuelve la conexion `better-sqlite3` cruda
 *     para los repositorios internos. Los consumidores externos consumen
 *     `sources.ts`, `chunks.ts`, etc. -- no la conexion directa.
 *   - `cerrar()` debe llamarse al terminar; ningun destructor automatico
 *     se ejecuta para evitar sorpresas.
 *
 * No se incluye cifrado en reposo en este slice (HU-48 diferida).
 *
 */

import BetterSqlite3 from 'better-sqlite3';
import * as sqliteVec from 'sqlite-vec';
import {
  sqlCrearChunksVec,
  sqlMigracion001,
  sqlMigracion002,
  sqlMigracion003,
  sqlMigracion004,
  sqlMigracion005,
  sqlMigracion009,
  sqlMigracion010,
} from './migrations.js';

/** Subconjunto tipado de la API de `better-sqlite3` que necesitamos. */
export type Conexion = BetterSqlite3.Database;

export interface OpcionesAbrirStore {
  /** Ruta al fichero SQLite o `:memory:` para tests. */
  readonly ruta: string;
  /** Dimension del vector de embeddings activa (depende del backend). */
  readonly dimEmbeddings: number;
}

export interface Store {
  /** Conexion cruda; uso interno por los repositorios. */
  conexion(): Conexion;
  /** Dim del vector indexado en `chunks_vec`. */
  dimEmbeddings(): number;
  /** Cierra la conexion. Llamadas posteriores fallan. */
  cerrar(): void;
}

function aplicarSqlBruto(db: Conexion, sql: string): void {
  // `db.exec` aqui es el helper de better-sqlite3 para ejecutar varias
  // sentencias SQL separadas por `;`. No tiene nada que ver con shell.
  db.exec(sql);
}

/**
 * Abre (o crea) un almacén SQLite, carga la extensión sqlite-vec, aplica
 * los pragmas de rendimiento recomendados (WAL, NORMAL, busy_timeout) y
 * ejecuta la migración 001 idempotente. Crea `chunks_vec` si no existe.
 *
 * Invocar dos veces sobre la misma ruta no rompe nada y preserva los
 * datos existentes.
 *
 * @param opciones.ruta - Ruta al fichero SQLite o `':memory:'` para tests.
 * @param opciones.dimEmbeddings - Dimensión del vector de embeddings activa.
 *   Debe coincidir con el backend del `EmbeddingsRouter` (p. ej. 384 para
 *   `paraphrase-multilingual-MiniLM-L12-v2`).
 * @returns Objeto `Store` con métodos `conexion()`, `dimEmbeddings()` y `cerrar()`.
 * @throws RangeError si `dimEmbeddings` no es un entero positivo.
 * @throws cualquier error de `better-sqlite3` si la ruta no es accesible.
 *
 * @example
 * const store = abrirStore({ ruta: ':memory:', dimEmbeddings: 384 });
 * // ... usar store ...
 * store.cerrar();
 */
export function abrirStore(opciones: OpcionesAbrirStore): Store {
  if (!Number.isInteger(opciones.dimEmbeddings) || opciones.dimEmbeddings <= 0) {
    throw new RangeError(
      `dimEmbeddings debe ser entero positivo, recibido: ${String(opciones.dimEmbeddings)}`,
    );
  }

  const db = new BetterSqlite3(opciones.ruta);

  // Pragmas obligatorios. WAL solo funciona en BD fisicas; en :memory:
  // sqlite responde con 'memory' al PRAGMA y eso es aceptable.
  db.pragma('foreign_keys = ON');
  db.pragma('journal_mode = WAL');
  db.pragma('synchronous = NORMAL');
  db.pragma('busy_timeout = 5000');

  // Cargar la extension sqlite-vec.
  sqliteVec.load(db);

  // Aplicar migracion 001 (idempotente: usa IF NOT EXISTS).
  db.transaction(() => {
    aplicarSqlBruto(db, sqlMigracion001(opciones.dimEmbeddings));
  })();

  // chunks_vec necesita un check explicito (sqlite-vec no soporta IF NOT EXISTS).
  const existeVec = db
    .prepare("SELECT 1 AS x FROM sqlite_master WHERE type = 'table' AND name = 'chunks_vec'")
    .get() as { x: number } | undefined;
  if (existeVec === undefined) {
    aplicarSqlBruto(db, sqlCrearChunksVec(opciones.dimEmbeddings));
  }

  // Aplicar migracion 002 (HU-39/HU-40) si la version actual es < '002'.
  // ALTER TABLE ADD COLUMN no es idempotente, por eso comprobamos meta.schema_version.
  const leerVersion = (): string => {
    const fila = db.prepare("SELECT value FROM meta WHERE key = 'schema_version'").get() as
      | { value: string }
      | undefined;
    return fila?.value ?? '001';
  };
  if (leerVersion() < '002') {
    db.transaction(() => {
      aplicarSqlBruto(db, sqlMigracion002());
    })();
  }

  // Aplicar migracion 003 (HU-38/HU-44) si la version actual es < '003'.
  // Misma estrategia que la 002: idempotencia por meta.schema_version porque
  // ALTER TABLE ADD COLUMN no admite IF NOT EXISTS.
  if (leerVersion() < '003') {
    db.transaction(() => {
      aplicarSqlBruto(db, sqlMigracion003());
    })();
  }

  // Aplicar migracion 004 (TM2-23 defensa en profundidad) si la version
  // actual es < '004'. La 004 recrea manifest_artifacts con CHECK SQL;
  // como la recreación no es idempotente (DROP/CREATE de la tabla), la
  // idempotencia se garantiza también por meta.schema_version.
  if (leerVersion() < '004') {
    db.transaction(() => {
      aplicarSqlBruto(db, sqlMigracion004());
    })();
  }

  // Aplicar migración 005 (HU-48 cifrado en reposo). Recrea la tabla
  // chunks con content nullable y añade columnas content_cipher/iv/
  // auth_tag/encryption_version. Idempotencia por meta.schema_version
  // porque la recreación de tabla no es de por sí idempotente.
  //
  // CRÍTICO: la 005 hace ALTER TABLE chunks RENAME TO chunks_v004. Por
  // defecto, SQLite actualiza las referencias FK de las tablas que
  // apuntan a `chunks` para que apunten al nuevo nombre, dejando
  // `topic_chunks`, `manifests`, etc. con FK rotas a `chunks_v004`
  // después del DROP TABLE chunks_v004. Para que SQLite NO reescriba
  // las FK durante el RENAME, activamos `PRAGMA legacy_alter_table=ON`
  // sólo durante la 005. Lo desactivamos al terminar.
  //
  // Foreign keys también se desactivan temporalmente: durante la
  // transacción de la migración hay un periodo donde la tabla destino
  // no existe (entre RENAME y CREATE) y los CHECKS de FK fallarían.
  if (leerVersion() < '005') {
    const fkPrev = db.pragma('foreign_keys', { simple: true });
    db.pragma('foreign_keys = OFF');
    db.pragma('legacy_alter_table = ON');
    try {
      db.transaction(() => {
        aplicarSqlBruto(db, sqlMigracion005());
      })();
    } finally {
      db.pragma('legacy_alter_table = OFF');
      if (fkPrev === 1) {
        db.pragma('foreign_keys = ON');
      }
    }
  }

  // Aplicar migración 009 (HU-49, cierre de deuda HU-48) si la version
  // actual es < '009'. Aditiva sobre la 005: añade chunks.asignatura_id +
  // índice. Idempotencia por meta.schema_version porque ALTER TABLE ADD
  // COLUMN no admite IF NOT EXISTS.
  if (leerVersion() < '009') {
    db.transaction(() => {
      aplicarSqlBruto(db, sqlMigracion009());
    })();
  }

  // Aplicar migración 010 (fase 10 bloque A7, tabla imagenes para
  // pipeline multimodal). Aditiva sobre la 009: CREATE TABLE
  // imagenes con FKs a sources y chunks, índices y UNIQUE (source_id,
  // hash). Idempotente intrínsecamente (CREATE IF NOT EXISTS), pero
  // mantenemos la guarda por consistencia con las anteriores.
  if (leerVersion() < '010') {
    db.transaction(() => {
      aplicarSqlBruto(db, sqlMigracion010());
    })();
  }

  let cerrado = false;
  return {
    conexion(): Conexion {
      if (cerrado) {
        throw new Error('Store cerrado');
      }
      return db;
    },
    dimEmbeddings(): number {
      return opciones.dimEmbeddings;
    },
    cerrar(): void {
      if (cerrado) {
        return;
      }
      cerrado = true;
      db.close();
    },
  };
}
