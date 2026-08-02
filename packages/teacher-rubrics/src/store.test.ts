/**
 * Tests del store YAML de rúbricas (fase 11 F11-R1).
 */

import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CODIGOS_ERROR, esErrorTipado } from '@uni-686f6c61/core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { cargarRubric, eliminarRubric, guardarRubric, listarRubrics, rutaRubric } from './store.js';
import type { Rubric } from './types.js';

function rubricaBase(over: Partial<Rubric> = {}): Rubric {
  return {
    id: 'rub-1',
    nombre: 'Rúbrica de prueba',
    asignaturaId: 'ia-101',
    version: 1,
    notaMaxima: 10,
    criterios: [
      {
        id: 'c1',
        nombre: 'Claridad',
        descripcion: 'Bien escrito.',
        peso: 0.5,
        descriptores: [
          { nivel: 1, etiqueta: 'A', descripcion: 'Mal', puntuacion: 0 },
          { nivel: 2, etiqueta: 'B', descripcion: 'Bien', puntuacion: 1 },
        ],
      },
      {
        id: 'c2',
        nombre: 'Corrección',
        descripcion: 'Sin errores.',
        peso: 0.5,
        descriptores: [
          { nivel: 1, etiqueta: 'A', descripcion: 'Mal', puntuacion: 0 },
          { nivel: 2, etiqueta: 'B', descripcion: 'Bien', puntuacion: 1 },
        ],
      },
    ],
    ...over,
  };
}

describe('rutaRubric', () => {
  it('compone la ruta canónica <base>/<asignaturaId>/rubrics/<id>.yml', () => {
    expect(rutaRubric('/var/data', 'ia-101', 'rub-1')).toBe('/var/data/ia-101/rubrics/rub-1.yml');
  });
});

describe('guardarRubric + cargarRubric (round-trip)', () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'rubrics-store-'));
  });
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it('round-trip básico', () => {
    const r = rubricaBase();
    guardarRubric(r, dir);
    const recuperada = cargarRubric(dir, 'ia-101', 'rub-1');
    expect(recuperada).toEqual(r);
  });

  it('acepta asignaturaId con mayúsculas como los creados por el CLI guiado', () => {
    const r = rubricaBase({ asignaturaId: 'IA-UNIVERSIDAD' });
    guardarRubric(r, dir);
    const recuperada = cargarRubric(dir, 'IA-UNIVERSIDAD', 'rub-1');
    expect(recuperada.asignaturaId).toBe('IA-UNIVERSIDAD');
  });

  it('escribe con permisos 0o644 (fichero) y 0o755 (directorio)', () => {
    guardarRubric(rubricaBase(), dir);
    const ruta = rutaRubric(dir, 'ia-101', 'rub-1');
    const modoFichero = statSync(ruta).mode & 0o777;
    expect(modoFichero).toBe(0o644);
    const modoDir = statSync(join(dir, 'ia-101', 'rubrics')).mode & 0o777;
    expect(modoDir).toBe(0o755);
  });

  it('sobrescribe atómicamente: el contenido final es el último', () => {
    const v1 = rubricaBase({ nombre: 'Versión 1' });
    const v2 = rubricaBase({ nombre: 'Versión 2' });
    guardarRubric(v1, dir);
    guardarRubric(v2, dir);
    const r = cargarRubric(dir, 'ia-101', 'rub-1');
    expect(r.nombre).toBe('Versión 2');
  });

  it('valida la rúbrica antes de escribir: descarta rúbrica inválida', () => {
    const rota = rubricaBase({
      criterios: [
        {
          id: 'c1',
          nombre: 'X',
          descripcion: 'Y',
          peso: 0.3,
          descriptores: [{ nivel: 1, etiqueta: 'A', descripcion: 'x', puntuacion: 0 }],
        },
      ],
    });
    try {
      guardarRubric(rota, dir);
      throw new Error('debió fallar');
    } catch (e: unknown) {
      if (!esErrorTipado(e)) throw e;
      expect(e.codigo).toBe(CODIGOS_ERROR.RUBRIC_PESOS_NO_SUMAN_UNO);
    }
  });
});

describe('cargarRubric — errores', () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'rubrics-load-'));
  });
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it('rúbrica inexistente → RUBRIC_NO_ENCONTRADA con metadatos', () => {
    try {
      cargarRubric(dir, 'ia-101', 'no-existe');
      throw new Error('debió fallar');
    } catch (e: unknown) {
      if (!esErrorTipado(e)) throw e;
      expect(e.codigo).toBe(CODIGOS_ERROR.RUBRIC_NO_ENCONTRADA);
      expect(e.metadatos?.asignaturaId).toBe('ia-101');
      expect(e.metadatos?.id).toBe('no-existe');
    }
  });

  it('id inválido en cargarRubric → RUBRIC_ID_INVALIDO', () => {
    try {
      cargarRubric(dir, 'ia-101', '../etc/passwd');
      throw new Error('debió fallar');
    } catch (e: unknown) {
      if (!esErrorTipado(e)) throw e;
      expect(e.codigo).toBe(CODIGOS_ERROR.RUBRIC_ID_INVALIDO);
    }
  });

  it('asignaturaId inválido en cargarRubric → RUBRIC_ID_INVALIDO', () => {
    try {
      cargarRubric(dir, 'IA con espacios', 'rub-1');
      throw new Error('debió fallar');
    } catch (e: unknown) {
      if (!esErrorTipado(e)) throw e;
      expect(e.codigo).toBe(CODIGOS_ERROR.RUBRIC_ID_INVALIDO);
    }
  });

  it('YAML corrupto en disco → RUBRIC_DESCRIPTORES_INCOMPLETOS (esquema base)', () => {
    const ruta = rutaRubric(dir, 'ia-101', 'rub-1');
    const padre = join(dir, 'ia-101', 'rubrics');
    mkdirSync(padre, { recursive: true, mode: 0o755 });
    writeFileSync(ruta, 'esto no es YAML válido: { :::', { mode: 0o644 });
    try {
      cargarRubric(dir, 'ia-101', 'rub-1');
      throw new Error('debió fallar');
    } catch (e: unknown) {
      if (!esErrorTipado(e)) throw e;
      // Cualquier código del paquete o RUBRIC_DESCRIPTORES_INCOMPLETOS
      // (que es el wrapper para "esquema base falla"). Aceptamos
      // cualquier código RUBRIC_*.
      expect(e.codigo.startsWith('RUBRIC_')).toBe(true);
    }
  });
});

describe('listarRubrics', () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'rubrics-list-'));
  });
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it('directorio inexistente → []', () => {
    expect(listarRubrics(dir, 'no-existe')).toEqual([]);
  });

  it('lista los ids de las rúbricas existentes (ordenados)', () => {
    guardarRubric(rubricaBase({ id: 'rub-b' }), dir);
    guardarRubric(rubricaBase({ id: 'rub-a' }), dir);
    guardarRubric(rubricaBase({ id: 'rub-c' }), dir);
    const ids = listarRubrics(dir, 'ia-101');
    expect(ids).toEqual(['rub-a', 'rub-b', 'rub-c']);
  });

  it('ignora ficheros que no sean .yml', () => {
    guardarRubric(rubricaBase({ id: 'rub-a' }), dir);
    const padre = join(dir, 'ia-101', 'rubrics');
    writeFileSync(join(padre, 'notas.txt'), 'no es rúbrica');
    writeFileSync(join(padre, 'README'), 'tampoco');
    const ids = listarRubrics(dir, 'ia-101');
    expect(ids).toEqual(['rub-a']);
  });

  it('asignaturaId inválido → RUBRIC_ID_INVALIDO', () => {
    try {
      listarRubrics(dir, '../etc');
      throw new Error('debió fallar');
    } catch (e: unknown) {
      if (!esErrorTipado(e)) throw e;
      expect(e.codigo).toBe(CODIGOS_ERROR.RUBRIC_ID_INVALIDO);
    }
  });
});

describe('eliminarRubric', () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'rubrics-del-'));
  });
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it('borra el fichero existente y devuelve true', () => {
    guardarRubric(rubricaBase(), dir);
    expect(eliminarRubric(dir, 'ia-101', 'rub-1')).toBe(true);
    expect(() => cargarRubric(dir, 'ia-101', 'rub-1')).toThrow();
  });

  it('rúbrica inexistente → devuelve false (idempotente)', () => {
    expect(eliminarRubric(dir, 'ia-101', 'rub-inexistente')).toBe(false);
  });

  it('id inválido → RUBRIC_ID_INVALIDO', () => {
    try {
      eliminarRubric(dir, 'ia-101', 'Mi Rúbrica!');
      throw new Error('debió fallar');
    } catch (e: unknown) {
      if (!esErrorTipado(e)) throw e;
      expect(e.codigo).toBe(CODIGOS_ERROR.RUBRIC_ID_INVALIDO);
    }
  });
});

describe('round-trip preserva contenido literal (incluido metadatos)', () => {
  it('autor + fecha + notas se preservan en el YAML', () => {
    const dir = mkdtempSync(join(tmpdir(), 'rubrics-rt-'));
    try {
      const r = rubricaBase({
        metadatos: { autor: 'Rafael', fecha: '2026-05-13', notas: 'Para Tema 1' },
      });
      guardarRubric(r, dir);
      const yaml = readFileSync(rutaRubric(dir, 'ia-101', 'rub-1'), 'utf8');
      expect(yaml).toContain('Rafael');
      expect(yaml).toContain('2026-05-13');
      const recuperada = cargarRubric(dir, 'ia-101', 'rub-1');
      expect(recuperada.metadatos?.autor).toBe('Rafael');
      expect(recuperada.metadatos?.fecha).toBe('2026-05-13');
      expect(recuperada.metadatos?.notas).toBe('Para Tema 1');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
