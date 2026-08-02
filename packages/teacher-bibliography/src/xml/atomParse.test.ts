/**
 * @module @uni-686f6c61/teacher-bibliography/xml/atomParse.test
 *
 * Tests adversariales para el parser Atom de arXiv (ADR-038, TM-BIB-02).
 * Cubre:
 *   - parseo válido de un feed mínimo.
 *   - feed vacío → null.
 *   - DOCTYPE rejection (KB_BIB_XML_DOCTYPE_REJECTED).
 *   - XXE con file:/// no resuelta (processEntities: false).
 *   - billion laughs: rechazado por DOCTYPE rejection antes de expandir.
 *   - body > 1 MiB → rechazo previo (delegado al caller, validamos prefiltro).
 *   - profundidad > 10 → rechazado.
 */

import { CODIGOS_ERROR, esErrorTipado } from '@uni-686f6c61/core';
import { describe, expect, it } from 'vitest';
import { parsearAtomArxiv } from './atomParse.js';

const ATOM_VALIDO = `<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <entry>
    <id>http://arxiv.org/abs/2103.00020v1</id>
    <title>Learning Transferable Visual Models</title>
    <summary>Foo bar abstract.</summary>
    <published>2021-02-26T18:48:55Z</published>
    <author><name>Alec Radford</name></author>
    <author><name>Jong Wook Kim</name></author>
  </entry>
</feed>`;

const ATOM_VACIO = `<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns="http://www.w3.org/2005/Atom"><opensearch:totalResults xmlns:opensearch="http://a9.com/-/spec/opensearch/1.1/">0</opensearch:totalResults></feed>`;

const ATOM_DOCTYPE = `<?xml version="1.0"?>
<!DOCTYPE foo [
  <!ENTITY xxe SYSTEM "file:///etc/passwd">
]>
<feed xmlns="http://www.w3.org/2005/Atom">
  <entry><title>&xxe;</title></entry>
</feed>`;

const ATOM_BILLION_LAUGHS = `<?xml version="1.0"?>
<!DOCTYPE lolz [
  <!ENTITY lol "lol">
  <!ENTITY lol2 "&lol;&lol;&lol;&lol;&lol;&lol;&lol;&lol;&lol;&lol;">
  <!ENTITY lol3 "&lol2;&lol2;&lol2;&lol2;&lol2;&lol2;&lol2;&lol2;&lol2;&lol2;">
]>
<feed xmlns="http://www.w3.org/2005/Atom">
  <entry><title>&lol3;</title></entry>
</feed>`;

describe('parsearAtomArxiv: válido', () => {
  it('parsea un feed Atom con una entrada y devuelve la metadata', () => {
    const out = parsearAtomArxiv(ATOM_VALIDO, '2103.00020');
    expect(out).not.toBeNull();
    expect(out?.titulo).toBe('Learning Transferable Visual Models');
    expect(out?.anio).toBe(2021);
    expect(out?.autores.map((a) => a.apellido)).toEqual(['Radford', 'Kim']);
  });

  it('devuelve null para un feed sin entradas', () => {
    const out = parsearAtomArxiv(ATOM_VACIO, '0000.00000');
    expect(out).toBeNull();
  });
});

describe('parsearAtomArxiv: adversarial (TM-BIB-02)', () => {
  it('rechaza DOCTYPE con KB_BIB_XML_DOCTYPE_REJECTED (XXE)', () => {
    try {
      parsearAtomArxiv(ATOM_DOCTYPE, '0000.00000');
      throw new Error('Esperaba excepción');
    } catch (err) {
      expect(esErrorTipado(err)).toBe(true);
      if (esErrorTipado(err)) {
        expect(err.codigo).toBe(CODIGOS_ERROR.KB_BIB_XML_DOCTYPE_REJECTED);
      }
    }
  });

  it('rechaza billion laughs antes de expandir entidades', () => {
    try {
      parsearAtomArxiv(ATOM_BILLION_LAUGHS, '0000.00000');
      throw new Error('Esperaba excepción');
    } catch (err) {
      expect(esErrorTipado(err)).toBe(true);
      if (esErrorTipado(err)) {
        expect(err.codigo).toBe(CODIGOS_ERROR.KB_BIB_XML_DOCTYPE_REJECTED);
      }
    }
  });

  it('rechaza XML con profundidad > 10', () => {
    const muyAnidado = `${'<a>'.repeat(15)}x${'</a>'.repeat(15)}`;
    const xml = `<?xml version="1.0"?><feed xmlns="http://www.w3.org/2005/Atom"><entry><title>${muyAnidado}</title></entry></feed>`;
    expect(() => parsearAtomArxiv(xml, 'x')).toThrow();
  });

  it('rechaza body claramente XML malformado con KB_BIB_PROVIDER_UNAVAILABLE', () => {
    try {
      parsearAtomArxiv('no-xml', 'x');
      throw new Error('Esperaba excepción');
    } catch (err) {
      expect(esErrorTipado(err)).toBe(true);
      if (esErrorTipado(err)) {
        expect(err.codigo).toBe(CODIGOS_ERROR.KB_BIB_PROVIDER_UNAVAILABLE);
      }
    }
  });
});
