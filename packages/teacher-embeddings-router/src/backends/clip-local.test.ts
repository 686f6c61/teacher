/**
 * Tests del backend CLIP local (fase 10 bloque A5).
 *
 * Modelo: `Xenova/clip-vit-base-patch32` (ver ADR-012 v1.2).
 * Patrón: factories inyectables — los tests pasan mocks
 * deterministas; el `slow.test.ts` hermano hace la descarga real.
 *
 * Verificado online el 2026-05-12:
 *   - 116527 descargas en huggingface.co/Xenova/clip-vit-base-patch32
 *   - API: CLIPTextModelWithProjection + CLIPVisionModelWithProjection
 *     emiten Tensor `dims: [N, 512]` proyectado al espacio compartido.
 */

import { CODIGOS_ERROR, esErrorTipado } from '@uni-686f6c61/core';
import { describe, expect, it } from 'vitest';
import {
  crearBackendClipLocal,
  type FactoryTextoClip,
  type FactoryVisionClip,
  similitudCoseno,
  type TensorClip,
  type TextoClipEjecutor,
  type VisionClipEjecutor,
} from './clip-local.js';

const DIM = 512;

// ---------------------------------------------------------------------------
// Mocks deterministas que simulan el CLIP real sin descargar nada.
// ---------------------------------------------------------------------------

/**
 * Vector unitario determinista: convierte un string en vector 512-dim
 * que vive en la esfera unidad. Permite que dos llamadas con el mismo
 * input produzcan exactamente el mismo vector (caso `test cold cache`).
 */
function vectorUnidad(semilla: string): Float32Array {
  const v = new Float32Array(DIM);
  let s = 0;
  for (let i = 0; i < semilla.length; i++) {
    s = (s * 31 + semilla.charCodeAt(i)) >>> 0;
  }
  let estado = s + 1;
  let norma = 0;
  for (let i = 0; i < DIM; i++) {
    estado = (estado * 1103515245 + 12345) & 0x7fffffff;
    const x = (estado / 0x7fffffff) * 2 - 1;
    v[i] = x;
    norma += x * x;
  }
  const k = 1 / Math.sqrt(norma);
  for (let i = 0; i < DIM; i++) {
    v[i] = (v[i] ?? 0) * k;
  }
  return v;
}

function factoryTextoMock(): FactoryTextoClip {
  return async (_modelo: string) => {
    const ejecutor: TextoClipEjecutor = async (textos: ReadonlyArray<string>) => {
      const data = new Float32Array(textos.length * DIM);
      for (let i = 0; i < textos.length; i++) {
        const v = vectorUnidad(`text:${textos[i] ?? ''}`);
        data.set(v, i * DIM);
      }
      const tensor: TensorClip = { data, dims: [textos.length, DIM] };
      return tensor;
    };
    return ejecutor;
  };
}

function factoryVisionMock(): FactoryVisionClip {
  return async (_modelo: string) => {
    const ejecutor: VisionClipEjecutor = async (blob: Uint8Array) => {
      // Semilla determinista a partir del hash sumado del blob.
      let s = '';
      for (let i = 0; i < Math.min(blob.length, 64); i++) {
        s += String((blob[i] ?? 0).toString(16));
      }
      const v = vectorUnidad(`img:${s}`);
      const tensor: TensorClip = { data: v, dims: [1, DIM] };
      return tensor;
    };
    return ejecutor;
  };
}

const PNG_FALSO_A = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0a, 0x01, 0x02, 0x03]);
const PNG_FALSO_B = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0a, 0xff, 0xff, 0xff]);

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('crearBackendClipLocal — whitelist (ADR-012 v1.2)', () => {
  it('acepta Xenova/clip-vit-base-patch32', () => {
    expect(() =>
      crearBackendClipLocal({
        modelo: 'Xenova/clip-vit-base-patch32',
        textoFactory: factoryTextoMock(),
        visionFactory: factoryVisionMock(),
      }),
    ).not.toThrow();
  });

  it('rechaza modelo fuera de la whitelist con EMB_MODELO_NO_PERMITIDO', () => {
    try {
      crearBackendClipLocal({
        modelo: 'evil/clip-rogue',
        textoFactory: factoryTextoMock(),
        visionFactory: factoryVisionMock(),
      });
      throw new Error('debió fallar');
    } catch (e: unknown) {
      if (!esErrorTipado(e)) throw e;
      expect(e.codigo).toBe(CODIGOS_ERROR.EMB_MODELO_NO_PERMITIDO);
    }
  });

  it('rechaza Xenova/bge-m3 (no es modelo CLIP)', () => {
    try {
      crearBackendClipLocal({
        modelo: 'Xenova/bge-m3',
        textoFactory: factoryTextoMock(),
        visionFactory: factoryVisionMock(),
      });
      throw new Error('debió fallar');
    } catch (e: unknown) {
      if (!esErrorTipado(e)) throw e;
      expect(e.codigo).toBe(CODIGOS_ERROR.EMB_MODELO_NO_PERMITIDO);
    }
  });
});

describe('crearBackendClipLocal — embedirTexto', () => {
  it('devuelve un vector 512-dim para un texto', async () => {
    const b = crearBackendClipLocal({
      textoFactory: factoryTextoMock(),
      visionFactory: factoryVisionMock(),
    });
    const v = await b.embedirTexto('un diagrama del algoritmo A*');
    expect(v.length).toBe(512);
    for (const x of v) {
      expect(Number.isFinite(x)).toBe(true);
    }
  });

  it('mismo texto → mismo vector (cache implícita)', async () => {
    const b = crearBackendClipLocal({
      textoFactory: factoryTextoMock(),
      visionFactory: factoryVisionMock(),
    });
    const v1 = await b.embedirTexto('hola mundo');
    const v2 = await b.embedirTexto('hola mundo');
    expect(v1).toEqual(v2);
  });

  it('textos distintos → vectores distintos', async () => {
    const b = crearBackendClipLocal({
      textoFactory: factoryTextoMock(),
      visionFactory: factoryVisionMock(),
    });
    const v1 = await b.embedirTexto('alfa');
    const v2 = await b.embedirTexto('beta');
    expect(v1).not.toEqual(v2);
  });

  it('rechaza texto vacío con EMB_INPUT_INVALIDO', async () => {
    const b = crearBackendClipLocal({
      textoFactory: factoryTextoMock(),
      visionFactory: factoryVisionMock(),
    });
    try {
      await b.embedirTexto('');
      throw new Error('no lanzó');
    } catch (e: unknown) {
      if (!esErrorTipado(e)) throw e;
      expect(e.codigo).toBe(CODIGOS_ERROR.EMB_INPUT_INVALIDO);
    }
  });
});

describe('crearBackendClipLocal — embedirImagen', () => {
  it('devuelve un vector 512-dim para una imagen', async () => {
    const b = crearBackendClipLocal({
      textoFactory: factoryTextoMock(),
      visionFactory: factoryVisionMock(),
    });
    const v = await b.embedirImagen(PNG_FALSO_A);
    expect(v.length).toBe(512);
  });

  it('misma imagen → mismo vector', async () => {
    const b = crearBackendClipLocal({
      textoFactory: factoryTextoMock(),
      visionFactory: factoryVisionMock(),
    });
    const v1 = await b.embedirImagen(PNG_FALSO_A);
    const v2 = await b.embedirImagen(PNG_FALSO_A);
    expect(v1).toEqual(v2);
  });

  it('imágenes distintas → vectores distintos', async () => {
    const b = crearBackendClipLocal({
      textoFactory: factoryTextoMock(),
      visionFactory: factoryVisionMock(),
    });
    const v1 = await b.embedirImagen(PNG_FALSO_A);
    const v2 = await b.embedirImagen(PNG_FALSO_B);
    expect(v1).not.toEqual(v2);
  });

  it('rechaza blob vacío con EMB_INPUT_INVALIDO', async () => {
    const b = crearBackendClipLocal({
      textoFactory: factoryTextoMock(),
      visionFactory: factoryVisionMock(),
    });
    try {
      await b.embedirImagen(new Uint8Array(0));
      throw new Error('no lanzó');
    } catch (e: unknown) {
      if (!esErrorTipado(e)) throw e;
      expect(e.codigo).toBe(CODIGOS_ERROR.EMB_INPUT_INVALIDO);
    }
  });
});

describe('similitudCoseno', () => {
  it('vector consigo mismo = 1', () => {
    const v = vectorUnidad('foo');
    const s = similitudCoseno(Array.from(v), Array.from(v));
    expect(s).toBeCloseTo(1.0, 5);
  });

  it('vector con su negativo = -1', () => {
    const v = vectorUnidad('foo');
    const neg = Array.from(v).map((x) => -x);
    const s = similitudCoseno(Array.from(v), neg);
    expect(s).toBeCloseTo(-1.0, 5);
  });

  it('rechaza vectores de dim distinta', () => {
    try {
      similitudCoseno([1, 2, 3], [1, 2]);
      throw new Error('no lanzó');
    } catch (e: unknown) {
      if (!esErrorTipado(e)) throw e;
      expect(e.codigo).toBe(CODIGOS_ERROR.EMB_INPUT_INVALIDO);
    }
  });

  it('rechaza vector nulo (norma 0)', () => {
    try {
      similitudCoseno([0, 0, 0], [1, 1, 1]);
      throw new Error('no lanzó');
    } catch (e: unknown) {
      if (!esErrorTipado(e)) throw e;
      expect(e.codigo).toBe(CODIGOS_ERROR.EMB_INPUT_INVALIDO);
    }
  });

  it('vectores ortogonales → similitud 0', () => {
    const a = [1, 0, 0];
    const b = [0, 1, 0];
    expect(similitudCoseno(a, b)).toBeCloseTo(0, 5);
  });
});

describe('crearBackendClipLocal — coherencia texto/imagen', () => {
  it('cada uno por su pipeline correspondiente (texto va a textoFactory, imagen a visionFactory)', async () => {
    let usosTexto = 0;
    let usosVision = 0;
    const tf: FactoryTextoClip = async () => {
      const ej: TextoClipEjecutor = async (textos) => {
        usosTexto++;
        const data = new Float32Array(textos.length * DIM);
        return { data, dims: [textos.length, DIM] };
      };
      return ej;
    };
    const vf: FactoryVisionClip = async () => {
      const ej: VisionClipEjecutor = async (_blob) => {
        usosVision++;
        return { data: new Float32Array(DIM), dims: [1, DIM] };
      };
      return ej;
    };
    const b = crearBackendClipLocal({ textoFactory: tf, visionFactory: vf });
    await b.embedirTexto('a');
    await b.embedirImagen(PNG_FALSO_A);
    expect(usosTexto).toBe(1);
    expect(usosVision).toBe(1);
  });

  it('lazy: el modelo no se carga hasta el primer uso', async () => {
    let textoCargado = false;
    let visionCargado = false;
    const tf: FactoryTextoClip = async () => {
      textoCargado = true;
      const ej: TextoClipEjecutor = async (t) => ({
        data: new Float32Array(t.length * DIM),
        dims: [t.length, DIM],
      });
      return ej;
    };
    const vf: FactoryVisionClip = async () => {
      visionCargado = true;
      const ej: VisionClipEjecutor = async () => ({
        data: new Float32Array(DIM),
        dims: [1, DIM],
      });
      return ej;
    };
    const b = crearBackendClipLocal({ textoFactory: tf, visionFactory: vf });
    expect(textoCargado).toBe(false);
    expect(visionCargado).toBe(false);
    await b.embedirTexto('despierta');
    expect(textoCargado).toBe(true);
    expect(visionCargado).toBe(false);
    await b.embedirImagen(PNG_FALSO_A);
    expect(visionCargado).toBe(true);
  });

  it('id canónico = clip-vit-base-patch32', () => {
    const b = crearBackendClipLocal({
      textoFactory: factoryTextoMock(),
      visionFactory: factoryVisionMock(),
    });
    expect(b.id).toBe('clip-vit-base-patch32');
  });
});
