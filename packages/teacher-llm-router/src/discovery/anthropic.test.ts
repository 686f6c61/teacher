/**
 * Tests del descubridor de modelos Anthropic
 * (`GET https://api.anthropic.com/v1/models`).
 */

import type { LookupSeguro } from '@uni-686f6c61/core';
import { CODIGOS_ERROR, esErrorTipado } from '@uni-686f6c61/core';
import { describe, expect, it } from 'vitest';
import { crearDescubridorAnthropic } from './anthropic.js';

function lookupOk(): LookupSeguro {
  return async () => [{ address: '52.27.97.49', family: 4 }];
}

function fetchOk(body: string, status = 200): typeof globalThis.fetch {
  return (async () =>
    new Response(body, {
      status,
      headers: { 'content-type': 'application/json' },
    })) as typeof globalThis.fetch;
}

describe('crearDescubridorAnthropic', () => {
  it('happy: parsea la lista y devuelve modelos con id y display_name', async () => {
    const cuerpo = JSON.stringify({
      data: [
        {
          type: 'model',
          id: 'claude-3-5-sonnet-20241022',
          display_name: 'Claude 3.5 Sonnet (Oct)',
          created_at: '2024-10-22T00:00:00Z',
        },
        {
          type: 'model',
          id: 'claude-3-haiku-20240307',
          display_name: 'Claude 3 Haiku',
          created_at: '2024-03-07T00:00:00Z',
        },
      ],
      has_more: false,
    });
    const desc = crearDescubridorAnthropic();
    const r = await desc.listar('sk-ant-test', { fetch: fetchOk(cuerpo), lookup: lookupOk() });
    expect(r.modelos.length).toBe(2);
    expect(r.modelos[0]?.id).toBe('claude-3-5-sonnet-20241022');
    expect(r.origenEndpoint).toBe('https://api.anthropic.com/v1/models');
  });

  it('envía x-api-key y anthropic-version (no Authorization Bearer)', async () => {
    let recibidoApiKey: string | undefined;
    let recibidoVersion: string | undefined;
    let recibidoAuth: string | undefined;
    const fetchSpy = (async (_url: string | URL, init?: RequestInit): Promise<Response> => {
      const headers = new Headers(init?.headers);
      recibidoApiKey = headers.get('x-api-key') ?? undefined;
      recibidoVersion = headers.get('anthropic-version') ?? undefined;
      recibidoAuth = headers.get('authorization') ?? undefined;
      return new Response(JSON.stringify({ data: [], has_more: false }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }) as typeof globalThis.fetch;
    const desc = crearDescubridorAnthropic();
    await desc.listar('sk-ant-XYZ', { fetch: fetchSpy, lookup: lookupOk() });
    expect(recibidoApiKey).toBe('sk-ant-XYZ');
    expect(recibidoVersion).toBe('2023-06-01');
    expect(recibidoAuth).toBeUndefined();
  });

  it('401 → KB_SETUP_API_KEY_INVALIDA', async () => {
    const desc = crearDescubridorAnthropic();
    try {
      await desc.listar('sk-mala', {
        fetch: fetchOk(JSON.stringify({ type: 'authentication_error' }), 401),
        lookup: lookupOk(),
      });
      throw new Error('listar no lanzó');
    } catch (e: unknown) {
      if (!esErrorTipado(e)) {
        throw e;
      }
      expect(e.codigo).toBe(CODIGOS_ERROR.KB_SETUP_API_KEY_INVALIDA);
    }
  });

  it('500 → KB_SETUP_PROVEEDOR_DESCUBRIMIENTO_FALLIDO', async () => {
    const desc = crearDescubridorAnthropic();
    try {
      await desc.listar('sk-test', { fetch: fetchOk('upstream error', 500), lookup: lookupOk() });
      throw new Error('listar no lanzó');
    } catch (e: unknown) {
      if (!esErrorTipado(e)) {
        throw e;
      }
      expect(e.codigo).toBe(CODIGOS_ERROR.KB_SETUP_PROVEEDOR_DESCUBRIMIENTO_FALLIDO);
    }
  });

  it('JSON inválido → KB_SETUP_PROVEEDOR_DESCUBRIMIENTO_FALLIDO', async () => {
    const desc = crearDescubridorAnthropic();
    try {
      await desc.listar('sk-test', { fetch: fetchOk('<<no json>>', 200), lookup: lookupOk() });
      throw new Error('listar no lanzó');
    } catch (e: unknown) {
      if (!esErrorTipado(e)) {
        throw e;
      }
      expect(e.codigo).toBe(CODIGOS_ERROR.KB_SETUP_PROVEEDOR_DESCUBRIMIENTO_FALLIDO);
    }
  });

  it('shape inesperado (sin "data") → KB_SETUP_PROVEEDOR_DESCUBRIMIENTO_FALLIDO', async () => {
    const desc = crearDescubridorAnthropic();
    try {
      await desc.listar('sk-test', {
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

  it('capabilities desde el campo /v1/models.capabilities.image_input', async () => {
    const cuerpo = JSON.stringify({
      data: [
        {
          type: 'model',
          id: 'claude-opus-4-7-20260301',
          display_name: 'Claude Opus 4.7',
          capabilities: {
            image_input: { supported: true },
            thinking: { supported: true },
            structured_outputs: { supported: true },
          },
        },
      ],
      has_more: false,
    });
    const desc = crearDescubridorAnthropic();
    const r = await desc.listar('sk-ant', { fetch: fetchOk(cuerpo), lookup: lookupOk() });
    expect(r.modelos[0]?.capabilities?.vision).toBe(true);
    expect(r.modelos[0]?.capabilities?.thinking).toBe(true);
    expect(r.modelos[0]?.capabilities?.tools).toBe(true);
  });

  it('si endpoint omite capabilities, catálogo estático rellena por familia', async () => {
    const cuerpo = JSON.stringify({
      data: [{ type: 'model', id: 'claude-haiku-4-5', display_name: 'Claude Haiku 4.5' }],
      has_more: false,
    });
    const desc = crearDescubridorAnthropic();
    const r = await desc.listar('sk-ant', { fetch: fetchOk(cuerpo), lookup: lookupOk() });
    expect(r.modelos[0]?.capabilities?.vision).toBe(true);
    expect(r.modelos[0]?.capabilities?.thinking).toBe(true);
  });

  it('modelo Claude 3.5 (sin thinking) viene marcado correctamente', async () => {
    const cuerpo = JSON.stringify({
      data: [{ type: 'model', id: 'claude-3-5-sonnet-20241022', display_name: 'C3.5 Sonnet' }],
      has_more: false,
    });
    const desc = crearDescubridorAnthropic();
    const r = await desc.listar('sk-ant', { fetch: fetchOk(cuerpo), lookup: lookupOk() });
    expect(r.modelos[0]?.capabilities?.vision).toBe(true);
    expect(r.modelos[0]?.capabilities?.thinking).toBe(false);
  });
});
