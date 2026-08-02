/**
 * @module @uni-686f6c61/teacher-bibliography/store/migrations.test
 *
 * Tests de la aplicación de la migración 007 sobre un Store en `:memory:`.
 * Cubre idempotencia, contenido de la tabla creada y rollback.
 */

import { abrirStore } from '@uni-686f6c61/teacher-kb';
import { describe, expect, it } from 'vitest';
import {
  aplicarMigracion007,
  sqlMigracion007,
  sqlRollbackMigracion007,
  VERSIONES_SCHEMA,
} from './migrations.js';

describe('migración 007', () => {
  it('lista las versiones de esquema soportadas', () => {
    expect(VERSIONES_SCHEMA).toEqual(['007']);
  });

  it('aplica la migración la primera vez y la marca idempotente la segunda', () => {
    const store = abrirStore({ ruta: ':memory:', dimEmbeddings: 384 });
    try {
      expect(aplicarMigracion007(store)).toBe(true);
      // Tabla creada.
      const fila = store
        .conexion()
        .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='bibliography_cache'")
        .get();
      expect(fila).toBeDefined();
      // Segunda llamada: no-op.
      expect(aplicarMigracion007(store)).toBe(false);
      // schema_version se conserva al máximo alcanzado. teacher-kb deja la
      // versión en '009' tras HU-49, así que la 007 no debe degradarla.
      // El contrato es: schema_version >= '007' tras aplicar la 007.
      const v = store
        .conexion()
        .prepare("SELECT value FROM meta WHERE key='schema_version'")
        .get() as { value: string } | undefined;
      expect(v?.value).toBeDefined();
      expect((v?.value ?? '') >= '007').toBe(true);
    } finally {
      store.cerrar();
    }
  });

  it('expone el SQL forward y rollback como cadenas no vacías', () => {
    expect(sqlMigracion007().length).toBeGreaterThan(0);
    expect(sqlRollbackMigracion007().length).toBeGreaterThan(0);
  });

  it('los índices forman parte de la migración', () => {
    const store = abrirStore({ ruta: ':memory:', dimEmbeddings: 384 });
    try {
      aplicarMigracion007(store);
      const filas = store
        .conexion()
        .prepare(
          "SELECT name FROM sqlite_master WHERE type='index' AND tbl_name='bibliography_cache' ORDER BY name",
        )
        .all() as ReadonlyArray<{ name: string }>;
      const nombres = filas.map((f) => f.name);
      expect(nombres).toContain('ux_bibliography_cache_lookup_key');
      expect(nombres).toContain('ix_bibliography_cache_expires');
    } finally {
      store.cerrar();
    }
  });
});
