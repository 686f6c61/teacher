/**
 * @module @uni-686f6c61/core/utilidades/ids
 *
 * Validador de identificadores del dominio (temas, sesiones, PDFs).
 *
 * Formato canónico (HU-18):
 *   `<prefijo>-<numero>-<slug-rae>`
 *
 * - `prefijo`: cadena fija no vacía. La elige el llamante (ej. `tema`,
 *   `pdf`, `sesion`).
 * - `numero`: secuencia de uno o más dígitos.
 * - `slug-rae`: uno o más segmentos separados por guion. Cada segmento
 *   admite minúsculas (`a-z`), dígitos (`0-9`), tildes (`á é í ó ú`),
 *   diéresis (`ü`) y eñe (`ñ`). No admite espacios, mayúsculas, emojis
 *   ni caracteres ASCII especiales.
 *
 */

import { CODIGOS_ERROR } from '../errors/codigos.js';
import { ErrorTipado } from '../errors/errores.js';

// Caracteres permitidos en un segmento del slug.
const CARACTERES_SLUG = 'a-z0-9áéíóúñü';
const REGEX_NUMERO_SLUG = new RegExp(`^(\\d+)-([${CARACTERES_SLUG}]+(?:-[${CARACTERES_SLUG}]+)*)$`);

/**
 * Valida que `id` cumpla el formato `<prefijo>-<numero>-<slug-rae>`.
 *
 * Lanza `ErrorTipado(ID_INVALIDO)` si el formato no se cumple.
 *
 * @param id - Identificador completo a validar, ej. `"tema-03-busqueda-heuristica"`.
 * @param prefijo - Parte fija inicial, ej. `"tema"`, `"pdf"`, `"sesion"`.
 * @throws {ErrorTipado} Con código `ID_INVALIDO` si el formato es incorrecto.
 *
 * @example
 * validarId('tema-03-busqueda-heuristica', 'tema'); // no lanza
 * validarId('TEMA 03!', 'tema'); // lanza ErrorTipado(ID_INVALIDO)
 */
export function validarId(id: string, prefijo: string): void {
  if (prefijo.length === 0) {
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.ID_INVALIDO,
      mensaje: 'El prefijo del id no puede estar vacío',
      metadatos: { id, prefijo },
    });
  }
  const prefijoConGuion = `${prefijo}-`;
  if (!id.startsWith(prefijoConGuion)) {
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.ID_INVALIDO,
      mensaje: `El id "${id}" no comienza por el prefijo esperado "${prefijo}-"`,
      metadatos: { id, prefijo },
    });
  }
  const resto = id.slice(prefijoConGuion.length);
  if (!REGEX_NUMERO_SLUG.test(resto)) {
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.ID_INVALIDO,
      mensaje:
        `El id "${id}" no respeta el formato "${prefijo}-<numero>-<slug-rae>". ` +
        'El slug solo admite minúsculas, dígitos, tildes, eñe, diéresis y guiones.',
      metadatos: { id, prefijo },
    });
  }
}
