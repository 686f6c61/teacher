/**
 * @module @uni-686f6c61/teacher-bibliography/providers/_comun
 *
 * Helpers compartidos por los 4 providers. No exportado del barrel.
 *
 *   - `userAgent(email?)`: construye el User-Agent. Si el email no valida
 *     (TM-BIB-05 / TM-BIB-11), se cae al genérico sin mailto.
 *   - `interpretarRetryAfter(valor)`: parsea `Retry-After` y lo acota a
 *     [1, 300] segundos (condición 5).
 *   - `errorRateLimited` / `errorProveedor` / `errorNotFound`:
 *     factories de `ErrorTipado` con metadatos uniformes.
 */

import { CODIGOS_ERROR, ErrorTipado } from '@uni-686f6c61/core';
import { validarEmailPolitePool } from '../saneamiento/email.js';

export const USER_AGENT_BASE = 'UNI-686f6c61-teacher-bibliography/0.4.0';

/** Cap mínimo y máximo (segundos) del Retry-After efectivo. */
export const RETRY_AFTER_MIN_S = 1;
export const RETRY_AFTER_MAX_S = 300;

export interface OpcionesProveedor {
  readonly fetch?: typeof globalThis.fetch;
  readonly lookup?: import('@uni-686f6c61/teacher-kb').LookupSeguro;
  readonly contactEmail?: string;
  readonly maxBytes?: number;
  readonly timeoutMs?: number;
}

/**
 * Construye el User-Agent. Si el email no pasa la validación defensiva,
 * se devuelve el User-Agent genérico (sin mailto).
 */
export function userAgent(contactEmail?: string): string {
  const valido = validarEmailPolitePool(contactEmail);
  if (valido === undefined) return USER_AGENT_BASE;
  return `${USER_AGENT_BASE} (mailto:${valido})`;
}

/**
 * Parsea el valor de `Retry-After` (segundos o HTTP-date) y lo acota a
 * `[RETRY_AFTER_MIN_S, RETRY_AFTER_MAX_S]`. Devuelve `null` si no se
 * pudo parsear; el caller usa el sufijo "tras N s" en el mensaje.
 */
export function interpretarRetryAfter(valor: string | null | undefined, ahora: Date): number {
  if (valor === null || valor === undefined || valor.length === 0) return 60;
  const n = Number.parseInt(valor, 10);
  if (Number.isFinite(n)) {
    return Math.max(RETRY_AFTER_MIN_S, Math.min(RETRY_AFTER_MAX_S, n));
  }
  // HTTP-date: parseamos y restamos `ahora`.
  const fecha = Date.parse(valor);
  if (Number.isFinite(fecha)) {
    const delta = Math.round((fecha - ahora.getTime()) / 1000);
    return Math.max(RETRY_AFTER_MIN_S, Math.min(RETRY_AFTER_MAX_S, delta));
  }
  return 60;
}

export function errorRateLimited(proveedor: string, retryAfterS: number): ErrorTipado {
  return new ErrorTipado({
    codigo: CODIGOS_ERROR.KB_BIB_RATE_LIMITED,
    mensaje: `Proveedor ${proveedor} respondió 429. Reintentar tras ${retryAfterS} s.`,
    metadatos: { proveedor, retryAfterS },
  });
}

export function errorProveedor(proveedor: string, motivo: string, causa?: unknown): ErrorTipado {
  const opciones: ConstructorParameters<typeof ErrorTipado>[0] = {
    codigo: CODIGOS_ERROR.KB_BIB_PROVIDER_UNAVAILABLE,
    mensaje: `Proveedor ${proveedor} no disponible: ${motivo}`,
    metadatos: { proveedor, motivo },
  };
  if (causa !== undefined) {
    return new ErrorTipado({ ...opciones, causa });
  }
  return new ErrorTipado(opciones);
}
