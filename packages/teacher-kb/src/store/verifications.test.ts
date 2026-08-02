/**
 * Tests del repositorio `store/verifications` (HU-43.e).
 */

import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { abrirStore, type Store } from './db.js';
import {
  insertarVerificacion,
  leerVerificacion,
  listarFallidas,
  listarPorArtefacto,
  marcarObsoleta,
  type RegistroVerificacion,
} from './verifications.js';

const UUID_FIJO_OK = '11111111-1111-4111-8111-111111111111';
const UUID_FIJO_FALLO = '22222222-2222-4222-8222-222222222222';
const UUID_FIJO_NEEDS = '33333333-3333-4333-8333-333333333333';

function nuevoRegistro(
  id: string,
  status: 'ok' | 'fallo' | 'needs_review',
  kind: 'math' | 'code' | 'tabla' | 'cita_interna' = 'math',
  targetId = 'artifact-X',
): RegistroVerificacion {
  return {
    id,
    targetKind: 'artifact',
    targetId,
    kind,
    status,
    evidence: { detalle: `marcado ${status}` },
    createdAt: '2026-05-12T12:00:00.000Z',
  };
}

describe('store/verifications (HU-43.e)', () => {
  let store: Store;

  beforeEach(() => {
    store = abrirStore({ ruta: ':memory:', dimEmbeddings: 384 });
  });

  afterEach(() => {
    store.cerrar();
  });

  test('insertarVerificacion persiste y leerVerificacion devuelve el registro', () => {
    const reg = nuevoRegistro(UUID_FIJO_OK, 'ok');
    insertarVerificacion(store, reg);
    const leido = leerVerificacion(store, UUID_FIJO_OK);
    expect(leido).not.toBeUndefined();
    expect(leido?.status).toBe('ok');
    expect(leido?.kind).toBe('math');
    expect(leido?.evidence).toEqual({ detalle: 'marcado ok' });
  });

  test('leerVerificacion devuelve undefined si no existe', () => {
    expect(leerVerificacion(store, 'no-existe')).toBeUndefined();
  });

  test('listarPorArtefacto recupera todos los registros del mismo target', () => {
    insertarVerificacion(store, nuevoRegistro(UUID_FIJO_OK, 'ok', 'math', 'art-1'));
    insertarVerificacion(store, nuevoRegistro(UUID_FIJO_FALLO, 'fallo', 'code', 'art-1'));
    insertarVerificacion(store, nuevoRegistro(UUID_FIJO_NEEDS, 'needs_review', 'tabla', 'art-2'));
    const r = listarPorArtefacto(store, 'art-1');
    expect(r).toHaveLength(2);
    expect(r.map((x) => x.id).sort()).toEqual([UUID_FIJO_FALLO, UUID_FIJO_OK].sort());
  });

  test('listarFallidas filtra por status fallo o needs_review', () => {
    insertarVerificacion(store, nuevoRegistro(UUID_FIJO_OK, 'ok'));
    insertarVerificacion(store, nuevoRegistro(UUID_FIJO_FALLO, 'fallo'));
    insertarVerificacion(store, nuevoRegistro(UUID_FIJO_NEEDS, 'needs_review'));
    const r = listarFallidas(store);
    expect(r).toHaveLength(2);
    expect(r.every((x) => x.status === 'fallo' || x.status === 'needs_review')).toBe(true);
  });

  test('marcarObsoleta sobreescribe el registro con estado obsoleto en evidence', () => {
    insertarVerificacion(store, nuevoRegistro(UUID_FIJO_OK, 'ok'));
    marcarObsoleta(store, UUID_FIJO_OK, '2026-05-13T10:00:00.000Z');
    const leido = leerVerificacion(store, UUID_FIJO_OK);
    expect(leido?.evidence['obsoleta']).toBe(true);
  });

  test('insertarVerificacion rechaza kind fuera del catalogo cerrado', () => {
    const malo = {
      ...nuevoRegistro(UUID_FIJO_OK, 'ok'),
      kind: 'desconocido' as unknown as RegistroVerificacion['kind'],
    };
    expect(() => insertarVerificacion(store, malo)).toThrow();
  });
});
