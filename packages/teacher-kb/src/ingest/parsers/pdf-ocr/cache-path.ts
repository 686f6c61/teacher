/**
 * @module @uni-686f6c61/teacher-kb/ingest/parsers/pdf-ocr/cache-path
 *
 * Resolver de la ruta de caché para los modelos `.traineddata`.
 *
 * - Linux/macOS: `${XDG_CACHE_HOME:-$HOME/.cache}/teacher-cli/tesseract-langdata`
 * - Windows: `${LOCALAPPDATA}/teacher-cli/tesseract-langdata`
 *
 * El resolver rechaza rutas finales que escapen del namespace
 * `teacher-cli/tesseract-langdata` para impedir path traversal vía
 * variables de entorno maliciosas. Para el nombre del fichero también
 * se rechaza cualquier separador (`/`, `\`) o `..`.
 *
 */

import { homedir } from 'node:os';
import { join, normalize, resolve, sep } from 'node:path';
import { CODIGOS_ERROR, ErrorTipado } from '@uni-686f6c61/core';

export const NAMESPACE_CACHE = 'teacher-cli';
export const SUBDIR_TESSERACT = 'tesseract-langdata';

interface EntornoResolver {
  readonly platform: NodeJS.Platform;
  readonly env: NodeJS.ProcessEnv;
  readonly home: string;
}

/**
 * Devuelve la ruta absoluta del directorio de caché OCR. No crea el
 * directorio; eso es responsabilidad de `asegurar-modelos.ts`.
 *
 * @param override - Permite forzar una ruta arbitraria (tests/CLI flag).
 *   Se valida igualmente: la ruta no puede ser vacía ni contener `..`.
 */
export function resolverCacheDir(override?: string, entornoTest?: EntornoResolver): string {
  if (override !== undefined) {
    if (override === '') {
      throw new ErrorTipado({
        codigo: CODIGOS_ERROR.OCR_LANGDATA_UNAVAILABLE,
        mensaje: 'cacheDir vacío',
        metadatos: {},
      });
    }
    // Comprobación antes de normalizar: `normalize('/a/../b')` resuelve
    // a `/b` y elimina los `..`, perdiendo la señal de intent. Aquí
    // rechazamos cualquier segmento `..` literal en la entrada.
    const partes = override.split(/[/\\]/);
    if (partes.includes('..')) {
      throw new ErrorTipado({
        codigo: CODIGOS_ERROR.OCR_LANGDATA_UNAVAILABLE,
        mensaje: 'cacheDir contiene segmentos "..": path traversal rechazado',
        metadatos: { override },
      });
    }
    return resolve(normalize(override));
  }
  const entorno: EntornoResolver = entornoTest ?? {
    platform: process.platform,
    env: process.env,
    home: homedir(),
  };
  if (entorno.platform === 'win32') {
    const localAppData = entorno.env['LOCALAPPDATA'];
    if (localAppData === undefined || localAppData === '') {
      throw new ErrorTipado({
        codigo: CODIGOS_ERROR.OCR_LANGDATA_UNAVAILABLE,
        mensaje: 'No se ha podido resolver LOCALAPPDATA para la caché de Tesseract en Windows',
        metadatos: { platform: entorno.platform },
      });
    }
    return resolve(join(localAppData, NAMESPACE_CACHE, SUBDIR_TESSERACT));
  }
  const xdg = entorno.env['XDG_CACHE_HOME'];
  const base = xdg !== undefined && xdg !== '' ? xdg : join(entorno.home, '.cache');
  return resolve(join(base, NAMESPACE_CACHE, SUBDIR_TESSERACT));
}

/**
 * Resuelve la ruta completa de un fichero dentro del directorio de
 * caché OCR garantizando que no escape del namespace. Rechaza nombres
 * con separadores o `..`.
 */
export function resolverFicheroLangdata(cacheDir: string, fichero: string): string {
  if (fichero === '' || fichero.includes('/') || fichero.includes('\\') || fichero.includes('..')) {
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.OCR_LANGDATA_UNAVAILABLE,
      mensaje: `Nombre de fichero langdata inválido: ${fichero}`,
      metadatos: { fichero },
    });
  }
  const completo = resolve(join(cacheDir, fichero));
  const cacheNormalizado = resolve(cacheDir) + sep;
  if (!completo.startsWith(cacheNormalizado)) {
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.OCR_LANGDATA_UNAVAILABLE,
      mensaje: 'Resolución del fichero escapa del cacheDir',
      metadatos: { cacheDir, fichero, resolved: completo },
    });
  }
  return completo;
}

/** Devuelve el nombre canónico del traineddata para un idioma OCR. */
export function nombreFicheroLangdata(idioma: 'spa' | 'eng' | 'cat'): string {
  return `${idioma}.traineddata`;
}

/** Tipos auxiliares exportados para tests. */
export type { EntornoResolver };
