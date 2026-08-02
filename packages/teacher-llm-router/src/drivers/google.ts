/**
 * @module @uni-686f6c61/teacher-llm-router/drivers/google
 *
 * Driver Gemini sobre la API REST oficial `generateContent`.
 *
 * Usamos REST en lugar de depender del SDK `@google/genai` para mantener
 * el paquete base pequeño y sin warnings transitivos en instalaciones Pi.
 * La API key viaja en la query string, como en el adaptador de vision, y
 * nunca se copia a mensajes de error ni metadatos.
 *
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
import type { ChatArgs, DriverLLM, RespuestaLLM } from './base.js';

export interface ClienteGoogle {
  models: {
    generateContent(args: {
      model: string;
      contents: Array<{ role: 'user' | 'model'; parts: Array<{ text: string }> }>;
      config?: {
        systemInstruction?: string;
        temperature?: number;
        maxOutputTokens?: number;
      };
    }): Promise<{
      text?: string;
      usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number };
    }>;
  };
}

export interface OpcionesGoogle {
  readonly cliente?: ClienteGoogle;
  readonly apiKey?: string;
  readonly envVar?: string;
  readonly urlBase?: string;
  readonly timeoutMs?: number;
  readonly fetch?: typeof globalThis.fetch;
  readonly lookup?: LookupSeguro;
}

const PROVEEDOR: ProveedorLLM = 'google';
const ENDPOINT_BASE = 'https://generativelanguage.googleapis.com/v1beta/models';
const TIMEOUT_MS_DEFECTO = 60_000;
const REGEX_MODELO = /^[a-zA-Z0-9._-]{1,128}$/;

const PartSchema = z
  .object({
    text: z.string().optional(),
    functionCall: z.record(z.string(), z.unknown()).optional(),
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

const RespuestaGenerateSchema = z
  .object({
    candidates: z.array(CandidatoSchema).min(1),
    usageMetadata: UsageMetadataSchema.optional(),
    modelVersion: z.string().optional(),
  })
  .loose();

function leerApiKey(envVar: string, apiKeyDirecta?: string): string {
  if (apiKeyDirecta !== undefined && apiKeyDirecta.length > 0) {
    return apiKeyDirecta;
  }
  const valor = process.env[envVar];
  if (valor === undefined || valor === '') {
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.MISSING_API_KEY,
      mensaje:
        `Falta la variable de entorno ${envVar}. Establece tu clave de Google o ` +
        'ejecuta con TEACHER_DRIVERS_MOCK=1 y NODE_ENV=test para usar el modo mock.',
      metadatos: { proveedor: PROVEEDOR, envVar },
    });
  }
  return valor;
}

function normalizarModelo(modelo: string): string {
  const sinPrefijo = modelo.startsWith('models/') ? modelo.slice('models/'.length) : modelo;
  if (!REGEX_MODELO.test(sinPrefijo)) {
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.LLM_PROVEEDOR_FALLO,
      mensaje:
        `Modelo "${modelo}" contiene caracteres no admitidos para el endpoint Google ` +
        '(se permite [a-zA-Z0-9._-]{1,128}).',
      metadatos: { proveedor: PROVEEDOR, motivo: 'modelo-invalido' },
    });
  }
  return sinPrefijo;
}

function contenidosDesdeMensajes(args: ChatArgs): {
  readonly system?: string;
  readonly contents: Array<{ role: 'user' | 'model'; parts: Array<{ text: string }> }>;
} {
  const system = args.mensajes.find((m) => m.rol === 'system')?.contenido;
  const contents = args.mensajes
    .filter((m) => m.rol !== 'system')
    .map((m) => ({
      role: (m.rol === 'assistant' ? 'model' : 'user') as 'user' | 'model',
      parts: [{ text: m.contenido }],
    }));
  return system !== undefined ? { system, contents } : { contents };
}

async function chatConClienteSdk(cliente: ClienteGoogle, args: ChatArgs): Promise<RespuestaLLM> {
  const { system, contents } = contenidosDesdeMensajes(args);
  const respuesta = await cliente.models.generateContent({
    model: args.modelo,
    contents,
    config: {
      ...(system !== undefined ? { systemInstruction: system } : {}),
      ...(args.temperatura !== undefined ? { temperature: args.temperatura } : {}),
      ...(args.maxTokens !== undefined ? { maxOutputTokens: args.maxTokens } : {}),
    },
  });
  return {
    texto: respuesta.text ?? '',
    tokensEntrada: respuesta.usageMetadata?.promptTokenCount ?? 0,
    tokensSalida: respuesta.usageMetadata?.candidatesTokenCount ?? 0,
    modeloUsado: args.modelo,
    proveedor: PROVEEDOR,
  };
}

async function chatConRest(args: ChatArgs, opciones: OpcionesGoogle): Promise<RespuestaLLM> {
  const envVar = opciones.envVar ?? 'GOOGLE_API_KEY';
  const apiKey = leerApiKey(envVar, opciones.apiKey);
  const modelo = normalizarModelo(args.modelo);
  const urlBase = opciones.urlBase ?? ENDPOINT_BASE;
  const url = `${urlBase}/${modelo}:generateContent?key=${encodeURIComponent(apiKey)}`;
  const { system, contents } = contenidosDesdeMensajes(args);
  const generationConfig: Record<string, unknown> = {};
  if (args.temperatura !== undefined) generationConfig['temperature'] = args.temperatura;
  if (args.maxTokens !== undefined) generationConfig['maxOutputTokens'] = args.maxTokens;
  const cuerpo: Record<string, unknown> = {
    contents,
  };
  if (Object.keys(generationConfig).length > 0) cuerpo['generationConfig'] = generationConfig;
  if (system !== undefined) cuerpo['systemInstruction'] = { parts: [{ text: system }] };

  let respuesta: RespuestaSegura;
  try {
    respuesta = await safeFetch(url, {
      method: 'POST',
      permitirPost: true,
      body: JSON.stringify(cuerpo),
      headers: [['content-type', 'application/json']],
      timeoutMs: opciones.timeoutMs ?? TIMEOUT_MS_DEFECTO,
      ...(opciones.fetch !== undefined ? { fetch: opciones.fetch } : {}),
      ...(opciones.lookup !== undefined ? { lookup: opciones.lookup } : {}),
    });
  } catch (causa: unknown) {
    const causaTipo = causa instanceof Error ? causa.constructor.name : typeof causa;
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.LLM_PROVEEDOR_FALLO,
      mensaje: `Google Gemini no responde en ${urlBase}.`,
      metadatos: { proveedor: PROVEEDOR, modelo, causaTipo },
    });
  }

  const texto = new TextDecoder('utf-8').decode(respuesta.cuerpo);
  if (respuesta.status < 200 || respuesta.status >= 300) {
    if (respuesta.status === 400 && /API_KEY_INVALID/i.test(texto)) {
      throw new ErrorTipado({
        codigo: CODIGOS_ERROR.LLM_PROVEEDOR_FALLO,
        mensaje:
          'Google Gemini ha rechazado la API key (400 API_KEY_INVALID). ' +
          'Si tu clave viene de Google AI Studio y estaba en la variable ' +
          'GEMINI_API_KEY, renómbrala a GOOGLE_API_KEY. Verifica también la clave en ' +
          'https://aistudio.google.com/apikey.',
        metadatos: {
          proveedor: PROVEEDOR,
          modelo,
          status: respuesta.status,
          sugerenciaRenombrarEnvVar: true,
        },
      });
    }
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.LLM_PROVEEDOR_FALLO,
      mensaje: `Google Gemini respondió ${String(respuesta.status)}.`,
      metadatos: { proveedor: PROVEEDOR, modelo, status: respuesta.status },
    });
  }

  let parseado: unknown;
  try {
    parseado = JSON.parse(texto);
  } catch (causa: unknown) {
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.LLM_PROVEEDOR_FALLO,
      mensaje: 'Google Gemini devolvió un cuerpo que no es JSON.',
      metadatos: { proveedor: PROVEEDOR, modelo },
      causa,
    });
  }
  const resultado = RespuestaGenerateSchema.safeParse(parseado);
  if (!resultado.success) {
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.LLM_PROVEEDOR_FALLO,
      mensaje: 'La respuesta de Google Gemini no cumple el shape esperado.',
      metadatos: {
        proveedor: PROVEEDOR,
        modelo,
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
      mensaje: 'Google Gemini no devolvió ningún `part.text` no vacío.',
      metadatos: { proveedor: PROVEEDOR, modelo },
    });
  }

  return {
    texto: parteTexto.text,
    tokensEntrada: resultado.data.usageMetadata?.promptTokenCount ?? 0,
    tokensSalida: resultado.data.usageMetadata?.candidatesTokenCount ?? 0,
    modeloUsado: resultado.data.modelVersion ?? modelo,
    proveedor: PROVEEDOR,
  };
}

export function crearDriverGoogle(opciones: OpcionesGoogle = {}): DriverLLM {
  const cliente = opciones.cliente;

  return {
    proveedor: PROVEEDOR,
    async chat(args: ChatArgs): Promise<RespuestaLLM> {
      try {
        return cliente !== undefined
          ? await chatConClienteSdk(cliente, args)
          : chatConRest(args, opciones);
      } catch (causa: unknown) {
        if (causa instanceof ErrorTipado) {
          throw causa;
        }
        // SF1-04: no propagamos `causa` hacia `Error.cause` para evitar
        // que `x-goog-api-key` se cuele en el mensaje/stack del SDK.
        const causaTipo = causa instanceof Error ? causa.constructor.name : typeof causa;
        throw new ErrorTipado({
          codigo: CODIGOS_ERROR.LLM_PROVEEDOR_FALLO,
          mensaje: `Google Gemini falló para el modelo ${args.modelo}`,
          metadatos: { proveedor: PROVEEDOR, modelo: args.modelo, causaTipo },
        });
      }
    },
  };
}
