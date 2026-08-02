/**
 * Tests de `lib/paths.ts` -- cierre TM-SLASH-01 (path traversal) y
 * cota dura de longitud (TM-SLASH-08).
 */
import { mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { esErrorTipado } from '@uni-686f6c61/core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { resolverPathLectura, resolverPathSeguro } from './paths.js';

const NULL_BYTE = String.fromCharCode(0);
const ESC = String.fromCharCode(27);

describe('resolverPathSeguro', () => {
  let baseDir: string;

  beforeEach(() => {
    // realpath resuelve el symlink que pueda haber en /tmp (típico en macOS y
    // en algunos contenedores Linux). El check de baseDir se hace contra el
    // path real.
    baseDir = realpathSync(mkdtempSync(join(tmpdir(), 'teacher-paths-')));
  });

  afterEach(() => {
    rmSync(baseDir, { recursive: true, force: true });
  });

  it('acepta una ruta relativa simple bajo el baseDir', () => {
    writeFileSync(join(baseDir, 'apuntes.pdf'), 'x');
    const resuelta = resolverPathSeguro('apuntes.pdf', baseDir);
    expect(resuelta).toBe(join(baseDir, 'apuntes.pdf'));
  });

  it('rechaza ruta con byte nulo con KB_PATH_INVALID', () => {
    try {
      resolverPathSeguro(`apuntes.pdf${NULL_BYTE}.txt`, baseDir);
      throw new Error('debió fallar');
    } catch (e: unknown) {
      expect(esErrorTipado(e)).toBe(true);
      if (esErrorTipado(e)) expect(e.codigo).toBe('KB_PATH_INVALID');
    }
  });

  it('rechaza ruta con caracter de control con KB_PATH_INVALID', () => {
    try {
      resolverPathSeguro(`apuntes${ESC}.pdf`, baseDir);
      throw new Error('debió fallar');
    } catch (e: unknown) {
      expect(esErrorTipado(e)).toBe(true);
      if (esErrorTipado(e)) expect(e.codigo).toBe('KB_PATH_INVALID');
    }
  });

  it('rechaza ruta vacía con KB_PATH_INVALID', () => {
    try {
      resolverPathSeguro('', baseDir);
      throw new Error('debió fallar');
    } catch (e: unknown) {
      expect(esErrorTipado(e)).toBe(true);
      if (esErrorTipado(e)) expect(e.codigo).toBe('KB_PATH_INVALID');
    }
  });

  it('rechaza ruta superando 4096 chars con KB_PATH_INVALID (TM-SLASH-08)', () => {
    const ruta = `${'a'.repeat(4100)}.pdf`;
    try {
      resolverPathSeguro(ruta, baseDir);
      throw new Error('debió fallar');
    } catch (e: unknown) {
      expect(esErrorTipado(e)).toBe(true);
      if (esErrorTipado(e)) expect(e.codigo).toBe('KB_PATH_INVALID');
    }
  });

  it('rechaza payload `../../etc/passwd` con KB_PATH_OUTSIDE_CWD o KB_PATH_RESERVED', () => {
    try {
      resolverPathSeguro('../../../../etc/passwd', baseDir);
      throw new Error('debió fallar');
    } catch (e: unknown) {
      expect(esErrorTipado(e)).toBe(true);
      if (esErrorTipado(e)) {
        expect(['KB_PATH_OUTSIDE_CWD', 'KB_PATH_RESERVED']).toContain(e.codigo);
      }
    }
  });

  it('rechaza ruta absoluta a /etc/passwd', () => {
    try {
      resolverPathSeguro('/etc/passwd', baseDir);
      throw new Error('debió fallar');
    } catch (e: unknown) {
      expect(esErrorTipado(e)).toBe(true);
      if (esErrorTipado(e)) {
        expect(['KB_PATH_RESERVED', 'KB_PATH_OUTSIDE_CWD']).toContain(e.codigo);
      }
    }
  });

  it('rechaza ruta absoluta a /proc/self/environ', () => {
    try {
      resolverPathSeguro('/proc/self/environ', baseDir);
      throw new Error('debió fallar');
    } catch (e: unknown) {
      expect(esErrorTipado(e)).toBe(true);
      if (esErrorTipado(e)) {
        expect(['KB_PATH_RESERVED', 'KB_PATH_OUTSIDE_CWD']).toContain(e.codigo);
      }
    }
  });

  it('resuelve symlinks dentro del baseDir', () => {
    writeFileSync(join(baseDir, 'real.pdf'), 'x');
    symlinkSync(join(baseDir, 'real.pdf'), join(baseDir, 'link.pdf'));
    const resuelta = resolverPathSeguro('link.pdf', baseDir);
    expect(resuelta).toContain('real.pdf');
  });

  it('acepta rutas existentes cuando baseDir entra por un symlink', () => {
    const baseReal = realpathSync(mkdtempSync(join(tmpdir(), 'teacher-paths-real-')));
    const baseSymlink = `${baseReal}-link`;
    symlinkSync(baseReal, baseSymlink, 'dir');
    try {
      writeFileSync(join(baseSymlink, 'apuntes.pdf'), 'x');
      const resuelta = resolverPathSeguro(join(baseSymlink, 'apuntes.pdf'), baseSymlink);
      expect(resuelta).toBe(join(baseReal, 'apuntes.pdf'));
    } finally {
      rmSync(baseSymlink, { force: true });
      rmSync(baseReal, { recursive: true, force: true });
    }
  });

  it('rechaza symlink que escapa fuera del baseDir', () => {
    symlinkSync('/etc/passwd', join(baseDir, 'escape.lnk'));
    try {
      resolverPathSeguro('escape.lnk', baseDir);
      throw new Error('debió fallar');
    } catch (e: unknown) {
      expect(esErrorTipado(e)).toBe(true);
      if (esErrorTipado(e)) {
        expect(['KB_PATH_OUTSIDE_CWD', 'KB_PATH_RESERVED']).toContain(e.codigo);
      }
    }
  });
});

describe('resolverPathLectura', () => {
  it('acepta rutas absolutas fuera del directorio del curso', () => {
    const dir = mkdtempSync(join(tmpdir(), 'teacher-lectura-'));
    try {
      writeFileSync(join(dir, 'temario.pdf'), 'x');
      const r = resolverPathLectura(join(dir, 'temario.pdf'), '/otro/curso');
      expect(r).toBe(realpathSync(join(dir, 'temario.pdf')));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('expande ~ al home del usuario', () => {
    const r = resolverPathLectura('~/temario-prueba-inexistente', '/cualquier/base');
    expect(r.startsWith('/')).toBe(true);
    expect(r).not.toContain('~');
    expect(r).toContain('temario-prueba-inexistente');
  });

  it('sigue rechazando ubicaciones reservadas del sistema', () => {
    expect(() => resolverPathLectura('/etc/passwd', '/base')).toThrowError(
      expect.objectContaining({ codigo: 'KB_PATH_RESERVED' }),
    );
  });

  it('sigue rechazando rutas con caracteres de control', () => {
    expect(() => resolverPathLectura(`mal${String.fromCharCode(7)}icioso`, '/base')).toThrowError(
      expect.objectContaining({ codigo: 'KB_PATH_INVALID' }),
    );
  });

  it('resuelve rutas relativas contra el directorio base', () => {
    const dir = mkdtempSync(join(tmpdir(), 'teacher-lectura-rel-'));
    try {
      writeFileSync(join(dir, 'a.md'), 'x');
      const r = resolverPathLectura('a.md', dir);
      expect(r).toBe(realpathSync(join(dir, 'a.md')));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('rechaza traversal relativo aunque la lectura permita rutas absolutas externas', () => {
    expect(() => resolverPathLectura('../../etc/passwd', '/curso')).toThrowError(
      expect.objectContaining({ codigo: 'KB_PATH_OUTSIDE_CWD' }),
    );
  });
});
