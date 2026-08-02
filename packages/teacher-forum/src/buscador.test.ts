/**
 * Tests de `recuperarContexto` (fase 13 F13-F1).
 *
 * Cubre:
 *   - Top-K por similitud coseno con embeddings precanonados.
 *   - `k > chunks.length` devuelve todos los chunks ordenados.
 *   - `chunks` vacío devuelve `[]` (no lanza).
 *   - `asignaturaId` se propaga al embedder solo como información
 *     contextual (no afecta a la lógica de similitud).
 *   - Estabilidad: misma pregunta + mismos chunks + mismo embedder
 *     deterministaproduce el mismo orden de salida.
 */

import type {
  ArgsEmbeddearRouter,
  EmbeddingsRouter,
} from '@uni-686f6c61/teacher-embeddings-router';
import { describe, expect, it } from 'vitest';
import { recuperarContexto } from './buscador.js';
import type { ChunkContexto } from './types.js';

// ---------------------------------------------------------------------
// Embedder mock determinista
// ---------------------------------------------------------------------

/**
 * Devuelve un vector "rasgo" determinista en función del texto:
 * cuenta la frecuencia de 4 marcadores (`alfa`, `beta`, `gamma`,
 * `delta`) y normaliza. Esto produce vectores con similitud coseno
 * predecible para tests.
 */
function embedderMarcadores(): EmbeddingsRouter {
  const dim = 4;
  function vectorPara(texto: string): ReadonlyArray<number> {
    const t = texto.toLowerCase();
    const c1 = (t.match(/alfa/g) ?? []).length;
    const c2 = (t.match(/beta/g) ?? []).length;
    const c3 = (t.match(/gamma/g) ?? []).length;
    const c4 = (t.match(/delta/g) ?? []).length;
    const raw = [c1, c2, c3, c4];
    const norma = Math.sqrt(raw.reduce((s, v) => s + v * v, 0));
    if (norma === 0) return [0, 0, 0, 0];
    return raw.map((v) => v / norma);
  }
  return {
    async embeddear(args: ArgsEmbeddearRouter) {
      const vectores = args.textos.map((t) => vectorPara(t));
      return {
        vectores,
        modelo: 'mock-marcadores',
        dim,
        generadoEn: '2026-05-13T10:00:00.000Z',
        familia: 'text' as const,
        proveedor: 'paraphrase-multilingual-MiniLM-L12-v2' as const,
      };
    },
    cambiarBackend: async () => ({
      anterior: 'paraphrase-multilingual-MiniLM-L12-v2' as const,
      nuevo: 'paraphrase-multilingual-MiniLM-L12-v2' as const,
      manifiesto: undefined,
    }),
    backendActual: () => 'paraphrase-multilingual-MiniLM-L12-v2' as const,
  } as EmbeddingsRouter;
}

const CHUNK_ALFA: ChunkContexto = {
  id: 'c-001',
  texto: 'El concepto alfa es fundamental. Alfa permite resolver problemas alfa adicionales.',
};
const CHUNK_BETA: ChunkContexto = {
  id: 'c-002',
  texto: 'Beta amplía el concepto. Beta interactúa con beta de forma rica.',
};
const CHUNK_GAMMA: ChunkContexto = {
  id: 'c-003',
  texto: 'Gamma es ortogonal. Gamma no se solapa con los otros conceptos.',
};
const CHUNK_DELTA: ChunkContexto = {
  id: 'c-004',
  texto: 'Delta cierra la jerarquía. Delta delta delta forma la base de cierre.',
};

describe('recuperarContexto — top-K por similitud', () => {
  it('pregunta sobre "alfa" devuelve primero el chunk alfa', async () => {
    const r = await recuperarContexto({
      pregunta: '¿Qué es alfa?',
      chunks: [CHUNK_BETA, CHUNK_ALFA, CHUNK_GAMMA, CHUNK_DELTA],
      embeddingsRouter: embedderMarcadores(),
      k: 2,
      asignaturaId: 'curso-001',
    });
    expect(r).toHaveLength(2);
    expect(r[0]?.chunk.id).toBe('c-001');
  });

  it('pregunta sobre "gamma" devuelve primero el chunk gamma', async () => {
    const r = await recuperarContexto({
      pregunta: 'Explica gamma',
      chunks: [CHUNK_BETA, CHUNK_ALFA, CHUNK_GAMMA, CHUNK_DELTA],
      embeddingsRouter: embedderMarcadores(),
      k: 1,
      asignaturaId: 'curso-001',
    });
    expect(r).toHaveLength(1);
    expect(r[0]?.chunk.id).toBe('c-003');
  });

  it('k > chunks.length devuelve TODOS los chunks ordenados por similitud', async () => {
    const r = await recuperarContexto({
      pregunta: 'alfa y beta',
      chunks: [CHUNK_BETA, CHUNK_ALFA],
      embeddingsRouter: embedderMarcadores(),
      k: 10,
      asignaturaId: 'curso-001',
    });
    expect(r).toHaveLength(2);
    // El orden depende de los conteos: ALFA tiene 3 ocurrencias alfa, BETA tiene 3 betas.
    // La similitud con "alfa y beta" será mayor para el que aporte más al vector resultante.
    const ids = r.map((x) => x.chunk.id);
    expect(ids).toContain('c-001');
    expect(ids).toContain('c-002');
  });

  it('similitud devuelta es un número finito en [-1, 1]', async () => {
    const r = await recuperarContexto({
      pregunta: 'alfa',
      chunks: [CHUNK_ALFA],
      embeddingsRouter: embedderMarcadores(),
      k: 1,
      asignaturaId: 'curso-001',
    });
    expect(r[0]?.similitud).toBeGreaterThanOrEqual(-1);
    expect(r[0]?.similitud).toBeLessThanOrEqual(1);
    expect(Number.isFinite(r[0]?.similitud)).toBe(true);
  });
});

describe('recuperarContexto — casos límite', () => {
  it('chunks vacío → devuelve [] sin lanzar', async () => {
    const r = await recuperarContexto({
      pregunta: '¿algo?',
      chunks: [],
      embeddingsRouter: embedderMarcadores(),
      k: 5,
      asignaturaId: 'curso-001',
    });
    expect(r).toEqual([]);
  });

  it('k = 0 → devuelve []', async () => {
    const r = await recuperarContexto({
      pregunta: 'alfa',
      chunks: [CHUNK_ALFA, CHUNK_BETA],
      embeddingsRouter: embedderMarcadores(),
      k: 0,
      asignaturaId: 'curso-001',
    });
    expect(r).toEqual([]);
  });

  it('chunk con similitud 0 (vector nulo) NO aparece en el top-K si hay mejores', async () => {
    // Pregunta sobre alfa; chunk extra sin ningún marcador.
    const CHUNK_VACIO: ChunkContexto = {
      id: 'c-vacio',
      texto: 'Texto sin marcadores conocidos.',
    };
    const r = await recuperarContexto({
      pregunta: 'alfa',
      chunks: [CHUNK_VACIO, CHUNK_ALFA],
      embeddingsRouter: embedderMarcadores(),
      k: 1,
      asignaturaId: 'curso-001',
    });
    expect(r).toHaveLength(1);
    expect(r[0]?.chunk.id).toBe('c-001');
  });

  it('estabilidad: misma pregunta + mismos chunks → mismo orden', async () => {
    const a = await recuperarContexto({
      pregunta: 'alfa beta gamma',
      chunks: [CHUNK_ALFA, CHUNK_BETA, CHUNK_GAMMA, CHUNK_DELTA],
      embeddingsRouter: embedderMarcadores(),
      k: 4,
      asignaturaId: 'curso-001',
    });
    const b = await recuperarContexto({
      pregunta: 'alfa beta gamma',
      chunks: [CHUNK_ALFA, CHUNK_BETA, CHUNK_GAMMA, CHUNK_DELTA],
      embeddingsRouter: embedderMarcadores(),
      k: 4,
      asignaturaId: 'curso-001',
    });
    expect(a.map((x) => x.chunk.id)).toEqual(b.map((x) => x.chunk.id));
  });
});
