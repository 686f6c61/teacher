/**
 * @module @uni-686f6c61/teacher-kb/util/saneamiento
 *
 * Saneamiento de inputs libres del profesor antes de persistir en BD o
 * propagar a consumidores aguas abajo (HTML reports, web UI, export PDF).
 *
 * Mitigación TM2-13: el profesor puede introducir (intencionalmente o por
 * copy-paste de material malicioso) HTML/script o caracteres de control en
 * campos libres (renombrar.nuevoTitulo, dividir.subClusters[].titulo,
 * añadir.titulo). Aunque los prepared statements de SQLite evitan
 * inyección SQL, el texto se persiste literal y un consumidor futuro lo
 * renderizaría como XSS.
 *
 * Estrategia defensiva (defensa en profundidad):
 *   1. Strip de los tres caracteres XML/HTML peligrosos: `<`, `>`, `&`.
 *   2. Eliminación de caracteres de control Unicode (categoría `\p{Cc}`).
 *      Esto incluye también `\n`, `\r`, `\t`: los títulos son de una sola
 *      línea, no necesitamos preservar saltos.
 *   3. `normalizarRAE` del core (minúsculas, sin emojis, NFC).
 *   4. Truncado a `maxLength` caracteres (defecto 200).
 *
 */

import { normalizarRAE } from '@uni-686f6c61/core';

/** Longitud máxima por defecto si no se indica `maxLength`. */
export const MAX_LENGTH_DEFECTO = 200;

/**
 * Sanea un texto libre del profesor antes de persistirlo.
 *
 * Pasos aplicados en este orden:
 *   1. Strip `<`, `>`, `&` (defensa XSS).
 *   2. Strip control characters Unicode (`\p{Cc}`).
 *   3. `normalizarRAE` (NFC + minúsculas locale es-ES + sin emojis).
 *   4. Truncado a `maxLength` caracteres.
 *
 * @param texto - Cadena de entrada del profesor.
 * @param maxLength - Longitud máxima del resultado (entero positivo). Defecto 200.
 * @returns Cadena saneada.
 * @throws TypeError si `texto` no es string.
 * @throws RangeError si `maxLength` no es entero positivo.
 *
 * @example
 * sanearTextoLibre('<script>alert(1)</script>Lógica de Predicados');
 * // → 'scriptalert(1)/scriptlógica de predicados' (truncado a 200)
 */
export function sanearTextoLibre(texto: string, maxLength: number = MAX_LENGTH_DEFECTO): string {
  if (typeof texto !== 'string') {
    throw new TypeError(`texto debe ser string, recibido: ${typeof texto}`);
  }
  if (!Number.isInteger(maxLength) || maxLength <= 0) {
    throw new RangeError(`maxLength debe ser entero positivo, recibido: ${String(maxLength)}`);
  }

  // 1. Strip HTML/XML peligrosos.
  let trabajo = texto.replace(/[<>&]/g, '');

  // 2. Strip control characters Unicode (incluye \n, \r, \t).
  // Se eliminan tras el strip de tags para evitar dejar fragmentos extraños.
  trabajo = trabajo.normalize('NFC').replace(/\p{Cc}/gu, '');

  // 3. Normalización RAE: minúsculas locale es-ES, sin emojis, NFC.
  trabajo = normalizarRAE(trabajo);

  // 4. Truncado a longitud máxima.
  if (trabajo.length > maxLength) {
    trabajo = trabajo.slice(0, maxLength);
  }

  return trabajo;
}
