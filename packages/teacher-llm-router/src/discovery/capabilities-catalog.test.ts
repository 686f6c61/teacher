/**
 * Tests del catálogo estático verificado de capacidades (ADR-043,
 * fase 10 bloque A2). Cada modelo conocido del ecosistema debe quedar
 * marcado correctamente según verificación online realizada en la
 * fase de investigación.
 *
 * Fuentes (todas verificadas online el 2026-05-12):
 *   - Anthropic: docs.anthropic.com/en/api/models-list (todos los
 *     Claude actuales soportan vision + tools + thinking).
 *   - OpenAI: cruzado con openrouter.ai/api/v1/models
 *     (architecture.input_modalities + supported_parameters).
 *   - Google Gemini: cruzado con openrouter.ai/api/v1/models y
 *     ai.google.dev/api/models (campo `thinking`).
 *   - Ollama Cloud: ollama.com/library/<id> (scrape del badge
 *     `x-test-capability`).
 *   - OpenRouter: descubrimiento en línea expone
 *     architecture.input_modalities + supported_parameters; el
 *     catálogo estático solo añade modelos no listados en línea.
 */

import { describe, expect, it } from 'vitest';
import {
  type CapacidadesEnriquecidas,
  capacidadesPorCatalogo,
  combinarCapacidades,
} from './capabilities-catalog.js';

describe('capacidadesPorCatalogo', () => {
  describe('Anthropic — familia Claude 4.x (todos vision+tools+thinking)', () => {
    const conocidos = [
      'claude-opus-4-7',
      'claude-opus-4-6',
      'claude-opus-4-5',
      'claude-sonnet-4-6',
      'claude-sonnet-4-5',
      'claude-haiku-4-5',
    ];
    for (const id of conocidos) {
      it(`marca ${id} como vision+tools+thinking`, () => {
        const c = capacidadesPorCatalogo('anthropic', id);
        expect(c?.vision).toBe(true);
        expect(c?.tools).toBe(true);
        expect(c?.thinking).toBe(true);
        expect(c?.audio).toBe(false);
      });
    }
    it('acepta sufijos de fecha (claude-opus-4-7-20260301)', () => {
      const c = capacidadesPorCatalogo('anthropic', 'claude-opus-4-7-20260301');
      expect(c?.vision).toBe(true);
    });
    it('marca claude-3-5-sonnet (sin thinking) correctamente', () => {
      const c = capacidadesPorCatalogo('anthropic', 'claude-3-5-sonnet-20241022');
      expect(c?.vision).toBe(true);
      expect(c?.tools).toBe(true);
      expect(c?.thinking).toBe(false);
    });
    it('devuelve undefined para id desconocido', () => {
      expect(capacidadesPorCatalogo('anthropic', 'modelo-inventado')).toBeUndefined();
    });
  });

  describe('OpenAI — familias gpt-5.x, gpt-4o, gpt-4.1, o-series', () => {
    it('gpt-5 → vision+tools+thinking', () => {
      const c = capacidadesPorCatalogo('openai', 'gpt-5');
      expect(c?.vision).toBe(true);
      expect(c?.tools).toBe(true);
      expect(c?.thinking).toBe(true);
    });
    it('gpt-4o → vision+tools, no thinking', () => {
      const c = capacidadesPorCatalogo('openai', 'gpt-4o');
      expect(c?.vision).toBe(true);
      expect(c?.tools).toBe(true);
      expect(c?.thinking).toBe(false);
    });
    it('gpt-4.1 → vision+tools, no thinking', () => {
      const c = capacidadesPorCatalogo('openai', 'gpt-4.1');
      expect(c?.vision).toBe(true);
      expect(c?.tools).toBe(true);
      expect(c?.thinking).toBe(false);
    });
    it('o3 → vision+tools+thinking', () => {
      const c = capacidadesPorCatalogo('openai', 'o3');
      expect(c?.vision).toBe(true);
      expect(c?.thinking).toBe(true);
    });
    it('o4-mini → vision+tools+thinking', () => {
      const c = capacidadesPorCatalogo('openai', 'o4-mini');
      expect(c?.vision).toBe(true);
      expect(c?.thinking).toBe(true);
    });
    it('gpt-3.5-turbo → no vision', () => {
      const c = capacidadesPorCatalogo('openai', 'gpt-3.5-turbo');
      expect(c?.vision).toBe(false);
    });
    it('text-embedding-3-large → no vision (embedding)', () => {
      const c = capacidadesPorCatalogo('openai', 'text-embedding-3-large');
      expect(c?.vision).toBe(false);
    });
  });

  describe('Google Gemini — familias 2.x y 3.x', () => {
    it('gemini-2.5-pro → vision+tools+thinking+audio', () => {
      const c = capacidadesPorCatalogo('google', 'gemini-2.5-pro');
      expect(c?.vision).toBe(true);
      expect(c?.audio).toBe(true);
      expect(c?.tools).toBe(true);
      expect(c?.thinking).toBe(true);
    });
    it('gemini-3-flash-preview → vision+tools+thinking+audio', () => {
      const c = capacidadesPorCatalogo('google', 'gemini-3-flash-preview');
      expect(c?.vision).toBe(true);
      expect(c?.audio).toBe(true);
      expect(c?.thinking).toBe(true);
    });
    it('text-embedding-004 → no vision', () => {
      const c = capacidadesPorCatalogo('google', 'text-embedding-004');
      expect(c?.vision).toBe(false);
    });
    it('gemma-2-27b-it → no vision (modelo pequeño solo texto)', () => {
      const c = capacidadesPorCatalogo('google', 'gemma-2-27b-it');
      expect(c?.vision).toBe(false);
    });
  });

  describe('Ollama Cloud — catálogo verificado en ollama.com/library', () => {
    const tabla: ReadonlyArray<readonly [string, CapacidadesEnriquecidas]> = [
      ['kimi-k2.6', { vision: true, audio: false, tools: true, thinking: true }],
      ['gemma4', { vision: true, audio: true, tools: true, thinking: true }],
      ['qwen3.5', { vision: true, audio: false, tools: true, thinking: true }],
      ['qwen3-vl', { vision: true, audio: false, tools: true, thinking: true }],
      ['gemini-3-flash-preview', { vision: true, audio: false, tools: true, thinking: true }],
      ['gemma3', { vision: true, audio: false, tools: false, thinking: false }],
      ['ministral-3', { vision: true, audio: false, tools: true, thinking: false }],
      ['devstral-small-2', { vision: true, audio: false, tools: true, thinking: false }],
    ];
    for (const [id, esperado] of tabla) {
      it(`${id} → ${JSON.stringify(esperado)}`, () => {
        const c = capacidadesPorCatalogo('ollama-cloud', id);
        expect(c?.vision).toBe(esperado.vision);
        expect(c?.audio).toBe(esperado.audio);
        expect(c?.tools).toBe(esperado.tools);
        expect(c?.thinking).toBe(esperado.thinking);
      });
    }

    it('acepta sufijo :cloud (kimi-k2.6:cloud)', () => {
      const c = capacidadesPorCatalogo('ollama-cloud', 'kimi-k2.6:cloud');
      expect(c?.vision).toBe(true);
      expect(c?.tools).toBe(true);
    });

    it('devuelve undefined para modelo no catalogado', () => {
      expect(capacidadesPorCatalogo('ollama-cloud', 'modelo-fantasma')).toBeUndefined();
    });
  });

  describe('OpenRouter — sólo catálogo para casos sin endpoint dinámico', () => {
    it('devuelve undefined para id estándar (el endpoint los expone)', () => {
      // OpenRouter expone capabilities dinámicamente; el catálogo
      // estático no añade nada salvo modelos retirados.
      expect(capacidadesPorCatalogo('openrouter', 'openai/gpt-5')).toBeUndefined();
    });
  });
});

describe('combinarCapacidades', () => {
  it('si endpoint y catálogo coinciden, devuelve los valores sin aviso', () => {
    const r = combinarCapacidades({ vision: true, tools: true }, { vision: true, tools: true });
    expect(r.capabilities).toEqual({ vision: true, tools: true });
    expect(r.discrepancia).toBe(false);
  });

  it('si endpoint dice vision:true y catálogo dice false, gana endpoint con aviso', () => {
    const r = combinarCapacidades({ vision: true, tools: false }, { vision: false, tools: false });
    expect(r.capabilities?.vision).toBe(true);
    expect(r.discrepancia).toBe(true);
  });

  it('si endpoint deja undefined, catálogo rellena sin aviso', () => {
    const r = combinarCapacidades(
      { vision: undefined, tools: true },
      { vision: true, tools: undefined },
    );
    expect(r.capabilities?.vision).toBe(true);
    expect(r.capabilities?.tools).toBe(true);
    expect(r.discrepancia).toBe(false);
  });

  it('si ambos son undefined, queda undefined', () => {
    const r = combinarCapacidades({}, {});
    expect(r.capabilities).toBeUndefined();
    expect(r.discrepancia).toBe(false);
  });

  it('si solo hay catálogo, devuelve catálogo', () => {
    const r = combinarCapacidades(undefined, { vision: true, audio: false });
    expect(r.capabilities?.vision).toBe(true);
    expect(r.capabilities?.audio).toBe(false);
    expect(r.discrepancia).toBe(false);
  });

  it('si solo hay endpoint, devuelve endpoint', () => {
    const r = combinarCapacidades({ vision: false, thinking: true }, undefined);
    expect(r.capabilities?.vision).toBe(false);
    expect(r.capabilities?.thinking).toBe(true);
    expect(r.discrepancia).toBe(false);
  });
});
