/**
 * @module @uni-686f6c61/teacher-bibliography/saneamiento/email
 *
 * Validador defensivo del email del polite pool de Crossref (TM-BIB-05).
 * Rechaza cualquier carácter de control o CR/LF (TM-BIB-11). Si el email
 * no valida, devuelve `undefined`: el caller usará el User-Agent genérico
 * sin mailto. **NUNCA** se lanza error al caller — la verificación NO
 * debe fallar por una mala config del email del polite pool.
 *
 * Validación:
 *   1. No vacío.
 *   2. Sólo caracteres imprimibles ASCII (sin control, sin CRLF).
 *   3. Encaja con la regex defensiva `/^[\w.+-]+@[\w-]+\.[\w.-]+$/`.
 *   4. Longitud máxima 254 (RFC 5321 §4.5.3.1.3).
 */

const REGEX_EMAIL = /^[\w.+-]+@[\w-]+\.[\w.-]+$/;
const MAX_LONGITUD_EMAIL = 254;

/**
 * Devuelve el email tal cual si pasa la validación, o `undefined` si
 * el formato es inválido, contiene caracteres de control / CRLF, o
 * excede la longitud máxima permitida.
 */
export function validarEmailPolitePool(email: string | undefined): string | undefined {
  if (email === undefined) return undefined;
  if (email.length === 0 || email.length > MAX_LONGITUD_EMAIL) return undefined;
  // Caracteres de control y CRLF (TM-BIB-11).
  // biome-ignore lint/suspicious/noControlCharactersInRegex: defensa explícita.
  if (/[\x00-\x1f\x7f]/.test(email)) return undefined;
  if (!REGEX_EMAIL.test(email)) return undefined;
  return email;
}
