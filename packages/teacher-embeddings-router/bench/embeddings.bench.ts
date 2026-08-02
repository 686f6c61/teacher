/**
 * @bench @uni-686f6c61/teacher-embeddings-router
 *
 * Benchmarks de latencia del routing de embeddings.
 * Backend mock en todos los escenarios (sin red, sin carga de modelo).
 *
 * Escenarios:
 * 1. embeddear_1_texto         — batch de 1 texto con backend Voyage mock.
 * 2. embeddear_10_textos       — batch de 10 textos.
 * 3. embeddear_128_textos      — batch de 128 textos (límite Voyage).
 * 4. embeddear_500_textos      — batch de 500 textos (corpus grande, fase 2).
 * 5. overhead_seleccion        — solo backendActual() + instanciar(), sin embeddear.
 * 6. verificacion_whitelist    — llamada a crearBackendTransformersLocal con modelo permitido.
 * 7. cambio_backend_mock       — cambiarBackend con bus mock.
 *
 * Umbral esperado: overhead de routing < 0.5 ms (excluido el tiempo del backend real).
 */

import { bench, describe } from 'vitest';
import type { BackendEmbeddings, BackendEmbeddingsId } from '../src/backends/base.js';
import type { PipelineExtractor } from '../src/backends/transformers-local.js';
import { crearBackendTransformersLocal } from '../src/backends/transformers-local.js';
import { crearEmbeddingsRouter } from '../src/router/router.js';

// Backend mock genérico: vectores deterministas sin overhead de cálculo real
function backendMockVoyage(dim = 1024): BackendEmbeddings {
  return {
    id: 'voyage-4-large',
    familias: ['text', 'code'],
    async embeddear(args) {
      const vectores = args.textos.map(() => new Array<number>(dim).fill(0.1));
      return {
        vectores,
        modelo: 'voyage-4-large',
        dim,
        generadoEn: new Date().toISOString(),
        familia: args.familia,
        proveedor: 'voyage-4-large',
      };
    },
  };
}

// Generador de textos de prueba de longitud realista (~80 chars)
function generarTextos(n: number): string[] {
  return Array.from(
    { length: n },
    (_, i) =>
      `Este es el fragmento de contenido académico número ${i + 1} del corpus del profesor.`,
  );
}

const TEXTOS_1 = generarTextos(1);
const TEXTOS_10 = generarTextos(10);
const TEXTOS_128 = generarTextos(128);
const TEXTOS_500 = generarTextos(500);

const OPCIONES_ROUTER_BASE = {
  asignaturaId: 'MAT-101',
  backendTexto: 'voyage-4-large' as BackendEmbeddingsId,
  crearBackendPersonalizado: () => backendMockVoyage(),
};

describe('EmbeddingsRouter — latencia de embeddear (backend mock)', () => {
  bench('batch 1 texto — familia text', async () => {
    const router = crearEmbeddingsRouter(OPCIONES_ROUTER_BASE);
    await router.embeddear({ textos: TEXTOS_1, familia: 'text' });
  });

  bench('batch 10 textos — familia text', async () => {
    const router = crearEmbeddingsRouter(OPCIONES_ROUTER_BASE);
    await router.embeddear({ textos: TEXTOS_10, familia: 'text' });
  });

  bench('batch 128 textos — limite Voyage API', async () => {
    const router = crearEmbeddingsRouter(OPCIONES_ROUTER_BASE);
    await router.embeddear({ textos: TEXTOS_128, familia: 'text' });
  });

  bench('batch 500 textos — corpus grande (fase 2)', async () => {
    const router = crearEmbeddingsRouter(OPCIONES_ROUTER_BASE);
    await router.embeddear({ textos: TEXTOS_500, familia: 'text' });
  });
});

describe('EmbeddingsRouter — overhead de seleccion de backend', () => {
  bench('backendActual() — familia text', () => {
    const router = crearEmbeddingsRouter(OPCIONES_ROUTER_BASE);
    router.backendActual('text');
  });

  bench('backendActual() — familia code (fallback a texto)', () => {
    const router = crearEmbeddingsRouter(OPCIONES_ROUTER_BASE);
    router.backendActual('code');
  });

  bench('instanciar backend (crearBackendPersonalizado path)', () => {
    // Mide el overhead del dispatch en embeddear sin contar el embeddear real
    const router = crearEmbeddingsRouter({
      ...OPCIONES_ROUTER_BASE,
      crearBackendPersonalizado: () => backendMockVoyage(),
    });
    // Acceso al id actual sin embeddear: mide el camino de resolución
    router.backendActual('text');
  });
});

describe('EmbeddingsRouter — verificacion whitelist Transformers.js', () => {
  // Mock de pipeline: no descarga nada del Hub
  const pipelineMock = async (
    _tarea: 'feature-extraction',
    _modelo: string,
  ): Promise<PipelineExtractor> => {
    return async (textos, _opts) => ({
      data: new Float32Array(textos.length * 384).fill(0.1),
      dims: [textos.length, 384],
    });
  };

  bench('crearBackendTransformersLocal — modelo permitido (whitelist ok)', () => {
    // La verificacion de whitelist se ejecuta en construccion, no en embeddear
    crearBackendTransformersLocal({
      modelo: 'Xenova/paraphrase-multilingual-MiniLM-L12-v2',
      pipelineFactory: pipelineMock,
    });
  });

  bench('embeddear x1 con Transformers.js mock (sin carga de modelo)', async () => {
    const backend = crearBackendTransformersLocal({
      modelo: 'Xenova/paraphrase-multilingual-MiniLM-L12-v2',
      pipelineFactory: pipelineMock,
    });
    await backend.embeddear({ textos: TEXTOS_1, familia: 'text' });
  });

  bench('embeddear x10 con Transformers.js mock', async () => {
    const backend = crearBackendTransformersLocal({
      modelo: 'Xenova/paraphrase-multilingual-MiniLM-L12-v2',
      pipelineFactory: pipelineMock,
    });
    await backend.embeddear({ textos: TEXTOS_10, familia: 'text' });
  });
});

describe('EmbeddingsRouter — cambio de backend', () => {
  bench('cambiarBackend sin bus (fire-and-forget sin evento)', async () => {
    const router = crearEmbeddingsRouter(OPCIONES_ROUTER_BASE);
    await router.cambiarBackend({
      familia: 'text',
      nuevo: 'bge-m3',
      confirmado: true,
    });
  });
});
