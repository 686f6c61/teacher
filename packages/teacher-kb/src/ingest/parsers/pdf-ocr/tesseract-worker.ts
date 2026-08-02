/**
 * @module @uni-686f6c61/teacher-kb/ingest/parsers/pdf-ocr/tesseract-worker
 *
 * Wrapper sobre `tesseract.js@7.0.0`. Crea un worker reutilizable con
 * los idiomas indicados y expone un objeto `WorkerTesseract` compatible
 * con el resto del pipeline.
 *
 * Las descargas de modelos `.traineddata` están desactivadas en el
 * worker: forzamos `langPath` y `cachePath` apuntando al directorio
 * gestionado por `cache-path.ts` + `asegurar-modelos.ts`, y desactivamos
 * `cacheMethod='refresh'` para evitar que tesseract.js intente recargar
 * los modelos desde su CDN por defecto.
 *
 * En tests se inyecta un `WorkerFactory` que no toca el módulo real.
 */

import { CODIGOS_ERROR, ErrorTipado } from '@uni-686f6c61/core';
import type { ArgsWorkerFactory, OcrSalida, WorkerTesseract } from './tipos.js';

const MAPA_LANG: ReadonlyMap<'es' | 'en' | 'ca', string> = new Map([
  ['es', 'spa'],
  ['en', 'eng'],
  ['ca', 'cat'],
]);

interface TesseractWorkerOficial {
  recognize(bytes: Uint8Array): Promise<{
    data: { text: string; confidence: number };
  }>;
  terminate(): Promise<void>;
}

interface TesseractModule {
  createWorker(
    idiomas: string,
    oem?: number,
    opciones?: { langPath?: string; cachePath?: string; cacheMethod?: string; gzip?: boolean },
  ): Promise<TesseractWorkerOficial>;
}

/**
 * Mapea la lista de idiomas del proyecto a la cadena compuesta que
 * espera tesseract.js (`'spa+eng+cat'`). Lanza
 * `OCR_LANGDATA_UNAVAILABLE` si la entrada no aporta ningún idioma
 * reconocido.
 */
export function mapearIdiomasTesseract(idiomas: ReadonlyArray<'es' | 'en' | 'ca'>): string {
  const compuesta = idiomas
    .map((i) => MAPA_LANG.get(i))
    .filter((v): v is string => v !== undefined)
    .join('+');
  if (compuesta === '') {
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.OCR_LANGDATA_UNAVAILABLE,
      mensaje: 'No se ha especificado ningún idioma soportado por tesseract.js',
      metadatos: { idiomas: [...idiomas] },
    });
  }
  return compuesta;
}

/** Normaliza la confianza de tesseract (`[0..100]`) a `[0..1]`. */
export function normalizarConfianza(crudo: unknown): number {
  if (typeof crudo !== 'number' || Number.isNaN(crudo)) return 0;
  return Math.max(0, Math.min(1, crudo / 100));
}

/**
 * Construye un `WorkerTesseract` a partir de un `createWorker`
 * inyectable. Separado de `workerFactoryOficial` para poder testearlo
 * sin cargar el módulo real.
 */
export async function construirWorker(
  createWorker: TesseractModule['createWorker'],
  args: ArgsWorkerFactory,
): Promise<WorkerTesseract> {
  const idiomasCompuestos = mapearIdiomasTesseract(args.idiomas);
  const worker = await createWorker(idiomasCompuestos, 1, {
    langPath: args.cacheDir,
    cachePath: args.cacheDir,
    cacheMethod: 'none',
    gzip: false,
  });
  return {
    async recognize(bytes: Uint8Array): Promise<OcrSalida> {
      const r = await worker.recognize(bytes);
      const texto = typeof r.data.text === 'string' ? r.data.text : '';
      return {
        texto,
        confianza: normalizarConfianza(r.data.confidence),
      };
    },
    async terminate(): Promise<void> {
      await worker.terminate();
    },
  };
}

export async function workerFactoryOficial(args: ArgsWorkerFactory): Promise<WorkerTesseract> {
  // Pre-chequeo: aborta sin tocar tesseract.js si no hay idiomas.
  mapearIdiomasTesseract(args.idiomas);
  let mod: TesseractModule;
  try {
    mod = (await import('tesseract.js')) as unknown as TesseractModule;
  } catch (causa: unknown) {
    const causaTipo = causa instanceof Error ? causa.constructor.name : typeof causa;
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.OCR_LANGDATA_UNAVAILABLE,
      mensaje: 'No se ha podido cargar tesseract.js',
      metadatos: { causaTipo },
    });
  }
  return construirWorker(mod.createWorker.bind(mod), args);
}
