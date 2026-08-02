/**
 * Tests de inicialización del almacén SQLite con sqlite-vec.
 *
 * HU-37 (almacenamiento): el `store` se abre con la migración 001
 * aplicada, sqlite-vec cargado y `chunks_vec` creada con la dimensión
 * correcta del backend de embeddings activo.
 */

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { abrirStore, type Store } from './db.js';

describe('abrirStore', () => {
  let directorio = '';
  let store: Store | undefined;

  beforeEach(() => {
    directorio = mkdtempSync(join(tmpdir(), 'teacher-kb-test-'));
  });

  afterEach(() => {
    if (store !== undefined) {
      store.cerrar();
      store = undefined;
    }
    rmSync(directorio, { recursive: true, force: true });
  });

  it('crea el fichero SQLite y aplica la migración 001', () => {
    const ruta = join(directorio, 'kb.sqlite');
    store = abrirStore({ ruta, dimEmbeddings: 384 });
    const tablas = store
      .conexion()
      .prepare("SELECT name FROM sqlite_master WHERE type IN ('table','virtual') ORDER BY name")
      .all() as ReadonlyArray<{ name: string }>;
    const nombres = tablas.map((t) => t.name);
    expect(nombres).toContain('meta');
    expect(nombres).toContain('sources');
    expect(nombres).toContain('chunks');
    expect(nombres).toContain('chunks_vec');
    expect(nombres).toContain('chunks_fts');
    expect(nombres).toContain('topics');
    expect(nombres).toContain('manifests');
    expect(nombres).toContain('verifications');
    expect(nombres).toContain('taxonomies');
  });

  it('registra schema_version 010 en la tabla meta (tras aplicar 001..005 + 009 + 010)', () => {
    const ruta = join(directorio, 'kb.sqlite');
    store = abrirStore({ ruta, dimEmbeddings: 384 });
    const fila = store
      .conexion()
      .prepare("SELECT value FROM meta WHERE key = 'schema_version'")
      .get() as { value: string } | undefined;
    expect(fila?.value).toBe('010');
  });

  it('carga sqlite-vec y crea chunks_vec con la dim solicitada', () => {
    const ruta = join(directorio, 'kb.sqlite');
    store = abrirStore({ ruta, dimEmbeddings: 384 });
    const version = store.conexion().prepare('SELECT vec_version() AS v').get() as {
      v: string;
    };
    expect(version.v.startsWith('v0.')).toBe(true);

    // Insertar y recuperar un vector demuestra que la tabla virtual usa
    // exactamente la dim configurada.
    const vector = new Float32Array(384).fill(0.1);
    store
      .conexion()
      .prepare('INSERT INTO chunks_vec(chunk_id, embedding) VALUES (?, ?)')
      .run('c1', Buffer.from(vector.buffer));
    const fila = store
      .conexion()
      .prepare('SELECT chunk_id FROM chunks_vec WHERE chunk_id = ?')
      .get('c1') as { chunk_id: string } | undefined;
    expect(fila?.chunk_id).toBe('c1');
  });

  it('es idempotente: abrir dos veces no rompe ni duplica datos', () => {
    const ruta = join(directorio, 'kb.sqlite');
    const s1 = abrirStore({ ruta, dimEmbeddings: 384 });
    s1.cerrar();
    store = abrirStore({ ruta, dimEmbeddings: 384 });
    const fila = store
      .conexion()
      .prepare("SELECT COUNT(*) AS n FROM meta WHERE key = 'schema_version'")
      .get() as { n: number };
    expect(fila.n).toBe(1);
  });

  it('activa pragmas críticos foreign_keys y journal_mode WAL', () => {
    const ruta = join(directorio, 'kb.sqlite');
    store = abrirStore({ ruta, dimEmbeddings: 384 });
    const fk = store.conexion().prepare('PRAGMA foreign_keys').get() as { foreign_keys: number };
    const journal = store.conexion().prepare('PRAGMA journal_mode').get() as {
      journal_mode: string;
    };
    expect(fk.foreign_keys).toBe(1);
    expect(journal.journal_mode).toBe('wal');
  });

  it('permite usar :memory: para tests en memoria sin tocar disco', () => {
    store = abrirStore({ ruta: ':memory:', dimEmbeddings: 256 });
    const fila = store
      .conexion()
      .prepare("SELECT value FROM meta WHERE key = 'schema_version'")
      .get() as { value: string } | undefined;
    expect(fila?.value).toBe('010');
  });

  it('rechaza dimEmbeddings <= 0', () => {
    expect(() => abrirStore({ ruta: ':memory:', dimEmbeddings: 0 })).toThrow();
    expect(() => abrirStore({ ruta: ':memory:', dimEmbeddings: -1 })).toThrow();
  });
});
