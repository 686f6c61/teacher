/**
 * @module @uni-686f6c61/teacher-llm-router/drivers/vision-nan
 *
 * Adaptador vision para NaN. Reusa el shape OpenAI Chat Completions
 * con `image_url`, pero reporta proveedor `nan`, lee `NAN_API_KEY`
 * y apunta al endpoint de NaN por defecto.
 */

import type { DriverLLMVision } from './vision-base.js';
import { crearDriverVisionOpenAI, type OpcionesVisionOpenAI } from './vision-openai.js';

const ENDPOINT = 'https://api.nan.builders/v1/chat/completions';

export interface OpcionesVisionNaN
  extends Pick<
    OpcionesVisionOpenAI,
    'apiKey' | 'envVar' | 'urlBase' | 'timeoutMs' | 'fetch' | 'lookup'
  > {}

export function crearDriverVisionNaN(opciones: OpcionesVisionNaN = {}): DriverLLMVision {
  return crearDriverVisionOpenAI({
    ...opciones,
    proveedor: 'nan',
    envVar: opciones.envVar ?? 'NAN_API_KEY',
    urlBase: opciones.urlBase ?? ENDPOINT,
  });
}
