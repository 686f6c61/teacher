/**
 * @module @uni-686f6c61/teacher-embeddings-router/backends/factory
 *
 * Factory de backends de embeddings. Despacha al backend real o a su
 * mock según el flag `mock` (intencional, del caller) o de las env vars
 * `TEACHER_DRIVERS_MOCK=1` o `UNI_MOCK_MODE=1` Y
 * (`NODE_ENV==='test'` O `CI==='true'`).
 *
 * Política de doble llave (SF1-01, TM1-03): idéntica a la del paquete
 * `teacher-llm-router`. La duplicación es deliberada: ambos paquetes
 * son independientes en el DAG.
 *
 * El `switch` agota la unión `BackendEmbeddingsId`: añadir un backend
 * obliga a tocar este fichero (y TypeScript a recordárnoslo).
 *
 */

import { CODIGOS_ERROR, ErrorTipado } from '@uni-686f6c61/core';
import type { BackendEmbeddings, BackendEmbeddingsId, OpcionesBackend } from './base.js';
import { crearBackendBgeM3Ollama } from './bge-m3-ollama.js';
import { crearBackendSnowflakeOllama } from './snowflake-ollama.js';
import { crearBackendTransformersLocal } from './transformers-local.js';
import { crearBackendVoyage, crearBackendVoyageMock } from './voyage.js';

export interface OpcionesFactoryBackend extends OpcionesBackend {
  readonly backend: BackendEmbeddingsId;
}

function decidirModoMock(opciones: OpcionesFactoryBackend): boolean {
  if (opciones.mock === true) {
    return true;
  }
  const env = process.env;
  const envMock =
    env['TEACHER_DRIVERS_MOCK'] === '1' ||
    env['UNI_MOCK_MODE'] === '1' ||
    env['UNI_686F6C61_DRIVERS_MOCK'] === '1';
  if (!envMock) {
    return false;
  }
  const nodeEnv = env['NODE_ENV'];
  const ci = env['CI'];
  const segundaLlave = nodeEnv === 'test' || ci === 'true';
  if (segundaLlave) {
    return true;
  }
  throw new ErrorTipado({
    codigo: CODIGOS_ERROR.MOCK_MODE_FORBIDDEN_IN_PRODUCTION,
    mensaje:
      'Modo mock detectado sin segunda llave (NODE_ENV=test o CI=true) en ' +
      'embeddings-router. Activar mock en producción está prohibido.',
    metadatos: {
      nodeEnv: nodeEnv ?? null,
      ci: ci ?? null,
    },
  });
}

export function crearBackend(opciones: OpcionesFactoryBackend): BackendEmbeddings {
  const usarMock = decidirModoMock(opciones);
  switch (opciones.backend) {
    case 'voyage-4-large':
    case 'voyage-code-3':
      return usarMock
        ? crearBackendVoyageMock({ modelo: opciones.backend })
        : crearBackendVoyage({ modelo: opciones.backend, ...opciones });
    case 'snowflake-arctic-embed2':
      return usarMock
        ? crearMockGenericoTexto('snowflake-arctic-embed2', 'snowflake-arctic-embed2:cloud', 1024)
        : crearBackendSnowflakeOllama(opciones);
    case 'bge-m3':
      return usarMock
        ? crearMockGenericoTexto('bge-m3', 'bge-m3', 1024)
        : crearBackendBgeM3Ollama(opciones);
    case 'paraphrase-multilingual-MiniLM-L12-v2':
      // Transformers.js local: la factory no soporta el modo "mock" automático;
      // el caller debe pasar `pipelineFactory` para tests deterministas.
      return crearBackendTransformersLocal({
        modelo: 'Xenova/paraphrase-multilingual-MiniLM-L12-v2',
      });
    default: {
      const _exhaustivo: never = opciones.backend;
      throw new ErrorTipado({
        codigo: CODIGOS_ERROR.EMB_BACKEND_DESCONOCIDO,
        mensaje: `Backend de embeddings desconocido: ${String(_exhaustivo)}`,
      });
    }
  }
}

function crearMockGenericoTexto(
  id: BackendEmbeddingsId,
  modelo: string,
  dim: number,
): BackendEmbeddings {
  return {
    id,
    familias: ['text'],
    async embeddear(args) {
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
  let acc = 0;
  for (let i = 0; i < texto.length; i++) {
    acc = (acc * 31 + texto.charCodeAt(i)) % 2147483647;
  }
  let estado = acc + 1;
  const v: number[] = new Array(dim);
  for (let i = 0; i < dim; i++) {
    estado = (estado * 1103515245 + 12345) & 0x7fffffff;
    v[i] = (estado / 0x7fffffff) * 2 - 1;
  }
  return v;
}
