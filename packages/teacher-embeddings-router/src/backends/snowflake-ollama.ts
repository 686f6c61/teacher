/**
 * @module @uni-686f6c61/teacher-embeddings-router/backends/snowflake-ollama
 *
 * Backend Snowflake-Arctic-Embed2 vía Ollama Cloud.
 * Cliente HTTP propio (fetch nativo, no undici) para no depender del
 * driver del paquete LLM (independencia entre paquetes en el DAG).
 *
 * Respeta la política de host del ADR-008 v1.1: si `OLLAMA_HOST` apunta
 * a un host remoto y `UNI_ALLOW_REMOTE_OLLAMA !== '1'`, lanza
 * `OLLAMA_HOST_NOT_ALLOWED` antes de tocar red.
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
import { verificarHostOllama } from './ollama-host-policy.js';

const ID: BackendEmbeddingsId = 'snowflake-arctic-embed2';
const MODELO_OLLAMA = 'snowflake-arctic-embed2:cloud';

export function crearBackendSnowflakeOllama(opciones: OpcionesBackend = {}): BackendEmbeddings {
  const host = opciones.host ?? process.env['OLLAMA_HOST'] ?? 'https://ollama.com';
  const optIn = opciones.optInRemoto ?? process.env['UNI_ALLOW_REMOTE_OLLAMA'];
  verificarHostOllama(host, optIn);
  const fetchFn = opciones.fetch ?? globalThis.fetch;
  const envVar = opciones.envVarApiKey ?? 'OLLAMA_API_KEY';

  return {
    id: ID,
    familias: ['text'],
    async embeddear(args: ArgsEmbeddear): Promise<RespuestaEmbeddings> {
      const apiKey = process.env[envVar];
      if (apiKey === undefined || apiKey === '') {
        throw new ErrorTipado({
          codigo: CODIGOS_ERROR.MISSING_API_KEY,
          mensaje:
            `Falta la variable de entorno ${envVar}. Establece tu clave de Ollama Cloud ` +
            'o usa un backend mock.',
          metadatos: { proveedor: ID, envVar },
        });
      }
      let respuesta: Response;
      try {
        respuesta = await fetchFn(`${host.replace(/\/$/, '')}/api/embeddings`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', authorization: `Bearer ${apiKey}` },
          body: JSON.stringify({ model: MODELO_OLLAMA, input: args.textos }),
        });
      } catch (causa: unknown) {
        // SF1-04: no propagamos `cause` para evitar leaks de
        // `Authorization: Bearer <api_key>` cuando el fetch falla.
        const causaTipo = causa instanceof Error ? causa.constructor.name : typeof causa;
        throw new ErrorTipado({
          codigo: CODIGOS_ERROR.EMB_PROVEEDOR_FALLO,
          mensaje: `Ollama Cloud no responde en ${host}`,
          metadatos: { proveedor: ID, causaTipo },
        });
      }
      if (!respuesta.ok) {
        throw new ErrorTipado({
          codigo: CODIGOS_ERROR.EMB_PROVEEDOR_FALLO,
          mensaje: `Ollama Cloud respondió ${respuesta.status}`,
          metadatos: { proveedor: ID, status: respuesta.status },
        });
      }
      const body = (await respuesta.json()) as { embeddings?: number[][] };
      const vectores = (body.embeddings ?? []) as ReadonlyArray<ReadonlyArray<number>>;
      const dim = vectores[0]?.length ?? 0;
      return {
        vectores,
        modelo: MODELO_OLLAMA,
        dim,
        generadoEn: new Date().toISOString(),
        familia: args.familia,
        proveedor: ID,
      };
    },
  };
}
