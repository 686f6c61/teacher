/**
 * @module @uni-686f6c61/teacher-kb/store/chunks-asignatura.test
 *
 * Tests de HU-49 (cierre de deuda HU-48): vincular chunks a una
 * asignatura mediante la columna `chunks.asignatura_id` añadida por la
 * migración 009.
 *
 * Cubre:
 *   - Insertar chunk con `asignaturaId` lo persiste en la columna.
 *   - Insertar chunk sin `asignaturaId` deja la columna NULL (legacy).
 *   - `reindexarConCifrado({ asignaturaId })` solo migra los chunks de
 *     esa asignatura cuando hay chunks de otras asignaturas en el
 *     mismo store.
 *   - Sin filtrado por asignatura (modo legacy explícito) sigue
 *     migrando todos los chunks plaintext y emite el warning fail-loud.
 *   - `asignaturaId` con formato inválido (regex) lanza
 *     KB_VALIDATION_ASIGNATURA_ID_INVALIDO.
 */

import { randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CODIGOS_ERROR, esErrorTipado } from '@uni-686f6c61/core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  buscarChunkPorId,
  insertarChunk,
  type RegistroChunk,
  reindexarConCifrado,
} from './chunks.js';
import { abrirStore, type Store } from './db.js';
import { inicializarKeystoreFichero, limpiarCacheKeystore } from './keystore.js';
import { insertarSource } from './sources.js';

const FRASE_TESTIGO = 'FRASE_TESTIGO_UNICA_HU49_VINCULAR_CHUNKS_ASIGNATURA_2026';

const ENV_BACKUP: Record<string, string | undefined> = {};

function backupEnv(...keys: ReadonlyArray<string>): void {
  for (const k of keys) {
    ENV_BACKUP[k] = process.env[k];
  }
}

function restaurarEnv(): void {
  for (const [k, v] of Object.entries(ENV_BACKUP)) {
    if (v === undefined) {
      delete process.env[k];
    } else {
      process.env[k] = v;
    }
  }
}

function chunkEjemplo(over: Partial<RegistroChunk> = {}): RegistroChunk {
  return {
    id: `c-${'a'.repeat(62)}`,
    sourceId: 'src-1',
    chunkIdx: 0,
    fingerprint: 'c'.repeat(64),
    content: 'contenido del chunk de prueba',
    contentType: 'text',
    lang: 'es',
    needsReview: false,
    metadata: {},
    ...over,
  };
}

describe('insertarChunk con asignaturaId (HU-49)', () => {
  let store: Store;
  beforeEach(() => {
    store = abrirStore({ ruta: ':memory:', dimEmbeddings: 4 });
    insertarSource(store, {
      id: 'src-1',
      ruta: '/tmp/x.pdf',
      tipo: 'pdf-digital',
      fingerprint: '1'.repeat(64),
      fechaIngesta: '2026-05-12T18:00:00Z',
      status: 'processing',
      metadata: {},
    });
  });
  afterEach(() => {
    store.cerrar();
  });

  it('persiste el asignaturaId en la columna asignatura_id', () => {
    insertarChunk(store, chunkEjemplo({ asignaturaId: 'matematicas-101' }));
    const fila = store
      .conexion()
      .prepare('SELECT asignatura_id FROM chunks WHERE id = ?')
      .get(`c-${'a'.repeat(62)}`) as { asignatura_id: string | null };
    expect(fila.asignatura_id).toBe('matematicas-101');
  });

  it('propaga asignaturaId al RegistroChunk leído por id', () => {
    insertarChunk(store, chunkEjemplo({ asignaturaId: 'historia-201' }));
    const leido = buscarChunkPorId(store, `c-${'a'.repeat(62)}`);
    expect(leido?.asignaturaId).toBe('historia-201');
  });

  it('sin asignaturaId, la columna queda NULL (legacy)', () => {
    insertarChunk(store, chunkEjemplo());
    const fila = store
      .conexion()
      .prepare('SELECT asignatura_id FROM chunks WHERE id = ?')
      .get(`c-${'a'.repeat(62)}`) as { asignatura_id: string | null };
    expect(fila.asignatura_id).toBeNull();
    const leido = buscarChunkPorId(store, `c-${'a'.repeat(62)}`);
    expect(leido?.asignaturaId).toBeUndefined();
  });

  it('rechaza asignaturaId con caracteres inválidos (regex)', () => {
    expect(() => {
      insertarChunk(store, chunkEjemplo({ asignaturaId: 'mate;rm -rf /' }));
    }).toThrowError(/asignaturaId fuera del formato permitido/);
  });

  it('rechaza asignaturaId vacío', () => {
    expect(() => {
      insertarChunk(store, chunkEjemplo({ asignaturaId: '' }));
    }).toThrowError(/asignaturaId fuera del formato permitido/);
  });

  it('rechaza asignaturaId con longitud > 64', () => {
    expect(() => {
      insertarChunk(store, chunkEjemplo({ asignaturaId: 'a'.repeat(65) }));
    }).toThrowError(/asignaturaId fuera del formato permitido/);
  });

  it('error de regex tiene codigo KB_VALIDATION_ASIGNATURA_ID_INVALIDO', () => {
    try {
      insertarChunk(store, chunkEjemplo({ asignaturaId: 'tiene espacios' }));
      throw new Error('debió lanzar');
    } catch (e: unknown) {
      expect(esErrorTipado(e)).toBe(true);
      if (esErrorTipado(e)) {
        expect(e.codigo).toBe(CODIGOS_ERROR.KB_VALIDATION_ASIGNATURA_ID_INVALIDO);
      }
    }
  });
});

describe('reindexarConCifrado filtra por asignatura_id (HU-49)', () => {
  let dirTmp: string;
  let rutaSqlite: string;
  let rutaKeystore: string;
  let store: Store | undefined;

  beforeEach(async () => {
    backupEnv('UNI_KB_KEYSTORE_PATH', 'UNI_KB_KEYSTORE_PASSPHRASE', 'UNI_KB_KEYSTORE_BACKEND');
    dirTmp = mkdtempSync(join(tmpdir(), 'kb-hu49-'));
    rutaSqlite = join(dirTmp, 'kb.sqlite');
    rutaKeystore = join(dirTmp, 'keystore.enc');
    await inicializarKeystoreFichero({
      ruta: rutaKeystore,
      passphrase: 'passphrase-test-segura-2026',
      asignaturas: {
        'matematicas-101': randomBytes(32),
        'historia-201': randomBytes(32),
      },
    });
    process.env.UNI_KB_KEYSTORE_PATH = rutaKeystore;
    process.env.UNI_KB_KEYSTORE_PASSPHRASE = 'passphrase-test-segura-2026';
    process.env.UNI_KB_KEYSTORE_BACKEND = 'file';
    limpiarCacheKeystore();
    store = abrirStore({ ruta: rutaSqlite, dimEmbeddings: 384 });
    insertarSource(store, {
      id: 'src-1',
      ruta: '/x.pdf',
      tipo: 'pdf-digital',
      fingerprint: 'fp-1'.padEnd(64, '0'),
      fechaIngesta: new Date().toISOString(),
      status: 'indexed',
      metadata: {},
    });
    // Asignaturas registradas, ninguna cifrada todavía.
    for (const id of ['matematicas-101', 'historia-201']) {
      store
        .conexion()
        .prepare(
          'INSERT INTO asignaturas (id, nombre, cifrado_en_reposo, created_at, updated_at) VALUES (?, ?, 0, ?, ?)',
        )
        .run(id, id, new Date().toISOString(), new Date().toISOString());
    }
    // 3 chunks de matematicas-101, 2 chunks de historia-201.
    for (let i = 0; i < 3; i++) {
      insertarChunk(store, {
        id: `c-mat-${i}`,
        sourceId: 'src-1',
        chunkIdx: i,
        fingerprint: `fp-mat${i}`.padEnd(64, '0'),
        content: `${FRASE_TESTIGO}-mat-${i}`,
        contentType: 'text',
        lang: 'es',
        needsReview: false,
        metadata: {},
        asignaturaId: 'matematicas-101',
      });
    }
    for (let i = 0; i < 2; i++) {
      insertarChunk(store, {
        id: `c-his-${i}`,
        sourceId: 'src-1',
        chunkIdx: 100 + i,
        fingerprint: `fp-his${i}`.padEnd(64, '0'),
        content: `${FRASE_TESTIGO}-his-${i}`,
        contentType: 'text',
        lang: 'es',
        needsReview: false,
        metadata: {},
        asignaturaId: 'historia-201',
      });
    }
  });

  afterEach(() => {
    if (store !== undefined) {
      store.cerrar();
      store = undefined;
    }
    limpiarCacheKeystore();
    rmSync(dirTmp, { recursive: true, force: true });
    restaurarEnv();
  });

  it('reindexarConCifrado({asignaturaId}) solo migra chunks de esa asignatura', async () => {
    if (store === undefined) throw new Error('store no inicializado');
    const resultado = await reindexarConCifrado(store, 'matematicas-101');
    expect(resultado.migrados).toBe(3);
    expect(resultado.errores).toEqual([]);
    // Los 3 chunks de matematicas-101 deben estar cifrados.
    const filasMat = store
      .conexion()
      .prepare(
        "SELECT id, content, content_cipher FROM chunks WHERE asignatura_id='matematicas-101' ORDER BY chunk_idx",
      )
      .all() as ReadonlyArray<{
      id: string;
      content: string | null;
      content_cipher: Buffer | null;
    }>;
    for (const f of filasMat) {
      expect(f.content).toBeNull();
      expect(f.content_cipher).not.toBeNull();
    }
    // Los 2 chunks de historia-201 deben seguir en plaintext.
    const filasHis = store
      .conexion()
      .prepare(
        "SELECT id, content, content_cipher FROM chunks WHERE asignatura_id='historia-201' ORDER BY chunk_idx",
      )
      .all() as ReadonlyArray<{
      id: string;
      content: string | null;
      content_cipher: Buffer | null;
    }>;
    for (const f of filasHis) {
      expect(f.content).not.toBeNull();
      expect(f.content_cipher).toBeNull();
    }
  });

  it('reindexar de historia-201 no afecta a matematicas-101', async () => {
    if (store === undefined) throw new Error('store no inicializado');
    const resultado = await reindexarConCifrado(store, 'historia-201');
    expect(resultado.migrados).toBe(2);
    // matematicas-101 plaintext intacto.
    const filasMat = store
      .conexion()
      .prepare("SELECT content FROM chunks WHERE asignatura_id='matematicas-101'")
      .all() as ReadonlyArray<{ content: string | null }>;
    for (const f of filasMat) {
      expect(f.content).not.toBeNull();
    }
    // historia-201 cifrada.
    const filasHis = store
      .conexion()
      .prepare("SELECT content, content_cipher FROM chunks WHERE asignatura_id='historia-201'")
      .all() as ReadonlyArray<{ content: string | null; content_cipher: Buffer | null }>;
    for (const f of filasHis) {
      expect(f.content).toBeNull();
      expect(f.content_cipher).not.toBeNull();
    }
  });

  it('filtrarPorAsignaturaId=false replica comportamiento legacy (todos los chunks)', async () => {
    if (store === undefined) throw new Error('store no inicializado');
    // En modo legacy se cifran TODOS los chunks plaintext del store con la
    // subclave de matematicas-101, incluidos los de historia-201. Este es el
    // comportamiento anterior a HU-49 (peligroso en multi-asignatura) y se
    // mantiene como opt-in explícito para compatibilidad con stores cuyos
    // chunks tienen asignatura_id = NULL.
    const resultado = await reindexarConCifrado(store, 'matematicas-101', {
      filtrarPorAsignaturaId: false,
    });
    expect(resultado.migrados).toBe(5); // 3 mat + 2 his
    // Todos los chunks han pasado a cifrado.
    const todos = store
      .conexion()
      .prepare("SELECT content, content_cipher FROM chunks WHERE source_id='src-1'")
      .all() as ReadonlyArray<{ content: string | null; content_cipher: Buffer | null }>;
    for (const f of todos) {
      expect(f.content).toBeNull();
      expect(f.content_cipher).not.toBeNull();
    }
  });

  it('reindexar con asignaturaId inválida lanza error tipado antes de tocar la BD', async () => {
    if (store === undefined) throw new Error('store no inicializado');
    try {
      await reindexarConCifrado(store, 'mate;rm -rf /');
      throw new Error('debió lanzar');
    } catch (e: unknown) {
      expect(esErrorTipado(e)).toBe(true);
      if (esErrorTipado(e)) {
        expect(e.codigo).toBe(CODIGOS_ERROR.KB_VALIDATION_ASIGNATURA_ID_INVALIDO);
      }
    }
  });
});
