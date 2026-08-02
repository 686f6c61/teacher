/**
 * @module @uni-686f6c61/teacher-kb/ingest/fingerprint
 *
 * Cálculo de fingerprints SHA-256 para fuentes (HU-29) y para chunks
 * (HU-35). Permite la idempotencia del pipeline (ADR-014): si el
 * fingerprint ya existe en `sources`, no se reprocesa.
 *
 * Reutiliza el helper `fingerprint(input)` de `@uni-686f6c61/core` para
 * mantener un único algoritmo en todo el monorepo.
 *
 * @see packages/teacher-kb/src/ingest/fingerprint.test.ts
 */

import { fingerprint } from '@uni-686f6c61/core';

/**
 * Fingerprint binario: SHA-256 hex del contenido bruto de un fichero.
 *
 * Apropiado para identificar fuentes (PDF, ipynb, imágenes) cuyo contenido
 * no debe modificarse antes de hashear: la integridad del fichero original
 * es lo que importa.
 *
 * @example
 * const fp = fingerprintBinario(buffer);
 * // '9a3c...8f' (64 chars)
 */
export function fingerprintBinario(buf: Uint8Array): string {
  return fingerprint(buf);
}

/**
 * Fingerprint textual con normalización: SHA-256 hex del texto tras:
 *
 *   1. Eliminar el BOM UTF-8 (U+FEFF) al inicio si está presente.
 *   2. Convertir CRLF (`\r\n`) y CR (`\r`) sueltos a LF (`\n`).
 *
 * Apropiado para contenido textual extraído (Markdown, transcripción, código
 * fuente) donde los saltos de línea del sistema no deben afectar la identidad.
 *
 * @example
 * fingerprintTextoNormalizado('hola\r\n') === fingerprintTextoNormalizado('hola\n')
 */
export function fingerprintTextoNormalizado(texto: string): string {
  const sinBom = texto.charCodeAt(0) === 0xfeff ? texto.slice(1) : texto;
  const normalizado = sinBom.replace(/\r\n?/g, '\n');
  return fingerprint(normalizado);
}
