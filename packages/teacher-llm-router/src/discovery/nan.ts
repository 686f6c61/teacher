/**
 * @module @uni-686f6c61/teacher-llm-router/discovery/nan
 *
 * Descubridor de modelos NaN. NaN es compatible con la API de OpenAI:
 *
 *   GET https://api.nan.builders/v1/models
 *   Authorization: Bearer <api-key>
 *
 * Aunque el endpoint publica modelos de chat, embeddings y audio, el
 * wizard de teacher solo lista modelos multimodales verificados:
 * `qwen3.6` y `gemma4`.
 */

import {
  CODIGOS_ERROR,
  ErrorTipado,
  type ProveedorLLM,
  type RespuestaSegura,
  safeFetch,
} from '@uni-686f6c61/core';
import { z } from 'zod';
import type {
  DescubridorModelos,
  ModeloDescubierto,
  OpcionesDescubrimiento,
  ResultadoDescubrimiento,
} from './base.js';

export const NAN_MODELOS_MULTIMODALES = ['qwen3.6', 'gemma4'] as const;
export const NAN_ENDPOINT_MODELOS = 'https://api.nan.builders/v1/models' as const;

const PROVEEDOR: ProveedorLLM = 'nan';
const TIMEOUT_MS_DEFECTO = 10_000;

const ModeloEntradaSchema = z
  .object({
    id: z.string().min(1).max(256),
    object: z.string().optional(),
  })
  .loose();

const RespuestaListadoSchema = z
  .object({
    object: z.string().optional(),
    data: z.array(ModeloEntradaSchema),
  })
  .loose();

function normalizarModeloNaN(id: string): ModeloDescubierto | undefined {
  if (id === 'qwen3.6') {
    return {
      id,
      modalidades: ['text', 'vision', 'tool'],
      contextWindow: 65_536,
      capabilities: { vision: true, tools: true, thinking: true },
      observaciones: 'NaN multimodal; reasoning activo por defecto; tool calling disponible.',
    };
  }
  if (id === 'gemma4') {
    return {
      id,
      modalidades: ['text', 'vision'],
      contextWindow: 65_536,
      capabilities: { vision: true, tools: false, thinking: true },
      observaciones: 'NaN multimodal; reasoning opt-in.',
    };
  }
  return undefined;
}

export function crearDescubridorNaN(): DescubridorModelos {
  return {
    proveedor: PROVEEDOR,
    async listar(
      apiKey: string,
      opciones: OpcionesDescubrimiento = {},
    ): Promise<ResultadoDescubrimiento> {
      const inicio = Date.now();
      const timeoutMs = opciones.timeoutMs ?? TIMEOUT_MS_DEFECTO;
      let respuesta: RespuestaSegura;
      try {
        respuesta = await safeFetch(NAN_ENDPOINT_MODELOS, {
          method: 'GET',
          headers: [['authorization', `Bearer ${apiKey}`]],
          permitirHeadersAuth: true,
          timeoutMs,
          ...(opciones.fetch !== undefined ? { fetch: opciones.fetch } : {}),
          ...(opciones.lookup !== undefined ? { lookup: opciones.lookup } : {}),
        });
      } catch (causa: unknown) {
        throw new ErrorTipado({
          codigo: CODIGOS_ERROR.KB_SETUP_PROVEEDOR_DESCUBRIMIENTO_FALLIDO,
          mensaje: `Llamada a ${NAN_ENDPOINT_MODELOS} ha fallado.`,
          metadatos: { proveedor: PROVEEDOR, endpoint: NAN_ENDPOINT_MODELOS },
          causa,
        });
      }
      if (respuesta.status === 401 || respuesta.status === 403) {
        throw new ErrorTipado({
          codigo: CODIGOS_ERROR.KB_SETUP_API_KEY_INVALIDA,
          mensaje: `NaN ha rechazado la API key (status ${String(respuesta.status)}).`,
          metadatos: { proveedor: PROVEEDOR, status: respuesta.status },
        });
      }
      if (respuesta.status < 200 || respuesta.status >= 300) {
        throw new ErrorTipado({
          codigo: CODIGOS_ERROR.KB_SETUP_PROVEEDOR_DESCUBRIMIENTO_FALLIDO,
          mensaje: `NaN respondió ${String(respuesta.status)} a la consulta de modelos.`,
          metadatos: {
            proveedor: PROVEEDOR,
            status: respuesta.status,
            endpoint: NAN_ENDPOINT_MODELOS,
          },
        });
      }
      const texto = new TextDecoder('utf-8').decode(respuesta.cuerpo);
      let parseado: unknown;
      try {
        parseado = JSON.parse(texto);
      } catch (causa: unknown) {
        throw new ErrorTipado({
          codigo: CODIGOS_ERROR.KB_SETUP_PROVEEDOR_DESCUBRIMIENTO_FALLIDO,
          mensaje: 'NaN devolvió una respuesta que no es JSON.',
          metadatos: { proveedor: PROVEEDOR, endpoint: NAN_ENDPOINT_MODELOS },
          causa,
        });
      }
      const resultado = RespuestaListadoSchema.safeParse(parseado);
      if (!resultado.success) {
        throw new ErrorTipado({
          codigo: CODIGOS_ERROR.KB_SETUP_PROVEEDOR_DESCUBRIMIENTO_FALLIDO,
          mensaje: 'La respuesta de NaN no cumple el shape esperado.',
          metadatos: {
            proveedor: PROVEEDOR,
            errores: resultado.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`),
          },
        });
      }
      const modelos = resultado.data.data
        .map((m) => normalizarModeloNaN(m.id))
        .filter((m): m is ModeloDescubierto => m !== undefined);
      return {
        modelos,
        origenEndpoint: NAN_ENDPOINT_MODELOS,
        durationMs: Date.now() - inicio,
      };
    },
  };
}
