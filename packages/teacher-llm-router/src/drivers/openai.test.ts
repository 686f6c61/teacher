import { ErrorTipado } from '@uni-686f6c61/core';
import { describe, expect, it } from 'vitest';
import { type ClienteOpenAI, crearDriverOpenAI } from './openai.js';

function clienteFake(opciones: {
  texto?: string;
  prompt?: number;
  completion?: number;
  lanzar?: Error;
  capturarOptions?: (options: { signal?: AbortSignal } | undefined) => void;
}): ClienteOpenAI {
  return {
    chat: {
      completions: {
        async create(_args, options) {
          opciones.capturarOptions?.(options);
          if (opciones.lanzar !== undefined) {
            throw opciones.lanzar;
          }
          return {
            choices: [{ message: { content: opciones.texto ?? 'respuesta-fake' } }],
            usage: {
              prompt_tokens: opciones.prompt ?? 10,
              completion_tokens: opciones.completion ?? 5,
            },
          };
        },
      },
    },
  };
}

describe('crearDriverOpenAI', () => {
  it('mapea la respuesta del SDK', async () => {
    const d = crearDriverOpenAI({ cliente: clienteFake({ texto: 'hola gpt' }) });
    const r = await d.chat({
      modelo: 'gpt-5.5',
      mensajes: [{ rol: 'user', contenido: 'hola' }],
    });
    expect(r.texto).toBe('hola gpt');
    expect(r.proveedor).toBe('openai');
  });

  it('envuelve fallos del SDK en LLM_PROVEEDOR_FALLO', async () => {
    const d = crearDriverOpenAI({ cliente: clienteFake({ lanzar: new Error('429') }) });
    await expect(
      d.chat({ modelo: 'gpt-5.5', mensajes: [{ rol: 'user', contenido: 'x' }] }),
    ).rejects.toBeInstanceOf(ErrorTipado);
  });

  it('como driver de openrouter reporta proveedor "openrouter"', async () => {
    const d = crearDriverOpenAI({ cliente: clienteFake({}), proveedor: 'openrouter' });
    const r = await d.chat({
      modelo: 'modelo-x',
      mensajes: [{ rol: 'user', contenido: 'x' }],
    });
    expect(r.proveedor).toBe('openrouter');
  });

  it('como driver de nan reporta proveedor "nan"', async () => {
    const d = crearDriverOpenAI({ cliente: clienteFake({ texto: 'hola nan' }), proveedor: 'nan' });
    const r = await d.chat({
      modelo: 'qwen3.6',
      mensajes: [{ rol: 'user', contenido: 'x' }],
    });
    expect(r.proveedor).toBe('nan');
    expect(r.texto).toBe('hola nan');
  });

  it('propaga señalAbort al SDK oficial compatible con OpenAI', async () => {
    let optionsRecibidas: { signal?: AbortSignal } | undefined;
    const d = crearDriverOpenAI({
      cliente: clienteFake({ capturarOptions: (options) => (optionsRecibidas = options) }),
    });
    const ac = new AbortController();

    await d.chat({
      modelo: 'gpt-5.5',
      mensajes: [{ rol: 'user', contenido: 'x' }],
      señalAbort: ac.signal,
    });

    expect(optionsRecibidas?.signal).toBe(ac.signal);
  });
});

describe('compatibilidad con modelos gpt-5.x', () => {
  it('envía max_completion_tokens (los gpt-5.x rechazan max_tokens)', async () => {
    let bodyCapturado: Record<string, unknown> | undefined;
    const cliente: ClienteOpenAI = {
      chat: {
        completions: {
          async create(args, _options) {
            bodyCapturado = args as Record<string, unknown>;
            return {
              choices: [{ message: { content: 'ok' } }],
              usage: { prompt_tokens: 1, completion_tokens: 1 },
            };
          },
        },
      },
    };
    const d = crearDriverOpenAI({ cliente });
    await d.chat({
      modelo: 'gpt-5.5',
      maxTokens: 2048,
      mensajes: [{ rol: 'user', contenido: 'hola' }],
    });
    expect(bodyCapturado?.['max_completion_tokens']).toBe(2048);
    expect(bodyCapturado?.['max_tokens']).toBeUndefined();
  });
});

describe('temperatura no soportada (modelos razonadores gpt-5.x)', () => {
  it('reintenta sin temperature cuando el modelo solo admite la de defecto', async () => {
    const bodies: Record<string, unknown>[] = [];
    const cliente: ClienteOpenAI = {
      chat: {
        completions: {
          async create(args, _options) {
            bodies.push(args as Record<string, unknown>);
            if (bodies.length === 1) {
              const err = new Error(
                "Unsupported value: 'temperature' does not support 0.15 with this model.",
              ) as Error & { status?: number; param?: string };
              err.status = 400;
              err.param = 'temperature';
              throw err;
            }
            return {
              choices: [{ message: { content: 'ok sin temperatura' } }],
              usage: { prompt_tokens: 1, completion_tokens: 1 },
            };
          },
        },
      },
    };
    const d = crearDriverOpenAI({ cliente });
    const r = await d.chat({
      modelo: 'gpt-5.5',
      temperatura: 0.15,
      mensajes: [{ rol: 'user', contenido: 'hola' }],
    });
    expect(r.texto).toBe('ok sin temperatura');
    expect(bodies).toHaveLength(2);
    expect(bodies[0]?.['temperature']).toBe(0.15);
    expect(bodies[1]?.['temperature']).toBeUndefined();
  });
});
