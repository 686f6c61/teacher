/**
 * @module @uni-686f6c61/teacher-llm-router/drivers/vision-ollama-cloud
 *
 * Adaptador `DriverLLMVision` para Ollama Cloud (fase 10 A6.5).
 *
 * Endpoint verificado online el 2026-05-13 contra
 * `raw.githubusercontent.com/ollama/ollama/main/docs/api.md`:
 *
 *   POST https://ollama.com/api/chat   (con `Authorization: Bearer`)
 *
 * Política HARD de host (heredada de fase 9, `verificarHostOllamaCloud`):
 * cualquier intento de hostOverride local (`127.0.0.1`, `localhost`,
 * IP literal, dominio distinto) se rechaza ANTES de tocar la red.
 *
 * Request body:
 *   {
 *     model: 'kimi-k2.6' | ...,
 *     messages: [{
 *       role: 'user',
 *       content: '<prompt textual>',
 *       images: ['<base64 SIN data URI>']
 *     }],
 *     stream: false,
 *     options?: { temperature?: ... }
 *   }
 *
 * Response 200 (con `stream: false`):
 *   {
 *     model, created_at,
 *     message: { role: 'assistant', content: '...' },
 *     done: true,
 *     prompt_eval_count: number,
 *     eval_count: number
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
import { verificarHostOllamaCloud } from './ollama-host-policy.js';
import type { ChatVisionArgs, DriverLLMVision, RespuestaVision } from './vision-base.js';
import {
  aBase64,
  obtenerApiKey,
  TIMEOUT_MS_DEFECTO,
  validarImagenVision,
} from './vision-shared.js';

const PROVEEDOR: ProveedorLLM = 'ollama-cloud';
const HOST_DEFECTO = 'https://ollama.com';
const PATH_CHAT = '/api/chat';

export interface OpcionesVisionOllamaCloud {
  readonly apiKey?: string;
  readonly envVar?: string;
  /** Si se pasa, debe ser `https://ollama.com` (cualquier otro host se rechaza). */
  readonly urlBase?: string;
  readonly timeoutMs?: number;
  readonly fetch?: typeof globalThis.fetch;
  readonly lookup?: LookupSeguro;
}

const MensajeSchema = z
  .object({
    role: z.string().optional(),
    content: z.string().optional(),
  })
  .loose();

const RespuestaSchema = z
  .object({
    message: MensajeSchema.optional(),
    model: z.string().optional(),
    prompt_eval_count: z.number().nonnegative().optional(),
    eval_count: z.number().nonnegative().optional(),
  })
  .loose();

export function crearDriverVisionOllamaCloud(
  opciones: OpcionesVisionOllamaCloud = {},
): DriverLLMVision {
  // Política de host: lanza antes de cualquier fetch si urlBase no es
  // `https://ollama.com`. Reutiliza la función ya probada en fase 9.
  verificarHostOllamaCloud(opciones.urlBase);
  const host = opciones.urlBase ?? HOST_DEFECTO;
  const urlBase = `${host.replace(/\/$/, '')}${PATH_CHAT}`;

  const envVar = opciones.envVar ?? 'OLLAMA_API_KEY';
  const timeoutMs = opciones.timeoutMs ?? TIMEOUT_MS_DEFECTO;

  return {
    proveedor: PROVEEDOR,
    async chatConImagen(args: ChatVisionArgs): Promise<RespuestaVision> {
      validarImagenVision(args.imagen, PROVEEDOR);
      const apiKey = obtenerApiKey(PROVEEDOR, envVar, opciones.apiKey);

      // Ollama acepta el sistema como un mensaje con role 'system'.
      const messages: Array<{ role: string; content: string; images?: string[] }> = [];
      if (args.sistema !== undefined) {
        messages.push({ role: 'system', content: args.sistema });
      }
      // CRÍTICO: `images` debe ser base64 PURO, sin prefijo data URI.
      messages.push({
        role: 'user',
        content: args.texto,
        images: [aBase64(args.imagen.blob)],
      });

      const cuerpo: Record<string, unknown> = {
        model: args.modelo,
        messages,
        stream: false,
      };
      if (args.temperatura !== undefined) {
        cuerpo['options'] = { temperature: args.temperatura };
      }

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
          mensaje: `Ollama Cloud vision no responde en ${urlBase}.`,
          metadatos: { proveedor: PROVEEDOR, modelo: args.modelo, causaTipo: tipo },
        });
      }

      if (respuesta.status < 200 || respuesta.status >= 300) {
        throw new ErrorTipado({
          codigo: CODIGOS_ERROR.LLM_PROVEEDOR_FALLO,
          mensaje: `Ollama Cloud vision respondió ${String(respuesta.status)}.`,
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
          mensaje: 'Ollama Cloud vision devolvió un cuerpo que no es JSON.',
          metadatos: { proveedor: PROVEEDOR, modelo: args.modelo },
          causa,
        });
      }
      const resultado = RespuestaSchema.safeParse(parseado);
      if (!resultado.success) {
        throw new ErrorTipado({
          codigo: CODIGOS_ERROR.LLM_PROVEEDOR_FALLO,
          mensaje: 'La respuesta de Ollama Cloud vision no cumple el shape esperado.',
          metadatos: {
            proveedor: PROVEEDOR,
            modelo: args.modelo,
            errores: resultado.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`),
          },
        });
      }
      const contenido = resultado.data.message?.content;
      if (typeof contenido !== 'string' || contenido.length === 0) {
        throw new ErrorTipado({
          codigo: CODIGOS_ERROR.LLM_PROVEEDOR_FALLO,
          mensaje: 'Ollama Cloud vision devolvió message.content vacío.',
          metadatos: { proveedor: PROVEEDOR, modelo: args.modelo },
        });
      }

      return {
        texto: contenido,
        tokensEntrada: resultado.data.prompt_eval_count ?? 0,
        tokensSalida: resultado.data.eval_count ?? 0,
        modeloUsado: resultado.data.model ?? args.modelo,
        proveedor: PROVEEDOR,
      };
    },
  };
}
