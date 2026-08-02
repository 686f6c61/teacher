/**
 * Tests del módulo de handshake LLM del wizard `/teacher:setup`.
 *
 * Cada proveedor expone una función `realizarHandshake*` que ejecuta UNA
 * llamada chat mínima ("Responde solo OK", `max_tokens` muy bajo) y
 * devuelve `true` si la respuesta es 200 con texto generado, `false` en
 * cualquier otro caso (401, 5xx, timeout, JSON inválido, sin texto).
 *
 * Todas las llamadas pasan por `safeFetch` con `permitirHeadersAuth: true`
 * y `permitirPost: true` (ADR-041 + ADR-042). El fetch y el lookup se
 * inyectan en cada test para evitar tráfico real.
 *
 * 5 proveedores × 3 casos = 15 tests.
 */

import type { LookupSeguro } from '@uni-686f6c61/teacher-kb';
import { describe, expect, it } from 'vitest';
import {
  realizarHandshakeAnthropic,
  realizarHandshakeGoogle,
  realizarHandshakeOllamaCloud,
  realizarHandshakeOpenAI,
  realizarHandshakeOpenRouter,
  realizarHandshakePara,
  verificarModeloNaN,
} from './setup-handshake.js';

// ---------------------------------------------------------------------------
// Helpers de mocks
// ---------------------------------------------------------------------------

function lookupOk(): LookupSeguro {
  return async () => [{ address: '151.101.1.5', family: 4 }];
}

function fetchOk(body: string, status = 200): typeof globalThis.fetch {
  return (async () =>
    new Response(body, {
      status,
      headers: { 'content-type': 'application/json' },
    })) as typeof globalThis.fetch;
}

function fetchTimeout(): typeof globalThis.fetch {
  return (async (_url: string | URL, init?: RequestInit): Promise<Response> => {
    const signal = init?.signal;
    await new Promise<void>((_resolve, reject) => {
      if (signal !== undefined) {
        signal.addEventListener('abort', () => reject(new Error('aborted')));
      }
    });
    return new Response('nunca');
  }) as typeof globalThis.fetch;
}

// ---------------------------------------------------------------------------
// Anthropic
// ---------------------------------------------------------------------------

describe('realizarHandshakeAnthropic', () => {
  it('happy 200 con texto -> true', async () => {
    const cuerpo = JSON.stringify({
      id: 'msg_x',
      type: 'message',
      role: 'assistant',
      content: [{ type: 'text', text: 'OK' }],
      stop_reason: 'end_turn',
      usage: { input_tokens: 4, output_tokens: 1 },
    });
    const ok = await realizarHandshakeAnthropic('sk-ant', 'claude-3-5-sonnet-20241022', {
      fetch: fetchOk(cuerpo),
      lookup: lookupOk(),
    });
    expect(ok).toBe(true);
  });

  it('401 -> false sin lanzar', async () => {
    const ok = await realizarHandshakeAnthropic('sk-ant-mala', 'claude-3-5-sonnet-20241022', {
      fetch: fetchOk(JSON.stringify({ error: 'auth' }), 401),
      lookup: lookupOk(),
    });
    expect(ok).toBe(false);
  });

  it('timeout -> false sin lanzar', async () => {
    const ok = await realizarHandshakeAnthropic('sk-ant', 'claude-3-5-sonnet-20241022', {
      fetch: fetchTimeout(),
      lookup: lookupOk(),
      timeoutMs: 50,
    });
    expect(ok).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// OpenAI
// ---------------------------------------------------------------------------

describe('realizarHandshakeOpenAI', () => {
  it('happy 200 con texto -> true', async () => {
    const cuerpo = JSON.stringify({
      id: 'chatcmpl-1',
      object: 'chat.completion',
      created: 1000,
      model: 'gpt-4o',
      choices: [{ index: 0, message: { role: 'assistant', content: 'OK' }, finish_reason: 'stop' }],
      usage: { prompt_tokens: 5, completion_tokens: 1, total_tokens: 6 },
    });
    const ok = await realizarHandshakeOpenAI('sk-test', 'gpt-4o', {
      fetch: fetchOk(cuerpo),
      lookup: lookupOk(),
    });
    expect(ok).toBe(true);
  });

  it('401 -> false', async () => {
    const ok = await realizarHandshakeOpenAI('sk-mala', 'gpt-4o', {
      fetch: fetchOk(JSON.stringify({ error: 'auth' }), 401),
      lookup: lookupOk(),
    });
    expect(ok).toBe(false);
  });

  it('timeout -> false', async () => {
    const ok = await realizarHandshakeOpenAI('sk-test', 'gpt-4o', {
      fetch: fetchTimeout(),
      lookup: lookupOk(),
      timeoutMs: 50,
    });
    expect(ok).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// OpenRouter
// ---------------------------------------------------------------------------

describe('realizarHandshakeOpenRouter', () => {
  it('happy 200 con texto -> true', async () => {
    // OpenRouter usa el shape compat OpenAI.
    const cuerpo = JSON.stringify({
      id: 'or-1',
      choices: [{ index: 0, message: { role: 'assistant', content: 'OK' }, finish_reason: 'stop' }],
    });
    const ok = await realizarHandshakeOpenRouter('sk-or', 'meta-llama/llama-3.1-70b-instruct', {
      fetch: fetchOk(cuerpo),
      lookup: lookupOk(),
    });
    expect(ok).toBe(true);
  });

  it('401 -> false', async () => {
    const ok = await realizarHandshakeOpenRouter(
      'sk-or-mala',
      'meta-llama/llama-3.1-70b-instruct',
      {
        fetch: fetchOk(JSON.stringify({ error: 'auth' }), 401),
        lookup: lookupOk(),
      },
    );
    expect(ok).toBe(false);
  });

  it('timeout -> false', async () => {
    const ok = await realizarHandshakeOpenRouter('sk-or', 'meta-llama/llama-3.1-70b-instruct', {
      fetch: fetchTimeout(),
      lookup: lookupOk(),
      timeoutMs: 50,
    });
    expect(ok).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Google Gemini
// ---------------------------------------------------------------------------

describe('realizarHandshakeGoogle', () => {
  it('happy 200 con texto -> true', async () => {
    const cuerpo = JSON.stringify({
      candidates: [
        {
          content: { parts: [{ text: 'OK' }], role: 'model' },
          finishReason: 'STOP',
          index: 0,
        },
      ],
      usageMetadata: { promptTokenCount: 5, candidatesTokenCount: 1 },
    });
    const ok = await realizarHandshakeGoogle('AIza-x', 'gemini-1.5-flash', {
      fetch: fetchOk(cuerpo),
      lookup: lookupOk(),
    });
    expect(ok).toBe(true);
  });

  it('400 (API_KEY_INVALID) -> false', async () => {
    const ok = await realizarHandshakeGoogle('AIza-mala', 'gemini-1.5-flash', {
      fetch: fetchOk(JSON.stringify({ error: { message: 'API_KEY_INVALID' } }), 400),
      lookup: lookupOk(),
    });
    expect(ok).toBe(false);
  });

  it('timeout -> false', async () => {
    const ok = await realizarHandshakeGoogle('AIza-x', 'gemini-1.5-flash', {
      fetch: fetchTimeout(),
      lookup: lookupOk(),
      timeoutMs: 50,
    });
    expect(ok).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Ollama Cloud
// ---------------------------------------------------------------------------

describe('realizarHandshakeOllamaCloud', () => {
  it('happy 200 con texto -> true', async () => {
    const cuerpo = JSON.stringify({
      model: 'gpt-oss-120b:cloud',
      created_at: '2026-05-12T19:00:00Z',
      message: { role: 'assistant', content: 'OK' },
      done: true,
      total_duration: 1000,
      prompt_eval_count: 5,
      eval_count: 1,
    });
    const ok = await realizarHandshakeOllamaCloud('ollama-key', 'gpt-oss-120b:cloud', {
      fetch: fetchOk(cuerpo),
      lookup: lookupOk(),
    });
    expect(ok).toBe(true);
  });

  it('401 -> false', async () => {
    const ok = await realizarHandshakeOllamaCloud('ollama-mala', 'gpt-oss-120b:cloud', {
      fetch: fetchOk('Unauthorized', 401),
      lookup: lookupOk(),
    });
    expect(ok).toBe(false);
  });

  it('timeout -> false', async () => {
    const ok = await realizarHandshakeOllamaCloud('ollama-key', 'gpt-oss-120b:cloud', {
      fetch: fetchTimeout(),
      lookup: lookupOk(),
      timeoutMs: 50,
    });
    expect(ok).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Factory por proveedor
// ---------------------------------------------------------------------------

describe('realizarHandshakePara: factory', () => {
  it('devuelve una función para cada proveedor soportado', () => {
    for (const p of [
      'anthropic',
      'openai',
      'google',
      'nan',
      'ollama-cloud',
      'openrouter',
    ] as const) {
      expect(typeof realizarHandshakePara(p)).toBe('function');
    }
  });
});

// ---------------------------------------------------------------------------
// Verificación enriquecida de capacidades
// ---------------------------------------------------------------------------

describe('verificarModeloNaN', () => {
  it('prueba documento e imagen en un proveedor compatible OpenAI', async () => {
    const cuerpos: string[] = [];
    const fetchMock = (async (_url: string | URL, init?: RequestInit): Promise<Response> => {
      cuerpos.push(String(init?.body ?? ''));
      const esImagen = String(init?.body ?? '').includes('image_url');
      return new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: esImagen ? 'TEACHER_IMAGE_RED' : 'TEACHER_DOC_OK',
              },
            },
          ],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    }) as typeof globalThis.fetch;

    const r = await verificarModeloNaN('sk-nan', 'qwen3.6', {
      fetch: fetchMock,
      lookup: lookupOk(),
    });

    expect(r).toEqual({ ok: true, documentoOk: true, imagenOk: true });
    expect(cuerpos.length).toBe(2);
    expect(cuerpos[0]).toContain('TEACHER_DOC_OK');
    expect(cuerpos[1]).toContain('image_url');
    expect(cuerpos[1]).toContain('TEACHER_IMAGE_RED');
    expect(cuerpos[0]).toContain('"enable_thinking":false');
    expect(cuerpos[1]).toContain('"enable_thinking":false');
  });

  it('marca KO si el documento responde pero la imagen falla', async () => {
    let llamada = 0;
    const fetchMock = (async (): Promise<Response> => {
      llamada++;
      const content = llamada === 1 ? 'TEACHER_DOC_OK' : 'TEACHER_IMAGE_OTHER';
      return new Response(JSON.stringify({ choices: [{ message: { content } }] }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }) as typeof globalThis.fetch;

    const r = await verificarModeloNaN('sk-nan', 'qwen3.6', {
      fetch: fetchMock,
      lookup: lookupOk(),
    });

    expect(r).toEqual({ ok: false, documentoOk: true, imagenOk: false });
  });
});
