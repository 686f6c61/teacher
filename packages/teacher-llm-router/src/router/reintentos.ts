/**
 * @module @uni-686f6c61/teacher-llm-router/router/reintentos
 *
 * Política de reintentos con backoff exponencial para el router LLM
 * (PRD HU-21).
 *
 * Reglas:
 * - Máximo 2 reintentos en el mismo proveedor.
 * - Backoff: 250 ms y 500 ms (factor 2).
 * - Discriminación:
 *     - Permanentes (NO reintentar): 400, 401, 403,
 *       `MISSING_API_KEY`, `LLM_TIER_INSUFICIENTE`, `BUDGET_EXCEEDED`,
 *       `CFG_*`, `OLLAMA_HOST_*`, `EMB_MODELO_NO_PERMITIDO`.
 *     - Transitorios (reintentar): 429, 500, 502, 503, 504,
 *       timeouts, `ECONNRESET`, `ETIMEDOUT`, `EAI_AGAIN`, `ENOTFOUND`,
 *       `ECONNREFUSED`, fallo genérico `LLM_PROVEEDOR_FALLO`.
 * - Si tras los reintentos sigue fallando, propaga el último error
 *   para que el router salte al siguiente del fallback.
 *
 */

import { type CodigoError, esErrorTipado } from '@uni-686f6c61/core';
import pRetry, { AbortError } from 'p-retry';

export interface OpcionesReintentos {
  /** Número de reintentos extra tras el intento inicial. Defecto 2. */
  readonly retries?: number;
  /** Tiempo mínimo de espera (ms) antes del primer reintento. Defecto 250. */
  readonly minTimeoutMs?: number;
  /** Tiempo máximo de espera (ms). Defecto 5000. */
  readonly maxTimeoutMs?: number;
  /** Factor de crecimiento. Defecto 2 (250 → 500 → 1000…). */
  readonly factor?: number;
  /** Callback opcional para emitir traza desde el router. */
  readonly onReintento?: (info: InfoReintento) => void;
}

export interface InfoReintento {
  readonly intento: number;
  readonly causaCodigo: string | undefined;
  readonly causaMensaje: string;
}

const CODIGOS_PERMANENTES: ReadonlySet<CodigoError> = new Set<CodigoError>([
  'MISSING_API_KEY',
  'LLM_TIER_INSUFICIENTE',
  'BUDGET_EXCEEDED',
  'CFG_PERFIL_FALTANTE',
  'CFG_PERFIL_DESCONOCIDO',
  'CFG_CUSTOM_SIN_MODELOS',
  'CFG_CAMPO_DESCONOCIDO',
  'CFG_MODELO_DESCONOCIDO',
  'CFG_SCHEMA_VERSION_FUTURA',
  'CFG_INVALID',
  'OLLAMA_HOST_NOT_ALLOWED',
  'OLLAMA_HOST_INVALID',
  'EMB_MODELO_NO_PERMITIDO',
  'EMB_BACKEND_DESCONOCIDO',
  'EMB_DIM_NO_SOPORTADA',
  'ID_INVALIDO',
]);

const HTTP_TRANSITORIOS: ReadonlySet<number> = new Set([429, 500, 502, 503, 504]);
const HTTP_PERMANENTES: ReadonlySet<number> = new Set([400, 401, 403, 404, 422]);

const CODIGOS_NODE_TRANSITORIOS: ReadonlySet<string> = new Set([
  'ECONNRESET',
  'ETIMEDOUT',
  'EAI_AGAIN',
  'ENOTFOUND',
  'ECONNREFUSED',
  'UND_ERR_SOCKET',
]);

export type Clasificacion = 'transitorio' | 'permanente';

export function clasificarError(error: unknown): Clasificacion {
  if (esErrorTipado(error)) {
    if (CODIGOS_PERMANENTES.has(error.codigo)) {
      return 'permanente';
    }
    const httpStatus = error.metadatos['httpStatus'];
    if (typeof httpStatus === 'number') {
      if (HTTP_PERMANENTES.has(httpStatus)) {
        return 'permanente';
      }
      if (HTTP_TRANSITORIOS.has(httpStatus)) {
        return 'transitorio';
      }
    }
    // LLM_PROVEEDOR_FALLO y LLM_TODOS_FALLARON sin httpStatus → transitorio
    // (caso por defecto del PRD: error de driver no clasificado se reintenta).
    return 'transitorio';
  }
  if (error instanceof Error) {
    const codigo = (error as NodeJS.ErrnoException).code;
    if (codigo !== undefined && CODIGOS_NODE_TRANSITORIOS.has(codigo)) {
      return 'transitorio';
    }
    if (/timeout/i.test(error.message)) {
      return 'transitorio';
    }
  }
  // Error desconocido: tratamos como transitorio por defecto. El router
  // ya tiene una cota dura (retries + fallback) que evita bucles.
  return 'transitorio';
}

/**
 * Ejecuta `fn` con la política de reintentos descrita. Devuelve el
 * resultado o lanza el último error tras agotar los reintentos.
 *
 * Si `clasificarError` devuelve `'permanente'`, lanza inmediatamente
 * sin esperar al siguiente intento (usa `AbortError` de p-retry).
 */
export async function conReintentos<T>(
  fn: () => Promise<T>,
  opciones: OpcionesReintentos = {},
): Promise<T> {
  const retries = opciones.retries ?? 2;
  const minTimeoutMs = opciones.minTimeoutMs ?? 250;
  const factor = opciones.factor ?? 2;
  const maxTimeoutMs = opciones.maxTimeoutMs ?? 5_000;

  return pRetry(
    async (attemptNumber) => {
      try {
        return await fn();
      } catch (causa: unknown) {
        if (clasificarError(causa) === 'permanente') {
          // p-retry: AbortError detiene los reintentos y propaga.
          if (causa instanceof Error) {
            throw new AbortError(causa);
          }
          throw new AbortError(new Error(String(causa)));
        }
        if (opciones.onReintento !== undefined) {
          opciones.onReintento({
            intento: attemptNumber,
            causaCodigo: esErrorTipado(causa) ? causa.codigo : undefined,
            causaMensaje: causa instanceof Error ? causa.message : String(causa),
          });
        }
        throw causa;
      }
    },
    {
      retries,
      minTimeout: minTimeoutMs,
      maxTimeout: maxTimeoutMs,
      factor,
    },
  );
}
