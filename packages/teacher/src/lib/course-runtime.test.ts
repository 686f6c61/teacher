/**
 * Tests de `lib/course-runtime.ts` — apertura del store de la asignatura.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { esErrorTipado } from '@uni-686f6c61/core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { abrirStoreAsignatura, resolverOutputPath } from './course-runtime.js';

let dir: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'teacher-runtime-'));
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe('abrirStoreAsignatura sin índice previo', () => {
  it('lanza un error tipado accionable en vez de un fallo críptico de SQLite', () => {
    try {
      abrirStoreAsignatura('curso-sin-ingestar', dir);
      throw new Error('debió fallar');
    } catch (e: unknown) {
      expect(esErrorTipado(e)).toBe(true);
      if (esErrorTipado(e)) {
        expect(e.codigo).toBe('KB_INDICE_NO_ENCONTRADO');
        expect(e.message).toContain('curso-sin-ingestar');
      }
    }
  });
});

describe('resolverOutputPath (S-A01)', () => {
  it('acepta salidas relativas bajo el curso', () => {
    const ruta = resolverOutputPath({ outputPath: 'out/artefacto.md' }, dir, 'defecto.md');
    expect(ruta).toBe(join(dir, 'out', 'artefacto.md'));
  });

  it('rechaza rutas absolutas fuera del curso', () => {
    expect(() => resolverOutputPath({ outputPath: '/tmp/fuera.md' }, dir, 'defecto.md')).toThrow();
  });

  it('rechaza traversal con ..', () => {
    expect(() => resolverOutputPath({ outputPath: '../fuera.md' }, dir, 'defecto.md')).toThrow();
  });
});
