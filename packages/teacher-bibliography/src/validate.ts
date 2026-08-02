/**
 * @module @uni-686f6c61/teacher-bibliography/validate
 *
 * Validadores puros sin I/O para identificadores bibliográficos (DOI,
 * ISBN, arXivId) y para la `lookup_key` de la caché.
 *
 * Condición 7 del threat model: regex obligatoria de `lookup_key`
 *   `^(doi|isbn|arxiv|openalex):[A-Za-z0-9._\-/+=]{1,128}$`
 * aplicada ANTES de tocar la BD. Cierra TM-BIB-03 (SQLi).
 *
 * Decisión: ISBN-10 se normaliza a ISBN-13 con prefijo `978`. El cálculo
 * del check-digit usa la fórmula oficial módulo 10 alternado.
 */

import { CODIGOS_ERROR, ErrorTipado } from '@uni-686f6c61/core';

const REGEX_DOI = /^10\.\d{4,9}\/[-._;()/:A-Z0-9]+$/i;
const REGEX_ARXIV = /^(\d{4}\.\d{4,5}(v\d+)?|[a-z-]+\/\d{7}(v\d+)?)$/;
const REGEX_LOOKUP_KEY = /^(doi|isbn|arxiv|openalex):[A-Za-z0-9._\-/+=]{1,128}$/;

/**
 * Valida un DOI y lo devuelve en minúsculas. Lanza `KB_BIB_LOOKUP_KEY_INVALID`
 * si no encaja con el formato oficial Crossref.
 */
export function validarDoi(doi: string): string {
  if (!REGEX_DOI.test(doi)) {
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.KB_BIB_LOOKUP_KEY_INVALID,
      mensaje: 'DOI inválido (formato esperado: 10.xxxx/...)',
      metadatos: { doi },
    });
  }
  return doi.toLowerCase();
}

/**
 * Valida un ISBN-10 o ISBN-13 y lo devuelve normalizado a ISBN-13.
 * Calcula los checksums según la fórmula oficial.
 */
export function validarIsbn(isbn: string): string {
  const limpio = isbn.replace(/[\s-]/g, '').toUpperCase();
  if (limpio.length === 10) {
    if (!/^\d{9}[\dX]$/.test(limpio)) {
      throw new ErrorTipado({
        codigo: CODIGOS_ERROR.KB_BIB_LOOKUP_KEY_INVALID,
        mensaje: 'ISBN-10 inválido (formato)',
        metadatos: { isbn },
      });
    }
    if (!validarChecksumIsbn10(limpio)) {
      throw new ErrorTipado({
        codigo: CODIGOS_ERROR.KB_BIB_LOOKUP_KEY_INVALID,
        mensaje: 'ISBN-10 inválido (checksum)',
        metadatos: { isbn },
      });
    }
    return isbn10ToIsbn13(limpio);
  }
  if (limpio.length === 13) {
    if (!/^\d{13}$/.test(limpio)) {
      throw new ErrorTipado({
        codigo: CODIGOS_ERROR.KB_BIB_LOOKUP_KEY_INVALID,
        mensaje: 'ISBN-13 inválido (formato)',
        metadatos: { isbn },
      });
    }
    if (!validarChecksumIsbn13(limpio)) {
      throw new ErrorTipado({
        codigo: CODIGOS_ERROR.KB_BIB_LOOKUP_KEY_INVALID,
        mensaje: 'ISBN-13 inválido (checksum)',
        metadatos: { isbn },
      });
    }
    return limpio;
  }
  throw new ErrorTipado({
    codigo: CODIGOS_ERROR.KB_BIB_LOOKUP_KEY_INVALID,
    mensaje: `ISBN longitud inválida (10 o 13 esperados): ${limpio.length}`,
    metadatos: { isbn, longitud: limpio.length },
  });
}

function validarChecksumIsbn10(isbn10: string): boolean {
  let suma = 0;
  for (let i = 0; i < 9; i += 1) {
    suma += Number.parseInt(isbn10.charAt(i), 10) * (10 - i);
  }
  const ultimo = isbn10.charAt(9);
  const valorUltimo = ultimo === 'X' ? 10 : Number.parseInt(ultimo, 10);
  suma += valorUltimo;
  return suma % 11 === 0;
}

function validarChecksumIsbn13(isbn13: string): boolean {
  let suma = 0;
  for (let i = 0; i < 12; i += 1) {
    const digito = Number.parseInt(isbn13.charAt(i), 10);
    suma += digito * (i % 2 === 0 ? 1 : 3);
  }
  const checksum = (10 - (suma % 10)) % 10;
  return checksum === Number.parseInt(isbn13.charAt(12), 10);
}

function isbn10ToIsbn13(isbn10: string): string {
  const base = `978${isbn10.slice(0, 9)}`;
  let suma = 0;
  for (let i = 0; i < 12; i += 1) {
    const digito = Number.parseInt(base.charAt(i), 10);
    suma += digito * (i % 2 === 0 ? 1 : 3);
  }
  const checksum = (10 - (suma % 10)) % 10;
  return `${base}${checksum}`;
}

/** Valida un arXivId y lo devuelve sin cambios. Sin versión opcional. */
export function validarArxivId(id: string): string {
  if (!REGEX_ARXIV.test(id)) {
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.KB_BIB_LOOKUP_KEY_INVALID,
      mensaje: 'arXivId inválido',
      metadatos: { id },
    });
  }
  return id;
}

/**
 * Valida una `lookup_key` de caché. Lanza `KB_BIB_LOOKUP_KEY_INVALID` si
 * no encaja con la regex obligatoria del threat model (condición 7).
 * Defensa antes de tocar la BD (TM-BIB-03 SQLi).
 */
export function validarLookupKey(key: string): string {
  if (!REGEX_LOOKUP_KEY.test(key)) {
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.KB_BIB_LOOKUP_KEY_INVALID,
      mensaje: 'lookup_key inválida',
      metadatos: { keyLength: key.length },
    });
  }
  return key;
}
