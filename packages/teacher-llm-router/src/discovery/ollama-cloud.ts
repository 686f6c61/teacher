/**
 * @module @uni-686f6c61/teacher-llm-router/discovery/ollama-cloud
 *
 * Descubridor de modelos Ollama Cloud. Hostname HARD: `ollama.com`.
 * Cualquier otro host (`127.0.0.1`, `localhost`, IP literal, dominio
 * distinto) se rechaza ANTES de tocar la red via
 * `verificarHostOllamaCloud`.
 *
 * Estrategia de endpoint:
 *
 *   1. `GET https://ollama.com/api/tags` con `Authorization: Bearer`.
 *      Si responde 200: parseamos respuesta tipo "tags" (campo `models`
 *      con objetos `{ name, model, size }`).
 *   2. Si /api/tags responde 404: fallback a `GET /v1/models` (forma
 *      compat OpenAI: `{ data: [{ id, object: "model" }, ...] }`).
 *   3. Si ambos endpoints fallan o devuelven 5xx, JSON inválido, shape
 *      inesperado, etc.: error `KB_SETUP_PROVEEDOR_DESCUBRIMIENTO_FALLIDO`
 *      con `metadatos.intentos` listando los endpoints probados.
 *   4. 401/403 en cualquiera de los dos: error `KB_SETUP_API_KEY_INVALIDA`
 *      sin reintentar (la clave es la misma para ambos endpoints).
 */

import { CODIGOS_ERROR, ErrorTipado, type ProveedorLLM, safeFetch } from '@uni-686f6c61/core';
import { z } from 'zod';
import { verificarHostOllamaCloud } from '../drivers/ollama-host-policy.js';
import type {
  DescubridorModelos,
  ModeloDescubierto,
  OpcionesDescubrimiento,
  ResultadoDescubrimiento,
} from './base.js';
import { capacidadesPorCatalogo, combinarCapacidades } from './capabilities-catalog.js';

const PROVEEDOR: ProveedorLLM = 'ollama-cloud';
const HOST_DEFECTO = 'https://ollama.com';
const PATH_TAGS = '/api/tags';
const PATH_V1_MODELS = '/v1/models';
const TIMEOUT_MS_DEFECTO = 10_000;

// Shape /api/tags
const ModeloTagSchema = z
  .object({
    name: z.string().min(1).max(256),
    model: z.string().optional(),
    size: z.number().nonnegative().optional(),
  })
  .loose();
const RespuestaTagsSchema = z
  .object({
    models: z.array(ModeloTagSchema),
  })
  .loose();

// Shape /v1/models
const ModeloV1Schema = z
  .object({
    id: z.string().min(1).max(256),
    object: z.string().optional(),
  })
  .loose();
const RespuestaV1Schema = z
  .object({
    data: z.array(ModeloV1Schema),
  })
  .loose();

interface IntentoFallido {
  readonly endpoint: string;
  readonly status: number | 'fetch_error' | 'json_invalido' | 'shape_invalido';
  readonly detalle?: string;
}

interface RespuestaInterna {
  readonly status: number;
  readonly texto: string;
}

async function llamarEndpoint(
  url: string,
  apiKey: string,
  opciones: OpcionesDescubrimiento,
): Promise<RespuestaInterna> {
  const respuesta = await safeFetch(url, {
    method: 'GET',
    headers: [['authorization', `Bearer ${apiKey}`]],
    permitirHeadersAuth: true,
    timeoutMs: opciones.timeoutMs ?? TIMEOUT_MS_DEFECTO,
    ...(opciones.fetch !== undefined ? { fetch: opciones.fetch } : {}),
    ...(opciones.lookup !== undefined ? { lookup: opciones.lookup } : {}),
  });
  const texto = new TextDecoder('utf-8').decode(respuesta.cuerpo);
  return { status: respuesta.status, texto };
}

function parsearTags(texto: string): ReadonlyArray<ModeloDescubierto> {
  let parseado: unknown;
  try {
    parseado = JSON.parse(texto);
  } catch (causa: unknown) {
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.KB_SETUP_PROVEEDOR_DESCUBRIMIENTO_FALLIDO,
      mensaje: 'La respuesta de /api/tags no es JSON.',
      metadatos: { proveedor: PROVEEDOR, endpoint: PATH_TAGS },
      causa,
    });
  }
  const r = RespuestaTagsSchema.safeParse(parseado);
  if (!r.success) {
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.KB_SETUP_PROVEEDOR_DESCUBRIMIENTO_FALLIDO,
      mensaje: 'La respuesta de /api/tags no cumple el shape esperado.',
      metadatos: {
        proveedor: PROVEEDOR,
        endpoint: PATH_TAGS,
        errores: r.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`),
      },
    });
  }
  return r.data.models.map((m) => {
    const { capabilities } = combinarCapacidades(
      undefined,
      capacidadesPorCatalogo(PROVEEDOR, m.name),
    );
    const out: ModeloDescubierto = {
      id: m.name,
      modalidades: ['text'] as const,
      ...(capabilities !== undefined ? { capabilities } : {}),
    };
    return out;
  });
}

function parsearV1Models(texto: string): ReadonlyArray<ModeloDescubierto> {
  let parseado: unknown;
  try {
    parseado = JSON.parse(texto);
  } catch (causa: unknown) {
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.KB_SETUP_PROVEEDOR_DESCUBRIMIENTO_FALLIDO,
      mensaje: 'La respuesta de /v1/models no es JSON.',
      metadatos: { proveedor: PROVEEDOR, endpoint: PATH_V1_MODELS },
      causa,
    });
  }
  const r = RespuestaV1Schema.safeParse(parseado);
  if (!r.success) {
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.KB_SETUP_PROVEEDOR_DESCUBRIMIENTO_FALLIDO,
      mensaje: 'La respuesta de /v1/models no cumple el shape esperado.',
      metadatos: {
        proveedor: PROVEEDOR,
        endpoint: PATH_V1_MODELS,
        errores: r.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`),
      },
    });
  }
  return r.data.data.map((m) => {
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
}

export function crearDescubridorOllamaCloud(): DescubridorModelos {
  return {
    proveedor: PROVEEDOR,
    async listar(
      apiKey: string,
      opciones: OpcionesDescubrimiento = {},
    ): Promise<ResultadoDescubrimiento> {
      // Política de host (regla hard del wizard). Lanza ANTES de tocar fetch.
      verificarHostOllamaCloud(opciones.hostOverride);
      const host = opciones.hostOverride ?? HOST_DEFECTO;
      const inicio = Date.now();
      const intentos: IntentoFallido[] = [];

      // ---- Intento 1: /api/tags
      const urlTags = `${host.replace(/\/$/, '')}${PATH_TAGS}`;
      let respTags: RespuestaInterna | undefined;
      try {
        respTags = await llamarEndpoint(urlTags, apiKey, opciones);
      } catch (causa: unknown) {
        intentos.push({
          endpoint: PATH_TAGS,
          status: 'fetch_error',
          detalle: causa instanceof Error ? causa.constructor.name : 'desconocido',
        });
      }
      if (respTags !== undefined) {
        if (respTags.status === 401 || respTags.status === 403) {
          throw new ErrorTipado({
            codigo: CODIGOS_ERROR.KB_SETUP_API_KEY_INVALIDA,
            mensaje: `Ollama Cloud ha rechazado la API key (status ${String(respTags.status)}).`,
            metadatos: { proveedor: PROVEEDOR, status: respTags.status, endpoint: PATH_TAGS },
          });
        }
        if (respTags.status === 200) {
          try {
            const modelos = parsearTags(respTags.texto);
            return {
              modelos,
              origenEndpoint: urlTags,
              durationMs: Date.now() - inicio,
            };
          } catch (causa: unknown) {
            // Parseo falló: registramos y caemos al fallback.
            intentos.push({
              endpoint: PATH_TAGS,
              status: 'json_invalido',
              detalle: causa instanceof ErrorTipado ? causa.message : 'parse',
            });
          }
        } else if (respTags.status !== 404) {
          // No es 404 ni 200: 5xx u otro. Registramos pero caemos al fallback.
          intentos.push({ endpoint: PATH_TAGS, status: respTags.status });
        } else {
          intentos.push({ endpoint: PATH_TAGS, status: 404 });
        }
      }

      // ---- Intento 2: /v1/models
      const urlV1 = `${host.replace(/\/$/, '')}${PATH_V1_MODELS}`;
      let respV1: RespuestaInterna | undefined;
      try {
        respV1 = await llamarEndpoint(urlV1, apiKey, opciones);
      } catch (causa: unknown) {
        intentos.push({
          endpoint: PATH_V1_MODELS,
          status: 'fetch_error',
          detalle: causa instanceof Error ? causa.constructor.name : 'desconocido',
        });
      }
      if (respV1 !== undefined) {
        if (respV1.status === 401 || respV1.status === 403) {
          throw new ErrorTipado({
            codigo: CODIGOS_ERROR.KB_SETUP_API_KEY_INVALIDA,
            mensaje: `Ollama Cloud ha rechazado la API key (status ${String(respV1.status)}).`,
            metadatos: { proveedor: PROVEEDOR, status: respV1.status, endpoint: PATH_V1_MODELS },
          });
        }
        if (respV1.status === 200) {
          try {
            const modelos = parsearV1Models(respV1.texto);
            return {
              modelos,
              origenEndpoint: urlV1,
              durationMs: Date.now() - inicio,
            };
          } catch (causa: unknown) {
            intentos.push({
              endpoint: PATH_V1_MODELS,
              status: 'json_invalido',
              detalle: causa instanceof ErrorTipado ? causa.message : 'parse',
            });
          }
        } else {
          intentos.push({ endpoint: PATH_V1_MODELS, status: respV1.status });
        }
      }

      // Ambos endpoints han fallado.
      throw new ErrorTipado({
        codigo: CODIGOS_ERROR.KB_SETUP_PROVEEDOR_DESCUBRIMIENTO_FALLIDO,
        mensaje: 'Ollama Cloud no respondió ni en /api/tags ni en /v1/models.',
        metadatos: { proveedor: PROVEEDOR, intentos },
      });
    },
  };
}
