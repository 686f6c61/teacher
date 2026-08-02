/**
 * @file Tests del factory de backends de embeddings.
 *
 * SF1-01 / TM1-03: doble llave del modo mock.
 */

import { ErrorTipado } from '@uni-686f6c61/core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { crearBackend } from './factory.js';

describe('crearBackend — doble llave UNI_MOCK_MODE (SF1-01)', () => {
  const claves = [
    'TEACHER_DRIVERS_MOCK',
    'UNI_686F6C61_DRIVERS_MOCK',
    'UNI_MOCK_MODE',
    'CI',
    'NODE_ENV',
  ];
  const anteriores = new Map<string, string | undefined>();

  beforeEach(() => {
    for (const c of claves) {
      anteriores.set(c, process.env[c]);
      delete process.env[c];
    }
  });
  afterEach(() => {
    for (const c of claves) {
      const v = anteriores.get(c);
      if (v === undefined) {
        delete process.env[c];
      } else {
        process.env[c] = v;
      }
    }
  });

  it('mock=true explícito: backend mock devuelto', () => {
    const b = crearBackend({ backend: 'voyage-4-large', mock: true });
    expect(b.id).toBe('voyage-4-large');
  });

  it('UNI_MOCK_MODE=1 + NODE_ENV=test → mock OK', () => {
    process.env['UNI_MOCK_MODE'] = '1';
    process.env['NODE_ENV'] = 'test';
    const b = crearBackend({ backend: 'voyage-4-large' });
    expect(b.id).toBe('voyage-4-large');
  });

  it('UNI_MOCK_MODE=1 + CI=true → mock OK', () => {
    process.env['UNI_MOCK_MODE'] = '1';
    process.env['CI'] = 'true';
    const b = crearBackend({ backend: 'voyage-4-large' });
    expect(b.id).toBe('voyage-4-large');
  });

  it('UNI_MOCK_MODE=1 + NODE_ENV=production → MOCK_MODE_FORBIDDEN_IN_PRODUCTION', () => {
    process.env['UNI_MOCK_MODE'] = '1';
    process.env['NODE_ENV'] = 'production';
    expect(() => crearBackend({ backend: 'voyage-4-large' })).toThrowError(ErrorTipado);
    try {
      crearBackend({ backend: 'voyage-4-large' });
    } catch (e: unknown) {
      if (e instanceof ErrorTipado) {
        expect(e.codigo).toBe('MOCK_MODE_FORBIDDEN_IN_PRODUCTION');
      }
    }
  });

  it('UNI_MOCK_MODE=1 SOLO (NODE_ENV ausente, sin CI) → MOCK_MODE_FORBIDDEN_IN_PRODUCTION', () => {
    process.env['UNI_MOCK_MODE'] = '1';
    expect(() => crearBackend({ backend: 'voyage-4-large' })).toThrowError(ErrorTipado);
  });
});

describe('crearBackend — backends mock por id (cobertura del switch)', () => {
  it('voyage-4-large mock devuelve vectores deterministas', async () => {
    const b = crearBackend({ backend: 'voyage-4-large', mock: true });
    const r = await b.embeddear({ textos: ['hola'], familia: 'text', dim: 1024 });
    expect(r.dim).toBe(1024);
    expect(r.vectores.length).toBe(1);
  });

  it('voyage-code-3 mock devuelve vectores deterministas', async () => {
    const b = crearBackend({ backend: 'voyage-code-3', mock: true });
    const r = await b.embeddear({ textos: ['code'], familia: 'code' });
    expect(r.vectores.length).toBe(1);
  });

  it('snowflake-arctic-embed2 mock devuelve dim 1024', async () => {
    const b = crearBackend({ backend: 'snowflake-arctic-embed2', mock: true });
    const r = await b.embeddear({ textos: ['x', 'y'], familia: 'text' });
    expect(r.dim).toBe(1024);
    expect(r.vectores.length).toBe(2);
    expect(r.modelo).toBe('snowflake-arctic-embed2:cloud');
  });

  it('bge-m3 mock devuelve dim 1024 y familias=text', async () => {
    const b = crearBackend({ backend: 'bge-m3', mock: true });
    expect(b.familias).toEqual(['text']);
    const r = await b.embeddear({ textos: ['z'], familia: 'text' });
    expect(r.dim).toBe(1024);
  });

  it('determinismo: misma entrada → mismo vector en mocks genéricos', async () => {
    const b1 = crearBackend({ backend: 'snowflake-arctic-embed2', mock: true });
    const b2 = crearBackend({ backend: 'snowflake-arctic-embed2', mock: true });
    const r1 = await b1.embeddear({ textos: ['determinismo'], familia: 'text' });
    const r2 = await b2.embeddear({ textos: ['determinismo'], familia: 'text' });
    expect(r1.vectores[0]).toEqual(r2.vectores[0]);
  });
});
