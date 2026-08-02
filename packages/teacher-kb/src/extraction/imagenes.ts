/**
 * @module @uni-686f6c61/teacher-kb/extraction/imagenes
 *
 * Extractor de imagenes embebidas en PDFs (fase 10, bloque A1).
 *
 * Usa `pdfjs-dist@4.10.38` (la misma version que el parser textual,
 * ver `ingest/parsers/pdf-digital.ts`) para iterar las paginas y leer
 * la lista de operadores. Cuando aparece `OPS.paintImageXObject` (o
 * `paintInlineImageXObject`), resuelve el XObject correspondiente
 * desde `page.objs` o `page.commonObjs` y emite un registro tipado
 * `ImagenExtraida` con:
 *
 *   - `pageIndex` (1-indexed, consistente con el parser textual).
 *   - `bbox` calculado a partir de la matriz CTM acumulada
 *     (`q`/`Q` + `transform`) en el momento del operador.
 *   - `mime: 'image/png'` y `blob` con los bytes PNG codificados
 *     desde el RGB(A) que entrega pdfjs.
 *   - `hash` SHA-256 hex de los bytes PNG (deduplicacion estable).
 *
 * **Sin dependencias nuevas:** los datos de pixel se codifican a PNG
 * con un encoder minimo nativo (`zlib` + CRC32 manual), suficiente
 * para imagenes RGB/RGBA/escala-de-grises decodificadas por pdfjs.
 *
 * **PDFs protegidos:** si `pdfjs-dist` lanza `PasswordException`
 * (codigo 1 NEED_PASSWORD o 2 INCORRECT_PASSWORD), se traduce a
 * `INGEST_PDF_PROTEGIDO`. Cualquier otro fallo de apertura se traduce
 * a `INGEST_PDF_INVALIDO`.
 *
 * @see packages/teacher-kb/src/ingest/parsers/pdf-digital.ts
 */

import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';
import { deflateSync } from 'node:zlib';
import { CODIGOS_ERROR, ErrorTipado } from '@uni-686f6c61/core';

export interface BboxImagen {
  /** Coordenada X en user space PDF (origen abajo-izquierda). */
  readonly x: number;
  /** Coordenada Y en user space PDF (origen abajo-izquierda). */
  readonly y: number;
  /** Ancho ocupado por la imagen tras aplicar la matriz CTM. */
  readonly w: number;
  /** Alto ocupado por la imagen tras aplicar la matriz CTM. */
  readonly h: number;
}

export interface ImagenExtraida {
  /** Numero de pagina 1-indexed (igual que `pdf-digital.ts`). */
  readonly pageIndex: number;
  /** Bbox en user space del PDF. */
  readonly bbox: BboxImagen;
  /** Tipo MIME del blob emitido. Siempre `image/png` en esta fase. */
  readonly mime: 'image/png';
  /** Bytes PNG codificados desde la imagen decodificada por pdfjs. */
  readonly blob: Uint8Array;
  /** SHA-256 hex de `blob`. Determinista. */
  readonly hash: string;
}

// ---------- Tipado minimo de pdfjs-dist ---------------------------------

/** Lo unico que necesitamos de PageProxy.objs: get(name, callback). */
interface ObjeAsincrono {
  get(name: string, callback: (value: ImagenPdfJs) => void): void;
  has?(name: string): boolean;
}

interface PageProxy {
  readonly view: ReadonlyArray<number>;
  readonly rotate: number;
  readonly objs: ObjeAsincrono;
  readonly commonObjs: ObjeAsincrono;
  getOperatorList(): Promise<PdfOperatorList>;
}

interface PdfDocument {
  readonly numPages: number;
  getPage(n: number): Promise<PageProxy>;
}

interface PdfOperatorList {
  readonly fnArray: ReadonlyArray<number>;
  readonly argsArray: ReadonlyArray<ReadonlyArray<unknown>>;
}

interface OPSMap {
  readonly save: number;
  readonly restore: number;
  readonly transform: number;
  readonly paintImageXObject: number;
  readonly paintInlineImageXObject: number;
  readonly paintImageXObjectRepeat: number;
}

interface PasswordExceptionLike {
  readonly name?: string;
  readonly code?: number;
  readonly message?: string;
}

interface PdfjsModule {
  getDocument(args: {
    data: Uint8Array;
    useSystemFonts?: boolean;
    isEvalSupported?: boolean;
    disableFontFace?: boolean;
    verbosity?: number;
  }): { readonly promise: Promise<PdfDocument> };
  readonly OPS: OPSMap;
}

/**
 * Lo que pdfjs deposita en `objs` para un XObject Image en Node sin
 * canvas: pixel array crudo. `kind` codifica el formato:
 *   1 = GRAYSCALE_1BPP (datos en bits, NO usado por el fixture).
 *   2 = RGB_24BPP (3 bytes por pixel, lo habitual).
 *   3 = RGBA_32BPP (4 bytes por pixel).
 *
 * Para JPEG embebidos sin decodificar (modo `chunks` de pdfjs en
 * versiones recientes), pdfjs entregaria un objeto distinto. Hoy esta
 * fase solo cubre el caso `kind in {1,2,3}`: el flujo de ingesta de
 * fase 10 acepta esta limitacion (los JPEG se cubriran cuando el
 * pipeline de descripcion LLM detecte una imagen con `kind = 0`).
 */
interface ImagenPdfJs {
  readonly width: number;
  readonly height: number;
  readonly kind?: number;
  readonly data: Uint8Array | Uint8ClampedArray;
}

let pdfjsCache: PdfjsModule | undefined;
async function cargarPdfjs(): Promise<PdfjsModule> {
  if (pdfjsCache !== undefined) return pdfjsCache;
  const mod = (await import('pdfjs-dist/legacy/build/pdf.mjs')) as unknown as PdfjsModule;
  pdfjsCache = mod;
  return mod;
}

// ---------- Logica de matrices CTM (3x3 en formato PDF [a b c d e f]) ---

type Matriz = readonly [number, number, number, number, number, number];

/** Identidad: equivalente a `cm` neutro. */
const MATRIZ_IDENTIDAD: Matriz = [1, 0, 0, 1, 0, 0];

/**
 * Multiplica dos matrices PDF en el orden CTM_nuevo = current * applied.
 * Equivale a aplicar `applied` despues de `current` en el espacio del
 * documento (semantica de `cm` en PDF).
 */
function multiplicarMatrices(current: Matriz, applied: Matriz): Matriz {
  const [a1, b1, c1, d1, e1, f1] = current;
  const [a2, b2, c2, d2, e2, f2] = applied;
  return [
    a2 * a1 + b2 * c1,
    a2 * b1 + b2 * d1,
    c2 * a1 + d2 * c1,
    c2 * b1 + d2 * d1,
    e2 * a1 + f2 * c1 + e1,
    e2 * b1 + f2 * d1 + f1,
  ];
}

/**
 * Calcula el bbox alineado a ejes del cuadrado unitario (0..1, 0..1)
 * transformado por una matriz CTM. Esto es el bbox real que ocupa
 * cualquier XObject Image en user space PDF, porque pdfjs normaliza
 * el espacio de la imagen a 1x1 antes de aplicar la matriz.
 */
function bboxDeCm(ctm: Matriz): BboxImagen {
  const [a, b, c, d, e, f] = ctm;
  // Cuatro esquinas del cuadrado unitario transformadas por el CTM.
  const xs: ReadonlyArray<number> = [e, a + e, c + e, a + c + e];
  const ys: ReadonlyArray<number> = [f, b + f, d + f, b + d + f];
  let minX = xs[0] ?? 0;
  let minY = ys[0] ?? 0;
  let maxX = minX;
  let maxY = minY;
  for (let i = 0; i < 4; i++) {
    const xi = xs[i] ?? 0;
    const yi = ys[i] ?? 0;
    if (xi < minX) minX = xi;
    if (yi < minY) minY = yi;
    if (xi > maxX) maxX = xi;
    if (yi > maxY) maxY = yi;
  }
  return {
    x: minX,
    y: minY,
    w: maxX - minX,
    h: maxY - minY,
  };
}

// ---------- PNG encoder minimo nativo -----------------------------------

const TABLA_CRC32: Uint32Array = (() => {
  const tabla = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) === 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    tabla[n] = c >>> 0;
  }
  return tabla;
})();

function crc32(datos: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < datos.length; i++) {
    const byte = datos[i] ?? 0;
    c = (TABLA_CRC32[(c ^ byte) & 0xff] ?? 0) ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function escribirUint32BE(buf: Buffer, valor: number, offset: number): void {
  buf.writeUInt32BE(valor >>> 0, offset);
}

function chunkPng(tipo: string, datos: Uint8Array): Uint8Array {
  const cabecera = Buffer.alloc(8);
  escribirUint32BE(cabecera, datos.length, 0);
  cabecera.write(tipo, 4, 'latin1');
  const cuerpo = Buffer.concat([cabecera.subarray(4), Buffer.from(datos)]);
  const crc = Buffer.alloc(4);
  escribirUint32BE(crc, crc32(cuerpo), 0);
  return new Uint8Array(Buffer.concat([cabecera, Buffer.from(datos), crc]));
}

/**
 * Codifica un array de pixeles a PNG sin perdida. `canalesEntrada`
 * indica si los pixeles vienen como 3 (RGB) o 4 (RGBA) bytes por
 * pixel. El PNG resultante usa color type 2 (RGB) o 6 (RGBA).
 */
function codificarPng(
  width: number,
  height: number,
  canalesEntrada: 3 | 4,
  pixeles: Uint8Array | Uint8ClampedArray,
): Uint8Array {
  if (pixeles.length !== width * height * canalesEntrada) {
    throw new Error(
      `codificarPng: tamaño pixeles=${pixeles.length} no coincide con ` +
        `width*height*canales=${width * height * canalesEntrada}`,
    );
  }
  // Cuerpo IDAT: una fila por linea con byte de filtro 0 (None) al inicio.
  const stride = width * canalesEntrada;
  const cuerpoSinFiltrar = Buffer.alloc(height * (stride + 1));
  for (let y = 0; y < height; y++) {
    cuerpoSinFiltrar[y * (stride + 1)] = 0;
    const dst = y * (stride + 1) + 1;
    for (let i = 0; i < stride; i++) {
      cuerpoSinFiltrar[dst + i] = pixeles[y * stride + i] ?? 0;
    }
  }
  const idatComprimido = deflateSync(cuerpoSinFiltrar);

  const tipoColor = canalesEntrada === 4 ? 6 : 2;
  const ihdr = Buffer.alloc(13);
  escribirUint32BE(ihdr, width, 0);
  escribirUint32BE(ihdr, height, 4);
  ihdr[8] = 8; // profundidad de bits
  ihdr[9] = tipoColor; // 2=RGB, 6=RGBA
  ihdr[10] = 0; // compresion (deflate)
  ihdr[11] = 0; // filtro
  ihdr[12] = 0; // interlace
  const firma = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  return new Uint8Array(
    Buffer.concat([
      firma,
      Buffer.from(chunkPng('IHDR', new Uint8Array(ihdr))),
      Buffer.from(chunkPng('IDAT', new Uint8Array(idatComprimido))),
      Buffer.from(chunkPng('IEND', new Uint8Array(0))),
    ]),
  );
}

/**
 * Convierte el `data` que entrega pdfjs a (canales, pixeles). Para
 * `kind = RGB_24BPP (2)` los datos ya son 3 bytes por pixel; para
 * `kind = RGBA_32BPP (3)` son 4 bytes por pixel. `kind = 1` (1-bit
 * gris) lo expandimos a RGB para emitir un PNG estandar consumible
 * por cualquier LLM multimodal sin trucos.
 */
function pixelesAPng(img: ImagenPdfJs): {
  readonly canales: 3 | 4;
  readonly pixeles: Uint8Array;
} {
  const totalPixeles = img.width * img.height;
  if (img.kind === 3) {
    // RGBA_32BPP
    if (img.data.length === totalPixeles * 4) {
      return { canales: 4, pixeles: new Uint8Array(img.data) };
    }
  }
  if (img.kind === 2 || img.data.length === totalPixeles * 3) {
    // RGB_24BPP
    return { canales: 3, pixeles: new Uint8Array(img.data) };
  }
  if (img.kind === 1 || img.data.length === Math.ceil(totalPixeles / 8)) {
    // GRAYSCALE_1BPP: cada bit es un pixel.
    const expandido = new Uint8Array(totalPixeles * 3);
    for (let i = 0; i < totalPixeles; i++) {
      const byte = img.data[Math.floor(i / 8)] ?? 0;
      const bit = (byte >> (7 - (i % 8))) & 1;
      const valor = bit === 1 ? 0 : 255;
      expandido[i * 3] = valor;
      expandido[i * 3 + 1] = valor;
      expandido[i * 3 + 2] = valor;
    }
    return { canales: 3, pixeles: expandido };
  }
  // Caso de fallback: tratamos el buffer como RGB si la longitud encaja.
  if (img.data.length === totalPixeles * 3) {
    return { canales: 3, pixeles: new Uint8Array(img.data) };
  }
  throw new ErrorTipado({
    codigo: CODIGOS_ERROR.INGEST_PDF_INVALIDO,
    mensaje:
      'Imagen embebida con formato no soportado en esta fase ' +
      `(kind=${String(img.kind)}, data.length=${img.data.length}, ` +
      `${img.width}x${img.height}). El extractor admite RGB/RGBA/1-bit.`,
  });
}

// ---------- Resolucion de objetos pdfjs como promesa --------------------

async function resolverImagen(
  page: PageProxy,
  nombre: string,
  timeoutMs: number,
): Promise<ImagenPdfJs | undefined> {
  const local = await resolverImagenEnTienda(page.objs, nombre, timeoutMs);
  if (local !== undefined) return local;
  return resolverImagenEnTienda(page.commonObjs, nombre, timeoutMs);
}

function resolverImagenEnTienda(
  tienda: ObjeAsincrono,
  nombre: string,
  timeoutMs: number,
): Promise<ImagenPdfJs | undefined> {
  return new Promise((resolve) => {
    let resuelto = false;
    const terminar = (valor: ImagenPdfJs | undefined): void => {
      if (resuelto) return;
      resuelto = true;
      clearTimeout(timer);
      resolve(valor);
    };
    const timer = setTimeout(() => terminar(undefined), timeoutMs);
    try {
      tienda.get(nombre, terminar);
    } catch {
      terminar(undefined);
    }
  });
}

// ---------- API publica -------------------------------------------------

export interface OpcionesExtraccion {
  /** Inyectable para tests; en produccion se usa el global de pdfjs. */
  readonly pdfjs?: PdfjsModule;
  /**
   * Tiempo máximo para esperar a que pdfjs entregue un XObject de imagen.
   * Algunos PDFs reales referencian recursos que pdfjs no materializa en
   * Node sin renderizado completo; la ingesta no debe quedarse bloqueada.
   */
  readonly resolverImagenTimeoutMs?: number;
  /** Máximo de candidatos visuales que se intentan resolver por PDF. */
  readonly maxCandidatosPorPdf?: number;
  /** Máximo de candidatos visuales que se intentan resolver por página. */
  readonly maxCandidatosPorPagina?: number;
  /** Dimensión mínima del bbox en puntos PDF para tratarlo como figura. */
  readonly minBboxDimensionPt?: number;
  /** Área mínima del bbox en puntos PDF para tratarlo como figura. */
  readonly minBboxAreaPt2?: number;
}

const RESOLVER_IMAGEN_TIMEOUT_MS_DEFECTO = 100;
const MAX_CANDIDATOS_POR_PDF_DEFECTO = 80;
const MAX_CANDIDATOS_POR_PAGINA_DEFECTO = 6;
const MIN_BBOX_DIMENSION_PT_DEFECTO = 8;
const MIN_BBOX_AREA_PT2_DEFECTO = 64;

interface CandidatoImagen {
  readonly nombre: string;
  readonly bbox: BboxImagen;
  readonly area: number;
  readonly orden: number;
}

/**
 * Extrae las imagenes embebidas en `buf` (bytes de un PDF) en el
 * orden en que aparecen al recorrer paginas 1..N y operadores
 * `paintImageXObject`/`paintInlineImageXObject` dentro de cada pagina.
 *
 * @throws `ErrorTipado` con `INGEST_PDF_PROTEGIDO` si el PDF esta
 *   cifrado y exige contrasena.
 * @throws `ErrorTipado` con `INGEST_PDF_INVALIDO` si pdfjs no puede
 *   abrir el PDF o una imagen tiene un formato fuera de RGB/RGBA/1bpp.
 */
export async function extraerImagenesPdf(
  buf: Uint8Array,
  opciones: OpcionesExtraccion = {},
): Promise<ReadonlyArray<ImagenExtraida>> {
  const pdfjs = opciones.pdfjs ?? (await cargarPdfjs());
  const resolverImagenTimeoutMs =
    opciones.resolverImagenTimeoutMs ?? RESOLVER_IMAGEN_TIMEOUT_MS_DEFECTO;
  const maxCandidatosPorPdf = opciones.maxCandidatosPorPdf ?? MAX_CANDIDATOS_POR_PDF_DEFECTO;
  const maxCandidatosPorPagina =
    opciones.maxCandidatosPorPagina ?? MAX_CANDIDATOS_POR_PAGINA_DEFECTO;
  const minBboxDimensionPt = opciones.minBboxDimensionPt ?? MIN_BBOX_DIMENSION_PT_DEFECTO;
  const minBboxAreaPt2 = opciones.minBboxAreaPt2 ?? MIN_BBOX_AREA_PT2_DEFECTO;
  // pdfjs marca `data` como transferable y vacia el `Uint8Array` del
  // caller tras parsear. Trabajamos sobre una copia para que el caller
  // pueda re-llamar con el mismo buffer (re-ingesta, comparativas).
  const dataCopia = new Uint8Array(buf.length);
  dataCopia.set(buf);
  let doc: PdfDocument;
  try {
    doc = await pdfjs.getDocument({
      data: dataCopia,
      useSystemFonts: false,
      isEvalSupported: false,
      disableFontFace: true,
      verbosity: 0,
    }).promise;
  } catch (err) {
    const exc = err as PasswordExceptionLike;
    if (exc?.name === 'PasswordException' || exc?.code === 1 || exc?.code === 2) {
      throw new ErrorTipado({
        codigo: CODIGOS_ERROR.INGEST_PDF_PROTEGIDO,
        mensaje:
          'El PDF está protegido por contraseña y no puede ingerirse en ' +
          'modo desatendido. Desproteja el PDF e inténtelo de nuevo.',
        metadatos: { detalle: exc?.message ?? '' },
      });
    }
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.INGEST_PDF_INVALIDO,
      mensaje: 'No se ha podido abrir el PDF con pdfjs-dist',
      metadatos: { detalle: err instanceof Error ? err.message : String(err) },
    });
  }

  const resultado: ImagenExtraida[] = [];
  let candidatosIntentados = 0;

  for (let pageIndex = 1; pageIndex <= doc.numPages; pageIndex++) {
    if (candidatosIntentados >= maxCandidatosPorPdf) break;
    const page = await doc.getPage(pageIndex);
    const ops = await page.getOperatorList();

    // Simulacion del state stack q/Q + transform para llegar al CTM
    // exacto en el instante de cada paintImageXObject.
    let ctmActual: Matriz = MATRIZ_IDENTIDAD;
    const stack: Matriz[] = [];
    const candidatosPagina = new Map<string, CandidatoImagen>();

    for (let i = 0; i < ops.fnArray.length; i++) {
      const op = ops.fnArray[i];
      const args = ops.argsArray[i] ?? [];

      if (op === pdfjs.OPS.save) {
        stack.push(ctmActual);
      } else if (op === pdfjs.OPS.restore) {
        const restaurado = stack.pop();
        if (restaurado !== undefined) {
          ctmActual = restaurado;
        }
      } else if (op === pdfjs.OPS.transform) {
        const a = args as ReadonlyArray<number>;
        if (a.length === 6) {
          const a0 = a[0] ?? 1;
          const a1 = a[1] ?? 0;
          const a2 = a[2] ?? 0;
          const a3 = a[3] ?? 1;
          const a4 = a[4] ?? 0;
          const a5 = a[5] ?? 0;
          const aplicada: Matriz = [a0, a1, a2, a3, a4, a5];
          ctmActual = multiplicarMatrices(ctmActual, aplicada);
        }
      } else if (
        op === pdfjs.OPS.paintImageXObject ||
        op === pdfjs.OPS.paintInlineImageXObject ||
        op === pdfjs.OPS.paintImageXObjectRepeat
      ) {
        const nombre = args[0];
        if (typeof nombre !== 'string') continue;
        const bbox = bboxDeCm(ctmActual);
        const area = bbox.w * bbox.h;
        if (bbox.w < minBboxDimensionPt || bbox.h < minBboxDimensionPt || area < minBboxAreaPt2) {
          continue;
        }
        const existente = candidatosPagina.get(nombre);
        if (existente === undefined || area > existente.area) {
          candidatosPagina.set(nombre, { nombre, bbox, area, orden: i });
        }
      }
    }

    const candidatos = [...candidatosPagina.values()]
      .sort((a, b) => b.area - a.area || a.orden - b.orden)
      .slice(0, maxCandidatosPorPagina);

    for (const candidato of candidatos) {
      if (candidatosIntentados >= maxCandidatosPorPdf) break;
      candidatosIntentados++;
      const img = await resolverImagen(page, candidato.nombre, resolverImagenTimeoutMs);
      if (img === undefined) continue;

      const { canales, pixeles } = pixelesAPng(img);
      const png = codificarPng(img.width, img.height, canales, pixeles);
      const hash = createHash('sha256').update(png).digest('hex');
      resultado.push({
        pageIndex,
        bbox: candidato.bbox,
        mime: 'image/png',
        blob: png,
        hash,
      });
    }
  }

  return resultado;
}
