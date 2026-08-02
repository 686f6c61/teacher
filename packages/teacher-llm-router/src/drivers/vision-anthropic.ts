/**
 * @module @uni-686f6c61/teacher-llm-router/drivers/vision-anthropic
 *
 * Adaptador `DriverLLMVision` para Anthropic (Claude, fase 10 A6.5).
 *
 * Endpoint verificado online el 2026-05-13 contra
 * `docs.anthropic.com/en/api/messages.md`:
 *
 *   POST https://api.anthropic.com/v1/messages
 *
 * Headers: `x-api-key: <key>`, `anthropic-version: 2023-06-01`.
 *
 * Request body:
 *   {
 *     model: 'claude-opus-4-7' | ...,
 *     max_tokens: 512,
 *     system?: '...',
 *     messages: [{
 *       role: 'user',
 *       content: [
 *         { type: 'image',
 *           source: { type: 'base64', media_type: 'image/png', data: '<b64>' } },
 *         { type: 'text', text: '...' }
 *       ]
 *     }]
 *   }
 *
 * Response 200:
 *   {
 *     id, type: 'message', role: 'assistant', model,
 *     content: [{ type: 'text', text: '...' }],
 *     stop_reason, usage: { input_tokens, output_tokens }
 *   }
 *
 * Toda la salida HTTP pasa por `safeFetch` con
 * `permitirHeadersAuth: true` (ADR-041) y `permitirPost: true`
 * (ADR-042). Cadena SSRF intacta.
 */

import {
  CODIGOS_ERROR,
  ErrorTipado,
  type LookupSeguro,
  type ProveedorLLM,
  type RespuestaSegura,
  safeFetch,
} from '@uni-686f6c61/core';
import { z } from 'zod';
import type { ChatVisionArgs, DriverLLMVision, RespuestaVision } from './vision-base.js';
import {
  aBase64,
  MAX_TOKENS_DEFECTO,
  obtenerApiKey,
  TIMEOUT_MS_DEFECTO,
  validarImagenVision,
} from './vision-shared.js';

const PROVEEDOR: ProveedorLLM = 'anthropic';
const ENDPOINT = 'https://api.anthropic.com/v1/messages';
const ANTHROPIC_VERSION = '2023-06-01';

export interface OpcionesVisionAnthropic {
  /** API key directa. Si se omite, lee `ANTHROPIC_API_KEY`. */
  readonly apiKey?: string;
  readonly envVar?: string;
  readonly urlBase?: string;
  readonly timeoutMs?: number;
  readonly fetch?: typeof globalThis.fetch;
  readonly lookup?: LookupSeguro;
}

// ---------- Shape de respuesta ----------------------------------------

const ContentBlockSchema = z
  .object({
    type: z.string(),
    text: z.string().optional(),
  })
  .loose();

const UsageSchema = z
  .object({
    input_tokens: z.number().nonnegative().optional(),
    output_tokens: z.number().nonnegative().optional(),
  })
  .loose();

const RespuestaSchema = z
  .object({
    content: z.array(ContentBlockSchema),
    usage: UsageSchema.optional(),
    model: z.string().optional(),
  })
  .loose();

// ---------- Driver ----------------------------------------------------

export function crearDriverVisionAnthropic(
  opciones: OpcionesVisionAnthropic = {},
): DriverLLMVision {
  const envVar = opciones.envVar ?? 'ANTHROPIC_API_KEY';
  const urlBase = opciones.urlBase ?? ENDPOINT;
  const timeoutMs = opciones.timeoutMs ?? TIMEOUT_MS_DEFECTO;

  return {
    proveedor: PROVEEDOR,
    async chatConImagen(args: ChatVisionArgs): Promise<RespuestaVision> {
      validarImagenVision(args.imagen, PROVEEDOR);
      const apiKey = obtenerApiKey(PROVEEDOR, envVar, opciones.apiKey);

      const cuerpo: Record<string, unknown> = {
        model: args.modelo,
        max_tokens: args.maxTokens ?? MAX_TOKENS_DEFECTO,
        messages: [
          {
            role: 'user',
            content: [
              {
                type: 'image',
                source: {
                  type: 'base64',
                  media_type: args.imagen.mime,
                  data: aBase64(args.imagen.blob),
                },
              },
              { type: 'text', text: args.texto },
            ],
          },
        ],
      };
      if (args.sistema !== undefined) cuerpo['system'] = args.sistema;
      if (args.temperatura !== undefined) cuerpo['temperature'] = args.temperatura;

      let respuesta: RespuestaSegura;
      try {
        respuesta = await safeFetch(urlBase, {
          method: 'POST',
          permitirPost: true,
          body: JSON.stringify(cuerpo),
          headers: [
            ['x-api-key', apiKey],
            ['anthropic-version', ANTHROPIC_VERSION],
            ['content-type', 'application/json'],
          ],
          permitirHeadersAuth: true,
          timeoutMs,
          ...(opciones.fetch !== undefined ? { fetch: opciones.fetch } : {}),
          ...(opciones.lookup !== undefined ? { lookup: opciones.lookup } : {}),
        });
      } catch (causa: unknown) {
        // SF1-04: no propagamos `causa` para evitar fuga de x-api-key
        // en trazas del fetch interno.
        const tipo = causa instanceof Error ? causa.constructor.name : typeof causa;
        throw new ErrorTipado({
          codigo: CODIGOS_ERROR.LLM_PROVEEDOR_FALLO,
          mensaje: `Anthropic vision no responde en ${urlBase}.`,
          metadatos: { proveedor: PROVEEDOR, modelo: args.modelo, causaTipo: tipo },
        });
      }

      if (respuesta.status < 200 || respuesta.status >= 300) {
        throw new ErrorTipado({
          codigo: CODIGOS_ERROR.LLM_PROVEEDOR_FALLO,
          mensaje: `Anthropic vision respondió ${String(respuesta.status)}.`,
          metadatos: { proveedor: PROVEEDOR, modelo: args.modelo, status: respuesta.status },
        });
      }

      const texto = new TextDecoder('utf-8').decode(respuesta.cuerpo);
      let parseado: unknown;
      try {
        parseado = JSON.parse(texto);
      } catch (causa: unknown) {
        throw new ErrorTipado({
          codigo: CODIGOS_ERROR.LLM_PROVEEDOR_FALLO,
          mensaje: 'Anthropic vision devolvió un cuerpo que no es JSON.',
          metadatos: { proveedor: PROVEEDOR, modelo: args.modelo },
          causa,
        });
      }
      const resultado = RespuestaSchema.safeParse(parseado);
      if (!resultado.success) {
        throw new ErrorTipado({
          codigo: CODIGOS_ERROR.LLM_PROVEEDOR_FALLO,
          mensaje: 'La respuesta de Anthropic vision no cumple el shape esperado.',
          metadatos: {
            proveedor: PROVEEDOR,
            modelo: args.modelo,
            errores: resultado.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`),
          },
        });
      }
      const bloqueTexto = resultado.data.content.find(
        (b): b is { type: 'text'; text: string } => b.type === 'text' && typeof b.text === 'string',
      );
      if (bloqueTexto === undefined) {
        throw new ErrorTipado({
          codigo: CODIGOS_ERROR.LLM_PROVEEDOR_FALLO,
          mensaje: 'Anthropic vision no devolvió ningún bloque content.type="text".',
          metadatos: { proveedor: PROVEEDOR, modelo: args.modelo },
        });
      }

      return {
        texto: bloqueTexto.text,
        tokensEntrada: resultado.data.usage?.input_tokens ?? 0,
        tokensSalida: resultado.data.usage?.output_tokens ?? 0,
        modeloUsado: resultado.data.model ?? args.modelo,
        proveedor: PROVEEDOR,
      };
    },
  };
}
