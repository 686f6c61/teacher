/**
 * Tests del wrapper sobre tesseract.js.
 *
 * No invocamos al worker real (eso descargaría modelos y arrancaría
 * web workers). Verificamos las funciones puras `mapearIdiomasTesseract`,
 * `normalizarConfianza` y `construirWorker` con `createWorker` mock.
 */

import { CODIGOS_ERROR, esErrorTipado } from '@uni-686f6c61/core';
import { describe, expect, it } from 'vitest';
import {
  construirWorker,
  mapearIdiomasTesseract,
  normalizarConfianza,
  workerFactoryOficial,
} from './tesseract-worker.js';

describe('mapearIdiomasTesseract', () => {
  it('mapea es/en/ca al formato compuesto de tesseract', () => {
    expect(mapearIdiomasTesseract(['es', 'en', 'ca'])).toBe('spa+eng+cat');
    expect(mapearIdiomasTesseract(['es'])).toBe('spa');
    expect(mapearIdiomasTesseract(['en', 'ca'])).toBe('eng+cat');
  });

  it('lanza OCR_LANGDATA_UNAVAILABLE si la lista está vacía', () => {
    try {
      mapearIdiomasTesseract([]);
      throw new Error('No lanzó');
    } catch (e: unknown) {
      expect(esErrorTipado(e)).toBe(true);
      if (esErrorTipado(e)) {
        expect(e.codigo).toBe(CODIGOS_ERROR.OCR_LANGDATA_UNAVAILABLE);
      }
    }
  });
});

describe('normalizarConfianza', () => {
  it('mapea [0..100] a [0..1]', () => {
    expect(normalizarConfianza(0)).toBe(0);
    expect(normalizarConfianza(50)).toBe(0.5);
    expect(normalizarConfianza(100)).toBe(1);
  });

  it('acota fuera de rango', () => {
    expect(normalizarConfianza(-5)).toBe(0);
    expect(normalizarConfianza(150)).toBe(1);
  });

  it('devuelve 0 para valores no numéricos', () => {
    expect(normalizarConfianza(undefined)).toBe(0);
    expect(normalizarConfianza(null)).toBe(0);
    expect(normalizarConfianza('80')).toBe(0);
    expect(normalizarConfianza(Number.NaN)).toBe(0);
  });
});

describe('construirWorker', () => {
  it('llama a createWorker con la cadena de idiomas y opciones esperadas', async () => {
    let recibido: { idiomas?: string; opciones?: Record<string, unknown> } = {};
    const createWorker = async (
      idiomas: string,
      _oem?: number,
      opciones?: Record<string, unknown>,
    ): Promise<{
      recognize: (b: Uint8Array) => Promise<{ data: { text: string; confidence: number } }>;
      terminate: () => Promise<void>;
    }> => {
      recibido = { idiomas, opciones: opciones ?? {} };
      return {
        recognize: async () => ({ data: { text: 'hola', confidence: 88 } }),
        terminate: async () => undefined,
      };
    };
    const worker = await construirWorker(createWorker, {
      idiomas: ['es', 'en'],
      cacheDir: '/tmp/ocr-cache',
    });
    expect(recibido.idiomas).toBe('spa+eng');
    expect(recibido.opciones?.['langPath']).toBe('/tmp/ocr-cache');
    expect(recibido.opciones?.['cachePath']).toBe('/tmp/ocr-cache');
    expect(recibido.opciones?.['cacheMethod']).toBe('none');
    expect(recibido.opciones?.['gzip']).toBe(false);
    const salida = await worker.recognize(new Uint8Array([0]));
    expect(salida.texto).toBe('hola');
    expect(salida.confianza).toBeCloseTo(0.88, 2);
    await worker.terminate();
  });

  it('devuelve texto vacío si createWorker.recognize no aporta data.text', async () => {
    const createWorker = async (): Promise<{
      recognize: () => Promise<{ data: { text: string; confidence: number } }>;
      terminate: () => Promise<void>;
    }> => ({
      recognize: async () => ({ data: { text: 12345 as unknown as string, confidence: 10 } }),
      terminate: async () => undefined,
    });
    const worker = await construirWorker(createWorker, {
      idiomas: ['es'],
      cacheDir: '/tmp/x',
    });
    const salida = await worker.recognize(new Uint8Array([0]));
    expect(salida.texto).toBe('');
    expect(salida.confianza).toBeCloseTo(0.1, 2);
  });
});

describe('workerFactoryOficial', () => {
  it('falla rápido con OCR_LANGDATA_UNAVAILABLE si los idiomas están vacíos', async () => {
    try {
      await workerFactoryOficial({ idiomas: [], cacheDir: '/tmp/x' });
      throw new Error('No lanzó');
    } catch (e: unknown) {
      expect(esErrorTipado(e)).toBe(true);
      if (esErrorTipado(e)) {
        expect(e.codigo).toBe(CODIGOS_ERROR.OCR_LANGDATA_UNAVAILABLE);
      }
    }
  });
});
