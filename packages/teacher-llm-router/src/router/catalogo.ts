/**
 * @module @uni-686f6c61/teacher-llm-router/router/catalogo
 *
 * Catálogo de modelos con tier. Cualquier modelo accesible desde el
 * router debe estar declarado aquí o quedará marcado como tier
 * desconocido (`'cheap'` por defecto, conservador).
 *
 */

import type { ProveedorLLM, Tier } from '@uni-686f6c61/core';

export interface ModeloDeclarado {
  readonly proveedor: ProveedorLLM;
  readonly id: string;
  readonly tier: Tier;
  readonly contextoTokens: number;
}

export const CATALOGO_MODELOS: ReadonlyArray<ModeloDeclarado> = [
  { proveedor: 'anthropic', id: 'claude-opus-4-7', tier: 'frontier', contextoTokens: 1_000_000 },
  { proveedor: 'anthropic', id: 'claude-sonnet-4-6', tier: 'balanced', contextoTokens: 1_000_000 },
  { proveedor: 'anthropic', id: 'claude-haiku-4-5', tier: 'cheap', contextoTokens: 200_000 },
  { proveedor: 'openai', id: 'gpt-5.5', tier: 'frontier', contextoTokens: 922_000 },
  { proveedor: 'openai', id: 'gpt-5.3-codex', tier: 'balanced', contextoTokens: 400_000 },
  { proveedor: 'google', id: 'gemini-3.1-pro', tier: 'frontier', contextoTokens: 1_000_000 },
  { proveedor: 'nan', id: 'qwen3.6', tier: 'frontier', contextoTokens: 65_536 },
  { proveedor: 'nan', id: 'gemma4', tier: 'balanced', contextoTokens: 65_536 },
  {
    proveedor: 'ollama-cloud',
    id: 'deepseek-v4-pro:cloud',
    tier: 'frontier',
    contextoTokens: 1_000_000,
  },
  {
    proveedor: 'ollama-cloud',
    id: 'qwen3.5:122b-cloud',
    tier: 'balanced',
    contextoTokens: 200_000,
  },
  {
    proveedor: 'ollama-cloud',
    id: 'gemma4:26b-cloud',
    tier: 'cheap',
    contextoTokens: 128_000,
  },
  {
    proveedor: 'ollama-cloud',
    id: 'qwen3-vl:cloud',
    tier: 'balanced',
    contextoTokens: 128_000,
  },
  {
    proveedor: 'ollama-cloud',
    id: 'qwen3-coder-next:cloud',
    tier: 'balanced',
    contextoTokens: 256_000,
  },
] as const;

/**
 * Busca un modelo en el catálogo por su id exacto (case-sensitive).
 *
 * @param id - Id del modelo, ej. `"claude-opus-4-7"`, `"deepseek-v4-pro:cloud"`.
 * @returns La entrada del catálogo con tier y contexto, o `undefined` si no está.
 *
 * @example
 * buscarModelo('claude-opus-4-7');
 * // { proveedor: 'anthropic', id: 'claude-opus-4-7', tier: 'frontier', contextoTokens: 1_000_000 }
 * buscarModelo('modelo-inexistente'); // undefined
 */
export function buscarModelo(id: string): ModeloDeclarado | undefined {
  return CATALOGO_MODELOS.find((m) => m.id === id);
}
