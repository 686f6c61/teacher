/**
 * Tests del adaptador `DriverLLMVision` para Ollama Cloud.
 *
 * Endpoint: POST https://ollama.com/api/chat
 * Política HARD de host (ADR fase 9): rechaza local antes del fetch.
 * Shape verificado online 2026-05-13 contra raw.githubusercontent.com/ollama/ollama/main/docs/api.md.
 */

import type { LookupSeguro } from '@uni-686f6c61/core';
import { CODIGOS_ERROR, esErrorTipado } from '@uni-686f6c61/core';
import { describe, expect, it } from 'vitest';
import { crearDriverVisionOllamaCloud } from './vision-ollama-cloud.js';

function lookupOk(): LookupSeguro {
  return async () => [{ address: '34.107.221.82', family: 4 }];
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
  model: 'kimi-k2.6',
  created_at: '2026-05-13T00:00:00Z',
  message: { role: 'assistant', content: 'Diagrama de A* con 4 nodos.' },
  done: true,
  prompt_eval_count: 30,
  eval_count: 12,
};

describe('crearDriverVisionOllamaCloud', () => {
  it('happy: POST /api/chat con Authorization Bearer y stream:false', async () => {
    const captura: CapturaRequest = {};
    const drv = crearDriverVisionOllamaCloud({
      apiKey: 'ol-LARGA',
      fetch: fetchFake({ body: RESPUESTA_OK, captura }),
      lookup: lookupOk(),
    });
    const r = await drv.chatConImagen({
      modelo: 'kimi-k2.6',
      texto: 'Describe',
      imagen: { blob: PNG_DUMMY, mime: 'image/png' },
    });
    expect(captura.url).toBe('https://ollama.com/api/chat');
    expect(captura.method).toBe('POST');
    expect(captura.authorization).toBe('Bearer ol-LARGA');
    const body = captura.bodyJson as { stream: boolean; model: string };
    expect(body.stream).toBe(false);
    expect(body.model).toBe('kimi-k2.6');
    expect(r.texto).toBe('Diagrama de A* con 4 nodos.');
    expect(r.tokensEntrada).toBe(30);
    expect(r.tokensSalida).toBe(12);
    expect(r.proveedor).toBe('ollama-cloud');
  });

  it('serializa imagen como messages[0].images = [base64 sin data URI]', async () => {
    const captura: CapturaRequest = {};
    const drv = crearDriverVisionOllamaCloud({
      apiKey: 'ol',
      fetch: fetchFake({ body: RESPUESTA_OK, captura }),
      lookup: lookupOk(),
    });
    await drv.chatConImagen({
      modelo: 'kimi-k2.6',
      texto: '¿Qué ves?',
      imagen: { blob: PNG_DUMMY, mime: 'image/png' },
    });
    const body = captura.bodyJson as {
      readonly messages: ReadonlyArray<{
        role: string;
        content: string;
        images?: ReadonlyArray<string>;
      }>;
    };
    expect(body.messages).toHaveLength(1);
    expect(body.messages[0]?.role).toBe('user');
    expect(body.messages[0]?.content).toBe('¿Qué ves?');
    expect(body.messages[0]?.images).toHaveLength(1);
    const b64 = body.messages[0]?.images?.[0] ?? '';
    // NO debe llevar prefijo data URI (Ollama lo rechaza).
    expect(b64.startsWith('data:')).toBe(false);
    expect(b64).toMatch(/^[A-Za-z0-9+/=]+$/);
    expect(Buffer.from(b64, 'base64').length).toBe(PNG_DUMMY.length);
  });

  it('hostOverride local (127.0.0.1) → OLLAMA_HOST_NOT_ALLOWED antes del fetch', async () => {
    let llamado = false;
    const fetchSpy = (async () => {
      llamado = true;
      return new Response('nunca');
    }) as typeof globalThis.fetch;
    try {
      crearDriverVisionOllamaCloud({
        apiKey: 'ol',
        urlBase: 'https://127.0.0.1:11434',
        fetch: fetchSpy,
        lookup: lookupOk(),
      });
      throw new Error('debió fallar al construir');
    } catch (e: unknown) {
      if (!esErrorTipado(e)) throw e;
      expect(e.codigo).toBe(CODIGOS_ERROR.OLLAMA_HOST_NOT_ALLOWED);
      expect(llamado).toBe(false);
    }
  });

  it('hostOverride localhost → OLLAMA_HOST_NOT_ALLOWED', () => {
    try {
      crearDriverVisionOllamaCloud({
        apiKey: 'ol',
        urlBase: 'http://localhost:11434',
        lookup: lookupOk(),
      });
      throw new Error('no lanzó');
    } catch (e: unknown) {
      if (!esErrorTipado(e)) throw e;
      expect(e.codigo).toBe(CODIGOS_ERROR.OLLAMA_HOST_NOT_ALLOWED);
    }
  });

  it('401 → LLM_PROVEEDOR_FALLO', async () => {
    const drv = crearDriverVisionOllamaCloud({
      apiKey: 'ol-mala',
      fetch: fetchFake({ status: 401, body: { error: 'unauthorized' } }),
      lookup: lookupOk(),
    });
    try {
      await drv.chatConImagen({
        modelo: 'kimi-k2.6',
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
    const drv = crearDriverVisionOllamaCloud({
      apiKey: 'ol',
      fetch: fetchLento,
      lookup: lookupOk(),
      timeoutMs: 50,
    });
    try {
      await drv.chatConImagen({
        modelo: 'kimi-k2.6',
        texto: 'x',
        imagen: { blob: PNG_DUMMY, mime: 'image/png' },
      });
      throw new Error('no lanzó');
    } catch (e: unknown) {
      if (!esErrorTipado(e)) throw e;
      expect(e.codigo).toBe(CODIGOS_ERROR.LLM_PROVEEDOR_FALLO);
    }
  });

  it('body sin message.content → LLM_PROVEEDOR_FALLO', async () => {
    const drv = crearDriverVisionOllamaCloud({
      apiKey: 'ol',
      fetch: fetchFake({ body: { done: true } }),
      lookup: lookupOk(),
    });
    try {
      await drv.chatConImagen({
        modelo: 'kimi-k2.6',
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
    const previo = process.env['OLLAMA_API_KEY'];
    delete process.env['OLLAMA_API_KEY'];
    try {
      const drv = crearDriverVisionOllamaCloud({
        fetch: fetchFake({ body: RESPUESTA_OK }),
        lookup: lookupOk(),
      });
      try {
        await drv.chatConImagen({
          modelo: 'kimi-k2.6',
          texto: 'x',
          imagen: { blob: PNG_DUMMY, mime: 'image/png' },
        });
        throw new Error('no lanzó');
      } catch (e: unknown) {
        if (!esErrorTipado(e)) throw e;
        expect(e.codigo).toBe(CODIGOS_ERROR.MISSING_API_KEY);
      }
    } finally {
      if (previo !== undefined) process.env['OLLAMA_API_KEY'] = previo;
    }
  });
});
