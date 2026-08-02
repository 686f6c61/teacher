/**
 * @module @uni-686f6c61/teacher-llm-router/drivers/openrouter
 *
 * Driver OpenRouter usando el SDK de OpenAI con `baseUrl` override.
 * Lee `OPENROUTER_API_KEY` desde env. La forma de la respuesta es
 * idéntica a la de OpenAI.
 *
 */

import type { DriverLLM } from './base.js';
import { crearDriverOpenAI, type OpcionesOpenAI } from './openai.js';

export interface OpcionesOpenRouter
  extends Pick<OpcionesOpenAI, 'cliente' | 'envVar' | 'baseUrl'> {}

export function crearDriverOpenRouter(opciones: OpcionesOpenRouter = {}): DriverLLM {
  return crearDriverOpenAI({
    ...opciones,
    proveedor: 'openrouter',
    baseUrl: opciones.baseUrl ?? 'https://openrouter.ai/api/v1',
  });
}
