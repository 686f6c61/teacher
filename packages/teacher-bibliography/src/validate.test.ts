/**
 * @module @uni-686f6c61/teacher-bibliography/validate.test
 *
 * Tests para validadores de DOI, ISBN y arXivId. Casos válidos, casos
 * inválidos y normalización (lowercase DOI, ISBN-10 → ISBN-13).
 */

import { CODIGOS_ERROR, esErrorTipado } from '@uni-686f6c61/core';
import { describe, expect, it } from 'vitest';
import { validarArxivId, validarDoi, validarIsbn, validarLookupKey } from './validate.js';

describe('validarDoi', () => {
  it('acepta un DOI válido y lo devuelve en minúsculas', () => {
    expect(validarDoi('10.1145/3372297.3417263')).toBe('10.1145/3372297.3417263');
    expect(validarDoi('10.1145/ABC')).toBe('10.1145/abc');
  });

  it('rechaza DOI sin prefijo 10.', () => {
    expect(() => validarDoi('foo/bar')).toThrow();
  });

  it('rechaza DOI con espacios', () => {
    expect(() => validarDoi('10.1145/ abc')).toThrow();
  });
});

describe('validarIsbn', () => {
  it('acepta ISBN-13 válido y lo devuelve sin guiones', () => {
    expect(validarIsbn('978-3-16-148410-0')).toBe('9783161484100');
  });

  it('acepta ISBN-10 válido y lo convierte a ISBN-13', () => {
    // ISBN-10 0306406152 → ISBN-13 9780306406157 (cálculo correcto del prefijo 978).
    expect(validarIsbn('0306406152')).toBe('9780306406157');
  });

  it('rechaza ISBN con checksum inválido', () => {
    expect(() => validarIsbn('9783161484101')).toThrow();
  });

  it('rechaza ISBN demasiado corto', () => {
    expect(() => validarIsbn('12345')).toThrow();
  });
});

describe('validarArxivId', () => {
  it('acepta ID moderno 2103.00020', () => {
    expect(validarArxivId('2103.00020')).toBe('2103.00020');
  });

  it('acepta ID moderno con versión 2103.00020v2', () => {
    expect(validarArxivId('2103.00020v2')).toBe('2103.00020v2');
  });

  it('acepta ID antiguo cs/0101001', () => {
    expect(validarArxivId('cs/0101001')).toBe('cs/0101001');
  });

  it('rechaza IDs malformados', () => {
    expect(() => validarArxivId('foo')).toThrow();
    expect(() => validarArxivId('210.000')).toThrow();
  });
});

describe('validarLookupKey (TM-BIB-03)', () => {
  it('acepta claves con prefijos válidos', () => {
    expect(validarLookupKey('doi:10.1145/abc')).toBe('doi:10.1145/abc');
    expect(validarLookupKey('isbn:9783161484100')).toBe('isbn:9783161484100');
    expect(validarLookupKey('arxiv:2103.00020')).toBe('arxiv:2103.00020');
    expect(validarLookupKey('openalex:abc123def456')).toBe('openalex:abc123def456');
  });

  it('rechaza claves con SQL injection (TM-BIB-03 estrella)', () => {
    try {
      validarLookupKey("doi:10.1145/x'; DROP TABLE bibliography_cache; --");
      throw new Error('Esperaba excepción');
    } catch (err) {
      expect(esErrorTipado(err)).toBe(true);
      if (esErrorTipado(err)) {
        expect(err.codigo).toBe(CODIGOS_ERROR.KB_BIB_LOOKUP_KEY_INVALID);
      }
    }
  });

  it('rechaza claves con comilla simple', () => {
    try {
      validarLookupKey("doi:10'");
      throw new Error('Esperaba excepción');
    } catch (err) {
      expect(esErrorTipado(err)).toBe(true);
    }
  });

  it('rechaza prefijos desconocidos', () => {
    expect(() => validarLookupKey('scholar:abc')).toThrow();
  });

  it('rechaza claves con espacios o caracteres no permitidos', () => {
    expect(() => validarLookupKey('doi:10 1145')).toThrow();
    expect(() => validarLookupKey('doi:10;DROP')).toThrow();
  });

  it('rechaza claves mayores de 128 chars tras el prefijo', () => {
    const muyLarga = `doi:${'a'.repeat(129)}`;
    expect(() => validarLookupKey(muyLarga)).toThrow();
  });
});
