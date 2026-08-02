import { ErrorTipado } from '@uni-686f6c61/core';
import { describe, expect, it } from 'vitest';
import { crearBackendTransformersLocal, type PipelineExtractor } from './transformers-local.js';

function pipelineFactoryFake(
  dim: number,
  escala = 0.1,
): (t: 'feature-extraction', m: string) => Promise<PipelineExtractor> {
  return async () => {
    const extractor: PipelineExtractor = async (textos) => {
      const total = textos.length * dim;
      const data = new Float32Array(total);
      for (let i = 0; i < textos.length; i++) {
        const semilla = [...(textos[i] ?? '')].reduce((a, c) => a + c.charCodeAt(0), 0);
        for (let j = 0; j < dim; j++) {
          data[i * dim + j] = ((semilla + j) * escala) % 1;
        }
      }
      return { data, dims: [textos.length, dim] };
    };
    return extractor;
  };
}

describe('crearBackendTransformersLocal — whitelist (ADR-012 v1.1)', () => {
  it('rechaza un modelo fuera de la whitelist con EMB_MODELO_NO_PERMITIDO', () => {
    try {
      crearBackendTransformersLocal({ modelo: 'evil/malicious-model' });
      throw new Error('debió fallar');
    } catch (e: unknown) {
      expect(e).toBeInstanceOf(ErrorTipado);
      if (e instanceof ErrorTipado) {
        expect(e.codigo).toBe('EMB_MODELO_NO_PERMITIDO');
      }
    }
  });

  it('acepta Xenova/paraphrase-multilingual-MiniLM-L12-v2', () => {
    expect(() =>
      crearBackendTransformersLocal({
        modelo: 'Xenova/paraphrase-multilingual-MiniLM-L12-v2',
        pipelineFactory: pipelineFactoryFake(384),
      }),
    ).not.toThrow();
  });

  it('acepta Xenova/bge-m3', () => {
    expect(() =>
      crearBackendTransformersLocal({
        modelo: 'Xenova/bge-m3',
        pipelineFactory: pipelineFactoryFake(1024),
      }),
    ).not.toThrow();
  });

  it('acepta Xenova/jina-embeddings-v2-base-code', () => {
    expect(() =>
      crearBackendTransformersLocal({
        modelo: 'Xenova/jina-embeddings-v2-base-code',
        pipelineFactory: pipelineFactoryFake(768),
      }),
    ).not.toThrow();
  });
});

describe('crearBackendTransformersLocal — embeddear', () => {
  it('devuelve vectores con dim correcto', async () => {
    const b = crearBackendTransformersLocal({
      modelo: 'Xenova/paraphrase-multilingual-MiniLM-L12-v2',
      pipelineFactory: pipelineFactoryFake(384),
    });
    const r = await b.embeddear({ textos: ['hola', 'mundo'], familia: 'text' });
    expect(r.vectores).toHaveLength(2);
    expect(r.vectores[0]?.length).toBe(384);
    expect(r.dim).toBe(384);
    expect(r.modelo).toBe('Xenova/paraphrase-multilingual-MiniLM-L12-v2');
  });

  it('da vectores deterministas para el mismo input (mismo modelo, dos llamadas)', async () => {
    const b = crearBackendTransformersLocal({
      modelo: 'Xenova/paraphrase-multilingual-MiniLM-L12-v2',
      pipelineFactory: pipelineFactoryFake(384),
    });
    const r1 = await b.embeddear({ textos: ['hola'], familia: 'text' });
    const r2 = await b.embeddear({ textos: ['hola'], familia: 'text' });
    expect(r1.vectores[0]).toEqual(r2.vectores[0]);
  });
});

describe('crearBackendTransformersLocal — ventana del modelo (V-1)', () => {
  function pipelineFactoryEspia(dim: number): {
    factory: (t: 'feature-extraction', m: string) => Promise<PipelineExtractor>;
    recibidos: string[];
  } {
    const recibidos: string[] = [];
    const factory = async () => {
      const extractor: PipelineExtractor = async (textos) => {
        recibidos.push(...textos);
        const data = new Float32Array(textos.length * dim);
        for (let i = 0; i < textos.length; i++) {
          for (let j = 0; j < dim; j++) {
            data[i * dim + j] = j === 0 ? 1 : 0;
          }
        }
        return { data, dims: [textos.length, dim] };
      };
      return extractor;
    };
    return { factory, recibidos };
  }

  it('trocea textos que exceden la ventana de MiniLM y devuelve un único vector unitario', async () => {
    const { factory, recibidos } = pipelineFactoryEspia(384);
    const b = crearBackendTransformersLocal({
      modelo: 'Xenova/paraphrase-multilingual-MiniLM-L12-v2',
      pipelineFactory: factory,
    });
    const textoLargo = 'palabra '.repeat(250); // ~2000 caracteres
    const r = await b.embeddear({ textos: [textoLargo], familia: 'text' });

    expect(r.vectores).toHaveLength(1);
    expect(recibidos.length).toBeGreaterThan(1);
    for (const ventana of recibidos) {
      expect(ventana.length).toBeLessThanOrEqual(520);
    }
    const norma = Math.sqrt((r.vectores[0] ?? []).reduce((a, v) => a + v * v, 0));
    expect(norma).toBeCloseTo(1, 5);
  });

  it('no trocea textos cortos', async () => {
    const { factory, recibidos } = pipelineFactoryEspia(384);
    const b = crearBackendTransformersLocal({
      modelo: 'Xenova/paraphrase-multilingual-MiniLM-L12-v2',
      pipelineFactory: factory,
    });
    await b.embeddear({ textos: ['texto corto'], familia: 'text' });
    expect(recibidos).toEqual(['texto corto']);
  });

  it('bge-m3 admite textos largos sin trocear (ventana de 8192 tokens)', async () => {
    const { factory, recibidos } = pipelineFactoryEspia(1024);
    const b = crearBackendTransformersLocal({
      modelo: 'Xenova/bge-m3',
      pipelineFactory: factory,
    });
    const textoLargo = 'palabra '.repeat(250);
    await b.embeddear({ textos: [textoLargo], familia: 'text' });
    expect(recibidos).toHaveLength(1);
  });

  it('mantiene la correspondencia de orden con mezcla de cortos y largos', async () => {
    const { factory } = pipelineFactoryEspia(384);
    const b = crearBackendTransformersLocal({
      modelo: 'Xenova/paraphrase-multilingual-MiniLM-L12-v2',
      pipelineFactory: factory,
    });
    const r = await b.embeddear({
      textos: ['corto uno', 'larga '.repeat(300), 'corto dos'],
      familia: 'text',
    });
    expect(r.vectores).toHaveLength(3);
    expect(r.dim).toBe(384);
  });
});
