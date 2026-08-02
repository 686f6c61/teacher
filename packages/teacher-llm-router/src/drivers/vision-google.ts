/**
 * @module @uni-686f6c61/teacher-llm-router/drivers/vision-google
 *
 * Adaptador `DriverLLMVision` para Google Gemini (fase 10 A6.5).
 *
 * Endpoint verificado online el 2026-05-13 contra
 * `ai.google.dev/api/generate-content`:
 *
 *   POST https://generativelanguage.googleapis.com/v1beta/models/{modelo}:generateContent?key={apiKey}
 *
 * Particularidad: la API key viaja en query string, no en header. Por
 * tanto la llamada NO necesita `permitirHeadersAuth: true` en safeFetch.
 *
 * Request body:
 *   {
 *     contents: [{
 *       parts: [
 *         { inline_data: { mime_type: 'image/png', data: '<b64>' } },
 *         { text: '...' }
 *       ]
 *     }],
 *     generationConfig?: { maxOutputTokens?, temperature? },
 *     systemInstruction?: { parts: [{ text: '...' }] }
 *   }
 *
 * Response 200:
 *   {
 *     candidates: [{ content: { role: 'model', parts: [{ text: '...' }] }, finishReason }],
 *     usageMetadata: { promptTokenCount, candidatesTokenCount, totalTokenCount }
 *   }
 *
 * **Defensa anti-inyección**: el modelo se valida con regex antes de
 * incrustarlo en la URL. Solo aceptamos `[a-zA-Z0-9._-]{1,128}`.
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

const PROVEEDOR: ProveedorLLM = 'google';
const ENDPOINT_BASE = 'https://generativelanguage.googleapis.com/v1beta/models';
const REGEX_MODELO = /^[a-zA-Z0-9._-]{1,128}$/;

export interface OpcionesVisionGoogle {
  readonly apiKey?: string;
  readonly envVar?: string;
  readonly urlBase?: string;
  readonly timeoutMs?: number;
  readonly fetch?: typeof globalThis.fetch;
  readonly lookup?: LookupSeguro;
}

const PartSchema = z
  .object({
    text: z.string().optional(),
    functionCall: z.record(z.string(), z.unknown()).optional(),
    inline_data: z.record(z.string(), z.unknown()).optional(),
  })
  .loose();

const ContentSchema = z
  .object({
    role: z.string().optional(),
    parts: z.array(PartSchema).optional(),
  })
  .loose();

const CandidatoSchema = z
  .object({
    content: ContentSchema.optional(),
    finishReason: z.string().optional(),
  })
  .loose();

const UsageMetadataSchema = z
  .object({
    promptTokenCount: z.number().nonnegative().optional(),
    candidatesTokenCount: z.number().nonnegative().optional(),
  })
  .loose();

const RespuestaSchema = z
  .object({
    candidates: z.array(CandidatoSchema).min(1),
    usageMetadata: UsageMetadataSchema.optional(),
    modelVersion: z.string().optional(),
  })
  .loose();

function validarModelo(modelo: string): void {
  if (!REGEX_MODELO.test(modelo)) {
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.LLM_PROVEEDOR_FALLO,
      mensaje:
        `Modelo "${modelo}" contiene caracteres no admitidos para el endpoint Google ` +
        '(se permite [a-zA-Z0-9._-]{1,128}).',
      metadatos: { proveedor: PROVEEDOR, motivo: 'modelo-invalido' },
    });
  }
}

export function crearDriverVisionGoogle(opciones: OpcionesVisionGoogle = {}): DriverLLMVision {
  const envVar = opciones.envVar ?? 'GOOGLE_API_KEY';
  const urlBase = opciones.urlBase ?? ENDPOINT_BASE;
  const timeoutMs = opciones.timeoutMs ?? TIMEOUT_MS_DEFECTO;

  return {
    proveedor: PROVEEDOR,
    async chatConImagen(args: ChatVisionArgs): Promise<RespuestaVision> {
      validarImagenVision(args.imagen, PROVEEDOR);
      validarModelo(args.modelo);
      const apiKey = obtenerApiKey(PROVEEDOR, envVar, opciones.apiKey);

      const url = `${urlBase}/${args.modelo}:generateContent?key=${encodeURIComponent(apiKey)}`;

      const generationConfig: Record<string, unknown> = {
        maxOutputTokens: args.maxTokens ?? MAX_TOKENS_DEFECTO,
      };
      if (args.temperatura !== undefined) generationConfig['temperature'] = args.temperatura;

      const cuerpo: Record<string, unknown> = {
        contents: [
          {
            parts: [
              {
                inline_data: {
                  mime_type: args.imagen.mime,
                  data: aBase64(args.imagen.blob),
                },
              },
              { text: args.texto },
            ],
          },
        ],
        generationConfig,
      };
      if (args.sistema !== undefined) {
        cuerpo['systemInstruction'] = { parts: [{ text: args.sistema }] };
      }

      let respuesta: RespuestaSegura;
      try {
        respuesta = await safeFetch(url, {
          method: 'POST',
          permitirPost: true,
          body: JSON.stringify(cuerpo),
          headers: [['content-type', 'application/json']],
          // Sin permitirHeadersAuth: la key va en query string.
          timeoutMs,
          ...(opciones.fetch !== undefined ? { fetch: opciones.fetch } : {}),
          ...(opciones.lookup !== undefined ? { lookup: opciones.lookup } : {}),
        });
      } catch (causa: unknown) {
        const tipo = causa instanceof Error ? causa.constructor.name : typeof causa;
        throw new ErrorTipado({
          codigo: CODIGOS_ERROR.LLM_PROVEEDOR_FALLO,
          mensaje: `Google Gemini vision no responde en ${urlBase}.`,
          metadatos: { proveedor: PROVEEDOR, modelo: args.modelo, causaTipo: tipo },
        });
      }

      if (respuesta.status < 200 || respuesta.status >= 300) {
        // Fase 10 B4 (TD-UX-GEMINI-WARN-01): si Google devuelve 400
        // con cuerpo "API_KEY_INVALID", emitimos mensaje específico
        // sugiriendo renombrar GEMINI_API_KEY → GOOGLE_API_KEY.
        let textoPreview = '';
        try {
          textoPreview = new TextDecoder('utf-8').decode(respuesta.cuerpo);
        } catch {
          // ignorar; usamos textoPreview="" como señal.
        }
        if (respuesta.status === 400 && /API_KEY_INVALID/i.test(textoPreview)) {
          throw new ErrorTipado({
            codigo: CODIGOS_ERROR.LLM_PROVEEDOR_FALLO,
            mensaje:
              'Google Gemini vision ha rechazado la API key (400 API_KEY_INVALID). ' +
              'Si tu clave viene de Google AI Studio y estaba en la variable ' +
              'GEMINI_API_KEY, renómbrala a GOOGLE_API_KEY: este sistema usa ese ' +
              'nombre canónico. Verifica también la clave en ' +
              'https://aistudio.google.com/apikey.',
            metadatos: {
              proveedor: PROVEEDOR,
              modelo: args.modelo,
              status: respuesta.status,
              sugerenciaRenombrarEnvVar: true,
            },
          });
        }
        throw new ErrorTipado({
          codigo: CODIGOS_ERROR.LLM_PROVEEDOR_FALLO,
          mensaje: `Google Gemini vision respondió ${String(respuesta.status)}.`,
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
          mensaje: 'Google Gemini vision devolvió un cuerpo que no es JSON.',
          metadatos: { proveedor: PROVEEDOR, modelo: args.modelo },
          causa,
        });
      }
      const resultado = RespuestaSchema.safeParse(parseado);
      if (!resultado.success) {
        throw new ErrorTipado({
          codigo: CODIGOS_ERROR.LLM_PROVEEDOR_FALLO,
          mensaje: 'La respuesta de Google Gemini vision no cumple el shape esperado.',
          metadatos: {
            proveedor: PROVEEDOR,
            modelo: args.modelo,
            errores: resultado.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`),
          },
        });
      }
      const partes = resultado.data.candidates[0]?.content?.parts ?? [];
      const parteTexto = partes.find(
        (p): p is { text: string } => typeof p.text === 'string' && p.text.length > 0,
      );
      if (parteTexto === undefined) {
        throw new ErrorTipado({
          codigo: CODIGOS_ERROR.LLM_PROVEEDOR_FALLO,
          mensaje: 'Google Gemini vision no devolvió ningún `part.text` no vacío.',
          metadatos: { proveedor: PROVEEDOR, modelo: args.modelo },
        });
      }

      return {
        texto: parteTexto.text,
        tokensEntrada: resultado.data.usageMetadata?.promptTokenCount ?? 0,
        tokensSalida: resultado.data.usageMetadata?.candidatesTokenCount ?? 0,
        modeloUsado: resultado.data.modelVersion ?? args.modelo,
        proveedor: PROVEEDOR,
      };
    },
  };
}
