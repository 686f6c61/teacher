import { ErrorTipado } from '@uni-686f6c61/core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { crearBackendVoyage, crearBackendVoyageMock } from './voyage.js';

function fetchFake(respuesta: {
  ok?: boolean;
  status?: number;
  body?: unknown;
  lanzar?: Error;
}): typeof fetch {
  return (async () => {
    if (respuesta.lanzar !== undefined) {
      throw respuesta.lanzar;
    }
    return {
      ok: respuesta.ok ?? true,
      status: respuesta.status ?? 200,
      async json() {
        return respuesta.body ?? {};
      },
    } as Response;
  }) as unknown as typeof fetch;
}

describe('crearBackendVoyage (real)', () => {
  let originalKey: string | undefined;
  beforeEach(() => {
    originalKey = process.env['VOYAGE_API_KEY'];
    process.env['VOYAGE_API_KEY'] = 'test-key';
  });
  afterEach(() => {
    if (originalKey === undefined) {
      delete process.env['VOYAGE_API_KEY'];
    } else {
      process.env['VOYAGE_API_KEY'] = originalKey;
    }
  });

  it('mapea la respuesta de la API a RespuestaEmbeddings', async () => {
    const b = crearBackendVoyage({
      fetch: fetchFake({
        body: {
          data: [{ embedding: [0.1, 0.2, 0.3] }, { embedding: [0.4, 0.5, 0.6] }],
        },
      }),
    });
    const r = await b.embeddear({ textos: ['a', 'b'], familia: 'text' });
    expect(r.vectores).toHaveLength(2);
    expect(r.vectores[0]).toEqual([0.1, 0.2, 0.3]);
    expect(r.modelo).toBe('voyage-4-large');
    expect(r.dim).toBe(3);
    expect(r.familia).toBe('text');
    expect(r.proveedor).toBe('voyage-4-large');
    expect(r.generadoEn).toMatch(/^\d{4}-\d{2}-\d{2}T/);
  });

  it('usa voyage-code-3 para familia code', async () => {
    const b = crearBackendVoyage({
      modelo: 'voyage-code-3',
      fetch: fetchFake({ body: { data: [{ embedding: [1, 2] }] } }),
    });
    const r = await b.embeddear({ textos: ['x'], familia: 'code' });
    expect(r.modelo).toBe('voyage-code-3');
  });

  it('lanza EMB_DIM_NO_SOPORTADA para una dim no permitida', async () => {
    const b = crearBackendVoyage({ fetch: fetchFake({}) });
    await expect(
      b.embeddear({
        textos: ['x'],
        familia: 'text',
        dim: 999 as unknown as 256,
      }),
    ).rejects.toBeInstanceOf(ErrorTipado);
  });

  it('lanza MISSING_API_KEY sin VOYAGE_API_KEY', async () => {
    delete process.env['VOYAGE_API_KEY'];
    const b = crearBackendVoyage({ fetch: fetchFake({}) });
    await expect(b.embeddear({ textos: ['x'], familia: 'text' })).rejects.toBeInstanceOf(
      ErrorTipado,
    );
  });

  it('envuelve fallo de red en EMB_PROVEEDOR_FALLO', async () => {
    const b = crearBackendVoyage({ fetch: fetchFake({ lanzar: new Error('ECONN') }) });
    await expect(b.embeddear({ textos: ['x'], familia: 'text' })).rejects.toBeInstanceOf(
      ErrorTipado,
    );
  });

  it('envuelve respuesta no-ok en EMB_PROVEEDOR_FALLO', async () => {
    const b = crearBackendVoyage({ fetch: fetchFake({ ok: false, status: 500 }) });
    await expect(b.embeddear({ textos: ['x'], familia: 'text' })).rejects.toBeInstanceOf(
      ErrorTipado,
    );
  });
});

describe('crearBackendVoyageMock', () => {
  it('genera vectores deterministas (misma entrada → mismo vector)', async () => {
    const b = crearBackendVoyageMock();
    const r1 = await b.embeddear({ textos: ['hola'], familia: 'text' });
    const r2 = await b.embeddear({ textos: ['hola'], familia: 'text' });
    expect(r1.vectores[0]).toEqual(r2.vectores[0]);
  });

  it('respeta dim=512', async () => {
    const b = crearBackendVoyageMock();
    const r = await b.embeddear({ textos: ['x'], familia: 'text', dim: 512 });
    expect(r.dim).toBe(512);
    expect(r.vectores[0]?.length).toBe(512);
  });

  it('produce vectores distintos para entradas distintas', async () => {
    const b = crearBackendVoyageMock();
    const r1 = await b.embeddear({ textos: ['a'], familia: 'text' });
    const r2 = await b.embeddear({ textos: ['b'], familia: 'text' });
    expect(r1.vectores[0]).not.toEqual(r2.vectores[0]);
  });
});
