/**
 * Tests de `calendar/binding.ts` — aplicación idempotente de bindings
 * sesión↔tema (HU-41.c).
 */

import { CODIGOS_ERROR, ErrorTipado } from '@uni-686f6c61/core';
import { describe, expect, it } from 'vitest';
import { listarBindings, upsertSesion } from '../store/calendar.js';
import { abrirStore } from '../store/db.js';
import { insertarTopic } from '../store/topics.js';
import { aplicarBinding } from './binding.js';
import type { SesionCalendario } from './tipos.js';

function crearStore() {
  return abrirStore({ ruta: ':memory:', dimEmbeddings: 4 });
}

function tema(id: string) {
  return {
    id,
    title: id,
    status: 'validated' as const,
    position: 0,
    createdAt: '2026-01-01T00:00:00Z',
    metadata: {},
  };
}

function sesion(id: string, fecha: string, tema_ids: ReadonlyArray<string>): SesionCalendario {
  return {
    id,
    fecha,
    kind: 'teoria',
    tema_ids,
    metadata: { source_format: 'yaml' },
  };
}

describe('aplicarBinding (HU-41.c)', () => {
  it('inserta los bindings de las sesiones y devuelve totales', () => {
    const store = crearStore();
    try {
      insertarTopic(store, tema('tema-01'));
      insertarTopic(store, tema('tema-02'));
      const sesiones = [
        sesion('sess-001', '2026-09-15', ['tema-01']),
        sesion('sess-002', '2026-09-16', ['tema-01', 'tema-02']),
      ];
      for (const s of sesiones) {
        upsertSesion(store, { ...s, metadata: { source_format: 'yaml' } });
      }
      const r = aplicarBinding(sesiones, store);
      expect(r.bindingsInsertados).toBe(3);
      expect(r.sesionesAfectadas).toBe(2);
      const bindings = listarBindings(store);
      expect(bindings).toHaveLength(3);
    } finally {
      store.cerrar();
    }
  });

  it('es idempotente: ejecutarlo dos veces no duplica filas', () => {
    const store = crearStore();
    try {
      insertarTopic(store, tema('tema-01'));
      const sesion0 = sesion('sess-001', '2026-09-15', ['tema-01']);
      const sesiones = [sesion0];
      upsertSesion(store, { ...sesion0, metadata: { source_format: 'yaml' } });
      aplicarBinding(sesiones, store);
      aplicarBinding(sesiones, store);
      const bindings = listarBindings(store);
      expect(bindings).toHaveLength(1);
    } finally {
      store.cerrar();
    }
  });

  it('preserva el orden del array en la columna position', () => {
    const store = crearStore();
    try {
      insertarTopic(store, tema('tema-a'));
      insertarTopic(store, tema('tema-b'));
      insertarTopic(store, tema('tema-c'));
      const sesion0 = sesion('sess-001', '2026-09-15', ['tema-c', 'tema-a', 'tema-b']);
      const sesiones = [sesion0];
      upsertSesion(store, { ...sesion0, metadata: { source_format: 'yaml' } });
      aplicarBinding(sesiones, store);
      const bindings = listarBindings(store);
      expect(bindings).toHaveLength(3);
      // listarBindings ordena por position; comprobamos
      // tema-c en position 0, tema-a en 1, tema-b en 2.
      const porPos = [...bindings].sort((a, b) => a.position - b.position);
      expect(porPos[0]?.topicId).toBe('tema-c');
      expect(porPos[1]?.topicId).toBe('tema-a');
      expect(porPos[2]?.topicId).toBe('tema-b');
    } finally {
      store.cerrar();
    }
  });

  it('lanza KB_CALENDAR_TEMA_DESCONOCIDO si un tema_id no existe', () => {
    const store = crearStore();
    try {
      insertarTopic(store, tema('tema-01'));
      const sesion0 = sesion('sess-001', '2026-09-15', ['tema-01', 'tema-fantasma']);
      const sesiones = [sesion0];
      upsertSesion(store, { ...sesion0, metadata: { source_format: 'yaml' } });
      expect(() => aplicarBinding(sesiones, store)).toThrow(ErrorTipado);
      try {
        aplicarBinding(sesiones, store);
      } catch (e) {
        const err = e as ErrorTipado;
        expect(err.codigo).toBe(CODIGOS_ERROR.KB_CALENDAR_TEMA_DESCONOCIDO);
      }
      // Rollback: no debe haber bindings tras el fallo.
      expect(listarBindings(store)).toHaveLength(0);
    } finally {
      store.cerrar();
    }
  });

  it('lanza KB_CALENDAR_SESION_NO_ENCONTRADA si la sesión no existe', () => {
    const store = crearStore();
    try {
      insertarTopic(store, tema('tema-01'));
      const sesiones = [sesion('sess-fantasma', '2026-09-15', ['tema-01'])];
      expect(() => aplicarBinding(sesiones, store)).toThrow(ErrorTipado);
      try {
        aplicarBinding(sesiones, store);
      } catch (e) {
        const err = e as ErrorTipado;
        expect(err.codigo).toBe(CODIGOS_ERROR.KB_CALENDAR_SESION_NO_ENCONTRADA);
      }
    } finally {
      store.cerrar();
    }
  });

  it('lista vacía no toca BD y devuelve totales en 0', () => {
    const store = crearStore();
    try {
      const r = aplicarBinding([], store);
      expect(r.bindingsInsertados).toBe(0);
      expect(r.sesionesAfectadas).toBe(0);
    } finally {
      store.cerrar();
    }
  });
});
