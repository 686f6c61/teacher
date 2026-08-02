/**
 * @file Tests T-CORE-01 y T-CORE-02: MIME_SOPORTADOS y SCHEMA_VERSION_TIPOS.
 */

import { describe, expect, it } from 'vitest';
import { esMimeSoportado, MIME_SOPORTADOS, SCHEMA_VERSION_TIPOS } from './index.js';

describe('MIME_SOPORTADOS', () => {
  it('contiene los MIME obligatorios del PRD HU-18', () => {
    const requeridos = [
      'application/pdf',
      'image/jpeg',
      'image/png',
      'text/markdown',
      'text/plain',
      'text/x-yaml',
      'text/calendar',
      'application/x-ipynb+json',
    ];
    for (const mime of requeridos) {
      expect(MIME_SOPORTADOS).toContain(mime);
    }
  });

  it('no contiene duplicados', () => {
    expect(new Set(MIME_SOPORTADOS).size).toBe(MIME_SOPORTADOS.length);
  });

  it('esMimeSoportado devuelve true para un MIME de la lista', () => {
    expect(esMimeSoportado('application/pdf')).toBe(true);
  });

  it('esMimeSoportado devuelve false para uno fuera de la lista', () => {
    expect(esMimeSoportado('application/octet-stream')).toBe(false);
  });
});

describe('SCHEMA_VERSION_TIPOS', () => {
  it('expone una versión semántica básica', () => {
    expect(typeof SCHEMA_VERSION_TIPOS).toBe('string');
    expect(SCHEMA_VERSION_TIPOS).toMatch(/^\d+(\.\d+)*$/);
  });

  it('es estable: vale "1.0" en fase 1', () => {
    expect(SCHEMA_VERSION_TIPOS).toBe('1.0');
  });
});
