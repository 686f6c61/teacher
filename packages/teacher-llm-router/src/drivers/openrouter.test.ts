/**
 * @file Tests del driver OpenRouter (HU-19: éxito y fallo por driver).
 */

import { ErrorTipado } from '@uni-686f6c61/core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { ClienteOpenAI } from './openai.js';
import { crearDriverOpenRouter } from './openrouter.js';

describe('crearDriverOpenRouter — éxito con cliente inyectado', () => {
  it('reporta proveedor "openrouter" y mapea el contenido del completion', async () => {
    const cliente: ClienteOpenAI = {
      chat: {
        completions: {
          async create(_args) {
            return {
              choices: [{ message: { content: 'hola desde openrouter' } }],
              usage: { prompt_tokens: 7, completion_tokens: 12 },
            };
          },
        },
      },
    };
    const driver = crearDriverOpenRouter({ cliente });
    const r = await driver.chat({
      modelo: 'anthropic/claude-sonnet-4-6',
      mensajes: [{ rol: 'user', contenido: 'hola' }],
    });
    expect(driver.proveedor).toBe('openrouter');
    expect(r.proveedor).toBe('openrouter');
    expect(r.texto).toBe('hola desde openrouter');
    expect(r.tokensEntrada).toBe(7);
    expect(r.tokensSalida).toBe(12);
  });
});

describe('crearDriverOpenRouter — fallo por ausencia de OPENROUTER_API_KEY', () => {
  const claves = ['OPENROUTER_API_KEY', 'OPENAI_API_KEY'];
  const anteriores = new Map<string, string | undefined>();

  beforeEach(() => {
    for (const k of claves) {
      anteriores.set(k, process.env[k]);
      delete process.env[k];
    }
  });
  afterEach(() => {
    for (const k of claves) {
      const v = anteriores.get(k);
      if (v === undefined) {
        delete process.env[k];
      } else {
        process.env[k] = v;
      }
    }
  });

  it('lanza ErrorTipado(MISSING_API_KEY) al primer chat sin clave', async () => {
    const d = crearDriverOpenRouter();
    await expect(
      d.chat({
        modelo: 'anthropic/claude-sonnet-4-6',
        mensajes: [{ rol: 'user', contenido: 'x' }],
      }),
    ).rejects.toBeInstanceOf(ErrorTipado);
    try {
      await d.chat({
        modelo: 'anthropic/claude-sonnet-4-6',
        mensajes: [{ rol: 'user', contenido: 'x' }],
      });
    } catch (e: unknown) {
      if (e instanceof ErrorTipado) {
        expect(e.codigo).toBe('MISSING_API_KEY');
        expect(e.metadatos['envVar']).toBe('OPENROUTER_API_KEY');
        expect(e.metadatos['proveedor']).toBe('openrouter');
      }
    }
  });
});
