/**
 * Tests del repositorio de `sources` (HU-29 a HU-34).
 *
 * Cubre el ciclo basico: insertar fuente, leer por id, leer por
 * fingerprint, actualizar status. Es la base de la idempotencia
 * (ADR-014): antes de procesar una fuente, se consulta por fingerprint.
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { abrirStore, type Store } from './db.js';
import {
  actualizarStatusSource,
  buscarSourcePorFingerprint,
  buscarSourcePorId,
  insertarSource,
  type RegistroSource,
  type TipoSource,
} from './sources.js';

describe('sources repo', () => {
  let store: Store;

  beforeEach(() => {
    store = abrirStore({ ruta: ':memory:', dimEmbeddings: 384 });
  });
  afterEach(() => {
    store.cerrar();
  });

  function registroEjemplo(over: Partial<RegistroSource> = {}): RegistroSource {
    const tipo: TipoSource = 'pdf-digital';
    return {
      id: `src-${'a'.repeat(60)}`,
      ruta: '/tmp/fuente.pdf',
      tipo,
      fingerprint: 'f'.repeat(64),
      idioma: 'es',
      titulo: 'Apuntes de algebra lineal',
      autores: 'Pi Cervera',
      fechaDocumento: '2026-04-15',
      fechaIngesta: '2026-05-11T18:00:00Z',
      status: 'pending',
      metadata: { paginas: 5 },
      ...over,
    };
  }

  it('inserta una fuente y la recupera por id', () => {
    const reg = registroEjemplo();
    insertarSource(store, reg);
    const leida = buscarSourcePorId(store, reg.id);
    expect(leida).not.toBeUndefined();
    expect(leida?.titulo).toBe('Apuntes de algebra lineal');
    expect(leida?.tipo).toBe('pdf-digital');
    expect(leida?.metadata).toEqual({ paginas: 5 });
  });

  it('recupera la fuente por fingerprint (clave de idempotencia)', () => {
    const reg = registroEjemplo();
    insertarSource(store, reg);
    const leida = buscarSourcePorFingerprint(store, reg.fingerprint);
    expect(leida?.id).toBe(reg.id);
  });

  it('devuelve undefined si el id no existe', () => {
    expect(buscarSourcePorId(store, 'no-existe')).toBeUndefined();
  });

  it('devuelve undefined si el fingerprint no existe', () => {
    expect(buscarSourcePorFingerprint(store, 'd'.repeat(64))).toBeUndefined();
  });

  it('actualiza el status de una fuente existente', () => {
    const reg = registroEjemplo();
    insertarSource(store, reg);
    actualizarStatusSource(store, reg.id, 'indexed');
    const leida = buscarSourcePorId(store, reg.id);
    expect(leida?.status).toBe('indexed');
  });

  it('rechaza un status fuera del CHECK del esquema', () => {
    const reg = registroEjemplo();
    insertarSource(store, reg);
    // 'foo' no esta en la lista del CHECK ('pending','processing','indexed','superseded','error')
    expect(() =>
      actualizarStatusSource(store, reg.id, 'foo' as unknown as RegistroSource['status']),
    ).toThrow();
  });

  it('lanza si se intenta insertar el mismo fingerprint dos veces', () => {
    const reg = registroEjemplo();
    insertarSource(store, reg);
    const repe = registroEjemplo({ id: `src-${'b'.repeat(60)}` });
    expect(() => insertarSource(store, repe)).toThrow();
  });

  it('serializa metadata como JSON valido y la deserializa al leer', () => {
    const reg = registroEjemplo({
      metadata: { paginas: 3, idiomaDetectado: 'es', tags: ['matematicas', 'calculo'] },
    });
    insertarSource(store, reg);
    const leida = buscarSourcePorId(store, reg.id);
    expect(leida?.metadata).toEqual({
      paginas: 3,
      idiomaDetectado: 'es',
      tags: ['matematicas', 'calculo'],
    });
  });
});
