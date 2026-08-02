/**
 * @module @uni-686f6c61/teacher-llm-router/discovery/openrouter
 *
 * Descubridor de modelos OpenRouter. Endpoint:
 *   `GET https://openrouter.ai/api/v1/models`
 *   header `Authorization: Bearer <api-key>`
 *
 * Respuesta canónica (extracto):
 *   {
 *     data: [
 *       {
 *         id: "provider/model",
 *         name: "Display",
 *         context_length: 131072,
 *         pricing: { prompt: "0.0000059", completion: "0.0000079" }
 *       },
 *       ...
 *     ]
 *   }
 *
 * @see https://openrouter.ai/docs/api-reference/list-available-models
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
  PrecioModelo,
  ResultadoDescubrimiento,
} from './base.js';
import { capacidadesPorCatalogo, combinarCapacidades } from './capabilities-catalog.js';

const PROVEEDOR: ProveedorLLM = 'openrouter';
const ENDPOINT = 'https://openrouter.ai/api/v1/models';
const TIMEOUT_MS_DEFECTO = 10_000;

const PricingSchema = z
  .object({
    prompt: z.union([z.string(), z.number()]).optional(),
    completion: z.union([z.string(), z.number()]).optional(),
  })
  .loose();

const ArchitectureSchema = z
  .object({
    input_modalities: z.array(z.string()).optional(),
    output_modalities: z.array(z.string()).optional(),
  })
  .loose();

const ModeloEntradaSchema = z
  .object({
    id: z.string().min(1).max(256),
    name: z.string().optional(),
    context_length: z.number().int().positive().optional(),
    pricing: PricingSchema.optional(),
    architecture: ArchitectureSchema.optional(),
    supported_parameters: z.array(z.string()).optional(),
  })
  .loose();

const RespuestaListadoSchema = z
  .object({
    data: z.array(ModeloEntradaSchema),
  })
  .loose();

function numeroDesde(valor: string | number | undefined): number | undefined {
  if (valor === undefined) return undefined;
  if (typeof valor === 'number') return Number.isFinite(valor) ? valor : undefined;
  const n = Number.parseFloat(valor);
  return Number.isFinite(n) ? n : undefined;
}

/**
 * Construye `CapacidadesModelo` desde el shape de OpenRouter. Si el
 * modelo no incluye `architecture` ni `supported_parameters`, devuelve
 * `undefined` (el catálogo estático podrá completar después).
 */
interface ModeloRawOpenRouter {
  readonly architecture?:
    | { readonly input_modalities?: ReadonlyArray<string> | undefined }
    | undefined;
  readonly supported_parameters?: ReadonlyArray<string> | undefined;
}

function capacidadesDesdeOpenRouter(modelo: ModeloRawOpenRouter): CapacidadesModelo | undefined {
  const mods = modelo.architecture?.input_modalities;
  const params = modelo.supported_parameters;
  if (mods === undefined && params === undefined) return undefined;
  const out: { -readonly [K in keyof CapacidadesModelo]: CapacidadesModelo[K] } = {};
  if (mods !== undefined) {
    out.vision = mods.includes('image');
    out.audio = mods.includes('audio');
  }
  if (params !== undefined) {
    out.tools = params.includes('tools');
    out.thinking = params.includes('reasoning') || params.includes('include_reasoning');
  }
  return out;
}

export function crearDescubridorOpenRouter(): DescubridorModelos {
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
          mensaje: `OpenRouter ha rechazado la API key (status ${String(respuesta.status)}).`,
          metadatos: { proveedor: PROVEEDOR, status: respuesta.status },
        });
      }
      if (respuesta.status < 200 || respuesta.status >= 300) {
        throw new ErrorTipado({
          codigo: CODIGOS_ERROR.KB_SETUP_PROVEEDOR_DESCUBRIMIENTO_FALLIDO,
          mensaje: `OpenRouter respondió ${String(respuesta.status)} a la consulta de modelos.`,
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
          mensaje: 'OpenRouter devolvió una respuesta que no es JSON.',
          metadatos: { proveedor: PROVEEDOR, endpoint: ENDPOINT },
          causa,
        });
      }
      const resultado = RespuestaListadoSchema.safeParse(parseado);
      if (!resultado.success) {
        throw new ErrorTipado({
          codigo: CODIGOS_ERROR.KB_SETUP_PROVEEDOR_DESCUBRIMIENTO_FALLIDO,
          mensaje: 'La respuesta de OpenRouter no cumple el shape esperado.',
          metadatos: {
            proveedor: PROVEEDOR,
            errores: resultado.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`),
          },
        });
      }
      const modelos: ReadonlyArray<ModeloDescubierto> = resultado.data.data.map((m) => {
        const out: { -readonly [K in keyof ModeloDescubierto]: ModeloDescubierto[K] } = {
          id: m.id,
          modalidades: ['text'],
        };
        if (m.context_length !== undefined) {
          out.contextWindow = m.context_length;
        }
        if (m.pricing !== undefined) {
          const precio: PrecioModelo = {};
          const entrada = numeroDesde(m.pricing.prompt);
          const salida = numeroDesde(m.pricing.completion);
          if (entrada !== undefined) Object.assign(precio, { entrada });
          if (salida !== undefined) Object.assign(precio, { salida });
          if (Object.keys(precio).length > 0) {
            out.precio = precio;
          }
        }
        if (typeof m.name === 'string') {
          out.observaciones = m.name;
        }
        const capsEndpoint = capacidadesDesdeOpenRouter(m);
        const capsCatalogo = capacidadesPorCatalogo(PROVEEDOR, m.id);
        const { capabilities } = combinarCapacidades(capsEndpoint, capsCatalogo);
        if (capabilities !== undefined) {
          out.capabilities = capabilities;
        }
        return out as ModeloDescubierto;
      });
      return {
        modelos,
        origenEndpoint: ENDPOINT,
        durationMs: Date.now() - inicio,
      };
    },
  };
}
