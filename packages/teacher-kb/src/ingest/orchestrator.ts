/**
 * @module @uni-686f6c61/teacher-kb/ingest/orchestrator
 *
 * Dispatcher de ingesta por MIME. Convierte una entrada (mime + ruta +
 * bytes) en un `ResultadoIngesta` uniforme que el resto del pipeline
 * (chunking + embeddings) consume sin saber de que parser provino.
 *
 * Solo `application/pdf` esta implementado en este slice; los demas
 * MIMEs lanzan `PARSER_NOT_IMPLEMENTED`, manteniendo la firma TypeScript
 * estricta del entrypoint. Cuando se implementen, basta con cambiar la
 * rama correspondiente.
 *
 */

import { CODIGOS_ERROR, ErrorTipado } from '@uni-686f6c61/core';
import type { TipoSource } from '../store/sources.js';
import type { safeFetch as safeFetchType } from '../web/safeFetch.js';
import { parsearCodigo, type ResultadoCodigo } from './parsers/code.js';
import { parsearIpynb, type ResultadoIpynb } from './parsers/ipynb.js';
import {
  esPdfEscaneado,
  type OpcionesParserPdfDigital,
  parsearPdfDigital,
  type ResultadoParserPdf,
} from './parsers/pdf-digital.js';
import { parsearPdfOcr } from './parsers/pdf-ocr/index.js';
import type { OpcionesOcr } from './parsers/pdf-ocr/tipos.js';
import type { OpcionesPptx } from './parsers/pptx/index.js';
import { parsearPptx } from './parsers/pptx/index.js';
import { type OpcionesUrl, parsearUrl, type ResultadoUrl } from './parsers/url.js';
import {
  type OpcionesVideoTranscript,
  type ResultadoTranscript,
  transcribirVideo,
} from './parsers/video-transcript.js';

/**
 * Modo "archivo en disco" del orquestador (existente desde fase 2).
 */
export interface ArgsDispatchArchivo {
  readonly mime: string;
  readonly ruta: string;
  readonly datos: Uint8Array;
  readonly pdf?: OpcionesParserPdfDigital;
  readonly ocr?: OpcionesOcr;
  readonly deteccionEscaneado?: {
    readonly densidadMin?: number;
    readonly ratioMinEscaneadas?: number;
  };
  readonly pptx?: OpcionesPptx;
}

/**
 * Modo URL externa (HU-34): el orquestador delega en `safeFetch` y
 * dispatcha por Content-Type tras la respuesta.
 */
export interface ArgsDispatchUrl {
  readonly url: string;
  readonly asignaturaId?: string;
  readonly safeFetch?: typeof safeFetchType;
  readonly opcionesUrl?: OpcionesUrl;
  readonly opcionesVideo?: OpcionesVideoTranscript;
}

/**
 * Unión discriminada: archivo (con `mime`) o URL (con `url`). El campo
 * presente decide la rama.
 */
export type ArgsDispatch = ArgsDispatchArchivo | ArgsDispatchUrl;

export interface ResultadoIngesta {
  readonly tipo: TipoSource;
  /** Texto unificado listo para el chunker. */
  readonly texto: string;
  readonly paginas: ReadonlyArray<PaginaIngesta>;
  /** Parser principal que produjo el texto, cuando aplica. */
  readonly parser?: string;
  /** Avisos no bloqueantes producidos durante el parseo. */
  readonly avisos?: ReadonlyArray<string>;
  /**
   * Para `pdf-scanned`: `true` si al menos una página requiere revisión
   * humana por calidad OCR < umbral.
   */
  readonly necesitaRevision?: boolean;
}

export interface PaginaIngesta {
  readonly numero: number;
  readonly texto: string;
  readonly parser?: string;
  readonly anchura?: number;
  readonly altura?: number;
  readonly cajasTexto?: ReadonlyArray<{
    readonly texto: string;
    readonly x: number;
    readonly y: number;
    readonly width: number;
    readonly height: number;
    readonly fontName?: string;
    readonly fontSize?: number;
    readonly confidence?: number;
  }>;
}

/**
 * Mapa MIME -> tipo de fuente diferido. Cualquier MIME aqui esta
 * reconocido por el sistema pero el parser concreto no esta en este
 * slice (se entregara en mini-iteraciones posteriores).
 */
const MIMES_DIFERIDOS: ReadonlyMap<string, TipoSource> = new Map([
  // 'application/x-ipynb+json' ya está implementado (HU-31).
  // 'application/vnd.openxmlformats-officedocument.presentationml.presentation' está implementado (HU-32).
  // Los mimes text/x-* y heurística por extensión están implementados (HU-33).
  ['text/html', 'url'],
  ['application/xhtml+xml', 'url'],
  ['video/mp4', 'video'],
  ['audio/mpeg', 'video'],
]);

const MIME_PPTX = 'application/vnd.openxmlformats-officedocument.presentationml.presentation';

/**
 * Mapa MIME -> lenguaje declarado al parser de código (HU-33).
 * Cubre los mimes oficiosos `text/x-<lenguaje>` que el sistema emite
 * al detectar el tipo, además de los MIMEs estándar para JS/TS.
 */
const MIMES_CODIGO: ReadonlyMap<string, string> = new Map([
  ['text/x-typescript', 'typescript'],
  ['text/x-javascript', 'javascript'],
  ['text/x-python', 'python'],
  ['text/x-rust', 'rust'],
  ['text/x-go', 'go'],
  ['text/javascript', 'javascript'],
  ['application/javascript', 'javascript'],
  ['text/typescript', 'typescript'],
]);

/**
 * Heurística por extensión cuando el MIME llega como `text/plain` y
 * no se ha detectado un tipo de código específico aguas arriba.
 */
const EXTENSIONES_CODIGO: ReadonlyMap<string, string> = new Map([
  ['.ts', 'typescript'],
  ['.tsx', 'typescript'],
  ['.js', 'javascript'],
  ['.mjs', 'javascript'],
  ['.cjs', 'javascript'],
  ['.jsx', 'javascript'],
  ['.py', 'python'],
  ['.rs', 'rust'],
  ['.go', 'go'],
]);

function detectarLenguajePorRuta(ruta: string): string | undefined {
  const minusculas = ruta.toLowerCase();
  for (const [ext, lenguaje] of EXTENSIONES_CODIGO) {
    if (minusculas.endsWith(ext)) return lenguaje;
  }
  return undefined;
}

/**
 * Enruta la ingesta al parser correcto según el MIME del fichero.
 *
 * El resultado es un `ResultadoIngesta` uniforme que el chunker y los
 * repositorios consumen sin conocer el parser concreto.
 *
 * @param args.mime - Tipo MIME del fichero (p. ej. `'application/pdf'`).
 * @param args.ruta - Ruta al fichero original (usada solo para mensajes de error).
 * @param args.datos - Contenido binario del fichero.
 * @returns Resultado con `tipo`, `texto` unificado y array de `paginas`.
 * @throws ErrorTipado PARSER_NOT_IMPLEMENTED si el MIME está reconocido pero
 *   sin parser implementado en este slice.
 * @throws ErrorTipado INGEST_MIME_DESCONOCIDO si el MIME no está en el catálogo.
 * @throws ErrorTipado INGEST_PDF_INVALIDO si el buffer PDF no puede abrirse.
 *
 * @example
 * const { texto, paginas } = await dispatchIngesta({
 *   mime: 'application/pdf',
 *   ruta: 'capitulo3.pdf',
 *   datos: new Uint8Array(readFileSync('capitulo3.pdf')),
 * });
 */
export async function dispatchIngesta(args: ArgsDispatch): Promise<ResultadoIngesta> {
  if ('url' in args) {
    return dispatchIngestaUrl(args);
  }
  if (args.mime === 'application/pdf') {
    const pdf: ResultadoParserPdf = await parsearPdfDigital(args.datos, args.pdf);
    if (esPdfEscaneado(pdf, args.deteccionEscaneado ?? {})) {
      const opcionesOcr: OpcionesOcr = args.ocr ?? { idiomas: ['es', 'en', 'ca'] };
      const ocr = await parsearPdfOcr(args.datos, opcionesOcr);
      return {
        tipo: 'pdf-scanned',
        texto: ocr.texto,
        paginas: ocr.paginas.map((p) => ({ numero: p.numero, texto: p.texto })),
        necesitaRevision: ocr.necesitaRevision,
      };
    }
    return {
      tipo: 'pdf-digital',
      texto: pdf.texto,
      paginas: pdf.paginas,
      parser: pdf.parser,
      ...(pdf.avisos !== undefined ? { avisos: pdf.avisos } : {}),
    };
  }
  if (args.mime === 'application/x-ipynb+json') {
    const nb: ResultadoIpynb = await parsearIpynb(args.datos);
    return {
      tipo: 'ipynb',
      texto: nb.texto,
      paginas: nb.paginas,
    };
  }
  if (args.mime === MIME_PPTX) {
    const pptx = await parsearPptx(args.datos, args.pptx ?? {});
    return {
      tipo: 'pptx',
      texto: pptx.texto,
      paginas: pptx.paginas,
    };
  }
  const lenguajeCodigo =
    MIMES_CODIGO.get(args.mime) ??
    (args.mime === 'text/plain' ? detectarLenguajePorRuta(args.ruta) : undefined);
  if (lenguajeCodigo !== undefined) {
    const resultado: ResultadoCodigo = await parsearCodigo({
      datos: args.datos,
      ruta: args.ruta,
      lenguaje: lenguajeCodigo,
    });
    return {
      tipo: 'code',
      texto: resultado.texto,
      paginas: resultado.paginas,
    };
  }
  const tipoDiferido = MIMES_DIFERIDOS.get(args.mime);
  if (tipoDiferido !== undefined) {
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.PARSER_NOT_IMPLEMENTED,
      mensaje: `El parser para "${args.mime}" no esta implementado en este slice`,
      metadatos: { mime: args.mime, tipo: tipoDiferido, ruta: args.ruta },
    });
  }
  throw new ErrorTipado({
    codigo: CODIGOS_ERROR.INGEST_MIME_DESCONOCIDO,
    mensaje: `MIME no soportado: ${args.mime}`,
    metadatos: { mime: args.mime, ruta: args.ruta },
  });
}

/**
 * Despacha la ingesta de una URL externa (HU-34). Detecta YouTube/Vimeo
 * por hostname y enruta a `transcribirVideo`; el resto va a `parsearUrl`.
 *
 * `safeFetch` es inyectable: `args.safeFetch` se propaga tanto a
 * `parsearUrl` (vía `opcionesUrl.safeFetch`) como a `transcribirVideo`
 * (vía `opcionesVideo.safeFetch`).
 */
async function dispatchIngestaUrl(args: ArgsDispatchUrl): Promise<ResultadoIngesta> {
  let parsed: URL;
  try {
    parsed = new URL(args.url);
  } catch {
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.INGEST_MIME_DESCONOCIDO,
      mensaje: 'URL malformada en orquestador',
      metadatos: { url: args.url },
    });
  }
  const host = parsed.hostname.toLowerCase();
  const path = parsed.pathname.toLowerCase();
  const esYoutubeVimeo =
    host === 'youtube.com' ||
    host === 'www.youtube.com' ||
    host === 'm.youtube.com' ||
    host === 'youtu.be' ||
    host === 'vimeo.com' ||
    host === 'www.vimeo.com';
  const esSubtitulo = path.endsWith('.vtt') || path.endsWith('.srt');

  const opcionesVideoEfectivas: OpcionesVideoTranscript = {
    ...(args.opcionesVideo ?? {}),
    ...(args.safeFetch !== undefined ? { safeFetch: args.safeFetch } : {}),
  };
  const opcionesUrlEfectivas: OpcionesUrl = {
    ...(args.opcionesUrl ?? {}),
    ...(args.safeFetch !== undefined ? { safeFetch: args.safeFetch } : {}),
  };

  if (esSubtitulo || esYoutubeVimeo) {
    const transcript: ResultadoTranscript = await transcribirVideo(
      args.url,
      opcionesVideoEfectivas,
    );
    return {
      tipo: 'video',
      texto: transcript.texto,
      paginas: [],
    };
  }

  const resultado: ResultadoUrl = await parsearUrl(args.url, opcionesUrlEfectivas);
  return {
    tipo: 'url',
    texto: resultado.markdown,
    paginas: [],
  };
}
