/**
 * @module @uni-686f6c61/teacher-llm-router/discovery/anthropic
 *
 * Descubridor de modelos Anthropic. Endpoint:
 *   `GET https://api.anthropic.com/v1/models`
 *   headers `x-api-key: <api-key>`, `anthropic-version: 2023-06-01`
 *
 * Respuesta canónica:
 *   { data: [{ type: "model", id, display_name, created_at }, ...], has_more: bool }
 *
 * @see https://docs.anthropic.com/en/api/models-list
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
  CapacidadesModelo,
  DescubridorModelos,
  ModeloDescubierto,
  OpcionesDescubrimiento,
  ResultadoDescubrimiento,
} from './base.js';
import { capacidadesPorCatalogo, combinarCapacidades } from './capabilities-catalog.js';

const PROVEEDOR: ProveedorLLM = 'anthropic';
const ENDPOINT = 'https://api.anthropic.com/v1/models';
const ANTHROPIC_VERSION = '2023-06-01';
const TIMEOUT_MS_DEFECTO = 10_000;

const CapabilitySupportSchema = z.object({ supported: z.boolean() }).loose();

/**
 * Shape de `capabilities` en `/v1/models` (ADR-043 + verificación
 * online docs.anthropic.com/en/api/models-list, 2026-05-12). Sólo
 * declaramos los campos que usamos; el resto van por `.loose()`.
 */
const CapabilitiesAnthropicSchema = z
  .object({
    image_input: CapabilitySupportSchema.optional(),
    pdf_input: CapabilitySupportSchema.optional(),
    thinking: z.object({ supported: z.boolean() }).loose().optional(),
    code_execution: CapabilitySupportSchema.optional(),
    structured_outputs: CapabilitySupportSchema.optional(),
  })
  .loose();

const ModeloEntradaSchema = z
  .object({
    id: z.string().min(1).max(256),
    type: z.string().optional(),
    display_name: z.string().optional(),
    capabilities: CapabilitiesAnthropicSchema.optional(),
  })
  .loose();

const RespuestaListadoSchema = z
  .object({
    data: z.array(ModeloEntradaSchema),
    has_more: z.boolean().optional(),
  })
  .loose();

/**
 * Construye `CapacidadesModelo` desde el campo `capabilities` que
 * expone `/v1/models`. Si el campo no viene (modelos antiguos o
 * compatibilidad), devuelve `undefined` y se delega al catálogo
 * estático.
 *
 * Anthropic NO expone `tool_use` explícitamente, pero la documentación
 * oficial garantiza tools en todos los modelos Claude 3+ (y los
 * actuales). Inferimos `tools: true` cuando hay `structured_outputs`
 * o `code_execution` soportados, ya que ambos implican tool use
 * funcional. Si no hay info, queda `undefined` (catálogo decide).
 */
interface CapsAnthropicRaw {
  readonly image_input?: { readonly supported: boolean } | undefined;
  readonly thinking?: { readonly supported: boolean } | undefined;
  readonly code_execution?: { readonly supported: boolean } | undefined;
  readonly structured_outputs?: { readonly supported: boolean } | undefined;
}

function capacidadesDesdeAnthropic(
  caps: CapsAnthropicRaw | undefined,
): CapacidadesModelo | undefined {
  if (caps === undefined) return undefined;
  const out: { -readonly [K in keyof CapacidadesModelo]: CapacidadesModelo[K] } = {};
  let hayAlgo = false;
  if (caps.image_input !== undefined) {
    out.vision = caps.image_input.supported;
    hayAlgo = true;
  }
  if (caps.thinking !== undefined) {
    out.thinking = caps.thinking.supported;
    hayAlgo = true;
  }
  if (caps.structured_outputs?.supported === true || caps.code_execution?.supported === true) {
    out.tools = true;
    hayAlgo = true;
  }
  // Anthropic no acepta audio como entrada en ningún modelo actual.
  if (hayAlgo) {
    out.audio = false;
  }
  return hayAlgo ? out : undefined;
}

export function crearDescubridorAnthropic(): DescubridorModelos {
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
          headers: [
            ['x-api-key', apiKey],
            ['anthropic-version', ANTHROPIC_VERSION],
          ],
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
          mensaje: `Anthropic ha rechazado la API key (status ${String(respuesta.status)}).`,
          metadatos: { proveedor: PROVEEDOR, status: respuesta.status },
        });
      }
      if (respuesta.status < 200 || respuesta.status >= 300) {
        throw new ErrorTipado({
          codigo: CODIGOS_ERROR.KB_SETUP_PROVEEDOR_DESCUBRIMIENTO_FALLIDO,
          mensaje: `Anthropic respondió ${String(respuesta.status)} a la consulta de modelos.`,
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
          mensaje: 'Anthropic devolvió una respuesta que no es JSON.',
          metadatos: { proveedor: PROVEEDOR, endpoint: ENDPOINT },
          causa,
        });
      }
      const resultado = RespuestaListadoSchema.safeParse(parseado);
      if (!resultado.success) {
        throw new ErrorTipado({
          codigo: CODIGOS_ERROR.KB_SETUP_PROVEEDOR_DESCUBRIMIENTO_FALLIDO,
          mensaje: 'La respuesta de Anthropic no cumple el shape esperado.',
          metadatos: {
            proveedor: PROVEEDOR,
            errores: resultado.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`),
          },
        });
      }
      const modelos: ReadonlyArray<ModeloDescubierto> = resultado.data.data.map((m) => {
        const capsEndpoint = capacidadesDesdeAnthropic(m.capabilities);
        const capsCatalogo = capacidadesPorCatalogo(PROVEEDOR, m.id);
        const { capabilities } = combinarCapacidades(capsEndpoint, capsCatalogo);
        const out: ModeloDescubierto = {
          id: m.id,
          modalidades: ['text'] as const,
          ...(typeof m.display_name === 'string' ? { observaciones: m.display_name } : {}),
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
