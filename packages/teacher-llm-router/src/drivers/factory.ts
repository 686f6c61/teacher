/**
 * @module @uni-686f6c61/teacher-llm-router/drivers/factory
 *
 * Factory de drivers LLM. Despacha al driver real o al mock en función
 * del flag `mock` (intencional, del caller) o de las env vars
 * `TEACHER_DRIVERS_MOCK=1` o `UNI_MOCK_MODE=1` Y
 * (`NODE_ENV==='test'` O `CI==='true'`).
 *
 * Política de doble llave (SF1-01, TM1-03):
 * - `mock: true` programático: se respeta siempre (caller responsable).
 * - `UNI_MOCK_MODE=1` solo: requiere además `NODE_ENV==='test'` o
 *   `CI==='true'`. En producción (`NODE_ENV==='production'` o ausente
 *   sin CI), lanza `MOCK_MODE_FORBIDDEN_IN_PRODUCTION`.
 *
 * El `switch` agota la unión literal `ProveedorLLM`: añadir un proveedor
 * en una fase futura obliga a tocar este fichero (y a TypeScript a
 * recordárnoslo en compilación).
 *
 */

import type { ProveedorLLM } from '@uni-686f6c61/core';
import { CODIGOS_ERROR, ErrorTipado } from '@uni-686f6c61/core';
import { crearDriverAnthropic } from './anthropic.js';
import type { DriverLLM, OpcionesDriver } from './base.js';
import { crearDriverGoogle } from './google.js';
import { crearDriverMock } from './mock.js';
import { crearDriverNaN } from './nan.js';
import { crearDriverOllama } from './ollama.js';
import { crearDriverOpenAI } from './openai.js';
import { crearDriverOpenRouter } from './openrouter.js';

/**
 * Decide si el modo mock está autorizado para esta llamada.
 *
 * Reglas:
 * 1. Si el caller pasa `mock: true`, se respeta (intencionalidad explícita).
 * 2. `TEACHER_DRIVERS_MOCK=1` y `UNI_MOCK_MODE=1` requieren además
 *    `NODE_ENV==='test'` o `CI==='true'`.
 * 3. La env var legacy se acepta para compatibilidad, sometida a la
 *    misma doble llave.
 * 4. Si una env var de mock llega SIN segunda llave → error tipado.
 * 5. Si no hay env var → modo real.
 */
function decidirModoMock(opciones: OpcionesDriver): boolean {
  if (opciones.mock === true) {
    return true;
  }
  const env = process.env;
  const envMock =
    env['TEACHER_DRIVERS_MOCK'] === '1' ||
    env['UNI_MOCK_MODE'] === '1' ||
    env['UNI_686F6C61_DRIVERS_MOCK'] === '1';
  if (!envMock) {
    return false;
  }
  const nodeEnv = env['NODE_ENV'];
  const ci = env['CI'];
  const segundaLlave = nodeEnv === 'test' || ci === 'true';
  if (segundaLlave) {
    return true;
  }
  throw new ErrorTipado({
    codigo: CODIGOS_ERROR.MOCK_MODE_FORBIDDEN_IN_PRODUCTION,
    mensaje:
      'Modo mock detectado sin segunda llave (NODE_ENV=test o CI=true). ' +
      'El modo mock requiere intencionalidad explícita para evitar activarse en producción.',
    metadatos: {
      nodeEnv: nodeEnv ?? null,
      ci: ci ?? null,
    },
  });
}

export function crearDriver(opciones: OpcionesDriver): DriverLLM {
  if (decidirModoMock(opciones)) {
    return crearDriverMock(opciones.proveedor);
  }
  const proveedor: ProveedorLLM = opciones.proveedor;
  switch (proveedor) {
    case 'anthropic':
      return crearDriverAnthropic();
    case 'openai':
      return crearDriverOpenAI();
    case 'google':
      return crearDriverGoogle();
    case 'nan':
      return crearDriverNaN(opciones.baseUrl !== undefined ? { baseUrl: opciones.baseUrl } : {});
    case 'ollama-cloud':
    case 'ollama-local': {
      const opcionesOllama: {
        proveedor: ProveedorLLM;
        host?: string;
        fetch?: typeof fetch;
        think?: boolean;
      } = {
        proveedor,
      };
      if (opciones.baseUrl !== undefined) {
        opcionesOllama.host = opciones.baseUrl;
      }
      if (opciones.fetch !== undefined) {
        opcionesOllama.fetch = opciones.fetch;
      }
      const think =
        opciones.think ??
        leerThinkOllamaDesdeEnv() ??
        (proveedor === 'ollama-cloud' ? false : undefined);
      if (think !== undefined) {
        opcionesOllama.think = think;
      }
      return crearDriverOllama(opcionesOllama);
    }
    case 'openrouter':
      return crearDriverOpenRouter(
        opciones.baseUrl !== undefined ? { baseUrl: opciones.baseUrl } : {},
      );
    default: {
      // Exhaustividad: si añades un proveedor a `ProveedorLLM` y no
      // tocas esta factory, TypeScript te avisa aquí. Si pese a todo
      // un caller en JavaScript cuela un valor fuera del literal (o
      // una configuración corrupta lo introduce), el error que cruza
      // la frontera del paquete debe ser tipado (SF1-06).
      const _exhaustivo: never = proveedor;
      throw new ErrorTipado({
        codigo: CODIGOS_ERROR.LLM_PROVEEDOR_DESCONOCIDO,
        mensaje: `Proveedor LLM no soportado: ${String(_exhaustivo)}`,
        metadatos: { proveedor: String(_exhaustivo) },
      });
    }
  }
}

function leerThinkOllamaDesdeEnv(): boolean | undefined {
  const raw = process.env['OLLAMA_THINK'];
  if (raw === undefined || raw.trim().length === 0) return undefined;
  const valor = raw.trim().toLowerCase();
  if (['0', 'false', 'no', 'off'].includes(valor)) return false;
  if (['1', 'true', 'yes', 'on'].includes(valor)) return true;
  return undefined;
}
