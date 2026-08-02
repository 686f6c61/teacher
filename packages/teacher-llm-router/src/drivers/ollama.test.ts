import { ErrorTipado } from '@uni-686f6c61/core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { crearDriverOllama } from './ollama.js';

function fetchFake(respuesta: {
  ok?: boolean;
  status?: number;
  body?: unknown;
  lanzar?: Error;
}): typeof fetch {
  return (async () => {
    if (respuesta.lanzar !== undefined) {
      throw respuesta.lanzar;
    }
    return {
      ok: respuesta.ok ?? true,
      status: respuesta.status ?? 200,
      async json() {
        return respuesta.body ?? {};
      },
    } as Response;
  }) as unknown as typeof fetch;
}

describe('crearDriverOllama', () => {
  let envOllamaApiKey: string | undefined;
  beforeEach(() => {
    envOllamaApiKey = process.env['OLLAMA_API_KEY'];
  });
  afterEach(() => {
    if (envOllamaApiKey === undefined) {
      delete process.env['OLLAMA_API_KEY'];
    } else {
      process.env['OLLAMA_API_KEY'] = envOllamaApiKey;
    }
  });

  it('hace una llamada HTTP local y mapea message/eval_count', async () => {
    const fetchFn = fetchFake({
      body: { message: { content: 'pong' }, prompt_eval_count: 5, eval_count: 3 },
    });
    const d = crearDriverOllama({
      proveedor: 'ollama-local',
      host: 'http://localhost:11434',
      fetch: fetchFn,
    });
    const r = await d.chat({
      modelo: 'llama-fake',
      mensajes: [{ rol: 'user', contenido: 'ping' }],
    });
    expect(r.texto).toBe('pong');
    expect(r.tokensEntrada).toBe(5);
    expect(r.tokensSalida).toBe(3);
    expect(r.proveedor).toBe('ollama-local');
  });

  it('incluye think=false cuando se desactiva razonamiento explícitamente', async () => {
    let cuerpoCapturado: unknown;
    const fetchFn = (async (_url: string | URL | Request, init?: RequestInit) => {
      cuerpoCapturado = JSON.parse(String(init?.body ?? '{}'));
      return {
        ok: true,
        status: 200,
        async json() {
          return { message: { content: '{"ok":true}' }, prompt_eval_count: 5, eval_count: 3 };
        },
      } as Response;
    }) as typeof fetch;
    const d = crearDriverOllama({
      proveedor: 'ollama-cloud',
      host: 'https://ollama.com',
      fetch: fetchFn,
      think: false,
    });
    process.env['OLLAMA_API_KEY'] = 'ollama-test-key';
    await d.chat({
      modelo: 'kimi-k2.6:cloud',
      mensajes: [{ rol: 'user', contenido: 'json' }],
      maxTokens: 32,
    });
    expect(cuerpoCapturado).toMatchObject({ think: false });
  });

  it('usa https://ollama.com por defecto para ollama-cloud sin opt-in remoto', () => {
    expect(() =>
      crearDriverOllama({
        proveedor: 'ollama-cloud',
        fetch: fetchFake({}),
      }),
    ).not.toThrow();
  });

  it('lanza ErrorTipado si ollama-cloud apunta a un host distinto de ollama.com', () => {
    expect(() =>
      crearDriverOllama({
        proveedor: 'ollama-cloud',
        host: 'https://ollama.example.com',
        fetch: fetchFake({}),
      }),
    ).toThrow(ErrorTipado);
  });

  it('acepta host remoto en modo ollama-local solo con optInRemoto=1', () => {
    expect(() =>
      crearDriverOllama({
        proveedor: 'ollama-local',
        host: 'https://ollama.example.com',
        fetch: fetchFake({}),
        optInRemoto: '1',
      }),
    ).not.toThrow();
  });

  it('exige OLLAMA_API_KEY para ollama-cloud al hacer chat', async () => {
    delete process.env['OLLAMA_API_KEY'];
    const d = crearDriverOllama({
      proveedor: 'ollama-cloud',
      host: 'https://ollama.com',
      fetch: fetchFake({}),
    });
    await expect(
      d.chat({ modelo: 'qwen3.5:122b-cloud', mensajes: [{ rol: 'user', contenido: 'x' }] }),
    ).rejects.toBeInstanceOf(ErrorTipado);
  });

  it('envuelve fallo de red en LLM_PROVEEDOR_FALLO', async () => {
    const d = crearDriverOllama({
      proveedor: 'ollama-local',
      host: 'http://localhost:11434',
      fetch: fetchFake({ lanzar: new Error('ECONNREFUSED') }),
    });
    await expect(
      d.chat({ modelo: 'llama-fake', mensajes: [{ rol: 'user', contenido: 'x' }] }),
    ).rejects.toBeInstanceOf(ErrorTipado);
  });

  it('envuelve respuesta no-ok en LLM_PROVEEDOR_FALLO', async () => {
    const d = crearDriverOllama({
      proveedor: 'ollama-local',
      host: 'http://localhost:11434',
      fetch: fetchFake({ ok: false, status: 500 }),
    });
    await expect(
      d.chat({ modelo: 'llama-fake', mensajes: [{ rol: 'user', contenido: 'x' }] }),
    ).rejects.toBeInstanceOf(ErrorTipado);
  });
});
