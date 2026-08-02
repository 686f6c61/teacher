/**
 * @module @uni-686f6c61/teacher-llm-router/discovery/google
 *
 * Descubridor de modelos Google Gemini. Endpoint:
 *   `GET https://generativelanguage.googleapis.com/v1beta/models?key=<api-key>`
 *
 * Particularidad: la API key viaja en query string, no en header. Por
 * tanto la llamada NO necesita `permitirHeadersAuth: true` en safeFetch.
 *
 * Respuesta canónica (extracto):
 *   {
 *     models: [
 *       {
 *         name: "models/gemini-1.5-pro",
 *         displayName: "Gemini 1.5 Pro",
 *         inputTokenLimit: 2097152,
 *         supportedGenerationMethods: ["generateContent", "countTokens"]
 *       },
 *       ...
 *     ]
 *   }
 *
 * @see https://ai.google.dev/api/models#method:-models.list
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
  ModalidadModelo,
  ModeloDescubierto,
  OpcionesDescubrimiento,
  ResultadoDescubrimiento,
} from './base.js';
import { capacidadesPorCatalogo, combinarCapacidades } from './capabilities-catalog.js';

const PROVEEDOR: ProveedorLLM = 'google';
const ENDPOINT_BASE = 'https://generativelanguage.googleapis.com/v1beta/models';
const TIMEOUT_MS_DEFECTO = 10_000;

const ModeloEntradaSchema = z
  .object({
    name: z.string().min(1).max(256),
    displayName: z.string().optional(),
    inputTokenLimit: z.number().int().positive().optional(),
    supportedGenerationMethods: z.array(z.string()).optional(),
    // ai.google.dev/api/models expone `thinking: boolean` desde 2025
    // (verificado el 2026-05-12). Resto de capacidades por catálogo.
    thinking: z.boolean().optional(),
  })
  .loose();

const RespuestaListadoSchema = z
  .object({
    models: z.array(ModeloEntradaSchema),
  })
  .loose();

function inferirModalidades(
  id: string,
  metodos: ReadonlyArray<string> | undefined,
): ModalidadModelo[] {
  const out: ModalidadModelo[] = [];
  if (/embedding/i.test(id)) out.push('embedding');
  if (metodos !== undefined) {
    if (metodos.some((m) => /generateContent/i.test(m))) out.push('text');
  } else {
    out.push('text');
  }
  // Heurística cuando no hay metadatos: la mayoría de Gemini multimodal soporta visión.
  if (/-pro$|-pro-vision|-flash$/i.test(id)) out.push('vision');
  if (out.length === 0) out.push('text');
  // Dedup conservando orden.
  return Array.from(new Set(out));
}

export function crearDescubridorGoogle(): DescubridorModelos {
  return {
    proveedor: PROVEEDOR,
    async listar(
      apiKey: string,
      opciones: OpcionesDescubrimiento = {},
    ): Promise<ResultadoDescubrimiento> {
      const inicio = Date.now();
      const timeoutMs = opciones.timeoutMs ?? TIMEOUT_MS_DEFECTO;
      const url = `${ENDPOINT_BASE}?key=${encodeURIComponent(apiKey)}`;
      let respuesta: RespuestaSegura;
      try {
        respuesta = await safeFetch(url, {
          method: 'GET',
          timeoutMs,
          ...(opciones.fetch !== undefined ? { fetch: opciones.fetch } : {}),
          ...(opciones.lookup !== undefined ? { lookup: opciones.lookup } : {}),
        });
      } catch (causa: unknown) {
        throw new ErrorTipado({
          codigo: CODIGOS_ERROR.KB_SETUP_PROVEEDOR_DESCUBRIMIENTO_FALLIDO,
          mensaje: `Llamada a ${ENDPOINT_BASE} ha fallado.`,
          metadatos: { proveedor: PROVEEDOR, endpoint: ENDPOINT_BASE },
          causa,
        });
      }
      const texto = new TextDecoder('utf-8').decode(respuesta.cuerpo);
      // Gemini reporta clave inválida con 400 + body "API_KEY_INVALID".
      // Tratamos eso como KB_SETUP_API_KEY_INVALIDA con sugerencia
      // específica para profesores que vienen de Google AI Studio con
      // `GEMINI_API_KEY` (cierre TD-UX-GEMINI-WARN-01).
      if (respuesta.status === 400 && /API_KEY_INVALID/i.test(texto)) {
        throw new ErrorTipado({
          codigo: CODIGOS_ERROR.KB_SETUP_API_KEY_INVALIDA,
          mensaje:
            'Google Gemini ha rechazado la API key (400 API_KEY_INVALID). ' +
            'Si tu clave viene de Google AI Studio y estaba en la variable ' +
            'GEMINI_API_KEY, renómbrala a GOOGLE_API_KEY: este sistema usa ' +
            'ese nombre canónico. Verifica también que la clave esté ' +
            'activa en https://aistudio.google.com/apikey.',
          metadatos: {
            proveedor: PROVEEDOR,
            status: respuesta.status,
            sugerenciaRenombrarEnvVar: true,
          },
        });
      }
      if (respuesta.status === 401 || respuesta.status === 403) {
        throw new ErrorTipado({
          codigo: CODIGOS_ERROR.KB_SETUP_API_KEY_INVALIDA,
          mensaje: `Google Gemini ha rechazado la API key (status ${String(respuesta.status)}).`,
          metadatos: { proveedor: PROVEEDOR, status: respuesta.status },
        });
      }
      if (respuesta.status < 200 || respuesta.status >= 300) {
        throw new ErrorTipado({
          codigo: CODIGOS_ERROR.KB_SETUP_PROVEEDOR_DESCUBRIMIENTO_FALLIDO,
          mensaje: `Google Gemini respondió ${String(respuesta.status)} a la consulta de modelos.`,
          metadatos: { proveedor: PROVEEDOR, status: respuesta.status, endpoint: ENDPOINT_BASE },
        });
      }
      let parseado: unknown;
      try {
        parseado = JSON.parse(texto);
      } catch (causa: unknown) {
        throw new ErrorTipado({
          codigo: CODIGOS_ERROR.KB_SETUP_PROVEEDOR_DESCUBRIMIENTO_FALLIDO,
          mensaje: 'Google Gemini devolvió una respuesta que no es JSON.',
          metadatos: { proveedor: PROVEEDOR, endpoint: ENDPOINT_BASE },
          causa,
        });
      }
      const resultado = RespuestaListadoSchema.safeParse(parseado);
      if (!resultado.success) {
        throw new ErrorTipado({
          codigo: CODIGOS_ERROR.KB_SETUP_PROVEEDOR_DESCUBRIMIENTO_FALLIDO,
          mensaje: 'La respuesta de Google Gemini no cumple el shape esperado.',
          metadatos: {
            proveedor: PROVEEDOR,
            errores: resultado.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`),
          },
        });
      }
      const modelos: ReadonlyArray<ModeloDescubierto> = resultado.data.models.map((m) => {
        const id = m.name.startsWith('models/') ? m.name.slice('models/'.length) : m.name;
        const out: { -readonly [K in keyof ModeloDescubierto]: ModeloDescubierto[K] } = {
          id,
          modalidades: inferirModalidades(id, m.supportedGenerationMethods),
        };
        if (m.inputTokenLimit !== undefined) {
          out.contextWindow = m.inputTokenLimit;
        }
        if (typeof m.displayName === 'string') {
          out.observaciones = m.displayName;
        }
        const capsEndpoint: CapacidadesModelo | undefined =
          typeof m.thinking === 'boolean' ? { thinking: m.thinking } : undefined;
        const { capabilities } = combinarCapacidades(
          capsEndpoint,
          capacidadesPorCatalogo(PROVEEDOR, id),
        );
        if (capabilities !== undefined) {
          out.capabilities = capabilities;
        }
        return out as ModeloDescubierto;
      });
      return {
        modelos,
        origenEndpoint: ENDPOINT_BASE,
        durationMs: Date.now() - inicio,
      };
    },
  };
}
