/**
 * Tests de fingerprint de fuente (HU-29 ingesta de PDF digital,
 * ADR-014 idempotencia).
 *
 * El fingerprint identifica de manera única una fuente o un trozo de
 * contenido textual. Cubre el caso binario (bytes del fichero) y el
 * caso textual (contenido normalizado a LF, sin BOM).
 */

import { describe, expect, it } from 'vitest';
import { fingerprintBinario, fingerprintTextoNormalizado } from './fingerprint.js';

describe('fingerprintBinario', () => {
  it('devuelve SHA-256 hex de 64 caracteres de un buffer', () => {
    const buf = new Uint8Array([0x68, 0x6f, 0x6c, 0x61]); // "hola"
    const fp = fingerprintBinario(buf);
    expect(fp).toHaveLength(64);
    expect(/^[0-9a-f]{64}$/.test(fp)).toBe(true);
  });

  it('es estable: mismo buffer produce mismo fingerprint', () => {
    const buf = new Uint8Array([1, 2, 3, 4, 5]);
    expect(fingerprintBinario(buf)).toBe(fingerprintBinario(buf));
  });

  it('cambia el fingerprint si cambia un solo byte', () => {
    const a = new Uint8Array([1, 2, 3]);
    const b = new Uint8Array([1, 2, 4]);
    expect(fingerprintBinario(a)).not.toBe(fingerprintBinario(b));
  });
});

describe('fingerprintTextoNormalizado', () => {
  it('normaliza CRLF y CR a LF antes de hashear', () => {
    const crlf = 'línea 1\r\nlínea 2';
    const cr = 'línea 1\rlínea 2';
    const lf = 'línea 1\nlínea 2';
    const a = fingerprintTextoNormalizado(crlf);
    const b = fingerprintTextoNormalizado(cr);
    const c = fingerprintTextoNormalizado(lf);
    expect(a).toBe(c);
    expect(b).toBe(c);
  });

  it('elimina el BOM al principio si está presente', () => {
    const conBom = `﻿hola mundo`;
    const sinBom = 'hola mundo';
    expect(fingerprintTextoNormalizado(conBom)).toBe(fingerprintTextoNormalizado(sinBom));
  });

  it('diferencia textos distintos', () => {
    expect(fingerprintTextoNormalizado('a')).not.toBe(fingerprintTextoNormalizado('b'));
  });

  it('produce 64 caracteres hexadecimales', () => {
    const fp = fingerprintTextoNormalizado('texto cualquiera');
    expect(fp).toHaveLength(64);
    expect(/^[0-9a-f]{64}$/.test(fp)).toBe(true);
  });
});
