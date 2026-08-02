/**
 * Tests del descubridor de modelos Google Gemini
 * (`GET https://generativelanguage.googleapis.com/v1beta/models?key=<key>`).
 *
 * Particularidad: la API key va en query string. NO se pasa por header.
 * Eso implica que esta llamada NO requiere `permitirHeadersAuth: true`
 * en safeFetch — verificado por un test específico.
 */

import type { LookupSeguro } from '@uni-686f6c61/core';
import { CODIGOS_ERROR, esErrorTipado } from '@uni-686f6c61/core';
import { describe, expect, it } from 'vitest';
import { crearDescubridorGoogle } from './google.js';

function lookupOk(): LookupSeguro {
  return async () => [{ address: '142.250.78.106', family: 4 }];
}

function fetchOk(body: string, status = 200): typeof globalThis.fetch {
  return (async () =>
    new Response(body, {
      status,
      headers: { 'content-type': 'application/json' },
    })) as typeof globalThis.fetch;
}

describe('crearDescubridorGoogle', () => {
  it('happy: parsea la lista y devuelve modelos', async () => {
    const cuerpo = JSON.stringify({
      models: [
        {
          name: 'models/gemini-1.5-pro',
          displayName: 'Gemini 1.5 Pro',
          inputTokenLimit: 2097152,
          supportedGenerationMethods: ['generateContent', 'countTokens'],
        },
        {
          name: 'models/gemini-1.5-flash',
          displayName: 'Gemini 1.5 Flash',
          inputTokenLimit: 1048576,
          supportedGenerationMethods: ['generateContent'],
        },
      ],
    });
    const desc = crearDescubridorGoogle();
    const r = await desc.listar('AIza-test', { fetch: fetchOk(cuerpo), lookup: lookupOk() });
    expect(r.modelos.length).toBe(2);
    expect(r.modelos[0]?.id).toBe('gemini-1.5-pro');
    expect(r.modelos[0]?.contextWindow).toBe(2097152);
  });

  it('la API key se pone en la query, NO en header Authorization ni x-goog-api-key', async () => {
    let urlRecibida: string | undefined;
    let auth: string | undefined;
    let xGoog: string | undefined;
    const fetchSpy = (async (url: string | URL, init?: RequestInit): Promise<Response> => {
      urlRecibida = typeof url === 'string' ? url : url.toString();
      const h = new Headers(init?.headers);
      auth = h.get('authorization') ?? undefined;
      xGoog = h.get('x-goog-api-key') ?? undefined;
      return new Response(JSON.stringify({ models: [] }), { status: 200 });
    }) as typeof globalThis.fetch;
    const desc = crearDescubridorGoogle();
    await desc.listar('AIza-XYZ', { fetch: fetchSpy, lookup: lookupOk() });
    expect(urlRecibida).toContain('key=AIza-XYZ');
    expect(auth).toBeUndefined();
    expect(xGoog).toBeUndefined();
  });

  it('elimina el prefijo "models/" del nombre canónico', async () => {
    const cuerpo = JSON.stringify({
      models: [{ name: 'models/text-embedding-004', inputTokenLimit: 2048 }],
    });
    const desc = crearDescubridorGoogle();
    const r = await desc.listar('k', { fetch: fetchOk(cuerpo), lookup: lookupOk() });
    expect(r.modelos[0]?.id).toBe('text-embedding-004');
  });

  it('400 con cuerpo API_KEY_INVALID → KB_SETUP_API_KEY_INVALIDA', async () => {
    // Gemini devuelve 400 con detalle "API_KEY_INVALID" cuando la clave
    // está mal, no 401. Tratamos ambos casos.
    const cuerpo = JSON.stringify({
      error: { code: 400, status: 'INVALID_ARGUMENT', message: 'API_KEY_INVALID' },
    });
    const desc = crearDescubridorGoogle();
    try {
      await desc.listar('AIza-mala', { fetch: fetchOk(cuerpo, 400), lookup: lookupOk() });
      throw new Error('listar no lanzó');
    } catch (e: unknown) {
      if (!esErrorTipado(e)) {
        throw e;
      }
      expect(e.codigo).toBe(CODIGOS_ERROR.KB_SETUP_API_KEY_INVALIDA);
    }
  });

  // Fase 10 B4: cierre TD-UX-GEMINI-WARN-01. El error debe incluir
  // sugerencia específica para usuarios que vienen de Google AI Studio
  // con `GEMINI_API_KEY`: la suite usa `GOOGLE_API_KEY` como nombre
  // canónico interno.
  it('400 API_KEY_INVALID: el mensaje incluye sugerencia GEMINI_API_KEY → GOOGLE_API_KEY', async () => {
    const cuerpo = JSON.stringify({
      error: { code: 400, status: 'INVALID_ARGUMENT', message: 'API_KEY_INVALID' },
    });
    const desc = crearDescubridorGoogle();
    try {
      await desc.listar('AIza-mala', { fetch: fetchOk(cuerpo, 400), lookup: lookupOk() });
      throw new Error('listar no lanzó');
    } catch (e: unknown) {
      if (!esErrorTipado(e)) throw e;
      // El mensaje debe orientar al profesor de Google AI Studio.
      expect(e.message).toContain('GOOGLE_API_KEY');
      expect(e.message).toContain('GEMINI_API_KEY');
      // Metadatos exponen la sugerencia para que los handlers de UI la
      // muestren formateada (tabla resumen, panel de errores, etc.).
      expect(e.metadatos?.sugerenciaRenombrarEnvVar).toBe(true);
    }
  });

  it('403 → KB_SETUP_API_KEY_INVALIDA', async () => {
    const desc = crearDescubridorGoogle();
    try {
      await desc.listar('AIza', { fetch: fetchOk('{}', 403), lookup: lookupOk() });
      throw new Error('listar no lanzó');
    } catch (e: unknown) {
      if (!esErrorTipado(e)) {
        throw e;
      }
      expect(e.codigo).toBe(CODIGOS_ERROR.KB_SETUP_API_KEY_INVALIDA);
    }
  });

  it('500 → KB_SETUP_PROVEEDOR_DESCUBRIMIENTO_FALLIDO', async () => {
    const desc = crearDescubridorGoogle();
    try {
      await desc.listar('k', { fetch: fetchOk('upstream', 500), lookup: lookupOk() });
      throw new Error('listar no lanzó');
    } catch (e: unknown) {
      if (!esErrorTipado(e)) {
        throw e;
      }
      expect(e.codigo).toBe(CODIGOS_ERROR.KB_SETUP_PROVEEDOR_DESCUBRIMIENTO_FALLIDO);
    }
  });

  it('JSON inválido → KB_SETUP_PROVEEDOR_DESCUBRIMIENTO_FALLIDO', async () => {
    const desc = crearDescubridorGoogle();
    try {
      await desc.listar('k', { fetch: fetchOk('bad json', 200), lookup: lookupOk() });
      throw new Error('listar no lanzó');
    } catch (e: unknown) {
      if (!esErrorTipado(e)) {
        throw e;
      }
      expect(e.codigo).toBe(CODIGOS_ERROR.KB_SETUP_PROVEEDOR_DESCUBRIMIENTO_FALLIDO);
    }
  });

  it('shape inesperado → KB_SETUP_PROVEEDOR_DESCUBRIMIENTO_FALLIDO', async () => {
    const desc = crearDescubridorGoogle();
    try {
      await desc.listar('k', {
        fetch: fetchOk(JSON.stringify({ random: 'value' }), 200),
        lookup: lookupOk(),
      });
      throw new Error('listar no lanzó');
    } catch (e: unknown) {
      if (!esErrorTipado(e)) {
        throw e;
      }
      expect(e.codigo).toBe(CODIGOS_ERROR.KB_SETUP_PROVEEDOR_DESCUBRIMIENTO_FALLIDO);
    }
  });

  it('capabilities desde campo thinking del endpoint + catálogo', async () => {
    const cuerpo = JSON.stringify({
      models: [
        {
          name: 'models/gemini-2.5-pro',
          displayName: 'Gemini 2.5 Pro',
          inputTokenLimit: 2097152,
          supportedGenerationMethods: ['generateContent'],
          thinking: true,
        },
      ],
    });
    const desc = crearDescubridorGoogle();
    const r = await desc.listar('k', { fetch: fetchOk(cuerpo), lookup: lookupOk() });
    expect(r.modelos[0]?.capabilities?.vision).toBe(true);
    expect(r.modelos[0]?.capabilities?.thinking).toBe(true);
  });

  it('si endpoint omite thinking pero catálogo lo conoce, rellena catálogo', async () => {
    const cuerpo = JSON.stringify({
      models: [
        {
          name: 'models/gemini-3-flash-preview',
          displayName: 'Gemini 3 Flash Preview',
          inputTokenLimit: 1048576,
          supportedGenerationMethods: ['generateContent'],
        },
      ],
    });
    const desc = crearDescubridorGoogle();
    const r = await desc.listar('k', { fetch: fetchOk(cuerpo), lookup: lookupOk() });
    expect(r.modelos[0]?.capabilities?.vision).toBe(true);
    expect(r.modelos[0]?.capabilities?.thinking).toBe(true);
  });

  it('modelo de embeddings → vision false en capabilities', async () => {
    const cuerpo = JSON.stringify({
      models: [
        {
          name: 'models/text-embedding-004',
          displayName: 'Text Embedding 004',
          inputTokenLimit: 2048,
          supportedGenerationMethods: ['embedContent'],
        },
      ],
    });
    const desc = crearDescubridorGoogle();
    const r = await desc.listar('k', { fetch: fetchOk(cuerpo), lookup: lookupOk() });
    expect(r.modelos[0]?.capabilities?.vision).toBe(false);
  });
});
