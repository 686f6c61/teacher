/**
 * @module @uni-686f6c61/teacher-llm-router/discovery/openai
 *
 * Descubridor de modelos OpenAI. Endpoint:
 *   `GET https://api.openai.com/v1/models`
 *   header `Authorization: Bearer <api-key>`
 *
 * Respuesta (extracto canónico):
 *   { object: "list", data: [{ id, object: "model", created, owned_by }, ...] }
 *
 * Devuelve cada modelo con `id` y `modalidades: ['text']`. El endpoint
 * no expone ventana de contexto ni precio: ambos quedan `undefined`. La
 * tabla de precios se mantiene en `precios/tabla.ts` (paquete madre).
 *
 * @see https://platform.openai.com/docs/api-reference/models/list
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
import { capacidadesPorCatalogo, combinarCapacidades } from './capabilities-catalog.js';

const PROVEEDOR: ProveedorLLM = 'openai';
const ENDPOINT = 'https://api.openai.com/v1/models';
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

export function crearDescubridorOpenAI(): DescubridorModelos {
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
        respuesta = await safeFetch(ENDPOINT, {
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
          mensaje: `Llamada a ${ENDPOINT} ha fallado.`,
          metadatos: { proveedor: PROVEEDOR, endpoint: ENDPOINT },
          causa,
        });
      }
      if (respuesta.status === 401 || respuesta.status === 403) {
        throw new ErrorTipado({
          codigo: CODIGOS_ERROR.KB_SETUP_API_KEY_INVALIDA,
          mensaje: `OpenAI ha rechazado la API key (status ${String(respuesta.status)}).`,
          metadatos: { proveedor: PROVEEDOR, status: respuesta.status },
        });
      }
      if (respuesta.status < 200 || respuesta.status >= 300) {
        throw new ErrorTipado({
          codigo: CODIGOS_ERROR.KB_SETUP_PROVEEDOR_DESCUBRIMIENTO_FALLIDO,
          mensaje: `OpenAI respondió ${String(respuesta.status)} a la consulta de modelos.`,
          metadatos: { proveedor: PROVEEDOR, status: respuesta.status, endpoint: ENDPOINT },
        });
      }
      const texto = new TextDecoder('utf-8').decode(respuesta.cuerpo);
      let parseado: unknown;
      try {
        parseado = JSON.parse(texto);
      } catch (causa: unknown) {
        throw new ErrorTipado({
          codigo: CODIGOS_ERROR.KB_SETUP_PROVEEDOR_DESCUBRIMIENTO_FALLIDO,
          mensaje: 'OpenAI devolvió una respuesta que no es JSON.',
          metadatos: { proveedor: PROVEEDOR, endpoint: ENDPOINT },
          causa,
        });
      }
      const resultado = RespuestaListadoSchema.safeParse(parseado);
      if (!resultado.success) {
        throw new ErrorTipado({
          codigo: CODIGOS_ERROR.KB_SETUP_PROVEEDOR_DESCUBRIMIENTO_FALLIDO,
          mensaje: 'La respuesta de OpenAI no cumple el shape esperado.',
          metadatos: {
            proveedor: PROVEEDOR,
            errores: resultado.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`),
          },
        });
      }
      const modelos: ReadonlyArray<ModeloDescubierto> = resultado.data.data.map((m) => {
        // OpenAI `/v1/models` no expone capabilities. Catálogo
        // estático verificado (ADR-043) clasifica por familia.
        const { capabilities } = combinarCapacidades(
          undefined,
          capacidadesPorCatalogo(PROVEEDOR, m.id),
        );
        const out: ModeloDescubierto = {
          id: m.id,
          modalidades: ['text'] as const,
          ...(capabilities !== undefined ? { capabilities } : {}),
        };
        return out;
      });
      return {
        modelos,
        origenEndpoint: ENDPOINT,
        durationMs: Date.now() - inicio,
      };
    },
  };
}
