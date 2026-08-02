/**
 * @module @uni-686f6c61/teacher-llm-router/drivers/vision-openai
 *
 * Adaptador `DriverLLMVision` para OpenAI (fase 10 A6.5).
 *
 * Endpoint verificado (shape Chat Completions con `image_url`, vigente
 * 2026-05-13, confirmado vía openrouter.ai/api/v1/models que mantiene
 * compatibilidad OpenAI):
 *
 *   POST https://api.openai.com/v1/chat/completions
 *
 * Headers: `Authorization: Bearer <key>`.
 *
 * Request body:
 *   {
 *     model: 'gpt-5' | 'gpt-4o' | ...,
 *     messages: [{
 *       role: 'user',
 *       content: [
 *         { type: 'image_url', image_url: { url: 'data:image/png;base64,<b64>' } },
 *         { type: 'text', text: '...' }
 *       ]
 *     }],
 *     max_tokens?: 512
 *   }
 *
 * Response 200:
 *   {
 *     choices: [{ message: { role, content: '...' }, finish_reason }],
 *     usage: { prompt_tokens, completion_tokens, total_tokens }
 *   }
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
  aDataUrl,
  MAX_TOKENS_DEFECTO,
  obtenerApiKey,
  TIMEOUT_MS_DEFECTO,
  validarImagenVision,
} from './vision-shared.js';

const PROVEEDOR: ProveedorLLM = 'openai';
const ENDPOINT = 'https://api.openai.com/v1/chat/completions';

export interface OpcionesVisionOpenAI {
  readonly apiKey?: string;
  readonly envVar?: string;
  readonly urlBase?: string;
  readonly proveedor?: ProveedorLLM;
  readonly timeoutMs?: number;
  readonly fetch?: typeof globalThis.fetch;
  readonly lookup?: LookupSeguro;
}

const MensajeSchema = z
  .object({
    role: z.string().optional(),
    content: z.string().nullable().optional(),
  })
  .loose();

const ChoiceSchema = z
  .object({
    message: MensajeSchema,
    finish_reason: z.string().optional(),
  })
  .loose();

const UsageSchema = z
  .object({
    prompt_tokens: z.number().nonnegative().optional(),
    completion_tokens: z.number().nonnegative().optional(),
  })
  .loose();

const RespuestaSchema = z
  .object({
    choices: z.array(ChoiceSchema).min(1),
    usage: UsageSchema.optional(),
    model: z.string().optional(),
  })
  .loose();

export function crearDriverVisionOpenAI(opciones: OpcionesVisionOpenAI = {}): DriverLLMVision {
  const proveedor = opciones.proveedor ?? PROVEEDOR;
  const envVar = opciones.envVar ?? 'OPENAI_API_KEY';
  const urlBase = opciones.urlBase ?? ENDPOINT;
  const timeoutMs = opciones.timeoutMs ?? TIMEOUT_MS_DEFECTO;

  return {
    proveedor,
    async chatConImagen(args: ChatVisionArgs): Promise<RespuestaVision> {
      validarImagenVision(args.imagen, proveedor);
      const apiKey = obtenerApiKey(proveedor, envVar, opciones.apiKey);

      const dataUrl = aDataUrl(args.imagen.blob, args.imagen.mime);
      const userContent: ReadonlyArray<unknown> = [
        { type: 'image_url', image_url: { url: dataUrl } },
        { type: 'text', text: args.texto },
      ];
      const messages: Array<{ role: string; content: unknown }> = [];
      if (args.sistema !== undefined) {
        messages.push({ role: 'system', content: args.sistema });
      }
      messages.push({ role: 'user', content: userContent });

      const cuerpo: Record<string, unknown> = {
        model: args.modelo,
        max_tokens: args.maxTokens ?? MAX_TOKENS_DEFECTO,
        messages,
      };
      if (args.temperatura !== undefined) cuerpo['temperature'] = args.temperatura;

      let respuesta: RespuestaSegura;
      try {
        respuesta = await safeFetch(urlBase, {
          method: 'POST',
          permitirPost: true,
          body: JSON.stringify(cuerpo),
          headers: [
            ['authorization', `Bearer ${apiKey}`],
            ['content-type', 'application/json'],
          ],
          permitirHeadersAuth: true,
          timeoutMs,
          ...(opciones.fetch !== undefined ? { fetch: opciones.fetch } : {}),
          ...(opciones.lookup !== undefined ? { lookup: opciones.lookup } : {}),
        });
      } catch (causa: unknown) {
        const tipo = causa instanceof Error ? causa.constructor.name : typeof causa;
        throw new ErrorTipado({
          codigo: CODIGOS_ERROR.LLM_PROVEEDOR_FALLO,
          mensaje: `${proveedor} vision no responde en ${urlBase}.`,
          metadatos: { proveedor, modelo: args.modelo, causaTipo: tipo },
        });
      }

      if (respuesta.status < 200 || respuesta.status >= 300) {
        throw new ErrorTipado({
          codigo: CODIGOS_ERROR.LLM_PROVEEDOR_FALLO,
          mensaje: `${proveedor} vision respondió ${String(respuesta.status)}.`,
          metadatos: { proveedor, modelo: args.modelo, status: respuesta.status },
        });
      }

      const texto = new TextDecoder('utf-8').decode(respuesta.cuerpo);
      let parseado: unknown;
      try {
        parseado = JSON.parse(texto);
      } catch (causa: unknown) {
        throw new ErrorTipado({
          codigo: CODIGOS_ERROR.LLM_PROVEEDOR_FALLO,
          mensaje: `${proveedor} vision devolvió un cuerpo que no es JSON.`,
          metadatos: { proveedor, modelo: args.modelo },
          causa,
        });
      }
      const resultado = RespuestaSchema.safeParse(parseado);
      if (!resultado.success) {
        throw new ErrorTipado({
          codigo: CODIGOS_ERROR.LLM_PROVEEDOR_FALLO,
          mensaje: `La respuesta de ${proveedor} vision no cumple el shape esperado.`,
          metadatos: {
            proveedor,
            modelo: args.modelo,
            errores: resultado.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`),
          },
        });
      }
      const contenido = resultado.data.choices[0]?.message.content;
      if (typeof contenido !== 'string' || contenido.length === 0) {
        throw new ErrorTipado({
          codigo: CODIGOS_ERROR.LLM_PROVEEDOR_FALLO,
          mensaje: `${proveedor} vision devolvió choices[0].message.content vacío o no-string.`,
          metadatos: { proveedor, modelo: args.modelo },
        });
      }

      return {
        texto: contenido,
        tokensEntrada: resultado.data.usage?.prompt_tokens ?? 0,
        tokensSalida: resultado.data.usage?.completion_tokens ?? 0,
        modeloUsado: resultado.data.model ?? args.modelo,
        proveedor,
      };
    },
  };
}
