/**
 * @module @uni-686f6c61/teacher-embeddings-router/backends/voyage-multimodal
 *
 * Backend Voyage AI multimodal (`voyage-multimodal-3.5`, fase 10
 * bloque A4). Genera embeddings en un único espacio vectorial para
 * entradas que pueden ser texto, imagen, o una secuencia interleaved
 * de ambos.
 *
 * Endpoint verificado online el 2026-05-12 (docs.voyageai.com):
 *   POST https://api.voyageai.com/v1/multimodalembeddings
 *
 * Request:
 *   {
 *     inputs: [
 *       { content: [ { type: 'text', text: '...' }
 *                  | { type: 'image_base64', image_base64: 'data:image/png;base64,...' }
 *                  | { type: 'image_url', image_url: 'https://...' } ] }
 *     ],
 *     model: 'voyage-multimodal-3.5',
 *     input_type?: 'query' | 'document' | null,
 *     truncation?: boolean,
 *     output_encoding?: 'base64' | null
 *   }
 *
 * Response 200:
 *   {
 *     object: 'list',
 *     data: [ { object: 'embedding', embedding: number[], index: 0 } ],
 *     model: 'voyage-multimodal-3.5',
 *     usage: { text_tokens, image_pixels, ... }
 *   }
 *
 * MIME soportados por Voyage: image/png, image/jpeg, image/webp,
 * image/gif. El driver valida `imagenMime` antes de tocar la red.
 *
 * **Toda la salida HTTP pasa por `safeFetch`** (ADR-041 + ADR-042):
 *   `permitirHeadersAuth: true` (Authorization Bearer) +
 *   `permitirPost: true` (body JSON).
 *
 */

import { Buffer } from 'node:buffer';
import {
  CODIGOS_ERROR,
  ErrorTipado,
  type LookupSeguro,
  type RespuestaSegura,
  safeFetch,
} from '@uni-686f6c61/core';

const ENDPOINT = 'https://api.voyageai.com/v1/multimodalembeddings';
const MODELO_DEFECTO = 'voyage-multimodal-3.5';
const TIMEOUT_MS_DEFECTO = 30_000;
const MIMES_PERMITIDOS: ReadonlySet<string> = new Set([
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
]);

/** Tipo de input para Voyage (afecta al prompt prepended). */
export type VoyageInputType = 'query' | 'document';

export interface ArgsEmbedirMultimodal {
  /** Texto en español o cualquier idioma soportado por el modelo. */
  readonly texto?: string;
  /** Bytes crudos de la imagen. Requiere `imagenMime`. */
  readonly imagenBlob?: Uint8Array;
  /** MIME de la imagen. Obligatorio si `imagenBlob` está presente. */
  readonly imagenMime?: string;
  /**
   * `'document'` cuando se embebe contenido del corpus,
   * `'query'` cuando es la consulta de búsqueda. Voyage añade un
   * prompt distinto en cada caso para optimizar retrieval.
   */
  readonly inputType?: VoyageInputType;
}

export interface OpcionesVoyageMultimodal {
  /** Override del nombre de env var (defecto `VOYAGE_API_KEY`). */
  readonly envVarApiKey?: string;
  /** Override del modelo (defecto `voyage-multimodal-3.5`). */
  readonly modelo?: string;
  /** Override del endpoint (tests). */
  readonly urlBase?: string;
  /** Timeout por llamada en ms. Defecto 30 000 (entrega multimodal). */
  readonly timeoutMs?: number;
  /** Fetch inyectado para tests. */
  readonly fetch?: typeof globalThis.fetch;
  /** Lookup DNS seguro inyectado para tests. */
  readonly lookup?: LookupSeguro;
}

export interface BackendVoyageMultimodal {
  readonly id: 'voyage-multimodal-3.5';
  readonly modelo: string;
  /**
   * Genera el embedding multimodal del input. Al menos uno de
   * `texto` o `imagenBlob` debe estar presente.
   *
   * @throws `ErrorTipado(EMB_INPUT_INVALIDO)` si no hay texto ni
   *   imagen, o si la imagen viene sin `imagenMime`, o el MIME no
   *   está en la whitelist.
   * @throws `ErrorTipado(MISSING_API_KEY)` si `VOYAGE_API_KEY` no
   *   está en el entorno.
   * @throws `ErrorTipado(EMB_PROVEEDOR_FALLO)` ante 4xx/5xx,
   *   timeout, JSON inválido o shape inesperado.
   */
  embedirMultimodal(args: ArgsEmbedirMultimodal): Promise<ReadonlyArray<number>>;
}

// ---------- Validación de input ----------------------------------------

function validarInput(args: ArgsEmbedirMultimodal): void {
  const tieneTexto = typeof args.texto === 'string' && args.texto.length > 0;
  const tieneImagen = args.imagenBlob !== undefined && args.imagenBlob.length > 0;
  if (!tieneTexto && !tieneImagen) {
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.EMB_INPUT_INVALIDO,
      mensaje: 'embedirMultimodal exige al menos uno de "texto" (no vacío) o "imagenBlob".',
      metadatos: { proveedor: 'voyage-multimodal-3.5', motivo: 'sin-contenido' },
    });
  }
  if (tieneImagen) {
    if (typeof args.imagenMime !== 'string' || args.imagenMime.length === 0) {
      throw new ErrorTipado({
        codigo: CODIGOS_ERROR.EMB_INPUT_INVALIDO,
        mensaje:
          'embedirMultimodal con imagenBlob exige `imagenMime` (image/png, image/jpeg, image/webp o image/gif).',
        metadatos: { proveedor: 'voyage-multimodal-3.5', motivo: 'mime-ausente' },
      });
    }
    if (!MIMES_PERMITIDOS.has(args.imagenMime)) {
      throw new ErrorTipado({
        codigo: CODIGOS_ERROR.EMB_INPUT_INVALIDO,
        mensaje:
          `imagenMime "${args.imagenMime}" no está soportado por Voyage. ` +
          `Permitidos: ${[...MIMES_PERMITIDOS].join(', ')}.`,
        metadatos: {
          proveedor: 'voyage-multimodal-3.5',
          motivo: 'mime-no-soportado',
          mime: args.imagenMime,
        },
      });
    }
  }
}

// ---------- Serialización a la API ------------------------------------

type ItemContenido =
  | { readonly type: 'text'; readonly text: string }
  | { readonly type: 'image_base64'; readonly image_base64: string };

interface CuerpoApi {
  readonly inputs: ReadonlyArray<{ readonly content: ReadonlyArray<ItemContenido> }>;
  readonly model: string;
  readonly input_type?: string;
}

function construirCuerpo(args: ArgsEmbedirMultimodal, modelo: string): CuerpoApi {
  const content: ItemContenido[] = [];
  if (typeof args.texto === 'string' && args.texto.length > 0) {
    content.push({ type: 'text', text: args.texto });
  }
  if (
    args.imagenBlob !== undefined &&
    args.imagenBlob.length > 0 &&
    args.imagenMime !== undefined
  ) {
    const b64 = Buffer.from(args.imagenBlob).toString('base64');
    content.push({
      type: 'image_base64',
      image_base64: `data:${args.imagenMime};base64,${b64}`,
    });
  }
  const cuerpo: { -readonly [K in keyof CuerpoApi]: CuerpoApi[K] } = {
    inputs: [{ content }],
    model: modelo,
  };
  if (args.inputType !== undefined) {
    cuerpo.input_type = args.inputType;
  }
  return cuerpo;
}

// ---------- Parseo de respuesta ---------------------------------------

interface RespuestaApi {
  readonly data?: ReadonlyArray<{ readonly embedding?: ReadonlyArray<number> }>;
}

function parsearVector(texto: string): ReadonlyArray<number> {
  let parseado: unknown;
  try {
    parseado = JSON.parse(texto);
  } catch (causa: unknown) {
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.EMB_PROVEEDOR_FALLO,
      mensaje: 'Voyage multimodal devolvió una respuesta que no es JSON.',
      metadatos: { proveedor: 'voyage-multimodal-3.5' },
      causa,
    });
  }
  const r = parseado as RespuestaApi;
  const primer = r.data?.[0]?.embedding;
  if (!Array.isArray(primer) || primer.length === 0) {
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.EMB_PROVEEDOR_FALLO,
      mensaje: 'Voyage multimodal devolvió un cuerpo sin `data[0].embedding`.',
      metadatos: { proveedor: 'voyage-multimodal-3.5' },
    });
  }
  // Defensa: cada entrada del vector debe ser number finito.
  for (const v of primer) {
    if (typeof v !== 'number' || !Number.isFinite(v)) {
      throw new ErrorTipado({
        codigo: CODIGOS_ERROR.EMB_PROVEEDOR_FALLO,
        mensaje: 'Voyage multimodal devolvió un embedding con valores no numéricos.',
        metadatos: { proveedor: 'voyage-multimodal-3.5' },
      });
    }
  }
  return primer;
}

// ---------- API pública -----------------------------------------------

export function crearBackendVoyageMultimodal(
  opciones: OpcionesVoyageMultimodal = {},
): BackendVoyageMultimodal {
  const envVar = opciones.envVarApiKey ?? 'VOYAGE_API_KEY';
  const modelo = opciones.modelo ?? MODELO_DEFECTO;
  const urlBase = opciones.urlBase ?? ENDPOINT;
  const timeoutMs = opciones.timeoutMs ?? TIMEOUT_MS_DEFECTO;
  return {
    id: 'voyage-multimodal-3.5',
    modelo,
    async embedirMultimodal(args) {
      validarInput(args);
      const apiKey = process.env[envVar];
      if (apiKey === undefined || apiKey.length === 0) {
        throw new ErrorTipado({
          codigo: CODIGOS_ERROR.MISSING_API_KEY,
          mensaje:
            `Falta la variable de entorno ${envVar}. Establece tu clave de Voyage AI ` +
            'o usa `crearBackendVoyageMultimodalMock()` en tests.',
          metadatos: { proveedor: 'voyage-multimodal-3.5', envVar },
        });
      }
      const cuerpo = JSON.stringify(construirCuerpo(args, modelo));
      let respuesta: RespuestaSegura;
      try {
        respuesta = await safeFetch(urlBase, {
          method: 'POST',
          permitirPost: true,
          body: cuerpo,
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
        // SF1-04: NO propagamos `causa` al consumidor para evitar
        // que el header Authorization se filtre desde traceback del fetch.
        const causaTipo = causa instanceof Error ? causa.constructor.name : typeof causa;
        throw new ErrorTipado({
          codigo: CODIGOS_ERROR.EMB_PROVEEDOR_FALLO,
          mensaje: `Voyage multimodal no responde en ${urlBase}`,
          metadatos: { proveedor: 'voyage-multimodal-3.5', modelo, causaTipo },
        });
      }
      if (respuesta.status < 200 || respuesta.status >= 300) {
        throw new ErrorTipado({
          codigo: CODIGOS_ERROR.EMB_PROVEEDOR_FALLO,
          mensaje: `Voyage multimodal respondió ${String(respuesta.status)}`,
          metadatos: {
            proveedor: 'voyage-multimodal-3.5',
            modelo,
            status: respuesta.status,
          },
        });
      }
      const texto = new TextDecoder('utf-8').decode(respuesta.cuerpo);
      return parsearVector(texto);
    },
  };
}

// ---------- Mock determinista para tests ------------------------------

/**
 * Backend mock determinista para tests que necesiten un vector
 * estable sin tocar red ni leer `VOYAGE_API_KEY`. Reaplicar la
 * misma validación que el real (rechaza input vacío) para que el
 * comportamiento sea sustituible 1:1.
 */
export function crearBackendVoyageMultimodalMock(
  opciones: { readonly dim?: number } = {},
): BackendVoyageMultimodal {
  const dim = opciones.dim ?? 1024;
  return {
    id: 'voyage-multimodal-3.5',
    modelo: 'voyage-multimodal-3.5',
    async embedirMultimodal(args) {
      validarInput(args);
      return vectorDeterministaMultimodal(args, dim);
    },
  };
}

function vectorDeterministaMultimodal(
  args: ArgsEmbedirMultimodal,
  dim: number,
): ReadonlyArray<number> {
  let semilla = 0;
  if (typeof args.texto === 'string') {
    for (let i = 0; i < args.texto.length; i++) {
      semilla = (semilla * 31 + args.texto.charCodeAt(i)) % 2147483647;
    }
  }
  if (args.imagenBlob !== undefined) {
    for (let i = 0; i < args.imagenBlob.length; i++) {
      semilla = (semilla * 17 + (args.imagenBlob[i] ?? 0)) % 2147483647;
    }
  }
  const v: number[] = new Array(dim);
  let estado = semilla + 1;
  for (let i = 0; i < dim; i++) {
    estado = (estado * 1103515245 + 12345) & 0x7fffffff;
    v[i] = (estado / 0x7fffffff) * 2 - 1;
  }
  return v;
}
