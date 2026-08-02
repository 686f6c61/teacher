/**
 * Tests de integración del pipeline pdf-ocr completo.
 *
 * Todo se mockea: renderer de páginas, workerFactory de tesseract.js y
 * fetch (vía manifest con SELLO_PLACEHOLDER). No se descarga ningún
 * modelo real ni se invoca a tesseract.js de verdad.
 */

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CODIGOS_ERROR, esErrorTipado } from '@uni-686f6c61/core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { parsearPdfOcr } from './index.js';
import type { ImagenPagina, ManifestLangdata, OpcionesOcr, WorkerTesseract } from './tipos.js';
import { SELLO_PLACEHOLDER } from './tipos.js';

const URL_SPA = 'https://github.com/tesseract-ocr/tessdata_fast/raw/main/spa.traineddata';
const URL_ENG = 'https://github.com/tesseract-ocr/tessdata_fast/raw/main/eng.traineddata';
const URL_CAT = 'https://github.com/tesseract-ocr/tessdata_fast/raw/main/cat.traineddata';

const MANIFEST_PLACEHOLDER: ManifestLangdata = {
  spa: { url: URL_SPA, sha256: SELLO_PLACEHOLDER },
  eng: { url: URL_ENG, sha256: SELLO_PLACEHOLDER },
  cat: { url: URL_CAT, sha256: SELLO_PLACEHOLDER },
};

function rendererMock(
  numPaginas: number,
): (datos: Uint8Array) => Promise<ReadonlyArray<ImagenPagina>> {
  return async (_datos: Uint8Array): Promise<ReadonlyArray<ImagenPagina>> => {
    const imgs: ImagenPagina[] = [];
    for (let i = 1; i <= numPaginas; i++) {
      imgs.push({ numero: i, bytes: new Uint8Array([0]), anchura: 100, altura: 100 });
    }
    return imgs;
  };
}

function workerMock(
  salidaPorPagina: ReadonlyArray<{ texto: string; confianza: number }>,
): WorkerTesseract {
  let i = 0;
  return {
    async recognize(): Promise<{ texto: string; confianza: number }> {
      const s = salidaPorPagina[i] ?? { texto: '', confianza: 0 };
      i++;
      return s;
    },
    async terminate(): Promise<void> {
      return undefined;
    },
  };
}

function fetchOk(bytesPorUrl: Map<string, Uint8Array>): typeof fetch {
  return (async (url: unknown): Promise<Response> => {
    const b = bytesPorUrl.get(String(url)) ?? new Uint8Array([0]);
    return new Response(b, { status: 200 });
  }) as typeof fetch;
}

function modeloFake(seed: number, tamano = 120_000): Uint8Array {
  return Uint8Array.from({ length: tamano }, (_, i) => (seed + i) % 251);
}

describe('parsearPdfOcr (pipeline integración)', () => {
  let cacheDir: string;

  beforeEach(() => {
    cacheDir = mkdtempSync(join(tmpdir(), 'ocr-pipeline-test-'));
  });

  afterEach(() => {
    rmSync(cacheDir, { recursive: true, force: true });
  });

  it('produce páginas con texto, idioma, calidad y estado', async () => {
    const textoEs =
      'El capitulo uno es una introduccion al algebra y la matematica. ' +
      'Una definicion precisa de un teorema con su demostracion completa.';
    const opciones: OpcionesOcr = {
      idiomas: ['es', 'en', 'ca'],
      cacheDir,
      fetch: fetchOk(
        new Map([
          [URL_SPA, modeloFake(1)],
          [URL_ENG, modeloFake(2)],
          [URL_CAT, modeloFake(3)],
        ]),
      ),
      manifest: MANIFEST_PLACEHOLDER,
      renderPaginas: rendererMock(2),
      workerFactory: async () =>
        workerMock([
          { texto: textoEs, confianza: 0.9 },
          { texto: textoEs, confianza: 0.92 },
        ]),
    };
    const r = await parsearPdfOcr(new Uint8Array([0]), opciones);
    expect(r.totalPaginas).toBe(2);
    expect(r.paginas[0]?.texto).toContain('algebra');
    expect(r.paginas[0]?.idioma).toBe('es');
    expect(r.paginas[0]?.estado).toBe('ok');
    expect(r.idiomaDominante).toBe('es');
    expect(r.necesitaRevision).toBe(false);
    expect(r.texto).toContain('algebra');
  });

  it('marca needs_review cuando una página es basura', async () => {
    const basura = '~~~ qwxz ^^^|||~~~ qpwxz kjvbm nyzqxp';
    const buena = 'el algebra y la matematica son una rama del conocimiento que estudia la teoria';
    const opciones: OpcionesOcr = {
      idiomas: ['es'],
      cacheDir,
      fetch: fetchOk(new Map([[URL_SPA, modeloFake(1)]])),
      manifest: MANIFEST_PLACEHOLDER,
      renderPaginas: rendererMock(2),
      workerFactory: async () =>
        workerMock([
          { texto: buena, confianza: 0.9 },
          { texto: basura, confianza: 0.3 },
        ]),
    };
    const r = await parsearPdfOcr(new Uint8Array([0]), opciones);
    expect(r.necesitaRevision).toBe(true);
    expect(r.paginas[1]?.estado).toBe('needs_review');
  });

  it('lanza OCR_NO_TEXT_EXTRACTED si tesseract devuelve todo vacío', async () => {
    const opciones: OpcionesOcr = {
      idiomas: ['es'],
      cacheDir,
      fetch: fetchOk(new Map([[URL_SPA, modeloFake(1)]])),
      manifest: MANIFEST_PLACEHOLDER,
      renderPaginas: rendererMock(2),
      workerFactory: async () =>
        workerMock([
          { texto: '', confianza: 0 },
          { texto: '   ', confianza: 0 },
        ]),
    };
    try {
      await parsearPdfOcr(new Uint8Array([0]), opciones);
      throw new Error('No lanzó');
    } catch (e: unknown) {
      expect(esErrorTipado(e)).toBe(true);
      if (esErrorTipado(e)) {
        expect(e.codigo).toBe(CODIGOS_ERROR.OCR_NO_TEXT_EXTRACTED);
      }
    }
  });

  it('respeta el umbral personalizado', async () => {
    const texto = 'el algebra es una rama de la matematica con teoria propia';
    const opciones: OpcionesOcr = {
      idiomas: ['es'],
      cacheDir,
      fetch: fetchOk(new Map([[URL_SPA, modeloFake(1)]])),
      manifest: MANIFEST_PLACEHOLDER,
      umbralCalidad: 0.99,
      renderPaginas: rendererMock(1),
      workerFactory: async () => workerMock([{ texto, confianza: 0.9 }]),
    };
    const r = await parsearPdfOcr(new Uint8Array([0]), opciones);
    expect(r.necesitaRevision).toBe(true);
  });

  it('lanza OCR_LANGDATA_CHECKSUM_MISMATCH cuando el sello no coincide', async () => {
    const selloIncorrecto = 'deadbeef'.repeat(8);
    const manifest: ManifestLangdata = {
      spa: { url: URL_SPA, sha256: selloIncorrecto },
      eng: { url: URL_ENG, sha256: SELLO_PLACEHOLDER },
      cat: { url: URL_CAT, sha256: SELLO_PLACEHOLDER },
    };
    const opciones: OpcionesOcr = {
      idiomas: ['es'],
      cacheDir,
      fetch: fetchOk(new Map([[URL_SPA, modeloFake(99)]])),
      manifest,
      renderPaginas: rendererMock(1),
      workerFactory: async () => workerMock([{ texto: 'hola', confianza: 0.9 }]),
    };
    try {
      await parsearPdfOcr(new Uint8Array([0]), opciones);
      throw new Error('No lanzó');
    } catch (e: unknown) {
      expect(esErrorTipado(e)).toBe(true);
      if (esErrorTipado(e)) {
        expect(e.codigo).toBe(CODIGOS_ERROR.OCR_LANGDATA_CHECKSUM_MISMATCH);
      }
    }
  });

  it('rechaza idiomas vacíos al construir el pipeline', async () => {
    const opciones: OpcionesOcr = {
      idiomas: [],
      cacheDir,
      manifest: MANIFEST_PLACEHOLDER,
      renderPaginas: rendererMock(1),
      workerFactory: async () => workerMock([{ texto: 'x', confianza: 0.5 }]),
    };
    try {
      await parsearPdfOcr(new Uint8Array([0]), opciones);
      throw new Error('No lanzó');
    } catch (e: unknown) {
      expect(esErrorTipado(e)).toBe(true);
    }
  });
});
