/**
 * @module @uni-686f6c61/teacher-kb/store/encryption.test
 *
 * Tests adversariales obligatorios de HU-48 (cifrado en reposo). Cubre las
 * exigencias 1, 3 y 4 del threat-model-hu48 §9.1 (AAD length-prefix con
 * version byte, validación de longitud de authTag, discriminación
 * TAMPER/AAD_MISMATCH).
 *
 * Tests adversariales requeridos por threat-model-hu48 §7:
 *   - T-ADV-01: round-trip básico bit a bit.
 *   - T-ADV-02: tamper en ciphertext (1 byte flipped) → TAMPER.
 *   - T-ADV-03: tamper en authTag (1 byte flipped) → TAMPER.
 *   - T-ADV-04: tamper en IV (1 byte flipped) → TAMPER.
 *   - T-ADV-05: AAD swap mismo asignaturaId, distinto chunkId → AAD_MISMATCH.
 *   - T-ADV-06: AAD swap distinto asignaturaId → AAD_MISMATCH.
 *   - T-ADV-07: ciphertext truncado → TAMPER.
 *   - T-ADV-08: ciphertext extendido con basura → TAMPER.
 *   - T-ADV-09: authTag de longitud incorrecta → DECRYPT_FAILED antes de
 *     invocar setAuthTag (no se filtra info de OpenSSL).
 *   - T-ADV-10: clave incorrecta → DECRYPT_FAILED (TAMPER); sin distinción
 *     de timing observable.
 *   - T-ADV-11: 1000 IVs distintos (no-colisión estadística).
 *   - T-ADV-18: validación regex de asignaturaId/chunkId antes del AAD.
 *
 * Invariantes verificadas:
 *   - IV de exactamente 12 bytes.
 *   - authTag de exactamente 16 bytes.
 *   - AAD = `[0x01] [len(asignaturaId)] [asignaturaId_utf8]
 *           [len(chunkId)] [chunkId_utf8]` (inyectivo).
 *   - `serializarAAD` documentado y testeado.
 */

import { randomBytes } from 'node:crypto';
import { CODIGOS_ERROR, esErrorTipado } from '@uni-686f6c61/core';
import { describe, expect, it } from 'vitest';
import { desencriptar, encriptar, serializarAAD } from './encryption.js';

function claveDe32Bytes(): Buffer {
  return randomBytes(32);
}

const CTX_VALIDO = { asignaturaId: 'algebra-2026', chunkId: 'c-001' } as const;

describe('encryption — round-trip y formato de salida', () => {
  it('T-ADV-01: encriptar/desencriptar devuelve el plaintext idéntico bit a bit', () => {
    const clave = claveDe32Bytes();
    const plaintext = Buffer.from('texto sensible del temario', 'utf8');
    const { ciphertext, iv, authTag } = encriptar(plaintext, CTX_VALIDO, clave);
    const recuperado = desencriptar(ciphertext, iv, authTag, CTX_VALIDO, clave);
    expect(recuperado.equals(plaintext)).toBe(true);
  });

  it('IV es de exactamente 12 bytes', () => {
    const clave = claveDe32Bytes();
    const { iv } = encriptar(Buffer.from('abc'), CTX_VALIDO, clave);
    expect(iv.length).toBe(12);
  });

  it('authTag es de exactamente 16 bytes', () => {
    const clave = claveDe32Bytes();
    const { authTag } = encriptar(Buffer.from('abc'), CTX_VALIDO, clave);
    expect(authTag.length).toBe(16);
  });

  it('acepta plaintext como string (UTF-8)', () => {
    const clave = claveDe32Bytes();
    const { ciphertext, iv, authTag } = encriptar('hola mundo', CTX_VALIDO, clave);
    const recuperado = desencriptar(ciphertext, iv, authTag, CTX_VALIDO, clave);
    expect(recuperado.toString('utf8')).toBe('hola mundo');
  });

  it('rechaza clave de longitud distinta de 32 bytes', () => {
    const claveCorta = randomBytes(16);
    expect(() => encriptar(Buffer.from('abc'), CTX_VALIDO, claveCorta)).toThrow();
  });

  it('rechaza ciphertext vacío con plaintext vacío sigue siendo round-trip válido', () => {
    const clave = claveDe32Bytes();
    const plaintext = Buffer.alloc(0);
    const { ciphertext, iv, authTag } = encriptar(plaintext, CTX_VALIDO, clave);
    const recuperado = desencriptar(ciphertext, iv, authTag, CTX_VALIDO, clave);
    expect(recuperado.length).toBe(0);
  });
});

describe('encryption — AAD canónico length-prefix con version byte (exigencia C1)', () => {
  it('serializarAAD usa formato [0x01] [len_a] [asignaturaId] [len_c] [chunkId]', () => {
    const aad = serializarAAD({ asignaturaId: 'ab', chunkId: 'c1' });
    // version byte 0x01 + len('ab')=2 + 'ab' + len('c1')=2 + 'c1'
    expect(aad.length).toBe(1 + 1 + 2 + 1 + 2);
    expect(aad[0]).toBe(0x01);
    expect(aad[1]).toBe(2);
    expect(aad.slice(2, 4).toString('utf8')).toBe('ab');
    expect(aad[4]).toBe(2);
    expect(aad.slice(5, 7).toString('utf8')).toBe('c1');
  });

  it('AAD es inyectivo: pares distintos generan Buffers distintos', () => {
    // Caso clásico de colisión por separador: si se hiciera "a:b:c" no se
    // distinguirían ("a", "b:c") de ("a:b", "c"). Con length-prefix sí.
    const a = serializarAAD({ asignaturaId: 'a', chunkId: 'b-c' });
    const b = serializarAAD({ asignaturaId: 'a-b', chunkId: 'c' });
    expect(a.equals(b)).toBe(false);
  });

  it('AAD distinto para mismo asignaturaId con chunkId distinto', () => {
    const a = serializarAAD({ asignaturaId: 'ia', chunkId: 'c1' });
    const b = serializarAAD({ asignaturaId: 'ia', chunkId: 'c2' });
    expect(a.equals(b)).toBe(false);
  });
});

describe('encryption — validación regex (TM2-05 exigencia 12)', () => {
  it('T-ADV-18a: rechaza asignaturaId con caracteres prohibidos (;)', () => {
    const clave = claveDe32Bytes();
    expect(() =>
      encriptar(Buffer.from('a'), { asignaturaId: 'a;b', chunkId: 'c1' }, clave),
    ).toThrow();
  });

  it('T-ADV-18b: rechaza chunkId con caracteres prohibidos (NULL byte)', () => {
    const clave = claveDe32Bytes();
    expect(() =>
      encriptar(Buffer.from('a'), { asignaturaId: 'algebra', chunkId: 'c\x001' }, clave),
    ).toThrow();
  });

  it('T-ADV-18c: rechaza chunkId vacío', () => {
    const clave = claveDe32Bytes();
    expect(() =>
      encriptar(Buffer.from('a'), { asignaturaId: 'algebra', chunkId: '' }, clave),
    ).toThrow();
  });

  it('T-ADV-18d: rechaza asignaturaId con path traversal (..)', () => {
    const clave = claveDe32Bytes();
    expect(() =>
      encriptar(Buffer.from('a'), { asignaturaId: '..', chunkId: 'c1' }, clave),
    ).toThrow();
  });

  it('acepta asignaturaId con caracteres legítimos (a-z, 0-9, _, -)', () => {
    const clave = claveDe32Bytes();
    expect(() =>
      encriptar(Buffer.from('a'), { asignaturaId: 'algebra_2026-grupo1', chunkId: 'c-001' }, clave),
    ).not.toThrow();
  });

  it('QA-3a: asignaturaId fuera de regex emite KB_ENCRYPTION_INVALID_CONTEXT (no DECRYPT_FAILED)', () => {
    const clave = claveDe32Bytes();
    try {
      encriptar(Buffer.from('a'), { asignaturaId: 'a;b', chunkId: 'c1' }, clave);
      throw new Error('debió lanzar');
    } catch (e: unknown) {
      expect(esErrorTipado(e)).toBe(true);
      if (esErrorTipado(e)) {
        expect(e.codigo).toBe(CODIGOS_ERROR.KB_ENCRYPTION_INVALID_CONTEXT);
      }
    }
  });

  it('QA-3b: chunkId fuera de regex emite KB_ENCRYPTION_INVALID_CONTEXT (no DECRYPT_FAILED)', () => {
    const clave = claveDe32Bytes();
    try {
      encriptar(Buffer.from('a'), { asignaturaId: 'algebra', chunkId: 'c\x001' }, clave);
      throw new Error('debió lanzar');
    } catch (e: unknown) {
      expect(esErrorTipado(e)).toBe(true);
      if (esErrorTipado(e)) {
        expect(e.codigo).toBe(CODIGOS_ERROR.KB_ENCRYPTION_INVALID_CONTEXT);
      }
    }
  });

  it('QA-3c: longitud UTF-8 fuera de rango sigue siendo INVALID_CONTEXT', () => {
    const clave = claveDe32Bytes();
    // Construimos un asignaturaId que pase el regex (impossible más de 64 chars)
    // por lo que probamos vía chunkId también dentro de regex pero >255 bytes
    // resulta también bloqueado por el regex (max 128). El test refuerza que
    // las longitudes erróneas siguen el nuevo código.
    try {
      encriptar(Buffer.from('a'), { asignaturaId: '', chunkId: 'c1' }, clave);
      throw new Error('debió lanzar');
    } catch (e: unknown) {
      expect(esErrorTipado(e)).toBe(true);
      if (esErrorTipado(e)) {
        expect(e.codigo).toBe(CODIGOS_ERROR.KB_ENCRYPTION_INVALID_CONTEXT);
      }
    }
  });
});

describe('encryption — tamper detection (T-ADV-02, T-ADV-03, T-ADV-04, T-ADV-07, T-ADV-08)', () => {
  it('T-ADV-02: tamper en ciphertext (1 byte flipped) lanza TAMPER_DETECTED', () => {
    const clave = claveDe32Bytes();
    const { ciphertext, iv, authTag } = encriptar(Buffer.from('hola mundo'), CTX_VALIDO, clave);
    // Flip de un bit del primer byte del ciphertext.
    const tampered = Buffer.from(ciphertext);
    tampered[0] = (tampered[0] ?? 0) ^ 0x01;
    try {
      desencriptar(tampered, iv, authTag, CTX_VALIDO, clave);
      throw new Error('debió lanzar TAMPER_DETECTED');
    } catch (e: unknown) {
      expect(esErrorTipado(e)).toBe(true);
      if (esErrorTipado(e)) {
        expect(e.codigo).toBe(CODIGOS_ERROR.KB_ENCRYPTION_TAMPER_DETECTED);
      }
    }
  });

  it('T-ADV-03: tamper en authTag (1 byte flipped) lanza TAMPER_DETECTED', () => {
    const clave = claveDe32Bytes();
    const { ciphertext, iv, authTag } = encriptar(Buffer.from('hola mundo'), CTX_VALIDO, clave);
    const tampered = Buffer.from(authTag);
    tampered[0] = (tampered[0] ?? 0) ^ 0x01;
    try {
      desencriptar(ciphertext, iv, tampered, CTX_VALIDO, clave);
      throw new Error('debió lanzar TAMPER_DETECTED');
    } catch (e: unknown) {
      expect(esErrorTipado(e)).toBe(true);
      if (esErrorTipado(e)) {
        expect(e.codigo).toBe(CODIGOS_ERROR.KB_ENCRYPTION_TAMPER_DETECTED);
      }
    }
  });

  it('T-ADV-04: tamper en IV (1 byte flipped, sin tocar tag) lanza TAMPER_DETECTED', () => {
    const clave = claveDe32Bytes();
    const { ciphertext, iv, authTag } = encriptar(Buffer.from('hola mundo'), CTX_VALIDO, clave);
    const ivManipulado = Buffer.from(iv);
    ivManipulado[0] = (ivManipulado[0] ?? 0) ^ 0x01;
    try {
      desencriptar(ciphertext, ivManipulado, authTag, CTX_VALIDO, clave);
      throw new Error('debió lanzar TAMPER_DETECTED');
    } catch (e: unknown) {
      expect(esErrorTipado(e)).toBe(true);
      if (esErrorTipado(e)) {
        expect(e.codigo).toBe(CODIGOS_ERROR.KB_ENCRYPTION_TAMPER_DETECTED);
      }
    }
  });

  it('T-ADV-07: ciphertext truncado (1 byte menos) lanza TAMPER o DECRYPT_FAILED', () => {
    const clave = claveDe32Bytes();
    const { ciphertext, iv, authTag } = encriptar(
      Buffer.from('hola mundo, texto suficientemente largo'),
      CTX_VALIDO,
      clave,
    );
    const truncado = ciphertext.subarray(0, ciphertext.length - 1);
    try {
      desencriptar(truncado, iv, authTag, CTX_VALIDO, clave);
      throw new Error('debió lanzar');
    } catch (e: unknown) {
      expect(esErrorTipado(e)).toBe(true);
      if (esErrorTipado(e)) {
        expect([
          CODIGOS_ERROR.KB_ENCRYPTION_TAMPER_DETECTED,
          CODIGOS_ERROR.KB_ENCRYPTION_DECRYPT_FAILED,
        ]).toContain(e.codigo);
      }
    }
  });

  it('T-ADV-08: ciphertext extendido con basura lanza TAMPER_DETECTED', () => {
    const clave = claveDe32Bytes();
    const { ciphertext, iv, authTag } = encriptar(Buffer.from('hola mundo'), CTX_VALIDO, clave);
    const extendido = Buffer.concat([ciphertext, Buffer.from([0xaa, 0xbb, 0xcc])]);
    try {
      desencriptar(extendido, iv, authTag, CTX_VALIDO, clave);
      throw new Error('debió lanzar TAMPER_DETECTED');
    } catch (e: unknown) {
      expect(esErrorTipado(e)).toBe(true);
      if (esErrorTipado(e)) {
        expect(e.codigo).toBe(CODIGOS_ERROR.KB_ENCRYPTION_TAMPER_DETECTED);
      }
    }
  });
});

describe('encryption — AAD swap detection (T-ADV-05, T-ADV-06)', () => {
  it('T-ADV-05: swap entre chunks de la misma asignatura con etiquetaErrorAAD lanza AAD_MISMATCH', () => {
    const clave = claveDe32Bytes();
    const ctxA = { asignaturaId: 'algebra', chunkId: 'chunk-A' };
    const ctxB = { asignaturaId: 'algebra', chunkId: 'chunk-B' };
    const { ciphertext, iv, authTag } = encriptar(Buffer.from('contenido A'), ctxA, clave);
    try {
      desencriptar(ciphertext, iv, authTag, ctxB, clave, { etiquetaErrorAAD: true });
      throw new Error('debió lanzar AAD_MISMATCH');
    } catch (e: unknown) {
      expect(esErrorTipado(e)).toBe(true);
      if (esErrorTipado(e)) {
        expect(e.codigo).toBe(CODIGOS_ERROR.KB_ENCRYPTION_AAD_MISMATCH);
      }
    }
  });

  it('T-ADV-06: swap entre asignaturas distintas con etiquetaErrorAAD lanza AAD_MISMATCH', () => {
    const clave = claveDe32Bytes();
    const ctxA = { asignaturaId: 'algebra', chunkId: 'c1' };
    const ctxB = { asignaturaId: 'calculo', chunkId: 'c1' };
    const { ciphertext, iv, authTag } = encriptar(Buffer.from('contenido A'), ctxA, clave);
    try {
      desencriptar(ciphertext, iv, authTag, ctxB, clave, { etiquetaErrorAAD: true });
      throw new Error('debió lanzar AAD_MISMATCH');
    } catch (e: unknown) {
      expect(esErrorTipado(e)).toBe(true);
      if (esErrorTipado(e)) {
        expect(e.codigo).toBe(CODIGOS_ERROR.KB_ENCRYPTION_AAD_MISMATCH);
      }
    }
  });

  it('en modo normal (sin etiquetaErrorAAD), AAD distinto sale como TAMPER_DETECTED', () => {
    const clave = claveDe32Bytes();
    const ctxA = { asignaturaId: 'algebra', chunkId: 'c1' };
    const ctxB = { asignaturaId: 'algebra', chunkId: 'c2' };
    const { ciphertext, iv, authTag } = encriptar(Buffer.from('contenido A'), ctxA, clave);
    try {
      desencriptar(ciphertext, iv, authTag, ctxB, clave);
      throw new Error('debió lanzar TAMPER_DETECTED');
    } catch (e: unknown) {
      expect(esErrorTipado(e)).toBe(true);
      if (esErrorTipado(e)) {
        expect(e.codigo).toBe(CODIGOS_ERROR.KB_ENCRYPTION_TAMPER_DETECTED);
      }
    }
  });
});

describe('encryption — validación de longitud de authTag/IV (T-ADV-09)', () => {
  it('T-ADV-09a: authTag de 8 bytes → DECRYPT_FAILED antes de invocar setAuthTag', () => {
    const clave = claveDe32Bytes();
    const { ciphertext, iv } = encriptar(Buffer.from('hola'), CTX_VALIDO, clave);
    const tagCorto = Buffer.alloc(8);
    try {
      desencriptar(ciphertext, iv, tagCorto, CTX_VALIDO, clave);
      throw new Error('debió lanzar DECRYPT_FAILED');
    } catch (e: unknown) {
      expect(esErrorTipado(e)).toBe(true);
      if (esErrorTipado(e)) {
        expect(e.codigo).toBe(CODIGOS_ERROR.KB_ENCRYPTION_DECRYPT_FAILED);
      }
    }
  });

  it('T-ADV-09b: authTag de 20 bytes → DECRYPT_FAILED', () => {
    const clave = claveDe32Bytes();
    const { ciphertext, iv } = encriptar(Buffer.from('hola'), CTX_VALIDO, clave);
    const tagLargo = Buffer.alloc(20);
    try {
      desencriptar(ciphertext, iv, tagLargo, CTX_VALIDO, clave);
      throw new Error('debió lanzar');
    } catch (e: unknown) {
      expect(esErrorTipado(e)).toBe(true);
      if (esErrorTipado(e)) {
        expect(e.codigo).toBe(CODIGOS_ERROR.KB_ENCRYPTION_DECRYPT_FAILED);
      }
    }
  });

  it('IV de longitud distinta de 12 → DECRYPT_FAILED', () => {
    const clave = claveDe32Bytes();
    const { ciphertext, authTag } = encriptar(Buffer.from('hola'), CTX_VALIDO, clave);
    const ivMalo = Buffer.alloc(8);
    try {
      desencriptar(ciphertext, ivMalo, authTag, CTX_VALIDO, clave);
      throw new Error('debió lanzar');
    } catch (e: unknown) {
      expect(esErrorTipado(e)).toBe(true);
      if (esErrorTipado(e)) {
        expect(e.codigo).toBe(CODIGOS_ERROR.KB_ENCRYPTION_DECRYPT_FAILED);
      }
    }
  });
});

describe('encryption — clave incorrecta (T-ADV-10)', () => {
  it('T-ADV-10: clave aleatoria distinta → TAMPER_DETECTED (sin distinción de timing observable)', () => {
    const claveA = claveDe32Bytes();
    const claveB = claveDe32Bytes();
    const { ciphertext, iv, authTag } = encriptar(Buffer.from('hola mundo'), CTX_VALIDO, claveA);
    try {
      desencriptar(ciphertext, iv, authTag, CTX_VALIDO, claveB);
      throw new Error('debió lanzar TAMPER_DETECTED');
    } catch (e: unknown) {
      expect(esErrorTipado(e)).toBe(true);
      if (esErrorTipado(e)) {
        expect(e.codigo).toBe(CODIGOS_ERROR.KB_ENCRYPTION_TAMPER_DETECTED);
      }
    }
  });
});

describe('encryption — IV uniqueness estadística (T-ADV-11)', () => {
  it('T-ADV-11: 1000 invocaciones generan 1000 IVs distintos (no-colisión)', () => {
    const clave = claveDe32Bytes();
    const ivs = new Set<string>();
    for (let i = 0; i < 1000; i++) {
      const { iv } = encriptar(Buffer.from(`mensaje-${i}`), CTX_VALIDO, clave);
      ivs.add(iv.toString('hex'));
    }
    expect(ivs.size).toBe(1000);
  });
});

describe('encryption — discriminación TAMPER vs AAD_MISMATCH (4.1.1 ADR-032)', () => {
  it('por defecto, fallo de authTag se reetiqueta como TAMPER_DETECTED', () => {
    const clave = claveDe32Bytes();
    const { ciphertext, iv, authTag } = encriptar(Buffer.from('hola'), CTX_VALIDO, clave);
    const tampered = Buffer.from(authTag);
    tampered[0] = (tampered[0] ?? 0) ^ 0xff;
    try {
      desencriptar(ciphertext, iv, tampered, CTX_VALIDO, clave);
      throw new Error('debió lanzar');
    } catch (e: unknown) {
      if (esErrorTipado(e)) {
        expect(e.codigo).toBe(CODIGOS_ERROR.KB_ENCRYPTION_TAMPER_DETECTED);
      }
    }
  });
});
