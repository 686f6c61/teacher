/**
 * Tests del renderer de páginas PDF.
 *
 * Cubrimos:
 *
 * 1. Camino feliz de `rasterizarConCanvas`: con un `DocPdfjs` y un
 *    `NapiCanvasModule` mockeados, produce la lista esperada de
 *    `ImagenPagina` con numero, anchura, altura y bytes PNG simulados.
 * 2. `renderPaginasPdf` cuando se inyecta un renderer custom: lo invoca
 *    directamente sin tocar el oficial.
 * 3. `renderPaginasPdf` sin renderer tipa como `INGEST_PDF_INVALIDO`
 *    un buffer que no puede abrirse como PDF.
 */

import { CODIGOS_ERROR, esErrorTipado } from '@uni-686f6c61/core';
import { describe, expect, it } from 'vitest';
import { construirPdfMinimo } from '../../../fixtures/pdf-minimo.js';
import { rasterizarConCanvas, renderPaginasPdf } from './render-paginas.js';
import type { ImagenPagina } from './tipos.js';

function mockDoc(numPages: number): {
  numPages: number;
  getPage: (n: number) => Promise<{
    getViewport: () => { width: number; height: number };
    render: () => { promise: Promise<void> };
  }>;
} {
  return {
    numPages,
    getPage: async (_n: number) => ({
      getViewport: () => ({ width: 100, height: 200 }),
      render: () => ({ promise: Promise.resolve() }),
    }),
  };
}

function mockCanvas(bytesPng: Uint8Array): {
  createCanvas: (
    w: number,
    h: number,
  ) => {
    width: number;
    height: number;
    getContext: () => Record<string, unknown>;
    toBuffer: () => Uint8Array;
  };
} {
  return {
    createCanvas: (w: number, h: number) => ({
      width: w,
      height: h,
      getContext: () => ({}),
      toBuffer: () => bytesPng,
    }),
  };
}

describe('rasterizarConCanvas', () => {
  it('produce una imagen por página con dimensiones y bytes', async () => {
    const png = new Uint8Array([137, 80, 78, 71]);
    const r = await rasterizarConCanvas(mockDoc(3), mockCanvas(png));
    expect(r).toHaveLength(3);
    for (let i = 0; i < r.length; i++) {
      expect(r[i]?.numero).toBe(i + 1);
      expect(r[i]?.bytes.length).toBe(png.length);
      expect(r[i]?.anchura).toBe(100);
      expect(r[i]?.altura).toBe(200);
    }
  });

  it('soporta documentos de una sola página', async () => {
    const png = new Uint8Array([0]);
    const r = await rasterizarConCanvas(mockDoc(1), mockCanvas(png));
    expect(r).toHaveLength(1);
    expect(r[0]?.numero).toBe(1);
  });

  it('soporta documentos sin páginas (numPages=0)', async () => {
    const png = new Uint8Array([0]);
    const r = await rasterizarConCanvas(mockDoc(0), mockCanvas(png));
    expect(r).toEqual([]);
  });
});

describe('renderPaginasPdf', () => {
  it('usa el renderer inyectado cuando se pasa explícitamente', async () => {
    const renderer = async (_d: Uint8Array): Promise<ReadonlyArray<ImagenPagina>> => [
      { numero: 1, bytes: new Uint8Array([1, 2, 3]), anchura: 100, altura: 200 },
      { numero: 2, bytes: new Uint8Array([4, 5, 6]), anchura: 100, altura: 200 },
    ];
    const r = await renderPaginasPdf(new Uint8Array([0]), renderer);
    expect(r).toHaveLength(2);
    expect(r[0]?.numero).toBe(1);
    expect(r[0]?.anchura).toBe(100);
  });

  it('rasteriza un PDF real a PNG con el backend oficial', async () => {
    const pdf = construirPdfMinimo([['Pagina uno'], ['Pagina dos']]);
    const r = await renderPaginasPdf(pdf);
    expect(r.map((p) => p.numero)).toEqual([1, 2]);
    for (const pagina of r) {
      expect(pagina.anchura).toBeGreaterThan(0);
      expect(pagina.altura).toBeGreaterThan(0);
      expect([...pagina.bytes.slice(0, 8)]).toEqual([137, 80, 78, 71, 13, 10, 26, 10]);
    }
  });

  it('cae con INGEST_PDF_INVALIDO si el renderer oficial recibe un PDF inválido', async () => {
    try {
      await renderPaginasPdf(new Uint8Array([37, 80, 68, 70, 45, 49, 46, 52]));
      throw new Error('Esperaba ErrorTipado');
    } catch (e: unknown) {
      expect(esErrorTipado(e)).toBe(true);
      if (esErrorTipado(e)) {
        expect(e.codigo).toBe(CODIGOS_ERROR.INGEST_PDF_INVALIDO);
      }
    }
  });
});
