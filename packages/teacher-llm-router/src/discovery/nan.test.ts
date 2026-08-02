/**
 * Tests del descubridor de modelos NaN.
 *
 * El endpoint publica chat, embeddings y audio, pero teacher solo debe
 * listar modelos multimodales para el setup: qwen3.6 y gemma4.
 */

import type { LookupSeguro } from '@uni-686f6c61/core';
import { CODIGOS_ERROR, esErrorTipado } from '@uni-686f6c61/core';
import { describe, expect, it } from 'vitest';
import { crearDescubridorNaN, NAN_ENDPOINT_MODELOS } from './nan.js';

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

describe('crearDescubridorNaN', () => {
  it('lista solo modelos multimodales y descarta embeddings/audio', async () => {
    const cuerpo = JSON.stringify({
      object: 'list',
      data: [
        { id: 'qwen3.6', object: 'model' },
        { id: 'gemma4', object: 'model' },
        { id: 'qwen3-embedding', object: 'model' },
        { id: 'kokoro', object: 'model' },
        { id: 'whisper', object: 'model' },
      ],
    });
    const desc = crearDescubridorNaN();
    const r = await desc.listar('sk-test', { fetch: fetchOk(cuerpo), lookup: lookupOk() });

    expect(r.origenEndpoint).toBe(NAN_ENDPOINT_MODELOS);
    expect(r.modelos.map((m) => m.id)).toEqual(['qwen3.6', 'gemma4']);
    expect(r.modelos[0]?.capabilities?.vision).toBe(true);
    expect(r.modelos[0]?.capabilities?.tools).toBe(true);
    expect(r.modelos[1]?.capabilities?.vision).toBe(true);
    expect(r.modelos[1]?.capabilities?.tools).toBe(false);
  });

  it('envía Authorization: Bearer <key>', async () => {
    let auth: string | undefined;
    const fetchSpy = (async (_url: string | URL, init?: RequestInit): Promise<Response> => {
      auth = new Headers(init?.headers).get('authorization') ?? undefined;
      return new Response(JSON.stringify({ object: 'list', data: [] }), { status: 200 });
    }) as typeof globalThis.fetch;
    const desc = crearDescubridorNaN();
    await desc.listar('sk-nan-XYZ', { fetch: fetchSpy, lookup: lookupOk() });
    expect(auth).toBe('Bearer sk-nan-XYZ');
  });

  it('401 -> KB_SETUP_API_KEY_INVALIDA', async () => {
    const desc = crearDescubridorNaN();
    try {
      await desc.listar('sk-mala', { fetch: fetchOk('{}', 401), lookup: lookupOk() });
      throw new Error('listar no lanzó');
    } catch (e: unknown) {
      if (!esErrorTipado(e)) throw e;
      expect(e.codigo).toBe(CODIGOS_ERROR.KB_SETUP_API_KEY_INVALIDA);
    }
  });

  it('JSON inválido -> KB_SETUP_PROVEEDOR_DESCUBRIMIENTO_FALLIDO', async () => {
    const desc = crearDescubridorNaN();
    try {
      await desc.listar('sk-test', { fetch: fetchOk('no-json', 200), lookup: lookupOk() });
      throw new Error('listar no lanzó');
    } catch (e: unknown) {
      if (!esErrorTipado(e)) throw e;
      expect(e.codigo).toBe(CODIGOS_ERROR.KB_SETUP_PROVEEDOR_DESCUBRIMIENTO_FALLIDO);
    }
  });
});
