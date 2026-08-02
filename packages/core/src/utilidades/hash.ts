/**
 * @module @uni-686f6c61/core/utilidades/hash
 *
 * Helper de hashing SHA-256 sobre cadenas y buffers. Devuelve la
 * representación hex (64 caracteres) por ser la que aparece en los
 * tipos de dominio (`ChunkMetadata.fingerprint`).
 *
 * No usa Web Crypto: depende de `node:crypto` para que el comportamiento
 * sea determinista entre llamadas y procesos.
 *
 */

import { createHash } from 'node:crypto';

/**
 * SHA-256 hexadecimal de un texto UTF-8 o de un buffer binario.
 *
 * @example
 * fingerprint('hola') === 'b221d9dbb083a7f33428d7c2a3c3198ae925614d70210e28716ccaa7cd4ddb79'
 */
export function fingerprint(input: string | Uint8Array): string {
  const hash = createHash('sha256');
  if (typeof input === 'string') {
    hash.update(input, 'utf8');
  } else {
    hash.update(input);
  }
  return hash.digest('hex');
}
