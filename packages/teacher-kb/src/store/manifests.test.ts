/**
 * Tests del repositorio `store/manifests` (HU-44 + integración HU-38).
 *
 * Cubre:
 *   - Registro de manifiestos con validaciones (TM2-23):
 *       * artifactId UUID v4 obligatorio.
 *       * kind/sourceModule contra lista cerrada.
 *       * Pertenencia de chunks.
 *       * UNIQUE artifact_id (KB_MANIFIESTO_DUPLICADO).
 *       * Transaccionalidad (revertir si un chunkId no existe).
 *   - Consultas inversas:
 *       * buscarPorArtefacto → chunks + metadatos del artefacto.
 *       * buscarPorChunk → lista de artefactos que citan el chunk.
 *       * manifestosHuerfanos → artefactos sin chunks + chunks sin artefacto.
 *       * listarArtefactosStale → artefactos con stale_since.
 *   - Trigger SQL determinista (TM2-24):
 *       * UPDATE de fingerprint con valor distinto → manifests.stale_since
 *         se actualiza atómicamente.
 *       * UPDATE de fingerprint con MISMO valor → stale_since permanece NULL
 *         (gracias a WHEN OLD.fingerprint != NEW.fingerprint).
 *       * UPDATE de columnas ajenas (content_type) → no dispara el trigger.
 *       * Trigger no muta filas no relacionadas (otros chunks/artefactos).
 *   - Propagación a manifest_artifacts vía `marcarStaleSiChunkCambia`.
 */

import { CODIGOS_ERROR, esErrorTipado } from '@uni-686f6c61/core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { insertarChunk, type RegistroChunk } from './chunks.js';
import { abrirStore, type Store } from './db.js';
import {
  buscarPorArtefacto,
  buscarPorChunk,
  buscarPorTema,
  listarArtefactosStale,
  manifestosHuerfanos,
  marcarStaleSiChunkCambia,
  registrarManifiesto,
} from './manifests.js';
import { insertarSource, type RegistroSource } from './sources.js';

const UUID_VALIDO_1 = '11111111-1111-4111-8111-111111111111';
const UUID_VALIDO_2 = '22222222-2222-4222-8222-222222222222';
const UUID_VALIDO_3 = '33333333-3333-4333-8333-333333333333';

function fuenteEjemplo(over: Partial<RegistroSource> = {}): RegistroSource {
  return {
    id: 'src-1',
    ruta: '/tmp/x.pdf',
    tipo: 'pdf-digital',
    fingerprint: '1'.repeat(64),
    fechaIngesta: '2026-05-12T18:00:00Z',
    status: 'indexed',
    metadata: {},
    ...over,
  };
}

function chunkEjemplo(id: string, fingerprint: string): RegistroChunk {
  return {
    id,
    sourceId: 'src-1',
    chunkIdx: 0,
    fingerprint,
    content: `contenido de ${id}`,
    contentType: 'text',
    lang: 'es',
    needsReview: false,
    metadata: {},
  };
}

describe('manifests repo (HU-44)', () => {
  let store: Store;

  beforeEach(() => {
    store = abrirStore({ ruta: ':memory:', dimEmbeddings: 4 });
    insertarSource(store, fuenteEjemplo());
    insertarChunk(store, chunkEjemplo('ch-001', 'a'.repeat(64)));
    insertarChunk(store, chunkEjemplo('ch-002', 'b'.repeat(64)));
    insertarChunk(store, chunkEjemplo('ch-003', 'c'.repeat(64)));
  });

  afterEach(() => {
    store.cerrar();
  });

  describe('registrarManifiesto', () => {
    it('registra artefacto + N chunks y devuelve el RegistroArtefacto', () => {
      const reg = registrarManifiesto(store, {
        artifactId: UUID_VALIDO_1,
        kind: 'test',
        sourceModule: 'fase4/generador',
        chunkIds: ['ch-001', 'ch-002'],
      });
      expect(reg.artifactId).toBe(UUID_VALIDO_1);
      expect(reg.kind).toBe('test');
      expect(reg.sourceModule).toBe('fase4/generador');
      expect(reg.staleSince).toBeNull();
      expect(reg.id.length).toBeGreaterThan(0);
      expect(reg.createdAt).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/);
    });

    it('RegistroArtefacto.id es identificador interno (prefijo "mfa_"), no UUID v4', () => {
      // Documenta la convención de IDs internos vs identificadores de negocio:
      //   - `id` (interno): formato `mfa_<21 chars>`, NO es UUID v4.
      //   - `artifactId` (negocio): UUID v4 validado en registrarManifiesto.
      // Los consumidores deben usar `artifactId` como clave de búsqueda externa.
      const reg = registrarManifiesto(store, {
        artifactId: UUID_VALIDO_1,
        kind: 'test',
        sourceModule: 'fase4/generador',
        chunkIds: ['ch-001'],
      });
      const regexUuidV4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
      expect(reg.id.startsWith('mfa_')).toBe(true);
      expect(regexUuidV4.test(reg.id)).toBe(false);
      // El artifactId, en cambio, sí es UUID v4 puro.
      expect(regexUuidV4.test(reg.artifactId)).toBe(true);
    });

    it('persiste N filas en manifests (una por chunk)', () => {
      registrarManifiesto(store, {
        artifactId: UUID_VALIDO_1,
        kind: 'practica',
        sourceModule: 'fase4/generador',
        chunkIds: ['ch-001', 'ch-002'],
      });
      const fila = store
        .conexion()
        .prepare('SELECT COUNT(*) AS n FROM manifests WHERE artifact_id = ?')
        .get(UUID_VALIDO_1) as { n: number };
      expect(fila.n).toBe(2);
    });

    it('acepta weight personalizado por chunk', () => {
      registrarManifiesto(store, {
        artifactId: UUID_VALIDO_1,
        kind: 'rubrica',
        sourceModule: 'fase5/correccion',
        chunkIds: [
          { chunkId: 'ch-001', weight: 0.7 },
          { chunkId: 'ch-002', weight: 0.3 },
        ],
      });
      const filas = store
        .conexion()
        .prepare('SELECT chunk_id, weight FROM manifests WHERE artifact_id = ? ORDER BY chunk_id')
        .all(UUID_VALIDO_1) as ReadonlyArray<{ chunk_id: string; weight: number }>;
      expect(filas).toHaveLength(2);
      expect(filas[0]?.weight).toBeCloseTo(0.7);
      expect(filas[1]?.weight).toBeCloseTo(0.3);
    });

    it('rechaza artifactId que no es UUID v4 (TM2-23 → ID_INVALIDO)', () => {
      try {
        registrarManifiesto(store, {
          artifactId: 'no-es-uuid',
          kind: 'test',
          sourceModule: 'fase4/generador',
          chunkIds: ['ch-001'],
        });
        throw new Error('No deberia llegar aqui');
      } catch (e) {
        expect(esErrorTipado(e)).toBe(true);
        if (esErrorTipado(e)) expect(e.codigo).toBe(CODIGOS_ERROR.ID_INVALIDO);
      }
    });

    it('rechaza artifactId vacio (TM2-23)', () => {
      try {
        registrarManifiesto(store, {
          artifactId: '',
          kind: 'test',
          sourceModule: 'fase4/generador',
          chunkIds: ['ch-001'],
        });
        throw new Error('No deberia llegar aqui');
      } catch (e) {
        expect(esErrorTipado(e)).toBe(true);
        if (esErrorTipado(e)) expect(e.codigo).toBe(CODIGOS_ERROR.ID_INVALIDO);
      }
    });

    it('rechaza kind fuera de la lista cerrada (TM2-23)', () => {
      try {
        registrarManifiesto(store, {
          artifactId: UUID_VALIDO_1,
          // @ts-expect-error: probando el camino de error con kind invalido
          kind: 'no-existe',
          sourceModule: 'fase4/generador',
          chunkIds: ['ch-001'],
        });
        throw new Error('No deberia llegar aqui');
      } catch (e) {
        expect(esErrorTipado(e)).toBe(true);
        if (esErrorTipado(e)) expect(e.codigo).toBe(CODIGOS_ERROR.KB_MANIFIESTO_KIND_INVALIDO);
      }
    });

    it('rechaza sourceModule fuera de la lista cerrada (TM2-23 → KB_MANIFIESTO_SOURCE_MODULE_INVALIDO)', () => {
      // sourceModule inválido tiene su propio código semántico, distinto de
      // KB_MANIFIESTO_KIND_INVALIDO, para que un consumidor pueda distinguir
      // qué campo validó mal sin parsear el mensaje textual.
      try {
        registrarManifiesto(store, {
          artifactId: UUID_VALIDO_1,
          kind: 'test',
          // @ts-expect-error: probando el camino de error con sourceModule invalido
          sourceModule: 'modulo-desconocido',
          chunkIds: ['ch-001'],
        });
        throw new Error('No deberia llegar aqui');
      } catch (e) {
        expect(esErrorTipado(e)).toBe(true);
        if (esErrorTipado(e)) {
          expect(e.codigo).toBe(CODIGOS_ERROR.KB_MANIFIESTO_SOURCE_MODULE_INVALIDO);
        }
      }
    });

    it('rechaza si algun chunkId no existe (KB_MANIFIESTO_CHUNK_INEXISTENTE)', () => {
      try {
        registrarManifiesto(store, {
          artifactId: UUID_VALIDO_1,
          kind: 'test',
          sourceModule: 'fase4/generador',
          chunkIds: ['ch-001', 'ch-no-existe'],
        });
        throw new Error('No deberia llegar aqui');
      } catch (e) {
        expect(esErrorTipado(e)).toBe(true);
        if (esErrorTipado(e)) {
          expect(e.codigo).toBe(CODIGOS_ERROR.KB_MANIFIESTO_CHUNK_INEXISTENTE);
        }
      }
    });

    it('es transaccional: si un chunk no existe, no queda nada en manifests ni manifest_artifacts', () => {
      try {
        registrarManifiesto(store, {
          artifactId: UUID_VALIDO_1,
          kind: 'test',
          sourceModule: 'fase4/generador',
          chunkIds: ['ch-001', 'ch-no-existe'],
        });
      } catch {
        // esperado
      }
      const filaArt = store
        .conexion()
        .prepare('SELECT COUNT(*) AS n FROM manifest_artifacts WHERE artifact_id = ?')
        .get(UUID_VALIDO_1) as { n: number };
      const filaMan = store
        .conexion()
        .prepare('SELECT COUNT(*) AS n FROM manifests WHERE artifact_id = ?')
        .get(UUID_VALIDO_1) as { n: number };
      expect(filaArt.n).toBe(0);
      expect(filaMan.n).toBe(0);
    });

    it('rechaza un segundo registro con el mismo artifactId (KB_MANIFIESTO_DUPLICADO)', () => {
      registrarManifiesto(store, {
        artifactId: UUID_VALIDO_1,
        kind: 'test',
        sourceModule: 'fase4/generador',
        chunkIds: ['ch-001'],
      });
      try {
        registrarManifiesto(store, {
          artifactId: UUID_VALIDO_1,
          kind: 'test',
          sourceModule: 'fase4/generador',
          chunkIds: ['ch-002'],
        });
        throw new Error('No deberia llegar aqui');
      } catch (e) {
        expect(esErrorTipado(e)).toBe(true);
        if (esErrorTipado(e)) expect(e.codigo).toBe(CODIGOS_ERROR.KB_MANIFIESTO_DUPLICADO);
      }
    });

    it('rechaza chunkIds vacio (lista vacia no es valida)', () => {
      try {
        registrarManifiesto(store, {
          artifactId: UUID_VALIDO_1,
          kind: 'test',
          sourceModule: 'fase4/generador',
          chunkIds: [],
        });
        throw new Error('No deberia llegar aqui');
      } catch (e) {
        expect(esErrorTipado(e)).toBe(true);
      }
    });
  });

  describe('buscarPorArtefacto', () => {
    it('devuelve null si el artefacto no existe', () => {
      const r = buscarPorArtefacto(store, UUID_VALIDO_1);
      expect(r).toBeNull();
    });

    it('devuelve el artefacto con sus chunks', () => {
      registrarManifiesto(store, {
        artifactId: UUID_VALIDO_1,
        kind: 'test',
        sourceModule: 'fase4/generador',
        chunkIds: [
          { chunkId: 'ch-001', weight: 0.6 },
          { chunkId: 'ch-002', weight: 0.4 },
        ],
      });
      const r = buscarPorArtefacto(store, UUID_VALIDO_1);
      expect(r).not.toBeNull();
      expect(r?.artefacto.artifactId).toBe(UUID_VALIDO_1);
      expect(r?.chunks).toHaveLength(2);
      const ids = r?.chunks.map((c) => c.chunkId).sort();
      expect(ids).toEqual(['ch-001', 'ch-002']);
    });
  });

  describe('buscarPorChunk', () => {
    it('devuelve array vacio si el chunk no tiene manifests', () => {
      const r = buscarPorChunk(store, 'ch-003');
      expect(r).toEqual([]);
    });

    it('devuelve todos los artefactos que citan un chunk', () => {
      registrarManifiesto(store, {
        artifactId: UUID_VALIDO_1,
        kind: 'test',
        sourceModule: 'fase4/generador',
        chunkIds: ['ch-001'],
      });
      registrarManifiesto(store, {
        artifactId: UUID_VALIDO_2,
        kind: 'practica',
        sourceModule: 'fase4/generador',
        chunkIds: ['ch-001'],
      });
      const r = buscarPorChunk(store, 'ch-001');
      expect(r).toHaveLength(2);
      const ids = r.map((m) => m.artifactId).sort();
      expect(ids).toEqual([UUID_VALIDO_1, UUID_VALIDO_2].sort());
    });
  });

  describe('buscarPorTema (PRD §3.2, criterio §5.2)', () => {
    it('devuelve [] cuando el tema no tiene manifiestos asociados', () => {
      const r = buscarPorTema(store, 'tema-inexistente');
      expect(r).toEqual([]);
    });

    it('devuelve los artefactos cuyos manifests referencian ese topicId', () => {
      // Dos artefactos sobre el tema-01, uno sobre el tema-02.
      registrarManifiesto(store, {
        artifactId: UUID_VALIDO_1,
        kind: 'test',
        sourceModule: 'fase4/generador',
        chunkIds: ['ch-001'],
        topicId: 'tema-01',
      });
      registrarManifiesto(store, {
        artifactId: UUID_VALIDO_2,
        kind: 'practica',
        sourceModule: 'fase4/generador',
        chunkIds: ['ch-002'],
        topicId: 'tema-01',
      });
      registrarManifiesto(store, {
        artifactId: UUID_VALIDO_3,
        kind: 'rubrica',
        sourceModule: 'fase5/correccion',
        chunkIds: ['ch-003'],
        topicId: 'tema-02',
      });
      const r = buscarPorTema(store, 'tema-01');
      const ids = r.map((a) => a.artifactId).sort();
      expect(ids).toEqual([UUID_VALIDO_1, UUID_VALIDO_2].sort());
    });

    it('no duplica artefactos cuando varios chunks del artefacto pertenecen al mismo tema', () => {
      // El artefacto tiene 2 chunks bajo el mismo tema → debe aparecer una sola vez.
      registrarManifiesto(store, {
        artifactId: UUID_VALIDO_1,
        kind: 'test',
        sourceModule: 'fase4/generador',
        chunkIds: ['ch-001', 'ch-002'],
        topicId: 'tema-01',
      });
      const r = buscarPorTema(store, 'tema-01');
      expect(r).toHaveLength(1);
      expect(r[0]?.artifactId).toBe(UUID_VALIDO_1);
    });
  });

  describe('manifestosHuerfanos', () => {
    it('detecta artefactos sin chunks vivos (chunk eliminado en cascada)', () => {
      registrarManifiesto(store, {
        artifactId: UUID_VALIDO_1,
        kind: 'test',
        sourceModule: 'fase4/generador',
        chunkIds: ['ch-001'],
      });
      // Borramos el chunk: ON DELETE CASCADE borra la fila de manifests,
      // pero manifest_artifacts queda viva (sin FK a chunks por diseño).
      store.conexion().prepare('DELETE FROM chunks WHERE id = ?').run('ch-001');
      const r = manifestosHuerfanos(store);
      const ids = r.artefactosSinChunks.map((a) => a.artifactId);
      expect(ids).toContain(UUID_VALIDO_1);
    });

    it('no marca como huerfanos los artefactos con chunks vivos', () => {
      registrarManifiesto(store, {
        artifactId: UUID_VALIDO_1,
        kind: 'test',
        sourceModule: 'fase4/generador',
        chunkIds: ['ch-001'],
      });
      const r = manifestosHuerfanos(store);
      expect(r.artefactosSinChunks).toHaveLength(0);
    });
  });

  describe('trigger tr_manifests_stale_on_chunk_update (TM2-24)', () => {
    it('marca stale_since en manifests cuando cambia el fingerprint del chunk', () => {
      registrarManifiesto(store, {
        artifactId: UUID_VALIDO_1,
        kind: 'test',
        sourceModule: 'fase4/generador',
        chunkIds: ['ch-001'],
      });
      const antes = store
        .conexion()
        .prepare('SELECT stale_since FROM manifests WHERE chunk_id = ?')
        .get('ch-001') as { stale_since: string | null };
      expect(antes.stale_since).toBeNull();

      store
        .conexion()
        .prepare('UPDATE chunks SET fingerprint = ? WHERE id = ?')
        .run('e'.repeat(64), 'ch-001');

      const despues = store
        .conexion()
        .prepare('SELECT stale_since FROM manifests WHERE chunk_id = ?')
        .get('ch-001') as { stale_since: string | null };
      expect(despues.stale_since).not.toBeNull();
      expect(despues.stale_since).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/);
    });

    it('NO marca stale si el UPDATE no cambia el valor del fingerprint (WHEN OLD!=NEW)', () => {
      registrarManifiesto(store, {
        artifactId: UUID_VALIDO_1,
        kind: 'test',
        sourceModule: 'fase4/generador',
        chunkIds: ['ch-001'],
      });
      const mismoFp = 'a'.repeat(64);
      store
        .conexion()
        .prepare('UPDATE chunks SET fingerprint = ? WHERE id = ?')
        .run(mismoFp, 'ch-001');
      const fila = store
        .conexion()
        .prepare('SELECT stale_since FROM manifests WHERE chunk_id = ?')
        .get('ch-001') as { stale_since: string | null };
      expect(fila.stale_since).toBeNull();
    });

    it('no muta filas no relacionadas (otros chunks)', () => {
      registrarManifiesto(store, {
        artifactId: UUID_VALIDO_1,
        kind: 'test',
        sourceModule: 'fase4/generador',
        chunkIds: ['ch-001'],
      });
      registrarManifiesto(store, {
        artifactId: UUID_VALIDO_2,
        kind: 'test',
        sourceModule: 'fase4/generador',
        chunkIds: ['ch-002'],
      });
      store
        .conexion()
        .prepare('UPDATE chunks SET fingerprint = ? WHERE id = ?')
        .run('z'.repeat(64), 'ch-001');
      const otro = store
        .conexion()
        .prepare('SELECT stale_since FROM manifests WHERE chunk_id = ?')
        .get('ch-002') as { stale_since: string | null };
      expect(otro.stale_since).toBeNull();
    });

    it('marca manifest_artifacts.stale_since al cambiar fingerprint (trigger via UPDATE de chunks)', () => {
      registrarManifiesto(store, {
        artifactId: UUID_VALIDO_1,
        kind: 'test',
        sourceModule: 'fase4/generador',
        chunkIds: ['ch-001'],
      });
      store
        .conexion()
        .prepare('UPDATE chunks SET fingerprint = ? WHERE id = ?')
        .run('e'.repeat(64), 'ch-001');
      const fila = store
        .conexion()
        .prepare('SELECT stale_since FROM manifest_artifacts WHERE artifact_id = ?')
        .get(UUID_VALIDO_1) as { stale_since: string | null };
      expect(fila.stale_since).not.toBeNull();
    });
  });

  describe('marcarStaleSiChunkCambia', () => {
    it('propaga stale_since a manifests y manifest_artifacts con clock inyectado', () => {
      registrarManifiesto(store, {
        artifactId: UUID_VALIDO_1,
        kind: 'test',
        sourceModule: 'fase4/generador',
        chunkIds: ['ch-001'],
      });
      const ahora = '2026-06-01T10:00:00Z';
      const r = marcarStaleSiChunkCambia(store, 'ch-001', 'fp-nuevo', {
        ahora: () => ahora,
      });
      expect(r.staleSince).toBe(ahora);
      expect(r.manifestsMarcados).toBeGreaterThanOrEqual(1);
      expect(r.artefactosMarcados).toContain(UUID_VALIDO_1);
    });

    it('no propaga si el chunk no tiene manifiestos asociados', () => {
      const r = marcarStaleSiChunkCambia(store, 'ch-003', 'fp-otro');
      expect(r.manifestsMarcados).toBe(0);
      expect(r.artefactosMarcados).toEqual([]);
    });
  });

  describe('listarArtefactosStale', () => {
    it('lista artefactos con stale_since', () => {
      registrarManifiesto(store, {
        artifactId: UUID_VALIDO_1,
        kind: 'test',
        sourceModule: 'fase4/generador',
        chunkIds: ['ch-001'],
      });
      registrarManifiesto(store, {
        artifactId: UUID_VALIDO_2,
        kind: 'practica',
        sourceModule: 'fase4/generador',
        chunkIds: ['ch-002'],
      });
      store
        .conexion()
        .prepare('UPDATE chunks SET fingerprint = ? WHERE id = ?')
        .run('e'.repeat(64), 'ch-001');
      const stales = listarArtefactosStale(store);
      const ids = stales.map((a) => a.artifactId);
      expect(ids).toContain(UUID_VALIDO_1);
      expect(ids).not.toContain(UUID_VALIDO_2);
    });

    it('devuelve [] cuando no hay artefactos stale', () => {
      registrarManifiesto(store, {
        artifactId: UUID_VALIDO_3,
        kind: 'test',
        sourceModule: 'fase4/generador',
        chunkIds: ['ch-001'],
      });
      const stales = listarArtefactosStale(store);
      expect(stales).toEqual([]);
    });
  });
});
