/**
 * @module @uni-686f6c61/teacher-llm-router/precios/tabla
 *
 * Tabla de precios LLM anclada al design 5.1.
 *
 * Reglas duras (ADR-009 v1.1):
 * - Una sola fuente del precio en código.
 * - `FECHA_VERIFICACION_PRECIOS` y `FUENTE_PRECIOS` son constantes
 *   exportadas; cualquier modificación de cifras obliga a actualizar
 *   estas constantes en el mismo commit.
 * - Modelo no listado → `calcularCoste` devuelve coste `null` y
 *   factura `'desconocido'`.
 * - Modelos de suscripción → coste `0` con factura `'suscripcion'`.
 *
 * Fuente funcional: design interno, sección 5.1.
 */

// FUENTE: design doc sección 5.1 verificada 2026-05-11

import type { ProveedorLLM, Tier } from '@uni-686f6c61/core';

export const FECHA_VERIFICACION_PRECIOS = '2026-05-11' as const;
export const FUENTE_PRECIOS = 'design interno sección 5.1' as const;

export type ModeloDeFacturacion = 'token' | 'suscripcion' | 'variable' | 'desconocido';

export interface PrecioModelo {
  readonly proveedor: ProveedorLLM;
  readonly modelo: string;
  readonly precioEntradaUsdPorMillon: number | null;
  readonly precioSalidaUsdPorMillon: number | null;
  readonly modeloDeFacturacion: Exclude<ModeloDeFacturacion, 'desconocido'>;
  readonly tier: Tier;
  readonly contextoTokens: number;
}

export const PRECIOS: ReadonlyArray<PrecioModelo> = [
  // FUENTE: design doc sección 5.1 verificada 2026-05-11
  {
    proveedor: 'anthropic',
    modelo: 'claude-opus-4-7',
    precioEntradaUsdPorMillon: 5,
    precioSalidaUsdPorMillon: 25,
    modeloDeFacturacion: 'token',
    tier: 'frontier',
    contextoTokens: 1_000_000,
  },
  {
    proveedor: 'anthropic',
    modelo: 'claude-sonnet-4-6',
    precioEntradaUsdPorMillon: 3,
    precioSalidaUsdPorMillon: 15,
    modeloDeFacturacion: 'token',
    tier: 'balanced',
    contextoTokens: 1_000_000,
  },
  {
    proveedor: 'anthropic',
    modelo: 'claude-haiku-4-5',
    precioEntradaUsdPorMillon: 1,
    precioSalidaUsdPorMillon: 5,
    modeloDeFacturacion: 'token',
    tier: 'cheap',
    contextoTokens: 200_000,
  },
  {
    proveedor: 'openai',
    modelo: 'gpt-5.5',
    precioEntradaUsdPorMillon: 11.25,
    precioSalidaUsdPorMillon: 11.25,
    modeloDeFacturacion: 'token',
    tier: 'frontier',
    contextoTokens: 922_000,
  },
  {
    proveedor: 'openai',
    modelo: 'gpt-5.3-codex',
    precioEntradaUsdPorMillon: 4.81,
    precioSalidaUsdPorMillon: 4.81,
    modeloDeFacturacion: 'token',
    tier: 'balanced',
    contextoTokens: 400_000,
  },
  {
    proveedor: 'google',
    modelo: 'gemini-3.1-pro',
    precioEntradaUsdPorMillon: 4.5,
    precioSalidaUsdPorMillon: 4.5,
    modeloDeFacturacion: 'token',
    tier: 'frontier',
    contextoTokens: 1_000_000,
  },
  // Ollama Cloud — modelos de suscripción
  {
    proveedor: 'ollama-cloud',
    modelo: 'deepseek-v4-pro:cloud',
    precioEntradaUsdPorMillon: null,
    precioSalidaUsdPorMillon: null,
    modeloDeFacturacion: 'suscripcion',
    tier: 'frontier',
    contextoTokens: 1_000_000,
  },
  {
    proveedor: 'ollama-cloud',
    modelo: 'qwen3.5:122b-cloud',
    precioEntradaUsdPorMillon: null,
    precioSalidaUsdPorMillon: null,
    modeloDeFacturacion: 'suscripcion',
    tier: 'balanced',
    contextoTokens: 200_000,
  },
  {
    proveedor: 'ollama-cloud',
    modelo: 'gemma4:26b-cloud',
    precioEntradaUsdPorMillon: null,
    precioSalidaUsdPorMillon: null,
    modeloDeFacturacion: 'suscripcion',
    tier: 'cheap',
    contextoTokens: 128_000,
  },
  {
    proveedor: 'ollama-cloud',
    modelo: 'qwen3-vl:cloud',
    precioEntradaUsdPorMillon: null,
    precioSalidaUsdPorMillon: null,
    modeloDeFacturacion: 'suscripcion',
    tier: 'balanced',
    contextoTokens: 128_000,
  },
  {
    proveedor: 'ollama-cloud',
    modelo: 'qwen3-coder-next:cloud',
    precioEntradaUsdPorMillon: null,
    precioSalidaUsdPorMillon: null,
    modeloDeFacturacion: 'suscripcion',
    tier: 'balanced',
    contextoTokens: 256_000,
  },
] as const;

export interface ResultadoCoste {
  readonly costeUsd: number | null;
  readonly modeloDeFacturacion: ModeloDeFacturacion;
}

/**
 * Busca la entrada de precio de un modelo por su id exacto (case-sensitive).
 *
 * @param modelo - Id del modelo tal y como aparece en `PRECIOS`, ej. `"claude-sonnet-4-6"`.
 * @returns La entrada de precio, o `undefined` si el modelo no está en la tabla.
 *
 * @example
 * const p = buscarPrecio('claude-haiku-4-5');
 * // { proveedor: 'anthropic', tier: 'cheap', precioEntradaUsdPorMillon: 1, ... }
 */
export function buscarPrecio(modelo: string): PrecioModelo | undefined {
  return PRECIOS.find((p) => p.modelo === modelo);
}

/**
 * Calcula el coste USD real para una invocación con `tokensIn`/`tokensOut`.
 *
 * - Modelo por token → coste calculado con tolerancia 0 (igualdad a 6 decimales).
 * - Modelo de suscripción → coste `0` con factura `'suscripcion'`.
 * - Modelo desconocido → coste `null` con factura `'desconocido'`.
 */
export function calcularCoste(modelo: string, tokensIn: number, tokensOut: number): ResultadoCoste {
  const precio = buscarPrecio(modelo);
  if (precio === undefined) {
    return { costeUsd: null, modeloDeFacturacion: 'desconocido' };
  }
  if (precio.modeloDeFacturacion === 'suscripcion') {
    return { costeUsd: 0, modeloDeFacturacion: 'suscripcion' };
  }
  const pIn = precio.precioEntradaUsdPorMillon ?? 0;
  const pOut = precio.precioSalidaUsdPorMillon ?? 0;
  const coste = (tokensIn * pIn) / 1_000_000 + (tokensOut * pOut) / 1_000_000;
  return { costeUsd: redondear6(coste), modeloDeFacturacion: precio.modeloDeFacturacion };
}

/**
 * Estimación conservadora del coste antes de la llamada
 * (`tokens_in_reales * precio_in + maxTokensSalida * precio_out`).
 * Suscripción → 0. Modelo desconocido → null.
 */
export function estimarCosteMax(
  modelo: string,
  tokensIn: number,
  maxTokensSalida: number,
): ResultadoCoste {
  const precio = buscarPrecio(modelo);
  if (precio === undefined) {
    return { costeUsd: null, modeloDeFacturacion: 'desconocido' };
  }
  if (precio.modeloDeFacturacion === 'suscripcion') {
    return { costeUsd: 0, modeloDeFacturacion: 'suscripcion' };
  }
  const pIn = precio.precioEntradaUsdPorMillon ?? 0;
  const pOut = precio.precioSalidaUsdPorMillon ?? 0;
  const coste = (tokensIn * pIn) / 1_000_000 + (maxTokensSalida * pOut) / 1_000_000;
  return { costeUsd: redondear6(coste), modeloDeFacturacion: precio.modeloDeFacturacion };
}

function redondear6(n: number): number {
  return Math.round(n * 1_000_000) / 1_000_000;
}
