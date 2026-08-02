/**
 * @module @uni-686f6c61/teacher-kb/ingest/parsers/pdf-ocr/asegurar-modelos
 *
 * Garantiza que los modelos `.traineddata` necesarios para el OCR
 * existen en la caché local con los permisos y la integridad correctos.
 *
 * Política de descarga (ADR-022 + TM2-16):
 *
 * 1. Solo HTTPS. La URL se valida explícitamente; cualquier otro
 *    esquema lanza `OCR_LANGDATA_UNAVAILABLE`.
 * 2. `fetch` nativo de Node 22 LTS (ADR-013). Sin undici directo.
 * 3. Permisos `0o600` (lectura/escritura solo para el usuario) sobre el
 *    fichero descargado.
 * 4. Si el manifest tiene un SHA-256 sellado, debe coincidir con el del
 *    fichero recién descargado; en caso contrario se borra el fichero y
 *    se lanza `OCR_LANGDATA_CHECKSUM_MISMATCH`.
 * 5. Si el manifest tiene `SELLO_PLACEHOLDER`, se registra un warning
 *    con el hash observado y se acepta. Quien selle el manifest debe
 *    sustituir el placeholder por ese valor en un commit dedicado.
 * 6. Si el fichero ya existía en caché, se valida su checksum contra el
 *    manifest sin volver a descargarlo (idempotencia + ahorro de red).
 *
 */

import { createHash } from 'node:crypto';
import { chmod, mkdir, readFile, stat, unlink, writeFile } from 'node:fs/promises';
import { CODIGOS_ERROR, ErrorTipado } from '@uni-686f6c61/core';
import { nombreFicheroLangdata, resolverFicheroLangdata } from './cache-path.js';
import { type EntradaManifest, type ManifestLangdata, SELLO_PLACEHOLDER } from './tipos.js';

/** Idiomas reconocidos por el manifest. */
export type IdiomaTesseract = 'spa' | 'eng' | 'cat';

export interface ArgsAsegurar {
  readonly cacheDir: string;
  readonly idiomas: ReadonlyArray<IdiomaTesseract>;
  readonly manifest: ManifestLangdata;
  /** `fetch` inyectable para tests. Por defecto `globalThis.fetch`. */
  readonly fetch?: typeof fetch;
  /** Logger inyectable. Por defecto `console.warn`. */
  readonly logger?: { readonly warn: (mensaje: string, extra?: Record<string, unknown>) => void };
}

export interface ResultadoAsegurar {
  readonly idioma: IdiomaTesseract;
  readonly rutaFichero: string;
  readonly sha256Observado: string;
  readonly origen: 'cache' | 'red';
  readonly selladoPendiente: boolean;
}

const DEFAULT_LOGGER = {
  warn: (m: string, e?: Record<string, unknown>): void => {
    if (e !== undefined) console.warn(m, e);
    else console.warn(m);
  },
};

const MIN_BYTES_LANGDATA = 100_000;

function asegurarHttps(url: string): void {
  if (!url.startsWith('https://')) {
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.OCR_LANGDATA_UNAVAILABLE,
      mensaje: `URL no HTTPS rechazada: ${url}`,
      metadatos: { url },
    });
  }
}

async function calcularSha256(bytes: Uint8Array): Promise<string> {
  const hash = createHash('sha256');
  hash.update(bytes);
  return hash.digest('hex');
}

async function existe(ruta: string): Promise<boolean> {
  try {
    await stat(ruta);
    return true;
  } catch {
    return false;
  }
}

async function leerYHashear(ruta: string): Promise<{ bytes: Uint8Array; sha256: string }> {
  const bytes = await readFile(ruta);
  const sha256 = await calcularSha256(bytes);
  return { bytes, sha256 };
}

function esTamanoPlausibleLangdata(bytes: Uint8Array): boolean {
  return bytes.byteLength >= MIN_BYTES_LANGDATA;
}

async function descargar(url: string, fetchFn: typeof fetch): Promise<Uint8Array> {
  asegurarHttps(url);
  let respuesta: Response;
  try {
    respuesta = await fetchFn(url);
  } catch (causa: unknown) {
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.OCR_LANGDATA_UNAVAILABLE,
      mensaje: `No se ha podido descargar el modelo: ${url}`,
      causa,
      metadatos: { url },
    });
  }
  if (!respuesta.ok) {
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.OCR_LANGDATA_UNAVAILABLE,
      mensaje: `Descarga del modelo falló (${respuesta.status}): ${url}`,
      metadatos: { url, status: respuesta.status },
    });
  }
  const ab = await respuesta.arrayBuffer();
  return new Uint8Array(ab);
}

function comprobarChecksum(
  idioma: IdiomaTesseract,
  manifestEntrada: EntradaManifest,
  observado: string,
  logger: { warn: (mensaje: string, extra?: Record<string, unknown>) => void },
): boolean {
  if (manifestEntrada.sha256 === SELLO_PLACEHOLDER) {
    logger.warn(
      `[ocr] manifest SHA-256 sin sellar para "${idioma}"; aceptando hash observado. ` +
        'Sustituye SELLAR_AL_PRIMER_USO en langdata-manifest.ts por el valor real en un commit dedicado.',
      { idioma, sha256Observado: observado, url: manifestEntrada.url },
    );
    return true;
  }
  if (manifestEntrada.sha256.toLowerCase() !== observado.toLowerCase()) {
    return false;
  }
  return true;
}

/**
 * Asegura que el modelo `.traineddata` de un idioma está disponible y
 * que su SHA-256 coincide con el manifest. Crea el directorio si hace
 * falta y ajusta permisos `0600` en plataformas POSIX.
 */
export async function asegurarModelo(args: {
  readonly idioma: IdiomaTesseract;
  readonly cacheDir: string;
  readonly manifest: ManifestLangdata;
  readonly fetch?: typeof fetch;
  readonly logger?: { readonly warn: (mensaje: string, extra?: Record<string, unknown>) => void };
}): Promise<ResultadoAsegurar> {
  const fetchFn = args.fetch ?? globalThis.fetch;
  const logger = args.logger ?? DEFAULT_LOGGER;
  const entrada = args.manifest[args.idioma];
  if (entrada === undefined) {
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.OCR_LANGDATA_UNAVAILABLE,
      mensaje: `Idioma OCR no presente en el manifest: ${args.idioma}`,
      metadatos: { idioma: args.idioma },
    });
  }
  asegurarHttps(entrada.url);
  await mkdir(args.cacheDir, { recursive: true });
  const rutaFichero = resolverFicheroLangdata(args.cacheDir, nombreFicheroLangdata(args.idioma));

  // Caso 1: ya está en caché → validar checksum contra manifest.
  if (await existe(rutaFichero)) {
    const { bytes, sha256 } = await leerYHashear(rutaFichero);
    if (!esTamanoPlausibleLangdata(bytes)) {
      logger.warn('[ocr] modelo OCR en caché demasiado pequeño; se elimina para redescargarlo.', {
        idioma: args.idioma,
        rutaFichero,
        bytes: bytes.byteLength,
      });
      await unlink(rutaFichero).catch(() => undefined);
    } else if (!comprobarChecksum(args.idioma, entrada, sha256, logger)) {
      // Borra el fichero corrupto para forzar redescarga en próxima llamada.
      await unlink(rutaFichero).catch(() => undefined);
      throw new ErrorTipado({
        codigo: CODIGOS_ERROR.OCR_LANGDATA_CHECKSUM_MISMATCH,
        mensaje: `El modelo "${args.idioma}" en caché no coincide con el SHA-256 esperado`,
        metadatos: {
          idioma: args.idioma,
          rutaFichero,
          esperado: entrada.sha256,
          observado: sha256,
        },
      });
    } else {
      return {
        idioma: args.idioma,
        rutaFichero,
        sha256Observado: sha256,
        origen: 'cache',
        selladoPendiente: entrada.sha256 === SELLO_PLACEHOLDER,
      };
    }
  }

  // Caso 2: descargar.
  const bytes = await descargar(entrada.url, fetchFn);
  if (!esTamanoPlausibleLangdata(bytes)) {
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.OCR_LANGDATA_UNAVAILABLE,
      mensaje: `El modelo "${args.idioma}" descargado no parece un .traineddata válido`,
      metadatos: {
        idioma: args.idioma,
        url: entrada.url,
        bytes: bytes.byteLength,
        minBytes: MIN_BYTES_LANGDATA,
      },
    });
  }
  const sha256 = await calcularSha256(bytes);
  if (!comprobarChecksum(args.idioma, entrada, sha256, logger)) {
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.OCR_LANGDATA_CHECKSUM_MISMATCH,
      mensaje: `El modelo "${args.idioma}" descargado no coincide con el SHA-256 esperado`,
      metadatos: {
        idioma: args.idioma,
        url: entrada.url,
        esperado: entrada.sha256,
        observado: sha256,
      },
    });
  }
  await writeFile(rutaFichero, bytes);
  // Permisos 0600 solo aplican en POSIX. En Windows, chmod ignora el modo
  // (best-effort, no fallar) según política F-08 (tests cross-platform).
  if (process.platform !== 'win32') {
    await chmod(rutaFichero, 0o600);
  }
  return {
    idioma: args.idioma,
    rutaFichero,
    sha256Observado: sha256,
    origen: 'red',
    selladoPendiente: entrada.sha256 === SELLO_PLACEHOLDER,
  };
}

export async function asegurarModelos(
  args: ArgsAsegurar,
): Promise<ReadonlyArray<ResultadoAsegurar>> {
  const resultados: ResultadoAsegurar[] = [];
  for (const idioma of args.idiomas) {
    const r = await asegurarModelo({
      idioma,
      cacheDir: args.cacheDir,
      manifest: args.manifest,
      ...(args.fetch !== undefined ? { fetch: args.fetch } : {}),
      ...(args.logger !== undefined ? { logger: args.logger } : {}),
    });
    resultados.push(r);
  }
  return resultados;
}
