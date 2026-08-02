/**
 * @module @uni-686f6c61/teacher-llm-router/drivers/vision-factory
 *
 * Factory `crearDriverVision(proveedor, opciones)`. Switch exhaustivo
 * sobre `ProveedorLLM` con `assertNever` para garantizar que cualquier
 * proveedor nuevo añadido al union obliga a actualizar este factory.
 *
 * `ollama-local` se rechaza porque el daemon local NO se cablea como
 * driver vision en fase 10: el wizard `/teacher:setup` admite
 * `ollama-cloud` como único proveedor Ollama autenticado. Si en
 * iteración futura se quisiera ofrecer vision contra un daemon local
 * confiable, sería un adaptador separado con su propia política de
 * host.
 */

import { CODIGOS_ERROR, ErrorTipado, type ProveedorLLM } from '@uni-686f6c61/core';
import { crearDriverVisionAnthropic, type OpcionesVisionAnthropic } from './vision-anthropic.js';
import type { DriverLLMVision } from './vision-base.js';
import { crearDriverVisionGoogle, type OpcionesVisionGoogle } from './vision-google.js';
import { crearDriverVisionNaN, type OpcionesVisionNaN } from './vision-nan.js';
import {
  crearDriverVisionOllamaCloud,
  type OpcionesVisionOllamaCloud,
} from './vision-ollama-cloud.js';
import { crearDriverVisionOpenAI, type OpcionesVisionOpenAI } from './vision-openai.js';
import { crearDriverVisionOpenRouter, type OpcionesVisionOpenRouter } from './vision-openrouter.js';

/**
 * Opciones genéricas aceptadas por el factory. Cada adaptador acepta
 * su propio shape, pero todos comparten `apiKey`, `fetch`, `lookup`,
 * `timeoutMs` y `urlBase`. El factory pasa lo que sea aplicable a
 * cada adaptador concreto.
 */
export type OpcionesCrearDriverVision =
  | OpcionesVisionAnthropic
  | OpcionesVisionOpenAI
  | OpcionesVisionGoogle
  | OpcionesVisionNaN
  | OpcionesVisionOllamaCloud
  | OpcionesVisionOpenRouter;

function assertNever(x: never): never {
  throw new ErrorTipado({
    codigo: CODIGOS_ERROR.LLM_PROVEEDOR_DESCONOCIDO,
    mensaje: `Proveedor "${String(x)}" no admite driver vision.`,
    metadatos: { proveedor: String(x) },
  });
}

export function crearDriverVision(
  proveedor: ProveedorLLM,
  opciones: OpcionesCrearDriverVision = {},
): DriverLLMVision {
  switch (proveedor) {
    case 'anthropic':
      return crearDriverVisionAnthropic(opciones as OpcionesVisionAnthropic);
    case 'openai':
      return crearDriverVisionOpenAI(opciones as OpcionesVisionOpenAI);
    case 'google':
      return crearDriverVisionGoogle(opciones as OpcionesVisionGoogle);
    case 'nan':
      return crearDriverVisionNaN(opciones as OpcionesVisionNaN);
    case 'ollama-cloud':
      return crearDriverVisionOllamaCloud(opciones as OpcionesVisionOllamaCloud);
    case 'openrouter':
      return crearDriverVisionOpenRouter(opciones as OpcionesVisionOpenRouter);
    case 'ollama-local':
      throw new ErrorTipado({
        codigo: CODIGOS_ERROR.LLM_PROVEEDOR_DESCONOCIDO,
        mensaje:
          'Ollama local no está cableado como driver vision en fase 10. ' +
          'Usa "ollama-cloud" (ollama.com) o cualquiera de los 4 SaaS soportados.',
        metadatos: { proveedor },
      });
    default:
      return assertNever(proveedor);
  }
}
