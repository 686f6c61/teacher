/**
 * @module @uni-686f6c61/teacher-kb/ingest/parsers/pdf-ocr/tipos
 *
 * Tipos públicos del parser OCR (HU-30). Mantienen la forma uniforme
 * `ResultadoIngesta` (texto + páginas) y añaden información de calidad
 * por página para que el chunker pueda marcar `needs_review`.
 *
 */

/** Idiomas que el pipeline OCR soporta de forma nativa. */
export type IdiomaOcr = 'es' | 'en' | 'ca' | 'unknown';

/** Estado de calidad de una página OCR. */
export type EstadoCalidadPagina = 'ok' | 'needs_review';

export interface PaginaOcr {
  readonly numero: number;
  readonly texto: string;
  readonly idioma: IdiomaOcr;
  /**
   * Puntuación combinada en `[0..1]`. Por debajo del umbral por defecto
   * (0.60) la página se marca `needs_review`.
   */
  readonly calidad: number;
  readonly estado: EstadoCalidadPagina;
  /** Confianza media del OCR (0..1). Reportada tal cual por tesseract.js. */
  readonly confianza: number;
}

export interface ResultadoOcr {
  readonly paginas: ReadonlyArray<PaginaOcr>;
  /** Texto unificado: páginas separadas por doble salto de línea. */
  readonly texto: string;
  readonly totalPaginas: number;
  /** Idioma dominante en el documento (mayoría simple). */
  readonly idiomaDominante: IdiomaOcr;
  /**
   * `true` cuando al menos una página quedó `needs_review`. El caller
   * (orquestador o chunker) decide si propaga el flag al `RegistroSource`.
   */
  readonly necesitaRevision: boolean;
}

export interface OpcionesOcr {
  /** Lista de idiomas que se intentan reconocer, en orden de prioridad. */
  readonly idiomas: ReadonlyArray<'es' | 'en' | 'ca'>;
  /** Umbral combinado (0..1) por página. Por defecto 0.60. */
  readonly umbralCalidad?: number;
  /**
   * Ruta a un directorio de caché alternativo. Por defecto se usa el
   * resolver XDG/`LOCALAPPDATA` de `cache-path.ts`.
   */
  readonly cacheDir?: string;
  /**
   * `fetch` inyectable para tests. Por defecto `globalThis.fetch`.
   */
  readonly fetch?: typeof fetch;
  /**
   * Factory inyectable del worker tesseract.js (tests).
   */
  readonly workerFactory?: WorkerFactory;
  /**
   * Renderer inyectable de páginas PDF → imagen (tests).
   */
  readonly renderPaginas?: (datos: Uint8Array) => Promise<ReadonlyArray<ImagenPagina>>;
  /**
   * Manifest sobrescribible (tests). Si se omite se usa el manifest
   * embebido en `langdata-manifest.ts`.
   */
  readonly manifest?: ManifestLangdata;
}

/** Imagen de una página PDF rasterizada lista para tesseract. */
export interface ImagenPagina {
  readonly numero: number;
  readonly bytes: Uint8Array;
  /** Anchura en píxeles, informativa. */
  readonly anchura: number;
  /** Altura en píxeles, informativa. */
  readonly altura: number;
}

/** Resultado mínimo que el wrapper de tesseract.js devuelve por imagen. */
export interface OcrSalida {
  readonly texto: string;
  /** Confianza media reportada por tesseract en `[0..100]`. */
  readonly confianza: number;
}

/**
 * Subconjunto del worker de tesseract.js que usamos. Permite testear el
 * pipeline sin instalar el módulo real.
 */
export interface WorkerTesseract {
  recognize(bytes: Uint8Array): Promise<OcrSalida>;
  terminate(): Promise<void>;
}

export interface ArgsWorkerFactory {
  readonly idiomas: ReadonlyArray<'es' | 'en' | 'ca'>;
  readonly cacheDir: string;
}

export type WorkerFactory = (args: ArgsWorkerFactory) => Promise<WorkerTesseract>;

/**
 * Entrada del manifest de checksums. Si `sha256 === SELLO_PLACEHOLDER`,
 * el primer uso registra el hash observado (advertencia, no error).
 */
export interface EntradaManifest {
  readonly url: string;
  readonly sha256: string;
}

export type ManifestLangdata = Readonly<Record<'spa' | 'eng' | 'cat', EntradaManifest>>;

/** Valor centinela para checksum no sellado (rellenable en primer uso). */
export const SELLO_PLACEHOLDER = 'SELLAR_AL_PRIMER_USO' as const;
