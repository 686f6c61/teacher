/**
 * @module @uni-686f6c61/teacher-kb/ingest/parsers/pdf-digital
 *
 * Parser de PDFs digitales (HU-29) usando `pdfjs-dist@4.10.38`.
 *
 * Nota sobre versionado: se fija la familia 4.x (concretamente 4.10.38)
 * porque pdfjs-dist@5 declara `engines.node: ">=22.13.0 || >=24"` y este
 * monorepo se ejecuta sobre Node 22 LTS
 * (`>=22.0.0 <23`) con
 * `engine-strict=true`. La familia 4.x declara `engines.node: ">=20"` y
 * expone exactamente la misma API que usamos aqui (`getDocument`,
 * `getPage`, `getTextContent`, `legacy/build/pdf.mjs`). Si en el futuro
 * el monorepo certifique otra major de Node, podra subirse a pdfjs-dist@5 sin tocar
 * este parser (ver ADR-013 y F-06).
 *
 * Extrae texto pagina a pagina y devuelve una estructura uniforme. No
 * intenta detectar formulas LaTeX ni tablas: esa labor recae en el
 * chunker (`chunk/semantic.ts`) sobre el texto plano.
 *
 * No se descarga ningun recurso remoto: `disableFontFace=true` y sin
 * `standardFontDataUrl`. Si el PDF requiere fuentes embebidas, pdfjs
 * sustituye por la fuente del sistema. Bajamos `verbosity` a 0 para no
 * emitir el aviso sobre `standardFontDataUrl` (AP-1 perf review): el
 * parser textual no necesita ese recurso y los unicos mensajes que
 * dejamos pasar son errores reales de apertura del PDF.
 *
 */

import { CODIGOS_ERROR, ErrorTipado } from '@uni-686f6c61/core';

export type BackendPdfDigital = 'auto' | 'pdfjs' | 'liteparse';

export interface CajaTextoPdf {
  readonly texto: string;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly fontName?: string;
  readonly fontSize?: number;
  readonly confidence?: number;
}

export interface PaginaPdf {
  readonly numero: number;
  readonly texto: string;
  /** Backend que produjo esta página. Útil para auditoría de ingesta. */
  readonly parser?: 'pdfjs' | 'liteparse';
  /** Dimensiones de la página en puntos PDF cuando el backend las expone. */
  readonly anchura?: number;
  readonly altura?: number;
  /** Elementos de texto con coordenadas. Disponible con LiteParse/pi-docparser. */
  readonly cajasTexto?: ReadonlyArray<CajaTextoPdf>;
}

export interface ResultadoParserPdf {
  readonly paginas: ReadonlyArray<PaginaPdf>;
  /** Texto unificado: paginas separadas por doble salto de linea. */
  readonly texto: string;
  /** Numero total de paginas leidas con exito. */
  readonly totalPaginas: number;
  /** Backend usado finalmente. */
  readonly parser: 'pdfjs' | 'liteparse';
  /** Avisos no bloqueantes, por ejemplo fallback de LiteParse a pdfjs. */
  readonly avisos?: ReadonlyArray<string>;
}

export interface OpcionesParserPdfDigital {
  /**
   * `auto` intenta LiteParse primero y cae a pdfjs si no está disponible.
   * `pdfjs` preserva el comportamiento histórico.
   * `liteparse` falla si LiteParse no puede cargarse.
   */
  readonly backend?: BackendPdfDigital;
  /**
   * En PDFs digitales conviene false: evita ruido de Tesseract y usa la capa
   * textual del PDF. OCR debe activarse solo tras detectar documento escaneado.
   */
  readonly ocrLiteParse?: boolean;
  /** Inyección para tests; evita depender del binario nativo real. */
  readonly liteParseModule?: LiteParseModule;
}

/**
 * Heurística de detección de PDF escaneado (HU-30): un PDF se considera
 * escaneado si la proporción de páginas con menos de `densidadMin`
 * caracteres es ≥ `ratioMinEscaneadas` (defaults: 50 chars, 0.80).
 *
 * Se aplica sobre el resultado de `parsearPdfDigital`: si la heurística
 * dispara, el orquestador deriva al pipeline `pdf-ocr` en lugar de
 * publicar el resultado digital como texto extraído.
 */
export interface OpcionesDeteccionEscaneado {
  readonly densidadMin?: number;
  readonly ratioMinEscaneadas?: number;
}

export const DENSIDAD_MIN_DEFECTO = 50;
export const RATIO_ESCANEADAS_DEFECTO = 0.8;

export function esPdfEscaneado(
  resultado: ResultadoParserPdf,
  opciones: OpcionesDeteccionEscaneado = {},
): boolean {
  const densidadMin = opciones.densidadMin ?? DENSIDAD_MIN_DEFECTO;
  const ratioMin = opciones.ratioMinEscaneadas ?? RATIO_ESCANEADAS_DEFECTO;
  if (resultado.paginas.length === 0) return false;
  const baja = resultado.paginas.filter((p) => p.texto.length < densidadMin).length;
  const ratio = baja / resultado.paginas.length;
  return ratio >= ratioMin;
}

interface ItemTexto {
  readonly str: string;
}

interface TextContent {
  readonly items: ReadonlyArray<{ readonly str?: string }>;
}

interface PdfPage {
  getTextContent(): Promise<TextContent>;
}

interface PdfDocument {
  readonly numPages: number;
  getPage(n: number): Promise<PdfPage>;
}

interface PdfjsModule {
  getDocument(args: {
    data: Uint8Array;
    useSystemFonts?: boolean;
    isEvalSupported?: boolean;
    disableFontFace?: boolean;
    /**
     * Nivel de log de pdfjs: 0 = ERRORS, 1 = WARNINGS, 5 = INFOS.
     * Lo bajamos a 0 para silenciar el aviso `standardFontDataUrl`
     * que aparece cuando el PDF contiene fuentes estandar y pdfjs
     * intenta resolverlas desde una URL que aqui no servimos.
     */
    verbosity?: number;
  }): { readonly promise: Promise<PdfDocument> };
}

export interface LiteParseTextItem {
  readonly text: string;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly fontName?: string;
  readonly fontSize?: number;
  readonly confidence?: number;
}

export interface LiteParsePage {
  readonly pageNum: number;
  readonly width: number;
  readonly height: number;
  readonly text: string;
  readonly textItems: ReadonlyArray<LiteParseTextItem>;
}

export interface LiteParseResult {
  readonly pages: ReadonlyArray<LiteParsePage>;
  readonly text: string;
}

export interface LiteParseInstance {
  parse(input: Uint8Array): Promise<LiteParseResult>;
}

export interface LiteParseModule {
  readonly LiteParse: new (config?: Record<string, unknown>) => LiteParseInstance;
}

let liteParseCache: LiteParseModule | undefined;
async function cargarLiteParse(): Promise<LiteParseModule> {
  if (liteParseCache !== undefined) return liteParseCache;
  const mod = (await import('@llamaindex/liteparse')) as unknown as LiteParseModule;
  liteParseCache = mod;
  return mod;
}

let pdfjsCache: PdfjsModule | undefined;
async function cargarPdfjs(): Promise<PdfjsModule> {
  if (pdfjsCache !== undefined) return pdfjsCache;
  // Import dinamico: pdfjs-dist es ESM puro y pesa varios megas.
  const mod = (await import('pdfjs-dist/legacy/build/pdf.mjs')) as unknown as PdfjsModule;
  pdfjsCache = mod;
  return mod;
}

/**
 * Parsea un buffer PDF y devuelve el texto pagina a pagina.
 *
 * @throws ErrorTipado con codigo INGEST_PDF_INVALIDO si pdfjs no puede
 *   abrir el documento.
 */
export async function parsearPdfDigital(
  buf: Uint8Array,
  opciones: OpcionesParserPdfDigital = {},
): Promise<ResultadoParserPdf> {
  const backend = opciones.backend ?? 'auto';
  if (backend === 'liteparse' || backend === 'auto') {
    try {
      return await parsearPdfConLiteParse(buf, opciones);
    } catch (err) {
      if (backend === 'liteparse') {
        throw new ErrorTipado({
          codigo: CODIGOS_ERROR.INGEST_PDF_INVALIDO,
          mensaje: 'No se ha podido abrir el PDF con LiteParse/pi-docparser',
          metadatos: { detalle: err instanceof Error ? err.message : String(err) },
        });
      }
      const fallback = await parsearPdfConPdfjs(buf);
      return {
        ...fallback,
        avisos: [
          `LiteParse no disponible o falló; se usa pdfjs. Detalle: ${
            err instanceof Error ? err.message : String(err)
          }`,
        ],
      };
    }
  }
  return parsearPdfConPdfjs(buf);
}

async function parsearPdfConPdfjs(buf: Uint8Array): Promise<ResultadoParserPdf> {
  const pdfjs = await cargarPdfjs();
  // pdfjs marca `data` como transferable y vacía el `Uint8Array` del
  // caller tras parsear. Copiamos a un buffer propio para que el
  // caller pueda reutilizar el mismo `buf` después (caso fase 10:
  // el pipeline llama primero a `parsearPdfDigital` para texto y
  // luego a `extraerImagenesPdf` con los mismos bytes).
  const dataCopia = new Uint8Array(buf.length);
  dataCopia.set(buf);
  let doc: PdfDocument;
  try {
    doc = await pdfjs.getDocument({
      data: dataCopia,
      useSystemFonts: false,
      isEvalSupported: false,
      disableFontFace: true,
      // Silencia el warning AP-1 sobre `standardFontDataUrl`: ese
      // recurso solo importa para renderizado visual, y el parser
      // textual no lo necesita. Mantenemos el resto de errores reales.
      verbosity: 0,
    }).promise;
  } catch (err) {
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.INGEST_PDF_INVALIDO,
      mensaje: 'No se ha podido abrir el PDF con pdfjs-dist',
      metadatos: { detalle: err instanceof Error ? err.message : String(err) },
    });
  }
  /** Cota dura anti-DoS (S-M02). LiteParse ya limita a 1000; pdfjs también. */
  const MAX_PAGINAS_PDF = 1000;
  if (doc.numPages > MAX_PAGINAS_PDF) {
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.INGEST_PDF_INVALIDO,
      mensaje: `El PDF declara ${String(doc.numPages)} páginas; el máximo admitido es ${String(MAX_PAGINAS_PDF)}.`,
      metadatos: { numPages: doc.numPages, maxPages: MAX_PAGINAS_PDF },
    });
  }
  const paginas: PaginaPdf[] = [];
  for (let n = 1; n <= doc.numPages; n++) {
    const page = await doc.getPage(n);
    const content = await page.getTextContent();
    const items = content.items.filter((it): it is ItemTexto => typeof it.str === 'string');
    const texto = items
      .map((it) => it.str)
      .join(' ')
      .trim();
    paginas.push({ numero: n, texto, parser: 'pdfjs' });
  }
  const textoUnificado = paginas.map((p) => p.texto).join('\n\n');
  return {
    paginas,
    texto: textoUnificado,
    totalPaginas: paginas.length,
    parser: 'pdfjs',
  };
}

async function parsearPdfConLiteParse(
  buf: Uint8Array,
  opciones: OpcionesParserPdfDigital,
): Promise<ResultadoParserPdf> {
  const mod = opciones.liteParseModule ?? (await cargarLiteParse());
  const Parser = mod.LiteParse;
  const parser = new Parser({
    quiet: true,
    ocrEnabled: opciones.ocrLiteParse ?? false,
    preserveVerySmallText: false,
    maxPages: 1000,
  });
  const datos = new Uint8Array(buf.length);
  datos.set(buf);
  const r = await parser.parse(datos);
  const paginas = r.pages.map((p): PaginaPdf => {
    const cajasTexto = p.textItems.map(
      (item): CajaTextoPdf => ({
        texto: item.text,
        x: item.x,
        y: item.y,
        width: item.width,
        height: item.height,
        ...(item.fontName !== undefined ? { fontName: item.fontName } : {}),
        ...(item.fontSize !== undefined ? { fontSize: item.fontSize } : {}),
        ...(item.confidence !== undefined ? { confidence: item.confidence } : {}),
      }),
    );
    return {
      numero: p.pageNum,
      texto: p.text.trim(),
      parser: 'liteparse',
      anchura: p.width,
      altura: p.height,
      cajasTexto,
    };
  });
  return {
    paginas,
    texto: paginas.map((p) => p.texto).join('\n\n'),
    totalPaginas: paginas.length,
    parser: 'liteparse',
  };
}
