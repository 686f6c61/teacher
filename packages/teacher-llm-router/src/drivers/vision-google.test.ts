/**
 * Tests del adaptador `DriverLLMVision` para Google Gemini.
 *
 * Endpoint: POST https://generativelanguage.googleapis.com/v1beta/models/{m}:generateContent?key=<key>
 * Shape verificado online 2026-05-13 contra ai.google.dev/api/generate-content.
 */

import type { LookupSeguro } from '@uni-686f6c61/core';
import { CODIGOS_ERROR, esErrorTipado } from '@uni-686f6c61/core';
import { describe, expect, it } from 'vitest';
import { crearDriverVisionGoogle } from './vision-google.js';

function lookupOk(): LookupSeguro {
  return async () => [{ address: '142.250.179.106', family: 4 }];
}

interface CapturaRequest {
  url?: string;
  method?: string;
  authorization?: string;
  bodyJson?: unknown;
}

function fetchFake(opciones: {
  status?: number;
  body?: unknown;
  captura?: CapturaRequest;
}): typeof globalThis.fetch {
  return (async (url: string | URL, init?: RequestInit): Promise<Response> => {
    if (opciones.captura !== undefined) {
      opciones.captura.url = typeof url === 'string' ? url : url.toString();
      opciones.captura.method = init?.method;
      const headers = new Headers(init?.headers);
      const a = headers.get('authorization');
      opciones.captura.authorization = a === null ? undefined : a;
      if (typeof init?.body === 'string') {
        try {
          opciones.captura.bodyJson = JSON.parse(init.body);
        } catch {
          opciones.captura.bodyJson = init.body;
        }
      }
    }
    return new Response(JSON.stringify(opciones.body ?? {}), {
      status: opciones.status ?? 200,
      headers: { 'content-type': 'application/json' },
    });
  }) as typeof globalThis.fetch;
}

const PNG_DUMMY = Uint8Array.from([0x89, 0x50, 0x4e, 0x47]);

const RESPUESTA_OK = {
  candidates: [
    {
      content: {
        role: 'model',
        parts: [{ text: 'Diagrama de A* con 4 nodos.' }],
      },
      finishReason: 'STOP',
      index: 0,
    },
  ],
  usageMetadata: {
    promptTokenCount: 25,
    candidatesTokenCount: 12,
    totalTokenCount: 37,
  },
  modelVersion: 'gemini-3-flash-preview',
};

describe('crearDriverVisionGoogle', () => {
  it('happy: POST con key en query string, sin Authorization header', async () => {
    const captura: CapturaRequest = {};
    const drv = crearDriverVisionGoogle({
      apiKey: 'AIza-LARGA',
      fetch: fetchFake({ body: RESPUESTA_OK, captura }),
      lookup: lookupOk(),
    });
    const r = await drv.chatConImagen({
      modelo: 'gemini-3-flash-preview',
      texto: 'Describe',
      imagen: { blob: PNG_DUMMY, mime: 'image/png' },
    });
    expect(captura.url).toBe(
      'https://generativelanguage.googleapis.com/v1beta/models/gemini-3-flash-preview:generateContent?key=AIza-LARGA',
    );
    expect(captura.method).toBe('POST');
    expect(captura.authorization).toBeUndefined();
    expect(r.texto).toBe('Diagrama de A* con 4 nodos.');
    expect(r.tokensEntrada).toBe(25);
    expect(r.tokensSalida).toBe(12);
    expect(r.proveedor).toBe('google');
  });

  it('serializa imagen como inline_data con mime_type y base64', async () => {
    const captura: CapturaRequest = {};
    const drv = crearDriverVisionGoogle({
      apiKey: 'AIza',
      fetch: fetchFake({ body: RESPUESTA_OK, captura }),
      lookup: lookupOk(),
    });
    await drv.chatConImagen({
      modelo: 'gemini-2.5-pro',
      texto: '¿Qué ves?',
      imagen: { blob: PNG_DUMMY, mime: 'image/png' },
    });
    const body = captura.bodyJson as {
      readonly contents: ReadonlyArray<{
        readonly parts: ReadonlyArray<
          { inline_data: { mime_type: string; data: string } } | { text: string }
        >;
      }>;
    };
    expect(body.contents).toHaveLength(1);
    const partes = body.contents[0]?.parts;
    expect(partes).toHaveLength(2);
    const p0 = partes?.[0];
    const p1 = partes?.[1];
    if (p0 !== undefined && 'inline_data' in p0) {
      expect(p0.inline_data.mime_type).toBe('image/png');
      expect(p0.inline_data.data).toMatch(/^[A-Za-z0-9+/=]+$/);
    } else {
      throw new Error('parte 0 no es inline_data');
    }
    if (p1 !== undefined && 'text' in p1) {
      expect(p1.text).toBe('¿Qué ves?');
    } else {
      throw new Error('parte 1 no es text');
    }
  });

  it('400 con API_KEY_INVALID → LLM_PROVEEDOR_FALLO con sugerencia GEMINI_API_KEY (B4)', async () => {
    const drv = crearDriverVisionGoogle({
      apiKey: 'mala',
      fetch: fetchFake({
        status: 400,
        body: { error: { code: 400, status: 'INVALID_ARGUMENT', message: 'API_KEY_INVALID' } },
      }),
      lookup: lookupOk(),
    });
    try {
      await drv.chatConImagen({
        modelo: 'gemini-3-flash-preview',
        texto: 'x',
        imagen: { blob: PNG_DUMMY, mime: 'image/png' },
      });
      throw new Error('no lanzó');
    } catch (e: unknown) {
      if (!esErrorTipado(e)) throw e;
      expect(e.codigo).toBe(CODIGOS_ERROR.LLM_PROVEEDOR_FALLO);
      expect(e.metadatos?.status).toBe(400);
      // Cierre TD-UX-GEMINI-WARN-01.
      expect(e.message).toContain('GOOGLE_API_KEY');
      expect(e.message).toContain('GEMINI_API_KEY');
      expect(e.metadatos?.sugerenciaRenombrarEnvVar).toBe(true);
    }
  });

  it('timeout → LLM_PROVEEDOR_FALLO', async () => {
    const fetchLento = (async (_url: string | URL, init?: RequestInit): Promise<Response> => {
      const signal = init?.signal;
      await new Promise<void>((_resolve, reject) => {
        if (signal !== undefined) {
          signal.addEventListener('abort', () => reject(new Error('aborted')));
        }
      });
      return new Response('nunca');
    }) as typeof globalThis.fetch;
    const drv = crearDriverVisionGoogle({
      apiKey: 'x',
      fetch: fetchLento,
      lookup: lookupOk(),
      timeoutMs: 50,
    });
    try {
      await drv.chatConImagen({
        modelo: 'gemini-3-flash-preview',
        texto: 'x',
        imagen: { blob: PNG_DUMMY, mime: 'image/png' },
      });
      throw new Error('no lanzó');
    } catch (e: unknown) {
      if (!esErrorTipado(e)) throw e;
      expect(e.codigo).toBe(CODIGOS_ERROR.LLM_PROVEEDOR_FALLO);
    }
  });

  it('body sin candidates → LLM_PROVEEDOR_FALLO', async () => {
    const drv = crearDriverVisionGoogle({
      apiKey: 'x',
      fetch: fetchFake({ body: { modelVersion: 'x' } }),
      lookup: lookupOk(),
    });
    try {
      await drv.chatConImagen({
        modelo: 'gemini-3-flash-preview',
        texto: 'x',
        imagen: { blob: PNG_DUMMY, mime: 'image/png' },
      });
      throw new Error('no lanzó');
    } catch (e: unknown) {
      if (!esErrorTipado(e)) throw e;
      expect(e.codigo).toBe(CODIGOS_ERROR.LLM_PROVEEDOR_FALLO);
    }
  });

  it('candidates[0].content.parts sin text → LLM_PROVEEDOR_FALLO', async () => {
    const drv = crearDriverVisionGoogle({
      apiKey: 'x',
      fetch: fetchFake({
        body: {
          candidates: [{ content: { role: 'model', parts: [{ functionCall: { name: 'x' } }] } }],
        },
      }),
      lookup: lookupOk(),
    });
    try {
      await drv.chatConImagen({
        modelo: 'gemini-3-flash-preview',
        texto: 'x',
        imagen: { blob: PNG_DUMMY, mime: 'image/png' },
      });
      throw new Error('no lanzó');
    } catch (e: unknown) {
      if (!esErrorTipado(e)) throw e;
      expect(e.codigo).toBe(CODIGOS_ERROR.LLM_PROVEEDOR_FALLO);
    }
  });

  it('sin API key → MISSING_API_KEY', async () => {
    const previo = process.env['GOOGLE_API_KEY'];
    delete process.env['GOOGLE_API_KEY'];
    try {
      const drv = crearDriverVisionGoogle({
        fetch: fetchFake({ body: RESPUESTA_OK }),
        lookup: lookupOk(),
      });
      try {
        await drv.chatConImagen({
          modelo: 'gemini-3-flash-preview',
          texto: 'x',
          imagen: { blob: PNG_DUMMY, mime: 'image/png' },
        });
        throw new Error('no lanzó');
      } catch (e: unknown) {
        if (!esErrorTipado(e)) throw e;
        expect(e.codigo).toBe(CODIGOS_ERROR.MISSING_API_KEY);
      }
    } finally {
      if (previo !== undefined) process.env['GOOGLE_API_KEY'] = previo;
    }
  });

  it('rechaza modelo con caracteres inválidos en el path (defensa anti-inyección)', async () => {
    const drv = crearDriverVisionGoogle({
      apiKey: 'x',
      fetch: fetchFake({ body: RESPUESTA_OK }),
      lookup: lookupOk(),
    });
    try {
      await drv.chatConImagen({
        modelo: 'gemini/../malicia',
        texto: 'x',
        imagen: { blob: PNG_DUMMY, mime: 'image/png' },
      });
      throw new Error('no lanzó');
    } catch (e: unknown) {
      if (!esErrorTipado(e)) throw e;
      expect(e.codigo).toBe(CODIGOS_ERROR.LLM_PROVEEDOR_FALLO);
    }
  });
});
