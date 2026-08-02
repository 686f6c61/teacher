/**
 * Tests del descubridor de modelos OpenAI
 * (`GET https://api.openai.com/v1/models`).
 *
 * Sin tráfico real: `fetch` y `lookup` siempre inyectados. Cero retry
 * (la lógica de retry se evalúa en `setup.ts` si llega a hacer falta).
 */

import type { LookupSeguro } from '@uni-686f6c61/core';
import { CODIGOS_ERROR, esErrorTipado } from '@uni-686f6c61/core';
import { describe, expect, it } from 'vitest';
import { crearDescubridorOpenAI } from './openai.js';

function lookupOk(): LookupSeguro {
  // 151.101.1.5 es un Fastly público (no privado).
  return async () => [{ address: '151.101.1.5', family: 4 }];
}

function fetchOk(body: string, status = 200): typeof globalThis.fetch {
  return (async () =>
    new Response(body, {
      status,
      headers: { 'content-type': 'application/json' },
    })) as typeof globalThis.fetch;
}

describe('crearDescubridorOpenAI', () => {
  it('happy: parsea la lista y devuelve modelos con id', async () => {
    const cuerpo = JSON.stringify({
      object: 'list',
      data: [
        { id: 'gpt-4o', object: 'model', created: 1000, owned_by: 'openai' },
        { id: 'gpt-4o-mini', object: 'model', created: 1100, owned_by: 'openai' },
        { id: 'o1-preview', object: 'model', created: 1200, owned_by: 'openai' },
      ],
    });
    const desc = crearDescubridorOpenAI();
    const r = await desc.listar('sk-test', { fetch: fetchOk(cuerpo), lookup: lookupOk() });
    expect(r.modelos.length).toBe(3);
    expect(r.modelos[0]?.id).toBe('gpt-4o');
    expect(r.modelos[2]?.id).toBe('o1-preview');
    expect(r.durationMs).toBeGreaterThanOrEqual(0);
    expect(r.origenEndpoint).toBe('https://api.openai.com/v1/models');
  });

  it('happy: envía Authorization: Bearer <key> al fetch (header pasa por safeFetch)', async () => {
    let recibidoAuth: string | undefined;
    const fetchSpy = (async (_url: string | URL, init?: RequestInit): Promise<Response> => {
      const headers = new Headers(init?.headers);
      recibidoAuth = headers.get('authorization') ?? undefined;
      return new Response(JSON.stringify({ object: 'list', data: [] }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }) as typeof globalThis.fetch;
    const desc = crearDescubridorOpenAI();
    await desc.listar('sk-XYZ', { fetch: fetchSpy, lookup: lookupOk() });
    expect(recibidoAuth).toBe('Bearer sk-XYZ');
  });

  it('401 → KB_SETUP_API_KEY_INVALIDA', async () => {
    const cuerpo = JSON.stringify({ error: { message: 'Incorrect API key' } });
    const desc = crearDescubridorOpenAI();
    try {
      await desc.listar('sk-mala', { fetch: fetchOk(cuerpo, 401), lookup: lookupOk() });
      throw new Error('listar no lanzó');
    } catch (e: unknown) {
      if (!esErrorTipado(e)) {
        throw e;
      }
      expect(e.codigo).toBe(CODIGOS_ERROR.KB_SETUP_API_KEY_INVALIDA);
    }
  });

  it('403 → KB_SETUP_API_KEY_INVALIDA (permisos insuficientes)', async () => {
    const desc = crearDescubridorOpenAI();
    try {
      await desc.listar('sk-limitada', { fetch: fetchOk('{}', 403), lookup: lookupOk() });
      throw new Error('listar no lanzó');
    } catch (e: unknown) {
      if (!esErrorTipado(e)) {
        throw e;
      }
      expect(e.codigo).toBe(CODIGOS_ERROR.KB_SETUP_API_KEY_INVALIDA);
    }
  });

  it('500 → KB_SETUP_PROVEEDOR_DESCUBRIMIENTO_FALLIDO', async () => {
    const desc = crearDescubridorOpenAI();
    try {
      await desc.listar('sk-test', { fetch: fetchOk('Bad gateway', 500), lookup: lookupOk() });
      throw new Error('listar no lanzó');
    } catch (e: unknown) {
      if (!esErrorTipado(e)) {
        throw e;
      }
      expect(e.codigo).toBe(CODIGOS_ERROR.KB_SETUP_PROVEEDOR_DESCUBRIMIENTO_FALLIDO);
    }
  });

  it('JSON inválido → KB_SETUP_PROVEEDOR_DESCUBRIMIENTO_FALLIDO', async () => {
    const desc = crearDescubridorOpenAI();
    try {
      await desc.listar('sk-test', { fetch: fetchOk('no es json {', 200), lookup: lookupOk() });
      throw new Error('listar no lanzó');
    } catch (e: unknown) {
      if (!esErrorTipado(e)) {
        throw e;
      }
      expect(e.codigo).toBe(CODIGOS_ERROR.KB_SETUP_PROVEEDOR_DESCUBRIMIENTO_FALLIDO);
    }
  });

  it('JSON con shape inesperado → KB_SETUP_PROVEEDOR_DESCUBRIMIENTO_FALLIDO', async () => {
    const desc = crearDescubridorOpenAI();
    try {
      await desc.listar('sk-test', {
        fetch: fetchOk(JSON.stringify({ random: 'thing' }), 200),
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

  it('timeout → KB_SETUP_PROVEEDOR_DESCUBRIMIENTO_FALLIDO', async () => {
    const fetchLento = (async (_url: string | URL, init?: RequestInit): Promise<Response> => {
      // Sleep que respeta la AbortSignal del safeFetch.
      const signal = init?.signal;
      await new Promise<void>((_resolve, reject) => {
        if (signal !== undefined) {
          signal.addEventListener('abort', () => reject(new Error('aborted')));
        }
      });
      return new Response('nunca');
    }) as typeof globalThis.fetch;
    const desc = crearDescubridorOpenAI();
    try {
      await desc.listar('sk-test', {
        fetch: fetchLento,
        lookup: lookupOk(),
        timeoutMs: 50,
      });
      throw new Error('listar no lanzó');
    } catch (e: unknown) {
      if (!esErrorTipado(e)) {
        throw e;
      }
      expect(e.codigo).toBe(CODIGOS_ERROR.KB_SETUP_PROVEEDOR_DESCUBRIMIENTO_FALLIDO);
    }
  });

  it('capabilities por catálogo: gpt-4o → vision+tools', async () => {
    const cuerpo = JSON.stringify({
      object: 'list',
      data: [{ id: 'gpt-4o', object: 'model', created: 1000, owned_by: 'openai' }],
    });
    const desc = crearDescubridorOpenAI();
    const r = await desc.listar('sk', { fetch: fetchOk(cuerpo), lookup: lookupOk() });
    expect(r.modelos[0]?.capabilities?.vision).toBe(true);
    expect(r.modelos[0]?.capabilities?.tools).toBe(true);
    expect(r.modelos[0]?.capabilities?.thinking).toBe(false);
  });

  it('capabilities por catálogo: o3 → vision+tools+thinking', async () => {
    const cuerpo = JSON.stringify({
      object: 'list',
      data: [{ id: 'o3', object: 'model', created: 1, owned_by: 'openai' }],
    });
    const desc = crearDescubridorOpenAI();
    const r = await desc.listar('sk', { fetch: fetchOk(cuerpo), lookup: lookupOk() });
    expect(r.modelos[0]?.capabilities?.vision).toBe(true);
    expect(r.modelos[0]?.capabilities?.thinking).toBe(true);
  });

  it('capabilities por catálogo: gpt-3.5-turbo → vision false', async () => {
    const cuerpo = JSON.stringify({
      object: 'list',
      data: [{ id: 'gpt-3.5-turbo', object: 'model', created: 1, owned_by: 'openai' }],
    });
    const desc = crearDescubridorOpenAI();
    const r = await desc.listar('sk', { fetch: fetchOk(cuerpo), lookup: lookupOk() });
    expect(r.modelos[0]?.capabilities?.vision).toBe(false);
  });

  it('modelo desconocido → capabilities undefined', async () => {
    const cuerpo = JSON.stringify({
      object: 'list',
      data: [{ id: 'modelo-experimental-xyz', object: 'model', created: 1, owned_by: 'openai' }],
    });
    const desc = crearDescubridorOpenAI();
    const r = await desc.listar('sk', { fetch: fetchOk(cuerpo), lookup: lookupOk() });
    expect(r.modelos[0]?.capabilities).toBeUndefined();
  });
});
