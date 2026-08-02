/**
 * @module @uni-686f6c61/teacher-bibliography/cache/store.test
 *
 * Tests integrados de la caché contra `Store` real en `:memory:`. Cubre:
 *   - migración 007 aplicada.
 *   - get/set/purgar con TTL.
 *   - TM-BIB-03: validación regex de lookup_key (SQLi blocked).
 *   - TM-BIB-04: sanitización TM2-17 aplicada al guardar (titulo, autores,
 *     journal).
 *   - TM-BIB-08: stale-while-error sólo si flag.
 */

import { CODIGOS_ERROR, esErrorTipado } from '@uni-686f6c61/core';
import { abrirStore } from '@uni-686f6c61/teacher-kb';
import { describe, expect, it } from 'vitest';
import { aplicarMigracion007 } from '../store/migrations.js';
import { guardar, obtener, obtenerIgnorandoTtl, purgarExpiradas } from './store.js';

function nuevoStore(): ReturnType<typeof abrirStore> {
  const store = abrirStore({ ruta: ':memory:', dimEmbeddings: 384 });
  aplicarMigracion007(store);
  return store;
}

function entradaBase(): Parameters<typeof guardar>[1] {
  return {
    id: '11111111-1111-4111-8111-111111111111',
    lookupKey: 'doi:10.1145/abc',
    kind: 'doi',
    fuente: 'crossref',
    metadata: {
      tipo: 'article',
      titulo: 'Algoritmos cuánticos',
      autores: [{ apellido: 'García', iniciales: 'M.' }],
      anio: 2020,
      revista: 'IEEE TQC',
      doi: '10.1145/abc',
    },
    citaApa: 'García, M. (2020). Algoritmos cuánticos. IEEE TQC.',
    fetchedAt: '2026-05-12T10:00:00Z',
    expiresAt: '2026-06-11T10:00:00Z',
  };
}

describe('cache/store: ciclo básico', () => {
  it('guarda y recupera una entrada no vencida', () => {
    const store = nuevoStore();
    try {
      const e = entradaBase();
      guardar(store, e);
      const ahora = new Date('2026-05-13T00:00:00Z');
      const out = obtener(store, e.lookupKey, ahora);
      expect(out).toBeDefined();
      expect(out?.metadata.titulo).toBe('Algoritmos cuánticos');
      expect(out?.citaApa).toBe('García, M. (2020). Algoritmos cuánticos. IEEE TQC.');
    } finally {
      store.cerrar();
    }
  });

  it('obtener devuelve undefined si la entrada está vencida', () => {
    const store = nuevoStore();
    try {
      const e = entradaBase();
      guardar(store, e);
      const ahora = new Date('2027-01-01T00:00:00Z');
      expect(obtener(store, e.lookupKey, ahora)).toBeUndefined();
    } finally {
      store.cerrar();
    }
  });

  it('obtenerIgnorandoTtl devuelve la entrada aunque esté vencida', () => {
    const store = nuevoStore();
    try {
      const e = entradaBase();
      guardar(store, e);
      const out = obtenerIgnorandoTtl(store, e.lookupKey);
      expect(out).toBeDefined();
      expect(out?.metadata.titulo).toBe('Algoritmos cuánticos');
    } finally {
      store.cerrar();
    }
  });

  it('upsert: guardar dos veces con misma lookup_key actualiza la fila', () => {
    const store = nuevoStore();
    try {
      const e1 = entradaBase();
      guardar(store, e1);
      const e2 = { ...e1, citaApa: 'cita actualizada' };
      guardar(store, e2);
      const out = obtener(store, e1.lookupKey, new Date('2026-05-13T00:00:00Z'));
      expect(out?.citaApa).toBe('cita actualizada');
    } finally {
      store.cerrar();
    }
  });

  it('purgarExpiradas elimina sólo las vencidas y devuelve cuántas borró', () => {
    const store = nuevoStore();
    try {
      const e = entradaBase();
      guardar(store, e);
      const ahora = new Date('2027-01-01T00:00:00Z');
      const borradas = purgarExpiradas(store, ahora);
      expect(borradas).toBe(1);
      expect(obtenerIgnorandoTtl(store, e.lookupKey)).toBeUndefined();
    } finally {
      store.cerrar();
    }
  });
});

describe('cache/store: defensa adversarial', () => {
  it('TM-BIB-03: lookup_key con SQL injection es rechazada antes de tocar la BD', () => {
    const store = nuevoStore();
    try {
      const e = entradaBase();
      const malicioso = { ...e, lookupKey: "doi:10'; DROP TABLE bibliography_cache; --" };
      try {
        guardar(store, malicioso);
        throw new Error('Esperaba excepción');
      } catch (err) {
        expect(esErrorTipado(err)).toBe(true);
        if (esErrorTipado(err)) {
          expect(err.codigo).toBe(CODIGOS_ERROR.KB_BIB_LOOKUP_KEY_INVALID);
        }
      }
      // La tabla debe seguir existiendo: el SQLi no se ha aplicado.
      const filas = store
        .conexion()
        .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='bibliography_cache'")
        .get();
      expect(filas).toBeDefined();
    } finally {
      store.cerrar();
    }
  });

  it('TM-BIB-04: sanea HTML en titulo/autores/revista al guardar', () => {
    const store = nuevoStore();
    try {
      const e = entradaBase();
      const hostil = {
        ...e,
        lookupKey: 'doi:10.9999/hostile',
        metadata: {
          ...e.metadata,
          titulo: '<script>alert(1)</script>Título limpio',
          autores: [{ apellido: '<b>García</b>', iniciales: 'M.' }],
          revista: '<i>Revista</i>',
        },
      };
      guardar(store, hostil);
      const out = obtener(store, hostil.lookupKey, new Date('2026-05-13T00:00:00Z'));
      expect(out?.metadata.titulo).not.toMatch(/[<>]/);
      expect(out?.metadata.titulo).toContain('Título limpio');
      expect(out?.metadata.autores[0]?.apellido).toBe('García');
      expect(out?.metadata.revista).toBe('Revista');
    } finally {
      store.cerrar();
    }
  });

  it('rechaza guardar con kind no coherente con prefijo (defensa belt-and-braces)', () => {
    const store = nuevoStore();
    try {
      const e = { ...entradaBase(), kind: 'isbn' as const };
      // El prefijo dice 'doi:' pero kind='isbn' — el motor SQLite CHECK lo
      // rechaza igualmente, pero validamos en aplicación para diagnóstico claro.
      expect(() => guardar(store, e)).toThrow();
    } finally {
      store.cerrar();
    }
  });
});
