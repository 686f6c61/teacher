/**
 * @module @uni-686f6c61/teacher-embeddings-router/backends/bge-m3-ollama
 *
 * Backend bge-m3 vía Ollama local (opcional). Misma estructura que
 * snowflake-ollama pero contra el host local; respeta la política de
 * host del ADR-008 v1.1 (que en este caso suele aceptar sin opt-in
 * porque el defecto es `localhost`).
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

const ID: BackendEmbeddingsId = 'bge-m3';
const MODELO_OLLAMA = 'bge-m3';

export function crearBackendBgeM3Ollama(opciones: OpcionesBackend = {}): BackendEmbeddings {
  const host = opciones.host ?? process.env['OLLAMA_HOST'] ?? 'http://localhost:11434';
  const optIn = opciones.optInRemoto ?? process.env['UNI_ALLOW_REMOTE_OLLAMA'];
  verificarHostOllama(host, optIn);
  const fetchFn = opciones.fetch ?? globalThis.fetch;

  return {
    id: ID,
    familias: ['text'],
    async embeddear(args: ArgsEmbeddear): Promise<RespuestaEmbeddings> {
      let respuesta: Response;
      try {
        respuesta = await fetchFn(`${host.replace(/\/$/, '')}/api/embeddings`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ model: MODELO_OLLAMA, input: args.textos }),
        });
      } catch (causa: unknown) {
        // SF1-04: aunque bge-m3-ollama por defecto no usa API key,
        // mantenemos la misma política de saneamiento por consistencia
        // y por si en el futuro se sirve detrás de un proxy con auth.
        const causaTipo = causa instanceof Error ? causa.constructor.name : typeof causa;
        throw new ErrorTipado({
          codigo: CODIGOS_ERROR.EMB_PROVEEDOR_FALLO,
          mensaje: `Ollama local no responde en ${host}`,
          metadatos: { proveedor: ID, causaTipo },
        });
      }
      if (!respuesta.ok) {
        throw new ErrorTipado({
          codigo: CODIGOS_ERROR.EMB_PROVEEDOR_FALLO,
          mensaje: `Ollama local respondió ${respuesta.status}`,
          metadatos: { proveedor: ID, status: respuesta.status },
        });
      }
      const body = (await respuesta.json()) as { embeddings?: number[][] };
      const vectores = (body.embeddings ?? []) as ReadonlyArray<ReadonlyArray<number>>;
      const dim = vectores[0]?.length ?? 1024;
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
