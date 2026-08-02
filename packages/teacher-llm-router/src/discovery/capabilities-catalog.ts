/**
 * @module @uni-686f6c61/teacher-llm-router/discovery/capabilities-catalog
 *
 * Catálogo estático verificado de capacidades por modelo (ADR-043,
 * fase 10). Cada entrada se ha verificado online el 2026-05-12:
 *
 *   - Anthropic: docs.anthropic.com/en/api/models-list confirma que
 *     "all current Claude models support text and image input ... and
 *     vision". El endpoint expone `capabilities.image_input.supported`
 *     y `capabilities.thinking.supported` dinámicamente, pero el
 *     catálogo cubre offline y modelos retirados.
 *   - OpenAI: `/v1/models` NO expone capabilities. Inferencia por
 *     familia, cruzada con openrouter.ai/api/v1/models (campo
 *     `architecture.input_modalities` y `supported_parameters`).
 *   - Google Gemini: `/v1beta/models` expone `thinking: boolean` pero
 *     no `inputModalities`. Inferencia cruzada con OpenRouter.
 *   - Ollama Cloud: `/api/tags` no expone capabilities. Catálogo
 *     scrapeado de `ollama.com/library/<id>` con badge
 *     `x-test-capability` (vision / tools / thinking / audio).
 *   - OpenRouter: el endpoint dinámico ya entrega capabilities; el
 *     catálogo queda vacío salvo necesidad futura.
 *
 * Política `undefined` vs `false`:
 *   - Si la familia es desconocida, `capacidadesPorCatalogo` devuelve
 *     `undefined` (no hay base para afirmar nada).
 *   - Si la familia es conocida y verificada SIN una capacidad,
 *     devuelve `false` explícito.
 *
 */

import type { ProveedorLLM } from '@uni-686f6c61/core';
import type { CapacidadesModelo } from './base.js';

/**
 * Forma totalmente determinada (los cuatro booleanos definidos). El
 * catálogo emite siempre esta forma para los modelos conocidos; los
 * desconocidos devuelven `undefined`.
 */
export interface CapacidadesEnriquecidas {
  readonly vision: boolean;
  readonly audio: boolean;
  readonly tools: boolean;
  readonly thinking: boolean;
}

// ---------- Reglas por familia ------------------------------------------

interface ReglaFamilia {
  /** Predicado que decide si el id de modelo pertenece a esta familia. */
  readonly aplicaA: (id: string) => boolean;
  readonly capacidades: CapacidadesEnriquecidas;
}

/** Devuelve true si `id` empieza por alguno de los prefijos. */
function comienzaPor(id: string, prefijos: ReadonlyArray<string>): boolean {
  for (const p of prefijos) {
    if (id.startsWith(p)) return true;
  }
  return false;
}

/**
 * Normaliza un id de Ollama Cloud descartando los sufijos `:cloud` o
 * `:tag` añadidos por la API de descubrimiento. Así `kimi-k2.6:cloud`
 * y `kimi-k2.6` mapean a la misma entrada del catálogo.
 */
function normalizarOllama(id: string): string {
  const sep = id.indexOf(':');
  return sep === -1 ? id : id.slice(0, sep);
}

// Anthropic — verificado: "all current Claude models support vision".
// Sub-familias con thinking (extended): claude-3.7-*, claude-sonnet-4-*,
// claude-opus-4-*, claude-haiku-4-*. claude-3 y claude-3.5: NO thinking
// pero sí vision + tools.
const REGLAS_ANTHROPIC: ReadonlyArray<ReglaFamilia> = [
  {
    aplicaA: (id) =>
      comienzaPor(id, [
        'claude-opus-4',
        'claude-sonnet-4',
        'claude-haiku-4',
        'claude-3-7',
        'claude-3.7',
      ]),
    capacidades: { vision: true, audio: false, tools: true, thinking: true },
  },
  {
    aplicaA: (id) =>
      comienzaPor(id, [
        'claude-3-5',
        'claude-3.5',
        'claude-3-haiku',
        'claude-3-opus',
        'claude-3-sonnet',
      ]),
    capacidades: { vision: true, audio: false, tools: true, thinking: false },
  },
];

// OpenAI — verificado vía OpenRouter (architecture.input_modalities +
// supported_parameters). La o-series (o1/o3/o4) y gpt-5.x tienen
// thinking; gpt-4o/gpt-4.1 tienen vision+tools pero no thinking;
// embeddings y modelos antiguos no tienen vision.
const REGLAS_OPENAI: ReadonlyArray<ReglaFamilia> = [
  {
    // gpt-5.x (todas las variantes excepto gpt-5-chat y -image)
    aplicaA: (id) =>
      (id === 'gpt-5' || id.startsWith('gpt-5-') || id.startsWith('gpt-5.')) &&
      !id.startsWith('gpt-5-chat') &&
      !id.includes('-image'),
    capacidades: { vision: true, audio: false, tools: true, thinking: true },
  },
  {
    // gpt-5-chat: vision sí, thinking no.
    aplicaA: (id) => id.startsWith('gpt-5-chat'),
    capacidades: { vision: true, audio: false, tools: false, thinking: false },
  },
  {
    // gpt-5-image-*: vision sí, tools no (modelos de imagen).
    aplicaA: (id) => id.startsWith('gpt-5-image') || id.startsWith('gpt-5.4-image'),
    capacidades: { vision: true, audio: false, tools: false, thinking: true },
  },
  {
    // o-series (o1/o3/o4): la mayoría con vision y siempre con thinking.
    aplicaA: (id) => /^o[1-9](\b|-)/.test(id) || id.startsWith('o3-') || id.startsWith('o4-'),
    capacidades: { vision: true, audio: false, tools: true, thinking: true },
  },
  {
    // gpt-4o (multimodal nativo) y gpt-4.1
    aplicaA: (id) => id.startsWith('gpt-4o') || id.startsWith('gpt-4.1'),
    capacidades: { vision: true, audio: false, tools: true, thinking: false },
  },
  {
    // gpt-4-turbo, gpt-4 (sin sufijo o): vision sí, sin thinking.
    aplicaA: (id) => id === 'gpt-4' || id.startsWith('gpt-4-'),
    capacidades: { vision: true, audio: false, tools: true, thinking: false },
  },
  {
    // gpt-audio: audio sí, no vision.
    aplicaA: (id) => id.startsWith('gpt-audio'),
    capacidades: { vision: false, audio: true, tools: true, thinking: false },
  },
  {
    // gpt-oss y gpt-3.5: sin vision, sin thinking.
    aplicaA: (id) => id.startsWith('gpt-oss') || id.startsWith('gpt-3.5'),
    capacidades: { vision: false, audio: false, tools: true, thinking: false },
  },
  {
    // text-embedding-* y similares.
    aplicaA: (id) =>
      id.startsWith('text-embedding') ||
      id.startsWith('text-moderation') ||
      id.startsWith('whisper') ||
      id.startsWith('tts-') ||
      id.startsWith('dall-e'),
    capacidades: { vision: false, audio: false, tools: false, thinking: false },
  },
];

// Google Gemini — verificado: gemini-2.x/3.x Pro/Flash todos
// vision+audio+tools+thinking. gemini-2.0 sin thinking. Gemma family
// (2.x): solo texto. Gemma 3.x: vision sí. Gemma 4.x: vision+tools+thinking.
const REGLAS_GOOGLE: ReadonlyArray<ReglaFamilia> = [
  {
    aplicaA: (id) => id.startsWith('gemini-3'),
    capacidades: { vision: true, audio: true, tools: true, thinking: true },
  },
  {
    aplicaA: (id) => id.startsWith('gemini-2.5'),
    capacidades: { vision: true, audio: true, tools: true, thinking: true },
  },
  {
    aplicaA: (id) => id.startsWith('gemini-2.0'),
    capacidades: { vision: true, audio: true, tools: true, thinking: false },
  },
  {
    aplicaA: (id) => id.startsWith('gemini-1.5'),
    capacidades: { vision: true, audio: true, tools: true, thinking: false },
  },
  {
    aplicaA: (id) => id.startsWith('gemma-4'),
    capacidades: { vision: true, audio: false, tools: true, thinking: true },
  },
  {
    aplicaA: (id) => id.startsWith('gemma-3'),
    capacidades: { vision: true, audio: false, tools: false, thinking: false },
  },
  {
    aplicaA: (id) => id.startsWith('gemma-2') || id.startsWith('gemma-1'),
    capacidades: { vision: false, audio: false, tools: false, thinking: false },
  },
  {
    aplicaA: (id) => id.startsWith('text-embedding') || id.startsWith('embedding-'),
    capacidades: { vision: false, audio: false, tools: false, thinking: false },
  },
];

// Ollama Cloud — scrape verificado el 2026-05-12 en
// ollama.com/library/<id> (badge `x-test-capability`).
const TABLA_OLLAMA: ReadonlyMap<string, CapacidadesEnriquecidas> = new Map([
  ['kimi-k2.6', { vision: true, audio: false, tools: true, thinking: true }],
  ['kimi-k2.5', { vision: true, audio: false, tools: true, thinking: true }],
  ['gemma4', { vision: true, audio: true, tools: true, thinking: true }],
  ['gemma3', { vision: true, audio: false, tools: false, thinking: false }],
  ['qwen3.5', { vision: true, audio: false, tools: true, thinking: true }],
  ['qwen3.6', { vision: true, audio: false, tools: true, thinking: true }],
  ['qwen3-vl', { vision: true, audio: false, tools: true, thinking: true }],
  ['gemini-3-flash-preview', { vision: true, audio: false, tools: true, thinking: true }],
  ['ministral-3', { vision: true, audio: false, tools: true, thinking: false }],
  ['devstral-small-2', { vision: true, audio: false, tools: true, thinking: false }],
  ['mistral-large-3', { vision: true, audio: false, tools: true, thinking: false }],
  ['mistral-medium-3.5', { vision: true, audio: false, tools: true, thinking: true }],
  ['mistral-small3.2', { vision: true, audio: false, tools: true, thinking: false }],
  ['nemotron3', { vision: true, audio: false, tools: true, thinking: true }],
  ['llava', { vision: true, audio: false, tools: false, thinking: false }],
  ['medgemma', { vision: true, audio: false, tools: false, thinking: false }],
  ['medgemma1.5', { vision: true, audio: false, tools: false, thinking: false }],
  ['glm-ocr', { vision: true, audio: false, tools: false, thinking: false }],
  ['deepseek-ocr', { vision: true, audio: false, tools: false, thinking: false }],
  ['translategemma', { vision: true, audio: false, tools: false, thinking: false }],
  // gpt-oss servido por Ollama Cloud (mismo modelo que OpenAI gpt-oss).
  ['gpt-oss-120b', { vision: false, audio: false, tools: true, thinking: true }],
  ['gpt-oss-20b', { vision: false, audio: false, tools: true, thinking: true }],
]);

/**
 * Devuelve las capacidades conocidas para `id` en el catálogo
 * estático del proveedor, o `undefined` si el modelo no encaja en
 * ninguna familia conocida (el llamador no debe inferir nada).
 */
export function capacidadesPorCatalogo(
  proveedor: ProveedorLLM,
  id: string,
): CapacidadesEnriquecidas | undefined {
  if (proveedor === 'anthropic') {
    for (const r of REGLAS_ANTHROPIC) {
      if (r.aplicaA(id)) return r.capacidades;
    }
    return undefined;
  }
  if (proveedor === 'openai') {
    for (const r of REGLAS_OPENAI) {
      if (r.aplicaA(id)) return r.capacidades;
    }
    return undefined;
  }
  if (proveedor === 'google') {
    for (const r of REGLAS_GOOGLE) {
      if (r.aplicaA(id)) return r.capacidades;
    }
    return undefined;
  }
  if (proveedor === 'ollama-cloud') {
    return TABLA_OLLAMA.get(normalizarOllama(id));
  }
  // openrouter: el endpoint dinámico ya entrega capabilities completos.
  return undefined;
}

// ---------- Combinación endpoint + catálogo -----------------------------

export interface ResultadoCombinacion {
  readonly capabilities: CapacidadesModelo | undefined;
  readonly discrepancia: boolean;
}

/**
 * Combina lo que ha dicho el endpoint dinámico con lo que dice el
 * catálogo estático. Reglas:
 *
 *   - Si endpoint define una capacidad (true o false), gana endpoint.
 *   - Si endpoint deja la capacidad `undefined`, rellena catálogo.
 *   - Cuando endpoint y catálogo disienten (ambos definidos pero
 *     distintos), `discrepancia = true` para que el caller emita
 *     aviso.
 *   - Si no hay capacidad final (todas undefined), devuelve
 *     `capabilities: undefined`.
 */
export function combinarCapacidades(
  endpoint: CapacidadesModelo | undefined,
  catalogo: CapacidadesModelo | undefined,
): ResultadoCombinacion {
  if (endpoint === undefined && catalogo === undefined) {
    return { capabilities: undefined, discrepancia: false };
  }
  const out: { -readonly [K in keyof CapacidadesModelo]: CapacidadesModelo[K] } = {};
  let hayAlgo = false;
  let discrepancia = false;
  const claves: ReadonlyArray<keyof CapacidadesModelo> = ['vision', 'audio', 'tools', 'thinking'];
  for (const k of claves) {
    const ve = endpoint?.[k];
    const vc = catalogo?.[k];
    if (ve !== undefined && vc !== undefined && ve !== vc) {
      discrepancia = true;
    }
    const elegido = ve !== undefined ? ve : vc;
    if (elegido !== undefined) {
      out[k] = elegido;
      hayAlgo = true;
    }
  }
  return {
    capabilities: hayAlgo ? (out as CapacidadesModelo) : undefined,
    discrepancia,
  };
}
