/**
 * @module @uni-686f6c61/teacher-bibliography/providers/arxiv.test
 *
 * Tests del proveedor arXiv. Atom XML válido se delega a `parsearAtomArxiv`,
 * que cubre TM-BIB-02 (XXE/billion laughs).
 */

import { CODIGOS_ERROR, esErrorTipado } from '@uni-686f6c61/core';
import type { LookupSeguro } from '@uni-686f6c61/teacher-kb';
import { describe, expect, it } from 'vitest';
import { consultarArxiv } from './arxiv.js';

const LOOKUP_SEGURO: LookupSeguro = async (_h, _o) => [{ address: '8.8.8.8', family: 4 }];

const ATOM_VALIDO = `<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <entry>
    <id>http://arxiv.org/abs/2103.00020v1</id>
    <title>Learning Transferable Visual Models</title>
    <summary>Abstract.</summary>
    <published>2021-02-26T18:48:55Z</published>
    <author><name>Alec Radford</name></author>
  </entry>
</feed>`;

const ATOM_XXE = `<?xml version="1.0"?>
<!DOCTYPE foo [<!ENTITY x SYSTEM "file:///etc/passwd">]>
<feed xmlns="http://www.w3.org/2005/Atom"><entry><title>&x;</title></entry></feed>`;

function fetchMock(body: string, status = 200): typeof globalThis.fetch {
  return (async () => ({
    status,
    headers: new Headers({ 'content-type': 'application/atom+xml' }),
    body: new ReadableStream({
      start(controller) {
        controller.enqueue(new TextEncoder().encode(body));
        controller.close();
      },
    }),
  })) as unknown as typeof globalThis.fetch;
}

describe('consultarArxiv', () => {
  it('parsea un feed Atom válido', async () => {
    const out = await consultarArxiv('2103.00020', {
      fetch: fetchMock(ATOM_VALIDO),
      lookup: LOOKUP_SEGURO,
    });
    expect(out).not.toBeNull();
    expect(out?.titulo).toBe('Learning Transferable Visual Models');
    expect(out?.arxivId).toBe('2103.00020');
  });

  it('rechaza XXE con KB_BIB_XML_DOCTYPE_REJECTED (TM-BIB-02 estrella)', async () => {
    try {
      await consultarArxiv('2103.00020', {
        fetch: fetchMock(ATOM_XXE),
        lookup: LOOKUP_SEGURO,
      });
      throw new Error('Esperaba excepción');
    } catch (err) {
      expect(esErrorTipado(err)).toBe(true);
      if (esErrorTipado(err)) {
        expect(err.codigo).toBe(CODIGOS_ERROR.KB_BIB_XML_DOCTYPE_REJECTED);
      }
    }
  });
});
