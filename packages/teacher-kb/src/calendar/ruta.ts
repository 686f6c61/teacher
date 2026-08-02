/**
 * @module @uni-686f6c61/teacher-kb/calendar/ruta
 *
 * Validación de rutas para `importarCalendario` (TM2.1-03).
 *
 * Defensa contra path traversal y exfiltración de ficheros arbitrarios
 * accesibles al usuario del proceso. La política es:
 *
 *   1. Rechazar cadenas vacías o no-string.
 *   2. Rechazar cualquier ruta que contenga `..` literal (antes de
 *      resolver), evitando trucos de normalización.
 *   3. Resolver la ruta a su forma absoluta y comprobar que está
 *      anidada bajo `basePermitida`.
 *   4. Comprobar que la entrada es un fichero regular y NO un
 *      symlink, vía `fs.lstatSync`.
 *
 * Solo se invoca desde `api.importarCalendario`. Los parsers internos
 * (`yaml.ts`, `ical.ts`) reciben buffers ya cargados.
 *
 */

import { lstatSync } from 'node:fs';
import { isAbsolute, resolve, sep } from 'node:path';
import { CODIGOS_ERROR, ErrorTipado } from '@uni-686f6c61/core';

/**
 * Valida que `ruta` apunta a un fichero regular dentro de `basePermitida`.
 *
 * @param ruta - Ruta tal como llega del caller. Puede ser relativa.
 * @param basePermitida - Directorio absoluto que actúa como raíz permitida.
 * @returns Ruta absoluta normalizada (lista para `fs.readFile`).
 * @throws ErrorTipado(KB_CALENDAR_RUTA_INVALIDA) si la ruta no cumple.
 */
export function validarRutaCalendario(ruta: string, basePermitida: string): string {
  if (typeof ruta !== 'string' || ruta.length === 0) {
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.KB_CALENDAR_RUTA_INVALIDA,
      mensaje: 'Ruta del calendario vacía o no es una cadena.',
      metadatos: { razon: 'vacia' },
    });
  }

  // 1. Rechazo literal de `..` antes de resolver. Esto bloquea cosas
  //    como `'../../etc/passwd'` aunque `path.resolve` las acepte.
  if (ruta.split(/[\\/]/).some((segmento) => segmento === '..')) {
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.KB_CALENDAR_RUTA_INVALIDA,
      mensaje: 'Ruta del calendario contiene segmento ".." prohibido.',
      metadatos: { razon: 'path-traversal' },
    });
  }

  // 2. Resolver y verificar contención bajo basePermitida.
  const baseAbs = resolve(basePermitida);
  const candidato = isAbsolute(ruta) ? resolve(ruta) : resolve(baseAbs, ruta);
  const baseConSep = baseAbs.endsWith(sep) ? baseAbs : `${baseAbs}${sep}`;
  if (candidato !== baseAbs && !candidato.startsWith(baseConSep)) {
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.KB_CALENDAR_RUTA_INVALIDA,
      mensaje: 'Ruta del calendario fuera del directorio permitido.',
      metadatos: { razon: 'fuera-de-base', basePermitida: baseAbs },
    });
  }

  // 3. Verificar que es fichero regular y NO symlink.
  let info: ReturnType<typeof lstatSync>;
  try {
    info = lstatSync(candidato);
  } catch (causa) {
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.KB_CALENDAR_RUTA_INVALIDA,
      mensaje: 'Ruta del calendario no accesible.',
      metadatos: { razon: 'no-accesible' },
      causa,
    });
  }
  if (info.isSymbolicLink()) {
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.KB_CALENDAR_RUTA_INVALIDA,
      mensaje: 'Ruta del calendario apunta a un symlink (no permitido).',
      metadatos: { razon: 'symlink' },
    });
  }
  if (!info.isFile()) {
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.KB_CALENDAR_RUTA_INVALIDA,
      mensaje: 'Ruta del calendario no es un fichero regular.',
      metadatos: { razon: 'no-fichero' },
    });
  }

  return candidato;
}
