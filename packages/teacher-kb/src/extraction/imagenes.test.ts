/**
 * Tests del extractor de imagenes embebidas en PDF (fase 10, bloque A1).
 *
 * Probamos NUESTRO wrapper sobre `pdfjs-dist`, no la libreria en si. El
 * fixture se construye en runtime con `construirPdfConImagenes` para no
 * versionar binarios. Los datos de pixel son RGB crudos `FlateDecode`,
 * decodificados por pdfjs en Node sin canvas (verificado en sondeo
 * previo).
 *
 * Casos cubiertos (Track A bloque A1):
 *   1. Una imagen.
 *   2. Varias imagenes en la misma pagina y en distintas paginas.
 *   3. PDF sin imagenes.
 *   4. Imagen con matriz de transformacion (escala/posicion no triviales).
 *   5. PDF protegido por contrasena: rechazo tipado.
 */

import { describe, expect, it } from 'vitest';
import { construirPdfConImagenes, construirPdfProtegido } from '../fixtures/pdf-con-imagenes.js';
import { extraerImagenesPdf, type OpcionesExtraccion } from './imagenes.js';

/** 2 pixeles x 2 pixeles RGB rojo/verde/azul/blanco (12 bytes). */
const RGB_2X2: ReadonlyArray<number> = [255, 0, 0, 0, 255, 0, 0, 0, 255, 255, 255, 255];

/** 1x1 RGB negro (3 bytes). */
const RGB_1X1_NEGRO: ReadonlyArray<number> = [0, 0, 0];

describe('extraerImagenesPdf', () => {
  it('extrae una imagen de un PDF de una pagina', async () => {
    const pdf = construirPdfConImagenes([
      {
        imagenes: [{ width: 2, height: 2, rgb: RGB_2X2, cm: [100, 0, 0, 100, 200, 500] }],
      },
    ]);
    const imagenes = await extraerImagenesPdf(pdf);
    expect(imagenes).toHaveLength(1);
    expect(imagenes[0]?.pageIndex).toBe(1);
    expect(imagenes[0]?.mime).toBe('image/png');
    expect(imagenes[0]?.blob.byteLength).toBeGreaterThan(0);
  });

  it('asocia el bbox calculado a partir de la matriz cm', async () => {
    const pdf = construirPdfConImagenes([
      {
        imagenes: [{ width: 2, height: 2, rgb: RGB_2X2, cm: [100, 0, 0, 100, 200, 500] }],
      },
    ]);
    const imagenes = await extraerImagenesPdf(pdf);
    const bbox = imagenes[0]?.bbox;
    expect(bbox?.x).toBe(200);
    expect(bbox?.y).toBe(500);
    expect(bbox?.w).toBe(100);
    expect(bbox?.h).toBe(100);
  });

  it('extrae varias imagenes en la misma pagina', async () => {
    const pdf = construirPdfConImagenes([
      {
        imagenes: [
          { width: 2, height: 2, rgb: RGB_2X2, cm: [50, 0, 0, 50, 10, 10] },
          { width: 1, height: 1, rgb: RGB_1X1_NEGRO, cm: [30, 0, 0, 30, 100, 100] },
        ],
      },
    ]);
    const imagenes = await extraerImagenesPdf(pdf);
    expect(imagenes).toHaveLength(2);
    expect(imagenes.every((i) => i.pageIndex === 1)).toBe(true);
    expect(imagenes[0]?.bbox.w).toBe(50);
    expect(imagenes[1]?.bbox.w).toBe(30);
  });

  it('extrae imagenes de distintas paginas conservando pageIndex', async () => {
    const pdf = construirPdfConImagenes([
      { imagenes: [{ width: 2, height: 2, rgb: RGB_2X2, cm: [10, 0, 0, 10, 0, 0] }] },
      { imagenes: [{ width: 1, height: 1, rgb: RGB_1X1_NEGRO, cm: [20, 0, 0, 20, 0, 0] }] },
    ]);
    const imagenes = await extraerImagenesPdf(pdf);
    expect(imagenes).toHaveLength(2);
    expect(imagenes[0]?.pageIndex).toBe(1);
    expect(imagenes[1]?.pageIndex).toBe(2);
  });

  it('devuelve lista vacia si el PDF no tiene imagenes', async () => {
    const pdf = construirPdfConImagenes([{ imagenes: [] }, { imagenes: [] }]);
    const imagenes = await extraerImagenesPdf(pdf);
    expect(imagenes).toEqual([]);
  });

  it('no se queda bloqueado si pdfjs no materializa un XObject referenciado', async () => {
    const OPS = {
      save: 1,
      restore: 2,
      transform: 3,
      paintImageXObject: 4,
      paintInlineImageXObject: 5,
      paintImageXObjectRepeat: 6,
    };
    const tiendaColgada = {
      has: () => true,
      get: (
        _name: string,
        _callback: (value: { width: number; height: number; data: Uint8Array }) => void,
      ) => {},
    };
    const tiendaVacia = {
      has: () => false,
      get: (
        _name: string,
        _callback: (value: { width: number; height: number; data: Uint8Array }) => void,
      ) => {},
    };
    const pdfjs: NonNullable<OpcionesExtraccion['pdfjs']> = {
      OPS,
      getDocument() {
        return {
          promise: Promise.resolve({
            numPages: 1,
            async getPage() {
              return {
                view: [0, 0, 100, 100],
                rotate: 0,
                objs: tiendaColgada,
                commonObjs: tiendaVacia,
                async getOperatorList() {
                  return {
                    fnArray: [OPS.paintImageXObject],
                    argsArray: [['img-pendiente']],
                  };
                },
              };
            },
          }),
        };
      },
    };
    const imagenes = await extraerImagenesPdf(new Uint8Array([37, 80, 68, 70]), {
      pdfjs,
      resolverImagenTimeoutMs: 5,
      minBboxAreaPt2: 0,
      minBboxDimensionPt: 0,
    });
    expect(imagenes).toEqual([]);
  });

  it('produce hash sha-256 determinista de los bytes PNG', async () => {
    const pdf = construirPdfConImagenes([
      { imagenes: [{ width: 1, height: 1, rgb: RGB_1X1_NEGRO, cm: [10, 0, 0, 10, 0, 0] }] },
    ]);
    const a = await extraerImagenesPdf(pdf);
    const b = await extraerImagenesPdf(pdf);
    expect(a[0]?.hash).toMatch(/^[0-9a-f]{64}$/);
    expect(a[0]?.hash).toBe(b[0]?.hash);
  });

  it('hashes distintos para imagenes distintas', async () => {
    const pdf = construirPdfConImagenes([
      {
        imagenes: [
          { width: 1, height: 1, rgb: RGB_1X1_NEGRO, cm: [10, 0, 0, 10, 0, 0] },
          { width: 2, height: 2, rgb: RGB_2X2, cm: [10, 0, 0, 10, 100, 100] },
        ],
      },
    ]);
    const imagenes = await extraerImagenesPdf(pdf);
    expect(imagenes[0]?.hash).not.toBe(imagenes[1]?.hash);
  });

  it('admite páginas con `lineasTexto` ademas de imagenes (mixto multimodal)', async () => {
    const { parsearPdfDigital } = await import('../ingest/parsers/pdf-digital.js');
    const pdf = construirPdfConImagenes([
      {
        lineasTexto: ['Tema 1: A*', 'Diagrama del grafo a continuacion.'],
        imagenes: [{ width: 2, height: 2, rgb: RGB_2X2, cm: [50, 0, 0, 50, 100, 500] }],
      },
    ]);
    // El extractor de imagenes sigue funcionando.
    const imagenes = await extraerImagenesPdf(pdf);
    expect(imagenes).toHaveLength(1);
    expect(imagenes[0]?.bbox.w).toBe(50);
    // Y el parser de texto extrae las lineas.
    const txt = await parsearPdfDigital(pdf);
    expect(txt.texto).toContain('Tema 1');
    expect(txt.texto).toContain('A*');
    expect(txt.texto).toContain('Diagrama');
  });

  it('respeta una matriz cm con rotacion: bbox cubre la huella del operador', async () => {
    // cm con rotacion de 90 grados: [0, 80, -80, 0, 200, 100].
    // El bbox de la imagen unitaria (0..1, 0..1) tras esa transformacion
    // ocupa el rectangulo [200-80, 100, 200, 100+80] en user space.
    const pdf = construirPdfConImagenes([
      {
        imagenes: [{ width: 2, height: 2, rgb: RGB_2X2, cm: [0, 80, -80, 0, 200, 100] }],
      },
    ]);
    const imagenes = await extraerImagenesPdf(pdf);
    const bbox = imagenes[0]?.bbox;
    expect(bbox?.x).toBeCloseTo(120, 3);
    expect(bbox?.y).toBeCloseTo(100, 3);
    expect(bbox?.w).toBeCloseTo(80, 3);
    expect(bbox?.h).toBeCloseTo(80, 3);
  });

  it('rechaza un PDF protegido por contrasena con codigo INGEST_PDF_PROTEGIDO', async () => {
    const pdf = construirPdfProtegido();
    await expect(extraerImagenesPdf(pdf)).rejects.toMatchObject({
      codigo: 'INGEST_PDF_PROTEGIDO',
    });
  });

  it('rechaza buffer no-PDF con codigo INGEST_PDF_INVALIDO', async () => {
    const basura = new Uint8Array([1, 2, 3, 4, 5]);
    await expect(extraerImagenesPdf(basura)).rejects.toMatchObject({
      codigo: 'INGEST_PDF_INVALIDO',
    });
  });
});
