/**
 * @module @uni-686f6c61/teacher-bibliography/providers/openlibrary.test
 *
 * Tests del proveedor Open Library. JSON malformado → KB_BIB_PROVIDER_UNAVAILABLE.
 * Respuesta `{}` → null. 200 con bibkey → MetadataReferencia mapeada.
 */

import { CODIGOS_ERROR, esErrorTipado } from '@uni-686f6c61/core';
import type { LookupSeguro } from '@uni-686f6c61/teacher-kb';
import { describe, expect, it } from 'vitest';
import { consultarOpenLibrary } from './openlibrary.js';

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

describe('consultarOpenLibrary', () => {
  it('mapea respuesta 200 a MetadataReferencia', async () => {
    const body = JSON.stringify({
      'ISBN:9783161484100': {
        title: 'Ejemplo de libro',
        subtitle: 'Subtítulo docente',
        authors: [{ name: 'María García López' }],
        publish_date: '2018',
        publishers: [{ name: 'Editorial X' }],
      },
    });
    const out = await consultarOpenLibrary('9783161484100', {
      fetch: fetchMock(body),
      lookup: LOOKUP_SEGURO,
    });
    expect(out).not.toBeNull();
    expect(out?.titulo).toBe('Ejemplo de libro: Subtítulo docente');
    expect(out?.anio).toBe(2018);
    expect(out?.editorial).toBe('Editorial X');
  });

  it('mapea autores en formato Apellido, Nombre', async () => {
    const body = JSON.stringify({
      'ISBN:9783161484100': {
        title: 'Artificial Intelligence',
        subtitle: 'A New Synthesis',
        authors: [{ name: 'Nilsson, Nils J.' }],
        publish_date: '1998',
      },
    });
    const out = await consultarOpenLibrary('9783161484100', {
      fetch: fetchMock(body),
      lookup: LOOKUP_SEGURO,
    });
    expect(out?.autores[0]?.apellido).toBe('Nilsson');
    expect(out?.autores[0]?.iniciales).toBe('N. J.');
  });

  it('elimina autores duplicados del proveedor', async () => {
    const body = JSON.stringify({
      'ISBN:9783161484100': {
        title: 'Machine Learning',
        authors: [{ name: 'Kevin P. Murphy' }, { name: 'Kevin P. Murphy' }],
        publish_date: '2012',
      },
    });
    const out = await consultarOpenLibrary('9783161484100', {
      fetch: fetchMock(body),
      lookup: LOOKUP_SEGURO,
    });
    expect(out?.autores).toHaveLength(1);
    expect(out?.autores[0]?.apellido).toBe('Murphy');
  });

  it('devuelve null si el objeto está vacío', async () => {
    const out = await consultarOpenLibrary('9783161484100', {
      fetch: fetchMock('{}'),
      lookup: LOOKUP_SEGURO,
    });
    expect(out).toBeNull();
  });

  it('lanza KB_BIB_PROVIDER_UNAVAILABLE con JSON malformado', async () => {
    try {
      await consultarOpenLibrary('9783161484100', {
        fetch: fetchMock('{ malformed'),
        lookup: LOOKUP_SEGURO,
      });
      throw new Error('Esperaba excepción');
    } catch (err) {
      expect(esErrorTipado(err)).toBe(true);
      if (esErrorTipado(err)) {
        expect(err.codigo).toBe(CODIGOS_ERROR.KB_BIB_PROVIDER_UNAVAILABLE);
      }
    }
  });
});
