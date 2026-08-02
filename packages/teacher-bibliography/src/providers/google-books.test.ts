/**
 * Tests del proveedor de respaldo Google Books (escalera de
 * verificación, plan calidad 2026-06): libros docentes sin DOI que sí
 * existen en el catálogo de Google.
 */
import { describe, expect, it } from 'vitest';
import type { LookupSeguro } from './_comun.js';
import { consultarGoogleBooks } from './google-books.js';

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

describe('consultarGoogleBooks', () => {
  it('mapea un volumen encontrado a MetadataReferencia', async () => {
    const body = JSON.stringify({
      totalItems: 1,
      items: [
        {
          volumeInfo: {
            title: 'Software Engineering',
            authors: ['Ian Sommerville'],
            publishedDate: '2015-03-01',
            publisher: 'Pearson',
            industryIdentifiers: [{ type: 'ISBN_13', identifier: '9780133943030' }],
          },
        },
      ],
    });
    const r = await consultarGoogleBooks(
      { titulo: 'Software Engineering' },
      { fetch: fetchMock(body), lookup: LOOKUP_SEGURO },
    );
    expect(r).not.toBeNull();
    expect(r?.titulo).toBe('Software Engineering');
    expect(r?.autores[0]?.apellido).toContain('Sommerville');
    expect(r?.anio).toBe(2015);
    expect(r?.isbn).toBe('9780133943030');
  });

  it('devuelve null cuando no hay resultados', async () => {
    const r = await consultarGoogleBooks(
      { titulo: 'Libro inexistente XYZ' },
      { fetch: fetchMock(JSON.stringify({ totalItems: 0 })), lookup: LOOKUP_SEGURO },
    );
    expect(r).toBeNull();
  });
});
