/**
 * Tests del adaptador `DriverLLMVision` para OpenRouter.
 *
 * Endpoint: POST https://openrouter.ai/api/v1/chat/completions
 * Shape compat OpenAI (verificado online vía openrouter.ai/api/v1/models
 * en bloque A2 y por catálogo público).
 */

import type { LookupSeguro } from '@uni-686f6c61/core';
import { CODIGOS_ERROR, esErrorTipado } from '@uni-686f6c61/core';
import { describe, expect, it } from 'vitest';
import { crearDriverVisionOpenRouter } from './vision-openrouter.js';

function lookupOk(): LookupSeguro {
  return async () => [{ address: '104.18.32.47', family: 4 }];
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
  id: 'or-1',
  model: 'anthropic/claude-opus-4.7',
  choices: [
    {
      message: { role: 'assistant', content: 'Diagrama de A* con 4 nodos.' },
      finish_reason: 'stop',
    },
  ],
  usage: { prompt_tokens: 31, completion_tokens: 12 },
};

describe('crearDriverVisionOpenRouter', () => {
  it('happy: POST /api/v1/chat/completions con Authorization Bearer', async () => {
    const captura: CapturaRequest = {};
    const drv = crearDriverVisionOpenRouter({
      apiKey: 'sk-or-LARGA',
      fetch: fetchFake({ body: RESPUESTA_OK, captura }),
      lookup: lookupOk(),
    });
    const r = await drv.chatConImagen({
      modelo: 'anthropic/claude-opus-4.7',
      texto: 'Describe',
      imagen: { blob: PNG_DUMMY, mime: 'image/png' },
    });
    expect(captura.url).toBe('https://openrouter.ai/api/v1/chat/completions');
    expect(captura.method).toBe('POST');
    expect(captura.authorization).toBe('Bearer sk-or-LARGA');
    expect(r.texto).toBe('Diagrama de A* con 4 nodos.');
    expect(r.tokensEntrada).toBe(31);
    expect(r.tokensSalida).toBe(12);
    expect(r.proveedor).toBe('openrouter');
  });

  it('serializa imagen como image_url con data URI (shape OpenAI)', async () => {
    const captura: CapturaRequest = {};
    const drv = crearDriverVisionOpenRouter({
      apiKey: 'sk-or',
      fetch: fetchFake({ body: RESPUESTA_OK, captura }),
      lookup: lookupOk(),
    });
    await drv.chatConImagen({
      modelo: 'openai/gpt-5',
      texto: '¿Qué ves?',
      imagen: { blob: PNG_DUMMY, mime: 'image/png' },
    });
    const body = captura.bodyJson as {
      readonly messages: ReadonlyArray<{
        readonly content: ReadonlyArray<
          { type: 'image_url'; image_url: { url: string } } | { type: 'text'; text: string }
        >;
      }>;
    };
    const b0 = body.messages[0]?.content[0];
    if (b0 !== undefined && b0.type === 'image_url') {
      expect(b0.image_url.url).toMatch(/^data:image\/png;base64,/);
    } else {
      throw new Error('content[0] no es image_url');
    }
  });

  it('401 → LLM_PROVEEDOR_FALLO con status', async () => {
    const drv = crearDriverVisionOpenRouter({
      apiKey: 'mala',
      fetch: fetchFake({ status: 401, body: { error: 'no' } }),
      lookup: lookupOk(),
    });
    try {
      await drv.chatConImagen({
        modelo: 'openai/gpt-5',
        texto: 'x',
        imagen: { blob: PNG_DUMMY, mime: 'image/png' },
      });
      throw new Error('no lanzó');
    } catch (e: unknown) {
      if (!esErrorTipado(e)) throw e;
      expect(e.codigo).toBe(CODIGOS_ERROR.LLM_PROVEEDOR_FALLO);
      expect(e.metadatos?.status).toBe(401);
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
    const drv = crearDriverVisionOpenRouter({
      apiKey: 'sk-or',
      fetch: fetchLento,
      lookup: lookupOk(),
      timeoutMs: 50,
    });
    try {
      await drv.chatConImagen({
        modelo: 'openai/gpt-5',
        texto: 'x',
        imagen: { blob: PNG_DUMMY, mime: 'image/png' },
      });
      throw new Error('no lanzó');
    } catch (e: unknown) {
      if (!esErrorTipado(e)) throw e;
      expect(e.codigo).toBe(CODIGOS_ERROR.LLM_PROVEEDOR_FALLO);
    }
  });

  it('body sin choices → LLM_PROVEEDOR_FALLO', async () => {
    const drv = crearDriverVisionOpenRouter({
      apiKey: 'sk-or',
      fetch: fetchFake({ body: { id: 'x' } }),
      lookup: lookupOk(),
    });
    try {
      await drv.chatConImagen({
        modelo: 'openai/gpt-5',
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
    const previo = process.env['OPENROUTER_API_KEY'];
    delete process.env['OPENROUTER_API_KEY'];
    try {
      const drv = crearDriverVisionOpenRouter({
        fetch: fetchFake({ body: RESPUESTA_OK }),
        lookup: lookupOk(),
      });
      try {
        await drv.chatConImagen({
          modelo: 'openai/gpt-5',
          texto: 'x',
          imagen: { blob: PNG_DUMMY, mime: 'image/png' },
        });
        throw new Error('no lanzó');
      } catch (e: unknown) {
        if (!esErrorTipado(e)) throw e;
        expect(e.codigo).toBe(CODIGOS_ERROR.MISSING_API_KEY);
      }
    } finally {
      if (previo !== undefined) process.env['OPENROUTER_API_KEY'] = previo;
    }
  });
});
