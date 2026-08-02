/**
 * Tests del resolver de cache OCR y validación de path traversal.
 */

import { join, sep } from 'node:path';
import { CODIGOS_ERROR, esErrorTipado } from '@uni-686f6c61/core';
import { describe, expect, it } from 'vitest';
import {
  NAMESPACE_CACHE,
  nombreFicheroLangdata,
  resolverCacheDir,
  resolverFicheroLangdata,
  SUBDIR_TESSERACT,
} from './cache-path.js';

describe('resolverCacheDir', () => {
  it('en Linux usa XDG_CACHE_HOME si está definido', () => {
    const ruta = resolverCacheDir(undefined, {
      platform: 'linux',
      env: { XDG_CACHE_HOME: '/tmp/test-cache' },
      home: '/home/test',
    });
    expect(ruta).toBe(join('/tmp/test-cache', NAMESPACE_CACHE, SUBDIR_TESSERACT));
  });

  it('en Linux usa $HOME/.cache si XDG_CACHE_HOME no está definido', () => {
    const ruta = resolverCacheDir(undefined, {
      platform: 'linux',
      env: {},
      home: '/home/test',
    });
    expect(ruta).toBe(join('/home/test/.cache', NAMESPACE_CACHE, SUBDIR_TESSERACT));
  });

  it('en macOS sigue el patrón Linux (XDG/HOME)', () => {
    const ruta = resolverCacheDir(undefined, {
      platform: 'darwin',
      env: {},
      home: '/Users/test',
    });
    expect(ruta).toBe(join('/Users/test/.cache', NAMESPACE_CACHE, SUBDIR_TESSERACT));
  });

  it('en Windows usa LOCALAPPDATA', () => {
    const ruta = resolverCacheDir(undefined, {
      platform: 'win32',
      env: { LOCALAPPDATA: 'C:\\Users\\Test\\AppData\\Local' },
      home: 'C:\\Users\\Test',
    });
    expect(ruta).toMatch(/teacher-cli/);
    expect(ruta).toMatch(/tesseract-langdata/);
  });

  it('lanza OCR_LANGDATA_UNAVAILABLE en Windows sin LOCALAPPDATA', () => {
    try {
      resolverCacheDir(undefined, {
        platform: 'win32',
        env: {},
        home: 'C:\\Users\\Test',
      });
      throw new Error('No lanzó');
    } catch (e: unknown) {
      expect(esErrorTipado(e)).toBe(true);
      if (esErrorTipado(e)) {
        expect(e.codigo).toBe(CODIGOS_ERROR.OCR_LANGDATA_UNAVAILABLE);
      }
    }
  });

  it('rechaza override vacío', () => {
    try {
      resolverCacheDir('');
      throw new Error('No lanzó');
    } catch (e: unknown) {
      expect(esErrorTipado(e)).toBe(true);
      if (esErrorTipado(e)) {
        expect(e.codigo).toBe(CODIGOS_ERROR.OCR_LANGDATA_UNAVAILABLE);
      }
    }
  });

  it('rechaza override con segmentos ".." (path traversal)', () => {
    try {
      resolverCacheDir('/tmp/foo/../../etc');
      throw new Error('No lanzó');
    } catch (e: unknown) {
      expect(esErrorTipado(e)).toBe(true);
      if (esErrorTipado(e)) {
        expect(e.codigo).toBe(CODIGOS_ERROR.OCR_LANGDATA_UNAVAILABLE);
      }
    }
  });
});

describe('resolverFicheroLangdata (path traversal)', () => {
  const cacheDir = '/tmp/cache-test-ocr';

  it('acepta nombres simples de fichero', () => {
    const r = resolverFicheroLangdata(cacheDir, 'spa.traineddata');
    expect(r).toBe(`${cacheDir}${sep}spa.traineddata`);
  });

  it('rechaza nombres con barras', () => {
    expect(() => resolverFicheroLangdata(cacheDir, '../etc/passwd')).toThrowError();
    expect(() => resolverFicheroLangdata(cacheDir, 'sub/dir/file')).toThrowError();
    expect(() => resolverFicheroLangdata(cacheDir, 'a\\b')).toThrowError();
  });

  it('rechaza nombres con ".."', () => {
    expect(() => resolverFicheroLangdata(cacheDir, '..')).toThrowError();
  });

  it('rechaza nombre vacío', () => {
    expect(() => resolverFicheroLangdata(cacheDir, '')).toThrowError();
  });
});

describe('nombreFicheroLangdata', () => {
  it('mapea idioma a fichero canónico', () => {
    expect(nombreFicheroLangdata('spa')).toBe('spa.traineddata');
    expect(nombreFicheroLangdata('eng')).toBe('eng.traineddata');
    expect(nombreFicheroLangdata('cat')).toBe('cat.traineddata');
  });
});
