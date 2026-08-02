import { describe, expect, it } from 'vitest';
import { crearDriverNaN } from './nan.js';
import type { ClienteOpenAI } from './openai.js';

function clienteCapturador(captura: { body?: Record<string, unknown> }): ClienteOpenAI {
  return {
    chat: {
      completions: {
        async create(args) {
          captura.body = args;
          return {
            choices: [{ message: { content: 'ok' } }],
            usage: { prompt_tokens: 1, completion_tokens: 1 },
          };
        },
      },
    },
  };
}

describe('crearDriverNaN', () => {
  it('desactiva thinking por defecto para evitar latencias largas en qwen3.6', async () => {
    const captura: { body?: Record<string, unknown> } = {};
    const driver = crearDriverNaN({ cliente: clienteCapturador(captura) });

    await driver.chat({
      modelo: 'qwen3.6',
      mensajes: [{ rol: 'user', contenido: 'hola' }],
    });

    expect(captura.body?.['chat_template_kwargs']).toEqual({ enable_thinking: false });
  });

  it('permite activar thinking explícitamente', async () => {
    const captura: { body?: Record<string, unknown> } = {};
    const driver = crearDriverNaN({
      cliente: clienteCapturador(captura),
      enableThinking: true,
    });

    await driver.chat({
      modelo: 'qwen3.6',
      mensajes: [{ rol: 'user', contenido: 'hola' }],
    });

    expect(captura.body?.['chat_template_kwargs']).toEqual({ enable_thinking: true });
  });
});
