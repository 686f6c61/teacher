import { ErrorTipado } from '@uni-686f6c61/core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { crearBackendSnowflakeOllama } from './snowflake-ollama.js';

function fetchFake(body: unknown, ok = true): typeof fetch {
  return (async () => {
    return {
      ok,
      status: ok ? 200 : 500,
      async json() {
        return body;
      },
    } as Response;
  }) as unknown as typeof fetch;
}

describe('crearBackendSnowflakeOllama', () => {
  let original: string | undefined;
  beforeEach(() => {
    original = process.env['OLLAMA_API_KEY'];
    process.env['OLLAMA_API_KEY'] = 'test-key';
  });
  afterEach(() => {
    if (original === undefined) {
      delete process.env['OLLAMA_API_KEY'];
    } else {
      process.env['OLLAMA_API_KEY'] = original;
    }
  });

  it('rechaza host remoto sin opt-in', () => {
    expect(() =>
      crearBackendSnowflakeOllama({
        host: 'https://ollama.example.com',
        fetch: fetchFake({}),
      }),
    ).toThrow(ErrorTipado);
  });

  it('acepta con optInRemoto y mapea respuesta', async () => {
    const b = crearBackendSnowflakeOllama({
      host: 'https://ollama.example.com',
      optInRemoto: '1',
      fetch: fetchFake({ embeddings: [[0.1, 0.2, 0.3]] }),
    });
    const r = await b.embeddear({ textos: ['x'], familia: 'text' });
    expect(r.modelo).toBe('snowflake-arctic-embed2:cloud');
    expect(r.dim).toBe(3);
    expect(r.vectores).toEqual([[0.1, 0.2, 0.3]]);
  });

  it('lanza MISSING_API_KEY sin OLLAMA_API_KEY', async () => {
    delete process.env['OLLAMA_API_KEY'];
    const b = crearBackendSnowflakeOllama({
      host: 'http://localhost:11434',
      fetch: fetchFake({ embeddings: [] }),
    });
    await expect(b.embeddear({ textos: ['x'], familia: 'text' })).rejects.toBeInstanceOf(
      ErrorTipado,
    );
  });
});
