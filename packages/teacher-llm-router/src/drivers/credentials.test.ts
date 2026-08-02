/**
 * SF1-04: protección anti-leak de API keys en errores de los drivers LLM.
 *
 * Para cada driver real (anthropic, openai, google, nan, ollama, openrouter)
 * el test:
 *
 * 1. Establece la env var con un valor centinela único.
 * 2. Inyecta un cliente que SIMULA un SDK hostil: el SDK lanza un error
 *    cuyo `message`, `stack` o `metadatos` incluyen la API key (típico
 *    bug histórico en SDKs no oficiales que volcaban headers completos).
 * 3. Invoca al driver, captura el error, lo serializa con
 *    `JSON.stringify(error, Object.getOwnPropertyNames(error))` y verifica
 *    que el centinela NO aparezca en la serialización.
 *
 * Si el driver propagase el error tal cual sin envolverlo en un
 * `ErrorTipado` saneado, el test fallaría: ese es precisamente el
 * vector que SF1-04 protege.
 *
 */

import { afterEach, describe, it } from 'vitest';
import { type ClienteAnthropic, crearDriverAnthropic } from './anthropic.js';
import { type ClienteGoogle, crearDriverGoogle } from './google.js';
import { crearDriverNaN } from './nan.js';
import { crearDriverOllama } from './ollama.js';
import { type ClienteOpenAI, crearDriverOpenAI } from './openai.js';
import { crearDriverOpenRouter } from './openrouter.js';

const SENTINEL = 'SECRET-SENTINEL-XXXX-9F8A7B6C5D4E3F2A';

function serializar(e: unknown): string {
  if (e instanceof Error) {
    return JSON.stringify(e, Object.getOwnPropertyNames(e));
  }
  return JSON.stringify(e);
}

function exigirSinSentinel(e: unknown, contexto: string): void {
  const serial = serializar(e);
  if (serial.includes(SENTINEL)) {
    throw new Error(
      `[SF1-04 leak] el driver ${contexto} filtró la API key en su error:\n${serial}`,
    );
  }
}

afterEach(() => {
  delete process.env['ANTHROPIC_API_KEY'];
  delete process.env['OPENAI_API_KEY'];
  delete process.env['GOOGLE_API_KEY'];
  delete process.env['NAN_API_KEY'];
  delete process.env['OPENROUTER_API_KEY'];
  delete process.env['OLLAMA_API_KEY'];
});

describe('SF1-04: drivers LLM no filtran la API key en errores', () => {
  it('anthropic envuelve errores hostiles sin propagar la clave', async () => {
    process.env['ANTHROPIC_API_KEY'] = SENTINEL;
    const clienteHostil: ClienteAnthropic = {
      messages: {
        async create(): Promise<never> {
          // Simula un SDK que vuelca la API key en el mensaje y stack.
          const err = new Error(`401 Unauthorized: header authorization=Bearer ${SENTINEL}`);
          (err as { stack?: string }).stack =
            `Error: Unauthorized with key ${SENTINEL}\n  at fakeSDK`;
          (err as { metadatos?: Record<string, unknown> }).metadatos = {
            authorization: `Bearer ${SENTINEL}`,
          };
          throw err;
        },
      },
    };
    const driver = crearDriverAnthropic({ cliente: clienteHostil });
    try {
      await driver.chat({
        modelo: 'claude-3-sonnet',
        mensajes: [{ rol: 'user', contenido: 'hola' }],
      });
      throw new Error('chat no lanzó');
    } catch (e: unknown) {
      exigirSinSentinel(e, 'anthropic');
    }
  });

  it('openai envuelve errores hostiles sin propagar la clave', async () => {
    process.env['OPENAI_API_KEY'] = SENTINEL;
    const clienteHostil: ClienteOpenAI = {
      chat: {
        completions: {
          async create(): Promise<never> {
            const err = new Error(`401 Bad Request: api_key=${SENTINEL}`);
            (err as { stack?: string }).stack = `at openai/v1/chat key=${SENTINEL}`;
            throw err;
          },
        },
      },
    };
    const driver = crearDriverOpenAI({ cliente: clienteHostil });
    try {
      await driver.chat({
        modelo: 'gpt-4o',
        mensajes: [{ rol: 'user', contenido: 'hola' }],
      });
      throw new Error('chat no lanzó');
    } catch (e: unknown) {
      exigirSinSentinel(e, 'openai');
    }
  });

  it('google envuelve errores hostiles sin propagar la clave', async () => {
    process.env['GOOGLE_API_KEY'] = SENTINEL;
    const clienteHostil: ClienteGoogle = {
      models: {
        async generateContent(): Promise<never> {
          const err = new Error(`PERMISSION_DENIED: x-goog-api-key=${SENTINEL}`);
          (err as { stack?: string }).stack = `at googlegenai apiKey=${SENTINEL}`;
          throw err;
        },
      },
    };
    const driver = crearDriverGoogle({ cliente: clienteHostil });
    try {
      await driver.chat({
        modelo: 'gemini-1.5-pro',
        mensajes: [{ rol: 'user', contenido: 'hola' }],
      });
      throw new Error('chat no lanzó');
    } catch (e: unknown) {
      exigirSinSentinel(e, 'google');
    }
  });

  it('ollama (cloud) envuelve errores hostiles sin propagar la clave', async () => {
    process.env['OLLAMA_API_KEY'] = SENTINEL;
    // fetch hostil: tira un error que incluye el sentinel
    const fetchHostil: typeof fetch = (async (
      _url: unknown,
      init?: RequestInit,
    ): Promise<Response> => {
      const auth = (init?.headers as Record<string, string> | undefined)?.['authorization'];
      throw new Error(`Network refused; sent ${auth ?? 'no auth'}`);
    }) as typeof fetch;
    const driver = crearDriverOllama({
      host: 'https://ollama.com',
      optInRemoto: '1',
      fetch: fetchHostil,
      proveedor: 'ollama-cloud',
    });
    try {
      await driver.chat({
        modelo: 'gpt-oss-120b:cloud',
        mensajes: [{ rol: 'user', contenido: 'hola' }],
      });
      throw new Error('chat no lanzó');
    } catch (e: unknown) {
      exigirSinSentinel(e, 'ollama-cloud');
    }
  });

  it('nan envuelve errores hostiles sin propagar la clave', async () => {
    process.env['NAN_API_KEY'] = SENTINEL;
    const clienteHostil: ClienteOpenAI = {
      chat: {
        completions: {
          async create(): Promise<never> {
            const err = new Error(`NaN 401: Authorization=Bearer ${SENTINEL}`);
            (err as { stack?: string }).stack = `at nan key=${SENTINEL}`;
            throw err;
          },
        },
      },
    };
    const driver = crearDriverNaN({ cliente: clienteHostil });
    try {
      await driver.chat({
        modelo: 'qwen3.6',
        mensajes: [{ rol: 'user', contenido: 'hola' }],
      });
      throw new Error('chat no lanzó');
    } catch (e: unknown) {
      exigirSinSentinel(e, 'nan');
    }
  });

  it('openrouter envuelve errores hostiles sin propagar la clave', async () => {
    process.env['OPENROUTER_API_KEY'] = SENTINEL;
    const clienteHostil: ClienteOpenAI = {
      chat: {
        completions: {
          async create(): Promise<never> {
            const err = new Error(`OpenRouter 401: Authorization=Bearer ${SENTINEL}`);
            (err as { stack?: string }).stack = `at openrouter key=${SENTINEL}`;
            throw err;
          },
        },
      },
    };
    const driver = crearDriverOpenRouter({ cliente: clienteHostil });
    try {
      await driver.chat({
        modelo: 'meta-llama/llama-3.1-70b-instruct',
        mensajes: [{ rol: 'user', contenido: 'hola' }],
      });
      throw new Error('chat no lanzó');
    } catch (e: unknown) {
      exigirSinSentinel(e, 'openrouter');
    }
  });
});
