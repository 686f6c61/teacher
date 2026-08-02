/**
 * @module @uni-686f6c61/teacher-kb/ingest/parsers/pdf-ocr/render-paginas
 *
 * Rasterizado de páginas PDF a imagen PNG para pasar a Tesseract.
 *
 * IMPORTANTE: `pdfjs-dist` requiere un backend de canvas para renderizar
 * páginas a bitmap. El paquete declara `@napi-rs/canvas` como dependencia
 * opcional y solo lo carga de forma perezosa cuando entra el flujo OCR. Si la
 * plataforma no trae binario compatible, se lanza `OCR_LANGDATA_UNAVAILABLE`
 * con un mensaje accionable.
 *
 * Los tests del módulo siempre inyectan un renderer mockeado: no se
 * descarga nada ni se invoca al canvas real desde Vitest.
 *
 */

import { CODIGOS_ERROR, ErrorTipado, esErrorTipado } from '@uni-686f6c61/core';
import type { ImagenPagina } from './tipos.js';

export type RendererPdf = (datos: Uint8Array) => Promise<ReadonlyArray<ImagenPagina>>;

interface ViewportPdfjs {
  readonly width: number;
  readonly height: number;
}

interface PaginaPdfjs {
  getViewport(args: { scale: number }): ViewportPdfjs;
  render(args: { canvasContext: unknown; viewport: ViewportPdfjs }): {
    readonly promise: Promise<void>;
  };
}

interface DocPdfjs {
  readonly numPages: number;
  getPage(n: number): Promise<PaginaPdfjs>;
}

interface PdfjsModule {
  getDocument(args: { data: Uint8Array }): { readonly promise: Promise<DocPdfjs> };
}

interface CanvasNode {
  readonly width: number;
  readonly height: number;
  getContext(tipo: '2d'): unknown;
  toBuffer(mime: 'image/png'): Uint8Array;
}

interface NapiCanvasModule {
  createCanvas(w: number, h: number): CanvasNode;
}

/**
 * Rasteriza un documento PDF cargado con pdfjs-dist a una lista de
 * imágenes PNG usando un módulo de canvas inyectado.
 *
 * Separado en una función pura para que los tests cubran toda la
 * lógica de iteración y troceado de viewports sin depender del binario
 * nativo de canvas en CI.
 */
export async function rasterizarConCanvas(
  doc: DocPdfjs,
  napi: NapiCanvasModule,
): Promise<ReadonlyArray<ImagenPagina>> {
  const paginas: ImagenPagina[] = [];
  for (let n = 1; n <= doc.numPages; n++) {
    const page = await doc.getPage(n);
    const viewport = page.getViewport({ scale: 2 });
    const canvas = napi.createCanvas(Math.ceil(viewport.width), Math.ceil(viewport.height));
    const ctx = canvas.getContext('2d');
    await page.render({ canvasContext: ctx, viewport }).promise;
    const bytes = canvas.toBuffer('image/png');
    paginas.push({
      numero: n,
      bytes,
      anchura: canvas.width,
      altura: canvas.height,
    });
  }
  return paginas;
}

async function cargarPdfjs(): Promise<PdfjsModule> {
  try {
    return (await import('pdfjs-dist/legacy/build/pdf.mjs')) as unknown as PdfjsModule;
  } catch (causa: unknown) {
    const causaTipo = causa instanceof Error ? causa.constructor.name : typeof causa;
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.OCR_LANGDATA_UNAVAILABLE,
      mensaje: 'No se ha podido cargar pdfjs-dist para rasterizar PDFs',
      metadatos: { causaTipo },
    });
  }
}

async function cargarCanvas(): Promise<NapiCanvasModule> {
  try {
    // Import por string para no exigir la dependencia opcional.
    const nombreModulo = '@napi-rs/canvas';
    return (await import(nombreModulo)) as unknown as NapiCanvasModule;
  } catch (causa: unknown) {
    const causaTipo = causa instanceof Error ? causa.constructor.name : typeof causa;
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.OCR_LANGDATA_UNAVAILABLE,
      mensaje:
        'El backend de canvas (@napi-rs/canvas) no está disponible. ' +
        'Instálalo en el host o inyecta un renderer en OpcionesOcr.renderPaginas para tests.',
      metadatos: { dependencia: '@napi-rs/canvas', causaTipo },
    });
  }
}

async function rendererOficial(datos: Uint8Array): Promise<ReadonlyArray<ImagenPagina>> {
  const pdfjs = await cargarPdfjs();
  const napi = await cargarCanvas();
  try {
    const doc = await pdfjs.getDocument({ data: datos }).promise;
    return await rasterizarConCanvas(doc, napi);
  } catch (causa: unknown) {
    if (esErrorTipado(causa)) throw causa;
    const causaTipo = causa instanceof Error ? causa.constructor.name : typeof causa;
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.INGEST_PDF_INVALIDO,
      mensaje: 'No se ha podido rasterizar el PDF para OCR',
      causa,
      metadatos: { causaTipo },
    });
  }
}

export async function renderPaginasPdf(
  datos: Uint8Array,
  renderer?: RendererPdf,
): Promise<ReadonlyArray<ImagenPagina>> {
  const fn = renderer ?? rendererOficial;
  return fn(datos);
}
