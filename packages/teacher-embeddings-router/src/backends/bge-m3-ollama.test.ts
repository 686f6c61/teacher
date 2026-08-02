import { ErrorTipado } from '@uni-686f6c61/core';
import { describe, expect, it } from 'vitest';
import { crearBackendBgeM3Ollama } from './bge-m3-ollama.js';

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

describe('crearBackendBgeM3Ollama', () => {
  it('hace llamada local sin opt-in y mapea respuesta', async () => {
    const b = crearBackendBgeM3Ollama({
      host: 'http://localhost:11434',
      fetch: fetchFake({ embeddings: [[0.1, 0.2]] }),
    });
    const r = await b.embeddear({ textos: ['x'], familia: 'text' });
    expect(r.modelo).toBe('bge-m3');
    expect(r.vectores).toEqual([[0.1, 0.2]]);
  });

  it('rechaza host remoto sin opt-in', () => {
    expect(() =>
      crearBackendBgeM3Ollama({
        host: 'https://ollama.example.com',
        fetch: fetchFake({}),
      }),
    ).toThrow(ErrorTipado);
  });

  it('envuelve fallo en EMB_PROVEEDOR_FALLO', async () => {
    const b = crearBackendBgeM3Ollama({
      host: 'http://localhost:11434',
      fetch: fetchFake({}, false),
    });
    await expect(b.embeddear({ textos: ['x'], familia: 'text' })).rejects.toBeInstanceOf(
      ErrorTipado,
    );
  });
});
