/**
 * Tests del descubridor de modelos Ollama Cloud.
 *
 * Regla HARD del usuario: el descubridor SIEMPRE apunta a
 * `https://ollama.com`. Cualquier host alternativo se rechaza ANTES de
 * tocar la red. Estrategia de endpoint: `GET /api/tags` primero con
 * `Authorization: Bearer`; si responde 404 caemos a `GET /v1/models`.
 * Si ambos fallan, error `KB_SETUP_PROVEEDOR_DESCUBRIMIENTO_FALLIDO`
 * con `metadatos.intentos`.
 */

import type { LookupSeguro } from '@uni-686f6c61/core';
import { CODIGOS_ERROR, esErrorTipado } from '@uni-686f6c61/core';
import { describe, expect, it } from 'vitest';
import { crearDescubridorOllamaCloud } from './ollama-cloud.js';

function lookupOk(): LookupSeguro {
  return async () => [{ address: '34.107.221.82', family: 4 }];
}

interface RegistroIntento {
  readonly url: string;
  readonly authorization?: string;
}

function fetchPorRuta(
  mapa: ReadonlyMap<string, { readonly status: number; readonly body: string }>,
  registro: RegistroIntento[],
): typeof globalThis.fetch {
  return (async (url: string | URL, init?: RequestInit): Promise<Response> => {
    const urlStr = typeof url === 'string' ? url : url.toString();
    const h = new Headers(init?.headers);
    registro.push({
      url: urlStr,
      ...(h.get('authorization') !== null
        ? { authorization: h.get('authorization') as string }
        : {}),
    });
    const r = mapa.get(urlStr);
    if (r === undefined) {
      throw new Error(`fetch sin mock para ${urlStr}`);
    }
    return new Response(r.body, {
      status: r.status,
      headers: { 'content-type': 'application/json' },
    });
  }) as typeof globalThis.fetch;
}

describe('crearDescubridorOllamaCloud', () => {
  it('happy /api/tags responde 200 → usa /api/tags como origenEndpoint', async () => {
    const registro: RegistroIntento[] = [];
    const cuerpoTags = JSON.stringify({
      models: [
        {
          name: 'gpt-oss-120b:cloud',
          model: 'gpt-oss-120b:cloud',
          size: 1_200_000_000,
        },
        {
          name: 'qwen3-coder:cloud',
          model: 'qwen3-coder:cloud',
          size: 800_000_000,
        },
      ],
    });
    const mapa = new Map([['https://ollama.com/api/tags', { status: 200, body: cuerpoTags }]]);
    const desc = crearDescubridorOllamaCloud();
    const r = await desc.listar('ok-test', {
      fetch: fetchPorRuta(mapa, registro),
      lookup: lookupOk(),
    });
    expect(r.origenEndpoint).toBe('https://ollama.com/api/tags');
    expect(r.modelos.length).toBe(2);
    expect(r.modelos[0]?.id).toBe('gpt-oss-120b:cloud');
    expect(registro[0]?.url).toBe('https://ollama.com/api/tags');
    expect(registro[0]?.authorization).toBe('Bearer ok-test');
  });

  it('/api/tags responde 404 → cae a /v1/models', async () => {
    const registro: RegistroIntento[] = [];
    const cuerpoV1 = JSON.stringify({
      object: 'list',
      data: [
        { id: 'gpt-oss-120b', object: 'model' },
        { id: 'qwen3-coder', object: 'model' },
        { id: 'deepseek-v3.1', object: 'model' },
      ],
    });
    const mapa = new Map([
      ['https://ollama.com/api/tags', { status: 404, body: 'not found' }],
      ['https://ollama.com/v1/models', { status: 200, body: cuerpoV1 }],
    ]);
    const desc = crearDescubridorOllamaCloud();
    const r = await desc.listar('ok', { fetch: fetchPorRuta(mapa, registro), lookup: lookupOk() });
    expect(r.origenEndpoint).toBe('https://ollama.com/v1/models');
    expect(r.modelos.length).toBe(3);
    expect(r.modelos[2]?.id).toBe('deepseek-v3.1');
    expect(registro.length).toBe(2);
    expect(registro[0]?.url).toBe('https://ollama.com/api/tags');
    expect(registro[1]?.url).toBe('https://ollama.com/v1/models');
  });

  it('ambos endpoints fallan → KB_SETUP_PROVEEDOR_DESCUBRIMIENTO_FALLIDO con intentos en metadatos', async () => {
    const registro: RegistroIntento[] = [];
    const mapa = new Map([
      ['https://ollama.com/api/tags', { status: 404, body: 'not found' }],
      ['https://ollama.com/v1/models', { status: 500, body: 'upstream' }],
    ]);
    const desc = crearDescubridorOllamaCloud();
    try {
      await desc.listar('ok', { fetch: fetchPorRuta(mapa, registro), lookup: lookupOk() });
      throw new Error('listar no lanzó');
    } catch (e: unknown) {
      if (!esErrorTipado(e)) {
        throw e;
      }
      expect(e.codigo).toBe(CODIGOS_ERROR.KB_SETUP_PROVEEDOR_DESCUBRIMIENTO_FALLIDO);
      const intentos = (e.metadatos as { intentos?: unknown }).intentos;
      expect(Array.isArray(intentos)).toBe(true);
      expect((intentos as ReadonlyArray<unknown>).length).toBe(2);
    }
  });

  it('401 en /api/tags → KB_SETUP_API_KEY_INVALIDA (no cae al fallback con clave inválida)', async () => {
    const registro: RegistroIntento[] = [];
    const mapa = new Map([['https://ollama.com/api/tags', { status: 401, body: 'unauthorized' }]]);
    const desc = crearDescubridorOllamaCloud();
    try {
      await desc.listar('clave-mala', { fetch: fetchPorRuta(mapa, registro), lookup: lookupOk() });
      throw new Error('listar no lanzó');
    } catch (e: unknown) {
      if (!esErrorTipado(e)) {
        throw e;
      }
      expect(e.codigo).toBe(CODIGOS_ERROR.KB_SETUP_API_KEY_INVALIDA);
    }
    // Importante: no debe haber tocado /v1/models si la clave es mala.
    expect(registro.length).toBe(1);
  });

  it('host 127.0.0.1 → OLLAMA_HOST_NOT_ALLOWED ANTES de cualquier fetch', async () => {
    const registro: RegistroIntento[] = [];
    const fetchSpy = (async () => {
      throw new Error('NO debería tocarse fetch: la política de host bloquea antes');
    }) as typeof globalThis.fetch;
    const desc = crearDescubridorOllamaCloud();
    try {
      await desc.listar('ok', {
        fetch: fetchSpy,
        lookup: lookupOk(),
        hostOverride: 'https://127.0.0.1',
      });
      throw new Error('listar no lanzó');
    } catch (e: unknown) {
      if (!esErrorTipado(e)) {
        throw e;
      }
      expect(e.codigo).toBe(CODIGOS_ERROR.OLLAMA_HOST_NOT_ALLOWED);
    }
    expect(registro.length).toBe(0);
  });

  it('host localhost → OLLAMA_HOST_NOT_ALLOWED', async () => {
    const desc = crearDescubridorOllamaCloud();
    const fetchSpy = (async () => {
      throw new Error('no debe tocarse');
    }) as typeof globalThis.fetch;
    try {
      await desc.listar('ok', {
        fetch: fetchSpy,
        lookup: lookupOk(),
        hostOverride: 'https://localhost',
      });
      throw new Error('listar no lanzó');
    } catch (e: unknown) {
      if (!esErrorTipado(e)) {
        throw e;
      }
      expect(e.codigo).toBe(CODIGOS_ERROR.OLLAMA_HOST_NOT_ALLOWED);
    }
  });

  it('JSON inválido en /api/tags → KB_SETUP_PROVEEDOR_DESCUBRIMIENTO_FALLIDO', async () => {
    const registro: RegistroIntento[] = [];
    const mapa = new Map([
      ['https://ollama.com/api/tags', { status: 200, body: 'no es json {' }],
      ['https://ollama.com/v1/models', { status: 500, body: 'tampoco' }],
    ]);
    const desc = crearDescubridorOllamaCloud();
    try {
      await desc.listar('ok', { fetch: fetchPorRuta(mapa, registro), lookup: lookupOk() });
      throw new Error('listar no lanzó');
    } catch (e: unknown) {
      if (!esErrorTipado(e)) {
        throw e;
      }
      expect(e.codigo).toBe(CODIGOS_ERROR.KB_SETUP_PROVEEDOR_DESCUBRIMIENTO_FALLIDO);
    }
  });

  it('capabilities por catálogo: kimi-k2.6 → vision+tools+thinking', async () => {
    const registro: RegistroIntento[] = [];
    const cuerpo = JSON.stringify({
      models: [
        { name: 'kimi-k2.6', model: 'kimi-k2.6:cloud', size: 0 },
        { name: 'gemma3', model: 'gemma3:cloud', size: 0 },
        { name: 'devstral-small-2', model: 'devstral-small-2:cloud', size: 0 },
      ],
    });
    const mapa = new Map([['https://ollama.com/api/tags', { status: 200, body: cuerpo }]]);
    const desc = crearDescubridorOllamaCloud();
    const r = await desc.listar('ok', { fetch: fetchPorRuta(mapa, registro), lookup: lookupOk() });
    expect(r.modelos[0]?.id).toBe('kimi-k2.6');
    expect(r.modelos[0]?.capabilities?.vision).toBe(true);
    expect(r.modelos[0]?.capabilities?.tools).toBe(true);
    expect(r.modelos[0]?.capabilities?.thinking).toBe(true);
    expect(r.modelos[1]?.capabilities?.vision).toBe(true);
    expect(r.modelos[1]?.capabilities?.tools).toBe(false);
    expect(r.modelos[1]?.capabilities?.thinking).toBe(false);
    expect(r.modelos[2]?.capabilities?.vision).toBe(true);
    expect(r.modelos[2]?.capabilities?.tools).toBe(true);
    expect(r.modelos[2]?.capabilities?.thinking).toBe(false);
  });

  it('modelo Ollama desconocido → capabilities undefined', async () => {
    const registro: RegistroIntento[] = [];
    const cuerpo = JSON.stringify({
      models: [{ name: 'modelo-fantasma', size: 0 }],
    });
    const mapa = new Map([['https://ollama.com/api/tags', { status: 200, body: cuerpo }]]);
    const desc = crearDescubridorOllamaCloud();
    const r = await desc.listar('ok', { fetch: fetchPorRuta(mapa, registro), lookup: lookupOk() });
    expect(r.modelos[0]?.capabilities).toBeUndefined();
  });

  it('fallback /v1/models también enriquece capabilities por catálogo', async () => {
    const registro: RegistroIntento[] = [];
    const mapa = new Map([
      ['https://ollama.com/api/tags', { status: 404, body: '' }],
      [
        'https://ollama.com/v1/models',
        {
          status: 200,
          body: JSON.stringify({
            data: [
              { id: 'qwen3-vl:cloud', object: 'model' },
              { id: 'gpt-oss-120b:cloud', object: 'model' },
            ],
          }),
        },
      ],
    ]);
    const desc = crearDescubridorOllamaCloud();
    const r = await desc.listar('ok', { fetch: fetchPorRuta(mapa, registro), lookup: lookupOk() });
    expect(r.modelos[0]?.capabilities?.vision).toBe(true);
    expect(r.modelos[1]?.capabilities?.vision).toBe(false);
    expect(r.modelos[1]?.capabilities?.thinking).toBe(true);
  });
});
