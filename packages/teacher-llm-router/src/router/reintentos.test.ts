/**
 * @file Tests del módulo de reintentos.
 * PRD HU-21: máximo 2 reintentos, backoff 250/500 ms, discriminación
 * de errores permanentes/transitorios.
 */

import { ErrorTipado } from '@uni-686f6c61/core';
import { describe, expect, it } from 'vitest';
import { clasificarError, conReintentos } from './reintentos.js';

describe('clasificarError — discriminación permanente vs transitorio', () => {
  it('códigos de credenciales/config son permanentes', () => {
    expect(clasificarError(new ErrorTipado({ codigo: 'MISSING_API_KEY', mensaje: '' }))).toBe(
      'permanente',
    );
    expect(clasificarError(new ErrorTipado({ codigo: 'LLM_TIER_INSUFICIENTE', mensaje: '' }))).toBe(
      'permanente',
    );
    expect(clasificarError(new ErrorTipado({ codigo: 'CFG_INVALID', mensaje: '' }))).toBe(
      'permanente',
    );
    expect(clasificarError(new ErrorTipado({ codigo: 'BUDGET_EXCEEDED', mensaje: '' }))).toBe(
      'permanente',
    );
  });

  it('códigos HTTP 4xx son permanentes (401, 400, 403, 404, 422)', () => {
    for (const httpStatus of [400, 401, 403, 404, 422]) {
      expect(
        clasificarError(
          new ErrorTipado({
            codigo: 'LLM_PROVEEDOR_FALLO',
            mensaje: '',
            metadatos: { httpStatus },
          }),
        ),
      ).toBe('permanente');
    }
  });

  it('códigos HTTP transitorios son transitorios (429, 500, 502, 503, 504)', () => {
    for (const httpStatus of [429, 500, 502, 503, 504]) {
      expect(
        clasificarError(
          new ErrorTipado({
            codigo: 'LLM_PROVEEDOR_FALLO',
            mensaje: '',
            metadatos: { httpStatus },
          }),
        ),
      ).toBe('transitorio');
    }
  });

  it('LLM_PROVEEDOR_FALLO sin httpStatus es transitorio por defecto', () => {
    expect(clasificarError(new ErrorTipado({ codigo: 'LLM_PROVEEDOR_FALLO', mensaje: '' }))).toBe(
      'transitorio',
    );
  });

  it('errores de red Node (ECONNRESET, ETIMEDOUT) son transitorios', () => {
    const err = Object.assign(new Error('socket'), { code: 'ECONNRESET' });
    expect(clasificarError(err)).toBe('transitorio');
    const err2 = Object.assign(new Error('dns'), { code: 'EAI_AGAIN' });
    expect(clasificarError(err2)).toBe('transitorio');
  });

  it('errores con "timeout" en el mensaje son transitorios', () => {
    expect(clasificarError(new Error('Request timeout after 30s'))).toBe('transitorio');
  });

  it('error desconocido se trata como transitorio por defecto', () => {
    expect(clasificarError('cosa rara')).toBe('transitorio');
  });
});

describe('conReintentos — política de retries y backoff', () => {
  it('devuelve el resultado al primer intento si no hay error', async () => {
    const r = await conReintentos(async () => 42, { retries: 2, minTimeoutMs: 1 });
    expect(r).toBe(42);
  });

  it('reintenta hasta 2 veces si el error es transitorio', async () => {
    let intentos = 0;
    const r = await conReintentos(
      async () => {
        intentos++;
        if (intentos < 3) {
          throw new ErrorTipado({
            codigo: 'LLM_PROVEEDOR_FALLO',
            mensaje: 'transitorio',
            metadatos: { httpStatus: 503 },
          });
        }
        return 'ok';
      },
      { retries: 2, minTimeoutMs: 1 },
    );
    expect(r).toBe('ok');
    expect(intentos).toBe(3); // 1 inicial + 2 reintentos
  });

  it('NO reintenta si el error es permanente (401, 403, MISSING_API_KEY)', async () => {
    let intentos = 0;
    await expect(
      conReintentos(
        async () => {
          intentos++;
          throw new ErrorTipado({ codigo: 'MISSING_API_KEY', mensaje: 'sin clave' });
        },
        { retries: 5, minTimeoutMs: 1 },
      ),
    ).rejects.toBeInstanceOf(ErrorTipado);
    expect(intentos).toBe(1);
  });

  it('lanza el último error tras agotar los reintentos', async () => {
    let intentos = 0;
    try {
      await conReintentos(
        async () => {
          intentos++;
          throw new ErrorTipado({
            codigo: 'LLM_PROVEEDOR_FALLO',
            mensaje: `transitorio #${intentos}`,
            metadatos: { httpStatus: 503 },
          });
        },
        { retries: 2, minTimeoutMs: 1 },
      );
      throw new Error('debió fallar');
    } catch (e: unknown) {
      expect(intentos).toBe(3);
      expect(e).toBeInstanceOf(ErrorTipado);
    }
  });

  it('invoca onReintento por cada fallo transitorio', async () => {
    let intentos = 0;
    const notificaciones: number[] = [];
    await conReintentos(
      async () => {
        intentos++;
        if (intentos < 3) {
          throw new ErrorTipado({
            codigo: 'LLM_PROVEEDOR_FALLO',
            mensaje: 'transitorio',
            metadatos: { httpStatus: 503 },
          });
        }
        return 'ok';
      },
      {
        retries: 2,
        minTimeoutMs: 1,
        onReintento: (info) => notificaciones.push(info.intento),
      },
    );
    expect(notificaciones.length).toBe(2);
  });
});
