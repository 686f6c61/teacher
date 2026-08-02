/**
 * @module @uni-686f6c61/teacher-bibliography/providers/openalex.test
 *
 * Tests del proveedor OpenAlex. Cubre matching D-5 con Levenshtein ≤ 3
 * y autor común.
 */

import type { LookupSeguro } from '@uni-686f6c61/teacher-kb';
import { describe, expect, it } from 'vitest';
import { consultarOpenAlex } from './openalex.js';

const LOOKUP_SEGURO: LookupSeguro = async (_h, _o) => [{ address: '8.8.8.8', family: 4 }];

function fetchMock(body: string, status = 200): typeof globalThis.fetch {
  return (async () => ({
    status,
    headers: new Headers({ 'content-type': 'application/json' }),
    body: new ReadableStream({
      start(controller) {
        controller.enqueue(new TextEncoder().encode(body));
        controller.close();
      },
    }),
  })) as unknown as typeof globalThis.fetch;
}

describe('consultarOpenAlex (D-5 matching)', () => {
  it('devuelve metadata si título y autor coinciden', async () => {
    const body = JSON.stringify({
      results: [
        {
          title: 'Attention is all you need',
          publication_year: 2017,
          authorships: [{ author: { display_name: 'Ashish Vaswani' } }],
          doi: 'https://doi.org/10.5555/x',
          host_venue: { display_name: 'NeurIPS', publisher: 'NIPS' },
        },
      ],
    });
    const out = await consultarOpenAlex(
      { titulo: 'Attention is all you need', autores: ['Vaswani'] },
      { fetch: fetchMock(body), lookup: LOOKUP_SEGURO },
    );
    expect(out).not.toBeNull();
    expect(out?.titulo).toBe('Attention is all you need');
  });

  it('devuelve null si no hay match (umbral OpenAlex)', async () => {
    const body = JSON.stringify({
      results: [
        {
          title: 'Otro título totalmente diferente lorem ipsum dolor',
          publication_year: 2020,
          authorships: [{ author: { display_name: 'Alguien Más' } }],
        },
      ],
    });
    const out = await consultarOpenAlex(
      { titulo: 'Attention is all you need', autores: ['Vaswani'] },
      { fetch: fetchMock(body), lookup: LOOKUP_SEGURO },
    );
    expect(out).toBeNull();
  });

  it('devuelve null si no hay resultados', async () => {
    const out = await consultarOpenAlex(
      { titulo: 'algo', autores: ['Nadie'] },
      { fetch: fetchMock(JSON.stringify({ results: [] })), lookup: LOOKUP_SEGURO },
    );
    expect(out).toBeNull();
  });
});
