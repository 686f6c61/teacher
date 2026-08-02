/**
 * @module @uni-686f6c61/teacher-kb/store/encryption
 *
 * Primitivas AES-256-GCM AEAD con AAD vinculado al par {asignaturaId,
 * chunkId} (HU-48, ADR-032). Sin estado: funciones puras que reciben la
 * clave derivada (subClave 32 bytes) y devuelven o consumen Buffers
 * explícitos.
 *
 * Reglas duras (threat-model-hu48 §3 y §9.1):
 *   - IV de 12 bytes generado con `crypto.randomBytes` (CSPRNG).
 *   - authTag de 16 bytes obligatorio.
 *   - AAD canónico length-prefix con version byte 0x01 (inyectivo: no hay
 *     dos pares `(asignaturaId, chunkId)` distintos que produzcan el mismo
 *     Buffer). Esto cierra la exigencia C1 del threat model y previene
 *     ataques de AAD swap por separador.
 *   - `asignaturaId` valida contra `/^[a-zA-Z0-9_-]{1,64}$/`.
 *   - `chunkId` valida contra `/^[a-zA-Z0-9_-]{1,128}$/`.
 *   - Errores tipados: `KB_ENCRYPTION_INVALID_CONTEXT` (validación de
 *     entrada del AAD), `KB_ENCRYPTION_DECRYPT_FAILED` (criptografía
 *     genuina: longitud IV/tag/clave inválida), `KB_ENCRYPTION_TAMPER_DETECTED`,
 *     `KB_ENCRYPTION_AAD_MISMATCH`.
 *
 * Discriminación TAMPER vs AAD_MISMATCH: `node:crypto` lanza el mismo
 * error para tag inválido y para AAD inconsistente. La discriminación se
 * hace por contexto explícito vía `opciones.etiquetaErrorAAD`. En
 * operación normal, cualquier fallo de `decipher.final()` se reetiqueta
 * como `KB_ENCRYPTION_TAMPER_DETECTED`. El error original de `node:crypto`
 * se preserva en `cause` pero el mensaje fijo no filtra plaintext.
 *
 * @critical CSO-HU48 — toda modificación requiere revisión CSO.
 */

import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { CODIGOS_ERROR, ErrorTipado } from '@uni-686f6c61/core';

/** Contexto AAD vinculado al chunk. */
export interface ContextoAAD {
  readonly asignaturaId: string;
  readonly chunkId: string;
}

/** Tripleta de cifrado AEAD que se persiste por chunk. */
export interface RegistroCifrado {
  /** Ciphertext puro, longitud = len(plaintext). */
  readonly ciphertext: Buffer;
  /** Nonce de 12 bytes (NIST SP 800-38D §8.2). */
  readonly iv: Buffer;
  /** Authentication tag de 16 bytes (máximo de AES-GCM). */
  readonly authTag: Buffer;
}

/** Opciones del descifrado. */
export interface OpcionesDesencriptar {
  /**
   * Si `true`, los fallos de `decipher.final()` se reetiquetan como
   * `KB_ENCRYPTION_AAD_MISMATCH` en lugar de `KB_ENCRYPTION_TAMPER_DETECTED`.
   * Sólo usar cuando el llamante sabe que está pasando un AAD distinto
   * del original (tests adversariales). En operación normal, dejar `false`.
   */
  readonly etiquetaErrorAAD?: boolean;
}

const TAM_IV = 12;
const TAM_AUTH_TAG = 16;
const TAM_CLAVE = 32;
const VERSION_AAD = 0x01;
const REGEX_ASIGNATURA_ID = /^[a-zA-Z0-9_-]{1,64}$/;
const REGEX_CHUNK_ID = /^[a-zA-Z0-9_-]{1,128}$/;

function validarContexto(contexto: ContextoAAD): void {
  if (!REGEX_ASIGNATURA_ID.test(contexto.asignaturaId)) {
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.KB_ENCRYPTION_INVALID_CONTEXT,
      mensaje:
        'asignaturaId fuera del formato permitido (regex ^[a-zA-Z0-9_-]{1,64}$). Defensa contra inyección en AAD.',
      metadatos: { campo: 'asignaturaId' },
    });
  }
  if (!REGEX_CHUNK_ID.test(contexto.chunkId)) {
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.KB_ENCRYPTION_INVALID_CONTEXT,
      mensaje:
        'chunkId fuera del formato permitido (regex ^[a-zA-Z0-9_-]{1,128}$). Defensa contra inyección en AAD.',
      metadatos: { campo: 'chunkId' },
    });
  }
  // Defensa adicional: longitudes UTF-8 acotadas a 255 bytes para el
  // length-prefix (1 byte = uint8). Con las regex anteriores ya está
  // garantizado, pero comprobamos por defensa en profundidad.
  const lenA = Buffer.byteLength(contexto.asignaturaId, 'utf8');
  const lenC = Buffer.byteLength(contexto.chunkId, 'utf8');
  if (lenA > 255 || lenC > 255) {
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.KB_ENCRYPTION_INVALID_CONTEXT,
      mensaje: 'Longitud UTF-8 de asignaturaId o chunkId excede 255 bytes.',
      metadatos: { lenA, lenC },
    });
  }
}

/**
 * Serialización canónica del AAD con length-prefix y version byte. El
 * formato es:
 *
 * ```
 * [0x01] [len_a:u8] [asignaturaId_utf8] [len_c:u8] [chunkId_utf8]
 * ```
 *
 * Es inyectivo: dos pares `(asignaturaId, chunkId)` distintos producen
 * Buffers distintos. Esto previene el ataque clásico de AAD swap por
 * separador (`"a:b:c"` no se distingue de `(a, b:c)` vs `(a:b, c)`).
 *
 * Público sólo para tests; no usar en código de producción.
 */
export function serializarAAD(contexto: ContextoAAD): Buffer {
  validarContexto(contexto);
  const asignaturaBuf = Buffer.from(contexto.asignaturaId, 'utf8');
  const chunkBuf = Buffer.from(contexto.chunkId, 'utf8');
  return Buffer.concat([
    Buffer.from([VERSION_AAD]),
    Buffer.from([asignaturaBuf.length]),
    asignaturaBuf,
    Buffer.from([chunkBuf.length]),
    chunkBuf,
  ]);
}

function validarClave(subClave: Buffer): void {
  if (subClave.length !== TAM_CLAVE) {
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.KB_ENCRYPTION_DECRYPT_FAILED,
      mensaje: `Longitud de clave inválida (esperado ${TAM_CLAVE}, recibido ${subClave.length}).`,
      metadatos: { tamEsperado: TAM_CLAVE, tamRecibido: subClave.length },
    });
  }
}

/**
 * Cifra `plaintext` con AES-256-GCM usando IV aleatorio de 12 bytes y AAD
 * canónico length-prefix. Devuelve la tripleta `(ciphertext, iv, authTag)`.
 *
 * @critical CSO-HU48
 * @throws ErrorTipado(KB_ENCRYPTION_DECRYPT_FAILED) si la clave no es de
 *   32 bytes.
 * @throws ErrorTipado(KB_ENCRYPTION_INVALID_CONTEXT) si el contexto AAD
 *   no pasa la validación regex/longitud.
 */
export function encriptar(
  plaintext: Buffer | string,
  contexto: ContextoAAD,
  subClave: Buffer,
): RegistroCifrado {
  validarClave(subClave);
  const aad = serializarAAD(contexto);
  const datos = typeof plaintext === 'string' ? Buffer.from(plaintext, 'utf8') : plaintext;
  const iv = randomBytes(TAM_IV);
  const cipher = createCipheriv('aes-256-gcm', subClave, iv);
  cipher.setAAD(aad, { plaintextLength: datos.length });
  const ciphertext = Buffer.concat([cipher.update(datos), cipher.final()]);
  const authTag = cipher.getAuthTag();
  if (authTag.length !== TAM_AUTH_TAG) {
    // Defensa en profundidad: AES-GCM siempre devuelve 16 bytes por
    // contrato, pero si una versión futura de node:crypto cambiase esto
    // queremos fallar fail-loud.
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.KB_ENCRYPTION_DECRYPT_FAILED,
      mensaje: `authTag inválido tras cifrar (esperado ${TAM_AUTH_TAG}, recibido ${authTag.length}).`,
      metadatos: { tamEsperado: TAM_AUTH_TAG, tamRecibido: authTag.length },
    });
  }
  return { ciphertext, iv, authTag };
}

/**
 * Descifra `ciphertext` con AES-256-GCM. Verifica el authTag contra el
 * AAD canónico del contexto. Si la verificación falla, lanza error tipado
 * con código `KB_ENCRYPTION_TAMPER_DETECTED` o `KB_ENCRYPTION_AAD_MISMATCH`
 * según el modo de invocación.
 *
 * @critical CSO-HU48
 * @throws ErrorTipado(KB_ENCRYPTION_DECRYPT_FAILED) si las longitudes de
 *   los argumentos son inválidas (verificadas antes de invocar
 *   `setAuthTag` para no filtrar información de OpenSSL).
 * @throws ErrorTipado(KB_ENCRYPTION_TAMPER_DETECTED) si el authTag no
 *   autentica (modo normal).
 * @throws ErrorTipado(KB_ENCRYPTION_AAD_MISMATCH) si `etiquetaErrorAAD`
 *   está activo y el descifrado falla.
 */
export function desencriptar(
  ciphertext: Buffer,
  iv: Buffer,
  authTag: Buffer,
  contexto: ContextoAAD,
  subClave: Buffer,
  opciones?: OpcionesDesencriptar,
): Buffer {
  // Validaciones de longitud ANTES de tocar el cipher (defensa contra
  // mensajes opacos de OpenSSL y oracles de timing por error message).
  validarClave(subClave);
  if (iv.length !== TAM_IV) {
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.KB_ENCRYPTION_DECRYPT_FAILED,
      mensaje: `Longitud de IV inválida (esperado ${TAM_IV}, recibido ${iv.length}).`,
      metadatos: { tamEsperado: TAM_IV, tamRecibido: iv.length },
    });
  }
  if (authTag.length !== TAM_AUTH_TAG) {
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.KB_ENCRYPTION_DECRYPT_FAILED,
      mensaje: `Longitud de authTag inválida (esperado ${TAM_AUTH_TAG}, recibido ${authTag.length}).`,
      metadatos: { tamEsperado: TAM_AUTH_TAG, tamRecibido: authTag.length },
    });
  }
  const aad = serializarAAD(contexto);
  const decipher = createDecipheriv('aes-256-gcm', subClave, iv);
  decipher.setAAD(aad, { plaintextLength: ciphertext.length });
  decipher.setAuthTag(authTag);
  try {
    return Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  } catch (e: unknown) {
    if (opciones?.etiquetaErrorAAD === true) {
      throw new ErrorTipado({
        codigo: CODIGOS_ERROR.KB_ENCRYPTION_AAD_MISMATCH,
        mensaje: 'Contexto de autenticación inconsistente. Verifica chunkId y asignaturaId.',
        causa: e,
      });
    }
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.KB_ENCRYPTION_TAMPER_DETECTED,
      mensaje: 'Detectada manipulación del store. Restaura desde backup o reingiere.',
      causa: e,
    });
  }
}
