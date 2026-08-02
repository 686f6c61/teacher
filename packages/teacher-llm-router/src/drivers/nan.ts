/**
 * @module @uni-686f6c61/teacher-llm-router/drivers/nan
 *
 * Driver NaN usando compatibilidad OpenAI Chat Completions.
 * Lee `NAN_API_KEY` desde env y usa `https://api.nan.builders/v1`
 * como base URL por defecto. El perfil puede sobreescribir `base_url`
 * para instalaciones enterprise compatibles.
 */

import type { DriverLLM } from './base.js';
import { crearDriverOpenAI, type OpcionesOpenAI } from './openai.js';

export const NAN_BASE_URL_DEFECTO = 'https://api.nan.builders/v1' as const;

export interface OpcionesNaN extends Pick<OpcionesOpenAI, 'cliente' | 'envVar' | 'baseUrl'> {
  /** NaN/qwen3.6 activa thinking por defecto. Teacher lo desactiva para generaciones docentes largas. */
  readonly enableThinking?: boolean;
}

export function crearDriverNaN(opciones: OpcionesNaN = {}): DriverLLM {
  const enableThinking = opciones.enableThinking ?? false;
  return crearDriverOpenAI({
    ...opciones,
    proveedor: 'nan',
    envVar: opciones.envVar ?? 'NAN_API_KEY',
    baseUrl: opciones.baseUrl ?? NAN_BASE_URL_DEFECTO,
    extraBody: { chat_template_kwargs: { enable_thinking: enableThinking } },
  });
}
