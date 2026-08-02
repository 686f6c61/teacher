/**
 * @module @uni-686f6c61/teacher-bibliography/providers/crossref.test
 *
 * Tests del proveedor Crossref con `fetch` mock inyectado. Cubre:
 *   - éxito 200 con DOI: mapeo a MetadataReferencia.
 *   - 404 → null (caller convierte a "encontrada: false").
 *   - 429 → KB_BIB_RATE_LIMITED con sugerencia acotada [1, 300] s
 *     incluso si Retry-After viene con 999999 (TM-BIB-06).
 *   - 5xx → KB_BIB_PROVIDER_UNAVAILABLE.
 *   - User-Agent polite si email válido; genérico si CRLF (TM-BIB-11).
 *   - JSON malformado → KB_BIB_PROVIDER_UNAVAILABLE.
 */

import { CODIGOS_ERROR, esErrorTipado } from '@uni-686f6c61/core';
import type { LookupSeguro } from '@uni-686f6c61/teacher-kb';
import { describe, expect, it } from 'vitest';
import { consultarCrossref } from './crossref.js';

const LOOKUP_SEGURO: LookupSeguro = async (_hostname, _opts) => [{ address: '8.8.8.8', family: 4 }];

function crearFetchMock(
  respuestas: ReadonlyArray<{ status: number; body: string; headers?: Record<string, string> }>,
): typeof globalThis.fetch {
  let i = 0;
  return (async (_url: string, _init?: RequestInit) => {
    const r = respuestas[i] ?? respuestas[respuestas.length - 1];
    i += 1;
    if (r === undefined) throw new Error('sin respuesta mock');
    return {
      status: r.status,
      headers: new Headers(r.headers ?? { 'content-type': 'application/json' }),
      body: new ReadableStream({
        start(controller) {
          controller.enqueue(new TextEncoder().encode(r.body));
          controller.close();
        },
      }),
    } as unknown as Response;
  }) as unknown as typeof globalThis.fetch;
}

const RESPUESTA_OK = {
  status: 200,
  body: JSON.stringify({
    status: 'ok',
    message: {
      DOI: '10.1145/3372297.3417263',
      type: 'journal-article',
      title: ['Algoritmos cuánticos'],
      author: [
        { family: 'García', given: 'María' },
        { family: 'López', given: 'Antonio' },
      ],
      'container-title': ['IEEE TQC'],
      volume: '12',
      page: '100-110',
      issued: { 'date-parts': [[2023]] },
    },
  }),
};

describe('consultarCrossref', () => {
  it('mapea una respuesta 200 a MetadataReferencia', async () => {
    const fetchMock = crearFetchMock([RESPUESTA_OK]);
    const out = await consultarCrossref('10.1145/3372297.3417263', {
      fetch: fetchMock,
      lookup: LOOKUP_SEGURO,
    });
    expect(out).not.toBeNull();
    expect(out?.titulo).toBe('Algoritmos cuánticos');
    expect(out?.tipo).toBe('article');
    expect(out?.autores).toHaveLength(2);
    expect(out?.anio).toBe(2023);
    expect(out?.revista).toBe('IEEE TQC');
  });

  it('devuelve null en 404', async () => {
    const fetchMock = crearFetchMock([{ status: 404, body: '' }]);
    const out = await consultarCrossref('10.9999/inexistente', {
      fetch: fetchMock,
      lookup: LOOKUP_SEGURO,
    });
    expect(out).toBeNull();
  });

  it('lanza KB_BIB_RATE_LIMITED con sugerencia ≤ 300 s aunque Retry-After sea 999999 (TM-BIB-06)', async () => {
    const fetchMock = crearFetchMock([
      { status: 429, body: '', headers: { 'retry-after': '999999' } },
    ]);
    try {
      await consultarCrossref('10.1145/x', { fetch: fetchMock, lookup: LOOKUP_SEGURO });
      throw new Error('Esperaba excepción');
    } catch (err) {
      expect(esErrorTipado(err)).toBe(true);
      if (esErrorTipado(err)) {
        expect(err.codigo).toBe(CODIGOS_ERROR.KB_BIB_RATE_LIMITED);
        expect(err.metadatos['retryAfterS']).toBe(300);
        expect(err.message).toContain('300');
      }
    }
  });

  it('lanza KB_BIB_PROVIDER_UNAVAILABLE en 503', async () => {
    const fetchMock = crearFetchMock([{ status: 503, body: '' }]);
    try {
      await consultarCrossref('10.1145/x', { fetch: fetchMock, lookup: LOOKUP_SEGURO });
      throw new Error('Esperaba excepción');
    } catch (err) {
      expect(esErrorTipado(err)).toBe(true);
      if (esErrorTipado(err)) {
        expect(err.codigo).toBe(CODIGOS_ERROR.KB_BIB_PROVIDER_UNAVAILABLE);
      }
    }
  });

  it('lanza KB_BIB_PROVIDER_UNAVAILABLE con JSON malformado y NO incluye el cuerpo en el mensaje', async () => {
    const fetchMock = crearFetchMock([{ status: 200, body: '{ malformed' }]);
    try {
      await consultarCrossref('10.1145/x', { fetch: fetchMock, lookup: LOOKUP_SEGURO });
      throw new Error('Esperaba excepción');
    } catch (err) {
      if (esErrorTipado(err)) {
        expect(err.codigo).toBe(CODIGOS_ERROR.KB_BIB_PROVIDER_UNAVAILABLE);
        expect(err.message).not.toContain('malformed');
      }
    }
  });

  it('User-Agent polite si el email valida, genérico si CRLF (TM-BIB-11)', async () => {
    let agenteEnviado = '';
    const fetchMock = (async (_url: string, init?: RequestInit) => {
      const headers = (init?.headers ?? []) as Array<[string, string]>;
      const par = headers.find(([k]) => k.toLowerCase() === 'user-agent');
      agenteEnviado = par ? par[1] : '';
      return {
        status: 200,
        headers: new Headers({ 'content-type': 'application/json' }),
        body: new ReadableStream({
          start(controller) {
            controller.enqueue(new TextEncoder().encode(RESPUESTA_OK.body));
            controller.close();
          },
        }),
      } as unknown as Response;
    }) as unknown as typeof globalThis.fetch;
    await consultarCrossref('10.1145/x', {
      fetch: fetchMock,
      lookup: LOOKUP_SEGURO,
      contactEmail: 'contact@uni-686f6c61.dev',
    });
    expect(agenteEnviado).toContain('mailto:contact@uni-686f6c61.dev');
    await consultarCrossref('10.1145/x', {
      fetch: fetchMock,
      lookup: LOOKUP_SEGURO,
      contactEmail: 'a@b.com\r\nX-Inject: foo',
    });
    expect(agenteEnviado).not.toContain('X-Inject');
    expect(agenteEnviado).not.toContain('mailto:');
  });
});
