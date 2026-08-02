/**
 * @module @uni-686f6c61/teacher-llm-router/discovery/factory
 *
 * Factory de descubridores de modelos. Despacha por proveedor a la
 * implementación correspondiente. Cierra el `switch` con un
 * `assertNever` defensivo: añadir un nuevo proveedor descubrible obliga
 * a tocar este fichero (TypeScript lo recordará en compilación).
 *
 */

import { CODIGOS_ERROR, ErrorTipado } from '@uni-686f6c61/core';
import { crearDescubridorAnthropic } from './anthropic.js';
import type { DescubridorModelos, ProveedorDescubribleLlm } from './base.js';
import { crearDescubridorGoogle } from './google.js';
import { crearDescubridorNaN } from './nan.js';
import { crearDescubridorOllamaCloud } from './ollama-cloud.js';
import { crearDescubridorOpenAI } from './openai.js';
import { crearDescubridorOpenRouter } from './openrouter.js';

const PROVEEDORES_DESCUBRIBLES: ReadonlySet<ProveedorDescubribleLlm> = new Set([
  'ollama-cloud',
  'anthropic',
  'openai',
  'google',
  'nan',
  'openrouter',
]);

function esProveedorDescubrible(valor: string): valor is ProveedorDescubribleLlm {
  return (PROVEEDORES_DESCUBRIBLES as ReadonlySet<string>).has(valor);
}

function assertNever(_x: never, etiqueta: string): never {
  throw new ErrorTipado({
    codigo: CODIGOS_ERROR.LLM_PROVEEDOR_DESCONOCIDO,
    mensaje: `Proveedor no soportado por el descubridor: ${etiqueta}.`,
    metadatos: { etiqueta },
  });
}

/**
 * Construye un `DescubridorModelos` para el proveedor indicado. Lanza
 * `ErrorTipado(LLM_PROVEEDOR_DESCONOCIDO)` si el proveedor no figura en
 * la lista cerrada.
 */
export function crearDescubridor(proveedor: ProveedorDescubribleLlm): DescubridorModelos {
  if (!esProveedorDescubrible(proveedor)) {
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.LLM_PROVEEDOR_DESCONOCIDO,
      mensaje: `Proveedor no soportado por el descubridor: ${String(proveedor)}.`,
      metadatos: { proveedor: String(proveedor) },
    });
  }
  switch (proveedor) {
    case 'anthropic':
      return crearDescubridorAnthropic();
    case 'openai':
      return crearDescubridorOpenAI();
    case 'google':
      return crearDescubridorGoogle();
    case 'nan':
      return crearDescubridorNaN();
    case 'ollama-cloud':
      return crearDescubridorOllamaCloud();
    case 'openrouter':
      return crearDescubridorOpenRouter();
    default:
      return assertNever(proveedor, String(proveedor));
  }
}
