/**
 * Tests del descubridor de modelos OpenRouter
 * (`GET https://openrouter.ai/api/v1/models`).
 *
 * OpenRouter retorna cientos de modelos. Verificamos el parseo y que el
 * shape esperado es `{ data: [{ id, ... }] }`.
 */

import type { LookupSeguro } from '@uni-686f6c61/core';
import { CODIGOS_ERROR, esErrorTipado } from '@uni-686f6c61/core';
import { describe, expect, it } from 'vitest';
import { crearDescubridorOpenRouter } from './openrouter.js';

function lookupOk(): LookupSeguro {
  return async () => [{ address: '104.18.32.47', family: 4 }];
}

function fetchOk(body: string, status = 200): typeof globalThis.fetch {
  return (async () =>
    new Response(body, {
      status,
      headers: { 'content-type': 'application/json' },
    })) as typeof globalThis.fetch;
}

function construirCatalogoSimulado(n: number): string {
  const data = [] as Array<Record<string, unknown>>;
  for (let i = 0; i < n; i++) {
    data.push({
      id: `provider-${i}/modelo-${i}`,
      name: `Modelo ${i}`,
      context_length: 8192 + i,
      pricing: {
        prompt: `${(0.000001 * (i + 1)).toFixed(8)}`,
        completion: `${(0.000003 * (i + 1)).toFixed(8)}`,
      },
    });
  }
  return JSON.stringify({ data });
}

describe('crearDescubridorOpenRouter', () => {
  it('happy: parsea catálogo grande y devuelve >50 modelos', async () => {
    const desc = crearDescubridorOpenRouter();
    const r = await desc.listar('sk-or-test', {
      fetch: fetchOk(construirCatalogoSimulado(120)),
      lookup: lookupOk(),
    });
    expect(r.modelos.length).toBe(120);
    expect(r.modelos.length).toBeGreaterThan(50);
    expect(r.modelos[0]?.id).toBe('provider-0/modelo-0');
    expect(r.origenEndpoint).toBe('https://openrouter.ai/api/v1/models');
  });

  it('extrae contextWindow y precio cuando están presentes', async () => {
    const cuerpo = JSON.stringify({
      data: [
        {
          id: 'meta-llama/llama-3.1-70b-instruct',
          context_length: 131072,
          pricing: { prompt: '0.0000059', completion: '0.0000079' },
        },
      ],
    });
    const desc = crearDescubridorOpenRouter();
    const r = await desc.listar('sk-or', { fetch: fetchOk(cuerpo), lookup: lookupOk() });
    expect(r.modelos[0]?.contextWindow).toBe(131072);
    expect(r.modelos[0]?.precio?.entrada).toBeCloseTo(0.0000059);
    expect(r.modelos[0]?.precio?.salida).toBeCloseTo(0.0000079);
  });

  it('envía Authorization: Bearer', async () => {
    let auth: string | undefined;
    const fetchSpy = (async (_url: string | URL, init?: RequestInit): Promise<Response> => {
      auth = new Headers(init?.headers).get('authorization') ?? undefined;
      return new Response('{"data":[]}', { status: 200 });
    }) as typeof globalThis.fetch;
    const desc = crearDescubridorOpenRouter();
    await desc.listar('sk-or-XYZ', { fetch: fetchSpy, lookup: lookupOk() });
    expect(auth).toBe('Bearer sk-or-XYZ');
  });

  it('401 → KB_SETUP_API_KEY_INVALIDA', async () => {
    const desc = crearDescubridorOpenRouter();
    try {
      await desc.listar('sk-mala', { fetch: fetchOk('{}', 401), lookup: lookupOk() });
      throw new Error('listar no lanzó');
    } catch (e: unknown) {
      if (!esErrorTipado(e)) {
        throw e;
      }
      expect(e.codigo).toBe(CODIGOS_ERROR.KB_SETUP_API_KEY_INVALIDA);
    }
  });

  it('502 → KB_SETUP_PROVEEDOR_DESCUBRIMIENTO_FALLIDO', async () => {
    const desc = crearDescubridorOpenRouter();
    try {
      await desc.listar('sk', { fetch: fetchOk('bad', 502), lookup: lookupOk() });
      throw new Error('listar no lanzó');
    } catch (e: unknown) {
      if (!esErrorTipado(e)) {
        throw e;
      }
      expect(e.codigo).toBe(CODIGOS_ERROR.KB_SETUP_PROVEEDOR_DESCUBRIMIENTO_FALLIDO);
    }
  });

  it('JSON inválido → KB_SETUP_PROVEEDOR_DESCUBRIMIENTO_FALLIDO', async () => {
    const desc = crearDescubridorOpenRouter();
    try {
      await desc.listar('sk', { fetch: fetchOk('not json', 200), lookup: lookupOk() });
      throw new Error('listar no lanzó');
    } catch (e: unknown) {
      if (!esErrorTipado(e)) {
        throw e;
      }
      expect(e.codigo).toBe(CODIGOS_ERROR.KB_SETUP_PROVEEDOR_DESCUBRIMIENTO_FALLIDO);
    }
  });

  it('capabilities.vision se infiere de architecture.input_modalities', async () => {
    const cuerpo = JSON.stringify({
      data: [
        {
          id: 'anthropic/claude-opus-4.7',
          architecture: { input_modalities: ['text', 'image', 'file'] },
          supported_parameters: ['tools', 'reasoning'],
        },
        {
          id: 'meta-llama/llama-3.1-8b',
          architecture: { input_modalities: ['text'] },
          supported_parameters: ['tools'],
        },
      ],
    });
    const desc = crearDescubridorOpenRouter();
    const r = await desc.listar('sk-or', { fetch: fetchOk(cuerpo), lookup: lookupOk() });
    expect(r.modelos[0]?.capabilities?.vision).toBe(true);
    expect(r.modelos[0]?.capabilities?.tools).toBe(true);
    expect(r.modelos[0]?.capabilities?.thinking).toBe(true);
    expect(r.modelos[1]?.capabilities?.vision).toBe(false);
    expect(r.modelos[1]?.capabilities?.thinking).toBe(false);
  });

  it('capabilities.audio = true cuando input_modalities incluye "audio"', async () => {
    const cuerpo = JSON.stringify({
      data: [
        {
          id: 'openai/gpt-audio',
          architecture: { input_modalities: ['text', 'audio'] },
          supported_parameters: ['tools'],
        },
      ],
    });
    const desc = crearDescubridorOpenRouter();
    const r = await desc.listar('sk-or', { fetch: fetchOk(cuerpo), lookup: lookupOk() });
    expect(r.modelos[0]?.capabilities?.audio).toBe(true);
    expect(r.modelos[0]?.capabilities?.vision).toBe(false);
  });

  it('si el endpoint no expone architecture, capabilities queda undefined', async () => {
    const cuerpo = JSON.stringify({
      data: [{ id: 'experimental/inconnu' }],
    });
    const desc = crearDescubridorOpenRouter();
    const r = await desc.listar('sk-or', { fetch: fetchOk(cuerpo), lookup: lookupOk() });
    expect(r.modelos[0]?.capabilities).toBeUndefined();
  });
});
