/**
 * @module @uni-686f6c61/teacher-embeddings-router/backends/voyage
 *
 * Backend Voyage AI (HTTP API). Por defecto usa `voyage-4-large` con
 * dim 1024. Soporta `voyage-code-3` para familia `code`.
 *
 * Sin SDK específico: la API es REST y se llama con `fetch` nativo.
 *
 */

import { CODIGOS_ERROR, ErrorTipado } from '@uni-686f6c61/core';
import type {
  ArgsEmbeddear,
  BackendEmbeddings,
  BackendEmbeddingsId,
  OpcionesBackend,
  RespuestaEmbeddings,
} from './base.js';

const URL_DEFECTO = 'https://api.voyageai.com/v1/embeddings';
const DIMS_VALIDAS: ReadonlySet<number> = new Set([256, 512, 1024, 2048]);

export interface OpcionesVoyage extends OpcionesBackend {
  readonly modelo?: BackendEmbeddingsId & ('voyage-4-large' | 'voyage-code-3');
  readonly urlBase?: string;
}

function modeloPorFamilia(opciones: OpcionesVoyage, familia: 'text' | 'code'): string {
  if (opciones.modelo !== undefined) {
    return opciones.modelo;
  }
  return familia === 'code' ? 'voyage-code-3' : 'voyage-4-large';
}

interface RespuestaApi {
  data?: Array<{ embedding?: number[] }>;
}

export function crearBackendVoyage(opciones: OpcionesVoyage = {}): BackendEmbeddings {
  const envVar = opciones.envVarApiKey ?? 'VOYAGE_API_KEY';
  const fetchFn = opciones.fetch ?? globalThis.fetch;
  const urlBase = opciones.urlBase ?? URL_DEFECTO;
  const id: BackendEmbeddingsId =
    opciones.modelo === 'voyage-code-3' ? 'voyage-code-3' : 'voyage-4-large';

  return {
    id,
    familias: ['text', 'code'],
    async embeddear(args: ArgsEmbeddear): Promise<RespuestaEmbeddings> {
      if (args.dim !== undefined && !DIMS_VALIDAS.has(args.dim)) {
        throw new ErrorTipado({
          codigo: CODIGOS_ERROR.EMB_DIM_NO_SOPORTADA,
          mensaje: `Voyage no soporta dim=${args.dim}. Usa 256, 512, 1024 o 2048.`,
          metadatos: { dim: args.dim, proveedor: id },
        });
      }
      const apiKey = process.env[envVar];
      if (apiKey === undefined || apiKey === '') {
        throw new ErrorTipado({
          codigo: CODIGOS_ERROR.MISSING_API_KEY,
          mensaje:
            `Falta la variable de entorno ${envVar}. Establece tu clave de Voyage o ejecuta ` +
            'con un mock (BackendVoyageMock).',
          metadatos: { proveedor: id, envVar },
        });
      }
      const modelo = modeloPorFamilia(opciones, args.familia);
      const cuerpo = {
        input: args.textos,
        model: modelo,
        ...(args.dim !== undefined ? { output_dimension: args.dim } : {}),
      };
      let respuesta: Response;
      try {
        respuesta = await fetchFn(urlBase, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            authorization: `Bearer ${apiKey}`,
          },
          body: JSON.stringify(cuerpo),
        });
      } catch (causa: unknown) {
        // SF1-04: no propagamos `cause` para evitar que el header
        // `Authorization: Bearer <api_key>` se filtre desde un error
        // del SDK fetch o de un proxy.
        const causaTipo = causa instanceof Error ? causa.constructor.name : typeof causa;
        throw new ErrorTipado({
          codigo: CODIGOS_ERROR.EMB_PROVEEDOR_FALLO,
          mensaje: `Voyage no responde en ${urlBase}`,
          metadatos: { proveedor: id, modelo, causaTipo },
        });
      }
      if (!respuesta.ok) {
        throw new ErrorTipado({
          codigo: CODIGOS_ERROR.EMB_PROVEEDOR_FALLO,
          mensaje: `Voyage respondió ${respuesta.status}`,
          metadatos: { proveedor: id, modelo, status: respuesta.status },
        });
      }
      const body = (await respuesta.json()) as RespuestaApi;
      const vectores =
        body.data
          ?.map((d) => d.embedding)
          .filter((v): v is number[] => Array.isArray(v))
          .map((v) => v as ReadonlyArray<number>) ?? [];
      const dim = vectores[0]?.length ?? args.dim ?? 1024;
      return {
        vectores,
        modelo,
        dim,
        generadoEn: new Date().toISOString(),
        familia: args.familia,
        proveedor: id,
      };
    },
  };
}

/**
 * Backend Voyage mock determinista: vectores en función del hash del
 * texto, dim configurable, no toca red ni lee API key.
 */
export function crearBackendVoyageMock(opciones: OpcionesVoyage = {}): BackendEmbeddings {
  const id: BackendEmbeddingsId =
    opciones.modelo === 'voyage-code-3' ? 'voyage-code-3' : 'voyage-4-large';
  return {
    id,
    familias: ['text', 'code'],
    async embeddear(args: ArgsEmbeddear): Promise<RespuestaEmbeddings> {
      const dim = args.dim ?? 1024;
      const modelo = modeloPorFamilia(opciones, args.familia);
      const vectores = args.textos.map((t) => vectorDeterminista(t, dim));
      return {
        vectores,
        modelo,
        dim,
        generadoEn: new Date().toISOString(),
        familia: args.familia,
        proveedor: id,
      };
    },
  };
}

function vectorDeterminista(texto: string, dim: number): ReadonlyArray<number> {
  const v: number[] = new Array(dim);
  let acc = 0;
  for (let i = 0; i < texto.length; i++) {
    acc = (acc * 31 + texto.charCodeAt(i)) % 2147483647;
  }
  let estado = acc + 1;
  for (let i = 0; i < dim; i++) {
    estado = (estado * 1103515245 + 12345) & 0x7fffffff;
    v[i] = (estado / 0x7fffffff) * 2 - 1;
  }
  return v;
}
