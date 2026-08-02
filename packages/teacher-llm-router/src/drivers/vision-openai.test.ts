/**
 * Tests del adaptador `DriverLLMVision` para OpenAI.
 *
 * Endpoint: POST https://api.openai.com/v1/chat/completions
 * Shape verificado: `content: [{type:"image_url",image_url:{url:"data:...;base64,..."}}, {type:"text",text:"..."}]`.
 */

import type { LookupSeguro } from '@uni-686f6c61/core';
import { CODIGOS_ERROR, esErrorTipado } from '@uni-686f6c61/core';
import { describe, expect, it } from 'vitest';
import { crearDriverVisionOpenAI } from './vision-openai.js';

function lookupOk(): LookupSeguro {
  return async () => [{ address: '151.101.1.5', family: 4 }];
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
      const auth = headers.get('authorization');
      opciones.captura.authorization = auth === null ? undefined : auth;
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
  id: 'chatcmpl-1',
  object: 'chat.completion',
  model: 'gpt-5',
  choices: [
    {
      index: 0,
      message: { role: 'assistant', content: 'Diagrama de A* con 4 nodos.' },
      finish_reason: 'stop',
    },
  ],
  usage: { prompt_tokens: 30, completion_tokens: 12, total_tokens: 42 },
};

describe('crearDriverVisionOpenAI', () => {
  it('happy: POST /v1/chat/completions con Authorization Bearer', async () => {
    const captura: CapturaRequest = {};
    const drv = crearDriverVisionOpenAI({
      apiKey: 'sk-openai-LARGA',
      fetch: fetchFake({ body: RESPUESTA_OK, captura }),
      lookup: lookupOk(),
    });
    const r = await drv.chatConImagen({
      modelo: 'gpt-5',
      texto: 'Describe',
      imagen: { blob: PNG_DUMMY, mime: 'image/png' },
    });
    expect(captura.url).toBe('https://api.openai.com/v1/chat/completions');
    expect(captura.method).toBe('POST');
    expect(captura.authorization).toBe('Bearer sk-openai-LARGA');
    expect(r.texto).toBe('Diagrama de A* con 4 nodos.');
    expect(r.tokensEntrada).toBe(30);
    expect(r.tokensSalida).toBe(12);
    expect(r.modeloUsado).toBe('gpt-5');
    expect(r.proveedor).toBe('openai');
  });

  it('serializa imagen como image_url con data URI base64', async () => {
    const captura: CapturaRequest = {};
    const drv = crearDriverVisionOpenAI({
      apiKey: 'sk-openai',
      fetch: fetchFake({ body: RESPUESTA_OK, captura }),
      lookup: lookupOk(),
    });
    await drv.chatConImagen({
      modelo: 'gpt-5',
      texto: '¿Qué ves?',
      imagen: { blob: PNG_DUMMY, mime: 'image/png' },
    });
    const body = captura.bodyJson as {
      readonly model: string;
      readonly messages: ReadonlyArray<{
        readonly role: string;
        readonly content: ReadonlyArray<
          { type: 'text'; text: string } | { type: 'image_url'; image_url: { url: string } }
        >;
      }>;
    };
    expect(body.model).toBe('gpt-5');
    expect(body.messages[0]?.role).toBe('user');
    expect(body.messages[0]?.content).toHaveLength(2);
    const b0 = body.messages[0]?.content[0];
    const b1 = body.messages[0]?.content[1];
    expect(b0?.type).toBe('image_url');
    if (b0 !== undefined && b0.type === 'image_url') {
      expect(b0.image_url.url).toMatch(/^data:image\/png;base64,/);
    }
    expect(b1?.type).toBe('text');
    if (b1 !== undefined && b1.type === 'text') {
      expect(b1.text).toBe('¿Qué ves?');
    }
  });

  it('401 → LLM_PROVEEDOR_FALLO', async () => {
    const drv = crearDriverVisionOpenAI({
      apiKey: 'sk-mal',
      fetch: fetchFake({ status: 401, body: { error: { message: 'no' } } }),
      lookup: lookupOk(),
    });
    try {
      await drv.chatConImagen({
        modelo: 'gpt-5',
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

  it('timeout (señal abort) → LLM_PROVEEDOR_FALLO', async () => {
    const fetchLento = (async (_url: string | URL, init?: RequestInit): Promise<Response> => {
      const signal = init?.signal;
      await new Promise<void>((_resolve, reject) => {
        if (signal !== undefined) {
          signal.addEventListener('abort', () => reject(new Error('aborted')));
        }
      });
      return new Response('nunca');
    }) as typeof globalThis.fetch;
    const drv = crearDriverVisionOpenAI({
      apiKey: 'sk',
      fetch: fetchLento,
      lookup: lookupOk(),
      timeoutMs: 50,
    });
    try {
      await drv.chatConImagen({
        modelo: 'gpt-5',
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
    const drv = crearDriverVisionOpenAI({
      apiKey: 'sk',
      fetch: fetchFake({ body: { id: 'x' } }),
      lookup: lookupOk(),
    });
    try {
      await drv.chatConImagen({
        modelo: 'gpt-5',
        texto: 'x',
        imagen: { blob: PNG_DUMMY, mime: 'image/png' },
      });
      throw new Error('no lanzó');
    } catch (e: unknown) {
      if (!esErrorTipado(e)) throw e;
      expect(e.codigo).toBe(CODIGOS_ERROR.LLM_PROVEEDOR_FALLO);
    }
  });

  it('choices[0].message.content vacío → LLM_PROVEEDOR_FALLO', async () => {
    const drv = crearDriverVisionOpenAI({
      apiKey: 'sk',
      fetch: fetchFake({
        body: { choices: [{ message: { content: null }, finish_reason: 'stop' }] },
      }),
      lookup: lookupOk(),
    });
    try {
      await drv.chatConImagen({
        modelo: 'gpt-5',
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
    const previo = process.env['OPENAI_API_KEY'];
    delete process.env['OPENAI_API_KEY'];
    try {
      const drv = crearDriverVisionOpenAI({
        fetch: fetchFake({ body: RESPUESTA_OK }),
        lookup: lookupOk(),
      });
      try {
        await drv.chatConImagen({
          modelo: 'gpt-5',
          texto: 'x',
          imagen: { blob: PNG_DUMMY, mime: 'image/png' },
        });
        throw new Error('no lanzó');
      } catch (e: unknown) {
        if (!esErrorTipado(e)) throw e;
        expect(e.codigo).toBe(CODIGOS_ERROR.MISSING_API_KEY);
      }
    } finally {
      if (previo !== undefined) process.env['OPENAI_API_KEY'] = previo;
    }
  });
});
