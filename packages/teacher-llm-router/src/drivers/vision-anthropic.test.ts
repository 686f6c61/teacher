/**
 * Tests del adaptador `DriverLLMVision` para Anthropic (Claude).
 *
 * Endpoint: POST https://api.anthropic.com/v1/messages
 * Verificado online el 2026-05-13 contra docs.anthropic.com/en/api/messages.md.
 */

import type { LookupSeguro } from '@uni-686f6c61/core';
import { CODIGOS_ERROR, esErrorTipado } from '@uni-686f6c61/core';
import { describe, expect, it } from 'vitest';
import { crearDriverVisionAnthropic } from './vision-anthropic.js';

function lookupOk(): LookupSeguro {
  return async () => [{ address: '52.27.97.49', family: 4 }];
}

interface CapturaRequest {
  url?: string;
  method?: string;
  apiKey?: string;
  version?: string;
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
      const k = headers.get('x-api-key');
      const v = headers.get('anthropic-version');
      opciones.captura.apiKey = k === null ? undefined : k;
      opciones.captura.version = v === null ? undefined : v;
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

const PNG_DUMMY = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

const RESPUESTA_OK = {
  id: 'msg_01',
  type: 'message',
  role: 'assistant',
  model: 'claude-opus-4-7',
  content: [{ type: 'text', text: 'Es un diagrama de A* con 4 nodos.' }],
  stop_reason: 'end_turn',
  usage: { input_tokens: 25, output_tokens: 12 },
};

describe('crearDriverVisionAnthropic', () => {
  it('happy: envía POST /v1/messages con headers x-api-key + anthropic-version', async () => {
    const captura: CapturaRequest = {};
    const drv = crearDriverVisionAnthropic({
      apiKey: 'sk-ant-LARGA',
      fetch: fetchFake({ body: RESPUESTA_OK, captura }),
      lookup: lookupOk(),
    });
    const r = await drv.chatConImagen({
      modelo: 'claude-opus-4-7',
      texto: 'Describe esta imagen.',
      imagen: { blob: PNG_DUMMY, mime: 'image/png' },
    });
    expect(captura.url).toBe('https://api.anthropic.com/v1/messages');
    expect(captura.method).toBe('POST');
    expect(captura.apiKey).toBe('sk-ant-LARGA');
    expect(captura.version).toBe('2023-06-01');
    expect(r.texto).toBe('Es un diagrama de A* con 4 nodos.');
    expect(r.tokensEntrada).toBe(25);
    expect(r.tokensSalida).toBe(12);
    expect(r.modeloUsado).toBe('claude-opus-4-7');
    expect(r.proveedor).toBe('anthropic');
  });

  it('serializa la imagen como content block image + base64 con media_type correcto', async () => {
    const captura: CapturaRequest = {};
    const drv = crearDriverVisionAnthropic({
      apiKey: 'sk-ant-LARGA',
      fetch: fetchFake({ body: RESPUESTA_OK, captura }),
      lookup: lookupOk(),
    });
    await drv.chatConImagen({
      modelo: 'claude-opus-4-7',
      texto: '¿Qué ves?',
      imagen: { blob: PNG_DUMMY, mime: 'image/png' },
    });
    const body = captura.bodyJson as {
      readonly model: string;
      readonly max_tokens: number;
      readonly messages: ReadonlyArray<{
        readonly role: string;
        readonly content: ReadonlyArray<
          | { type: 'text'; text: string }
          | {
              type: 'image';
              source: { type: 'base64'; media_type: string; data: string };
            }
        >;
      }>;
    };
    expect(body.model).toBe('claude-opus-4-7');
    expect(body.max_tokens).toBeGreaterThan(0);
    expect(body.messages).toHaveLength(1);
    expect(body.messages[0]?.role).toBe('user');
    expect(body.messages[0]?.content).toHaveLength(2);
    const bloque0 = body.messages[0]?.content[0];
    const bloque1 = body.messages[0]?.content[1];
    expect(bloque0?.type).toBe('image');
    if (bloque0 !== undefined && bloque0.type === 'image') {
      expect(bloque0.source.type).toBe('base64');
      expect(bloque0.source.media_type).toBe('image/png');
      expect(bloque0.source.data).toMatch(/^[A-Za-z0-9+/=]+$/);
      // Comprobamos round-trip base64.
      const recuperado = Buffer.from(bloque0.source.data, 'base64');
      expect(recuperado.length).toBe(PNG_DUMMY.length);
    }
    expect(bloque1?.type).toBe('text');
    if (bloque1 !== undefined && bloque1.type === 'text') {
      expect(bloque1.text).toBe('¿Qué ves?');
    }
  });

  it('rechaza MIME no soportado por Anthropic con LLM_PROVEEDOR_FALLO', async () => {
    const drv = crearDriverVisionAnthropic({
      apiKey: 'sk-ant',
      fetch: fetchFake({ body: RESPUESTA_OK }),
      lookup: lookupOk(),
    });
    try {
      await drv.chatConImagen({
        modelo: 'claude-opus-4-7',
        texto: 'x',
        imagen: { blob: PNG_DUMMY, mime: 'image/bmp' },
      });
      throw new Error('no lanzó');
    } catch (e: unknown) {
      if (!esErrorTipado(e)) throw e;
      expect(e.codigo).toBe(CODIGOS_ERROR.LLM_PROVEEDOR_FALLO);
    }
  });

  it('401 → LLM_PROVEEDOR_FALLO con status en metadatos', async () => {
    const drv = crearDriverVisionAnthropic({
      apiKey: 'sk-ant-mala',
      fetch: fetchFake({ status: 401, body: { type: 'error' } }),
      lookup: lookupOk(),
    });
    try {
      await drv.chatConImagen({
        modelo: 'claude-opus-4-7',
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
    const drv = crearDriverVisionAnthropic({
      apiKey: 'sk-ant',
      fetch: fetchLento,
      lookup: lookupOk(),
      timeoutMs: 50,
    });
    try {
      await drv.chatConImagen({
        modelo: 'claude-opus-4-7',
        texto: 'x',
        imagen: { blob: PNG_DUMMY, mime: 'image/png' },
      });
      throw new Error('no lanzó');
    } catch (e: unknown) {
      if (!esErrorTipado(e)) throw e;
      expect(e.codigo).toBe(CODIGOS_ERROR.LLM_PROVEEDOR_FALLO);
    }
  });

  it('body sin content → LLM_PROVEEDOR_FALLO', async () => {
    const drv = crearDriverVisionAnthropic({
      apiKey: 'sk-ant',
      fetch: fetchFake({ body: { id: 'msg', usage: {} } }),
      lookup: lookupOk(),
    });
    try {
      await drv.chatConImagen({
        modelo: 'claude-opus-4-7',
        texto: 'x',
        imagen: { blob: PNG_DUMMY, mime: 'image/png' },
      });
      throw new Error('no lanzó');
    } catch (e: unknown) {
      if (!esErrorTipado(e)) throw e;
      expect(e.codigo).toBe(CODIGOS_ERROR.LLM_PROVEEDOR_FALLO);
    }
  });

  it('content sin bloque type:"text" → LLM_PROVEEDOR_FALLO', async () => {
    const drv = crearDriverVisionAnthropic({
      apiKey: 'sk-ant',
      fetch: fetchFake({
        body: { content: [{ type: 'tool_use', id: 't1', name: 'foo', input: {} }], usage: {} },
      }),
      lookup: lookupOk(),
    });
    try {
      await drv.chatConImagen({
        modelo: 'claude-opus-4-7',
        texto: 'x',
        imagen: { blob: PNG_DUMMY, mime: 'image/png' },
      });
      throw new Error('no lanzó');
    } catch (e: unknown) {
      if (!esErrorTipado(e)) throw e;
      expect(e.codigo).toBe(CODIGOS_ERROR.LLM_PROVEEDOR_FALLO);
    }
  });

  it('lee API key desde env var por defecto', async () => {
    const previo = process.env['ANTHROPIC_API_KEY'];
    process.env['ANTHROPIC_API_KEY'] = 'sk-ant-env-LARGA';
    try {
      const captura: CapturaRequest = {};
      const drv = crearDriverVisionAnthropic({
        fetch: fetchFake({ body: RESPUESTA_OK, captura }),
        lookup: lookupOk(),
      });
      await drv.chatConImagen({
        modelo: 'claude-opus-4-7',
        texto: 'x',
        imagen: { blob: PNG_DUMMY, mime: 'image/png' },
      });
      expect(captura.apiKey).toBe('sk-ant-env-LARGA');
    } finally {
      if (previo === undefined) delete process.env['ANTHROPIC_API_KEY'];
      else process.env['ANTHROPIC_API_KEY'] = previo;
    }
  });

  it('sin API key ni env var → MISSING_API_KEY', async () => {
    const previo = process.env['ANTHROPIC_API_KEY'];
    delete process.env['ANTHROPIC_API_KEY'];
    try {
      const drv = crearDriverVisionAnthropic({
        fetch: fetchFake({ body: RESPUESTA_OK }),
        lookup: lookupOk(),
      });
      try {
        await drv.chatConImagen({
          modelo: 'claude-opus-4-7',
          texto: 'x',
          imagen: { blob: PNG_DUMMY, mime: 'image/png' },
        });
        throw new Error('no lanzó');
      } catch (e: unknown) {
        if (!esErrorTipado(e)) throw e;
        expect(e.codigo).toBe(CODIGOS_ERROR.MISSING_API_KEY);
      }
    } finally {
      if (previo !== undefined) process.env['ANTHROPIC_API_KEY'] = previo;
    }
  });
});
