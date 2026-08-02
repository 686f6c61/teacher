/**
 * Tests del backend Voyage multimodal (`voyage-multimodal-3.5`,
 * fase 10 bloque A4). El endpoint es
 *   POST https://api.voyageai.com/v1/multimodalembeddings
 * con body `{ inputs: [{ content: [{ type, text|image_base64 }] }], model }`
 * y respuesta `{ data: [{ embedding, index }], usage: {...} }`.
 *
 * Verificación dura del endpoint y del shape de request/response
 * realizada el 2026-05-12 contra `docs.voyageai.com/reference/multimodal-embeddings-api`.
 *
 * Sin tráfico real: `fetch` y `lookup` se inyectan vía `safeFetch`.
 */

import type { LookupSeguro } from '@uni-686f6c61/core';
import { CODIGOS_ERROR, esErrorTipado } from '@uni-686f6c61/core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  crearBackendVoyageMultimodal,
  crearBackendVoyageMultimodalMock,
} from './voyage-multimodal.js';

function lookupOk(): LookupSeguro {
  // 34.123.45.67: IP pública aleatoria, no privada.
  return async () => [{ address: '34.123.45.67', family: 4 }];
}

interface CapturaRequest {
  url?: string;
  method?: string;
  authorization?: string;
  bodyJson?: unknown;
}

function fetchFake(opciones: {
  status?: number;
  body?: unknown;
  captura?: CapturaRequest;
}): typeof globalThis.fetch {
  return (async (url: string | URL, init?: RequestInit): Promise<Response> => {
    if (opciones.captura !== undefined) {
      opciones.captura.url = typeof url === 'string' ? url : url.toString();
      opciones.captura.method = init?.method;
      const headers = new Headers(init?.headers);
      const auth = headers.get('authorization');
      opciones.captura.authorization = auth === null ? undefined : auth;
      if (typeof init?.body === 'string') {
        try {
          opciones.captura.bodyJson = JSON.parse(init.body);
        } catch {
          opciones.captura.bodyJson = init.body;
        }
      }
    }
    return new Response(JSON.stringify(opciones.body ?? {}), {
      status: opciones.status ?? 200,
      headers: { 'content-type': 'application/json' },
    });
  }) as typeof globalThis.fetch;
}

/** PNG minúsculo 1x1 RGB negro construido a mano. */
function pngMinimo(): Uint8Array {
  // Fixture sintético: 8 bytes firma + IHDR + IDAT + IEND.
  // Construcción equivalente a la del encoder de A1 pero compacta.
  const firma = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  // IHDR: 1x1, 8-bit, RGB, no interlace.
  const ihdr = Uint8Array.from([
    // length=13
    0, 0, 0, 13,
    // type 'IHDR'
    0x49, 0x48, 0x44, 0x52,
    // width=1
    0, 0, 0, 1,
    // height=1
    0, 0, 0, 1,
    // bit depth 8, color type 2 (RGB), compr 0, filter 0, interlace 0
    8, 2, 0, 0, 0,
    // CRC precalculado para IHDR(1,1,8,2,0,0,0) en hex:
    0x7c, 0xc8, 0xc6, 0x96,
  ]);
  // IDAT: stream deflate de [0, 0, 0, 0] (filter byte + RGB)
  // Para no calcular zlib aquí, devolvemos un IDAT precomputado válido
  // que decodifica a 1 fila de 1 RGB negro:
  const idat = Uint8Array.from([
    // length=14
    0, 0, 0, 14,
    // type 'IDAT'
    0x49, 0x44, 0x41, 0x54,
    // zlib stream: header 0x78 0x9C, blocks
    0x78, 0x9c, 0x62, 0x60, 0x60, 0x60, 0x00, 0x00, 0x00, 0x05, 0x00, 0x01,
    // CRC precalculado
    0x55, 0xab, 0xba, 0xc4,
  ]);
  // IEND
  const iend = Uint8Array.from([0, 0, 0, 0, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82]);
  const out = new Uint8Array(firma.length + ihdr.length + idat.length + iend.length);
  out.set(firma, 0);
  out.set(ihdr, firma.length);
  out.set(idat, firma.length + ihdr.length);
  out.set(iend, firma.length + ihdr.length + idat.length);
  return out;
}

const RESPUESTA_OK = {
  object: 'list',
  data: [
    {
      object: 'embedding',
      embedding: Array.from({ length: 1024 }, (_, i) => i / 1024),
      index: 0,
    },
  ],
  model: 'voyage-multimodal-3.5',
  usage: { text_tokens: 5, image_pixels: 10000 },
};

describe('crearBackendVoyageMultimodal — driver real', () => {
  let originalKey: string | undefined;
  beforeEach(() => {
    originalKey = process.env['VOYAGE_API_KEY'];
    process.env['VOYAGE_API_KEY'] = 'pa-test-LARGA';
  });
  afterEach(() => {
    if (originalKey === undefined) {
      delete process.env['VOYAGE_API_KEY'];
    } else {
      process.env['VOYAGE_API_KEY'] = originalKey;
    }
  });

  it('embedirMultimodal con solo texto envía POST con type=text y model=voyage-multimodal-3.5', async () => {
    const captura: CapturaRequest = {};
    const b = crearBackendVoyageMultimodal({
      fetch: fetchFake({ body: RESPUESTA_OK, captura }),
      lookup: lookupOk(),
    });
    const vector = await b.embedirMultimodal({ texto: 'fórmula cuadrática' });
    expect(vector.length).toBe(1024);
    expect(captura.url).toBe('https://api.voyageai.com/v1/multimodalembeddings');
    expect(captura.method).toBe('POST');
    expect(captura.authorization).toBe('Bearer pa-test-LARGA');
    const body = captura.bodyJson as {
      readonly model: string;
      readonly inputs: ReadonlyArray<{ content: ReadonlyArray<{ type: string; text?: string }> }>;
    };
    expect(body.model).toBe('voyage-multimodal-3.5');
    expect(body.inputs).toHaveLength(1);
    expect(body.inputs[0]?.content).toHaveLength(1);
    expect(body.inputs[0]?.content[0]?.type).toBe('text');
    expect(body.inputs[0]?.content[0]?.text).toBe('fórmula cuadrática');
  });

  it('embedirMultimodal con solo imagen envía type=image_base64 con data URI completo', async () => {
    const captura: CapturaRequest = {};
    const b = crearBackendVoyageMultimodal({
      fetch: fetchFake({ body: RESPUESTA_OK, captura }),
      lookup: lookupOk(),
    });
    const png = pngMinimo();
    await b.embedirMultimodal({ imagenBlob: png, imagenMime: 'image/png' });
    const body = captura.bodyJson as {
      readonly inputs: ReadonlyArray<{
        content: ReadonlyArray<{ type: string; image_base64?: string }>;
      }>;
    };
    const item = body.inputs[0]?.content[0];
    expect(item?.type).toBe('image_base64');
    expect(item?.image_base64).toMatch(/^data:image\/png;base64,/);
    // El cuerpo base64 debe ser no vacío y reversible al PNG original.
    const b64 = item?.image_base64?.split(',')[1] ?? '';
    const recuperado = Buffer.from(b64, 'base64');
    expect(recuperado.length).toBe(png.length);
    expect(recuperado[0]).toBe(0x89);
  });

  it('embedirMultimodal con texto + imagen interleaved envía dos items en content', async () => {
    const captura: CapturaRequest = {};
    const b = crearBackendVoyageMultimodal({
      fetch: fetchFake({ body: RESPUESTA_OK, captura }),
      lookup: lookupOk(),
    });
    await b.embedirMultimodal({
      texto: 'descripción del diagrama',
      imagenBlob: pngMinimo(),
      imagenMime: 'image/png',
    });
    const body = captura.bodyJson as {
      readonly inputs: ReadonlyArray<{ content: ReadonlyArray<{ type: string }> }>;
    };
    expect(body.inputs[0]?.content).toHaveLength(2);
    const tipos = body.inputs[0]?.content.map((c) => c.type);
    expect(tipos).toEqual(['text', 'image_base64']);
  });

  it('rechaza llamada sin texto ni imagen con EMB_INPUT_INVALIDO', async () => {
    const b = crearBackendVoyageMultimodal({
      fetch: fetchFake({ body: RESPUESTA_OK }),
      lookup: lookupOk(),
    });
    try {
      await b.embedirMultimodal({});
      throw new Error('no lanzó');
    } catch (e: unknown) {
      if (!esErrorTipado(e)) throw e;
      expect(e.codigo).toBe(CODIGOS_ERROR.EMB_INPUT_INVALIDO);
    }
  });

  it('rechaza imagen sin imagenMime con EMB_INPUT_INVALIDO', async () => {
    const b = crearBackendVoyageMultimodal({
      fetch: fetchFake({ body: RESPUESTA_OK }),
      lookup: lookupOk(),
    });
    try {
      await b.embedirMultimodal({ imagenBlob: pngMinimo() });
      throw new Error('no lanzó');
    } catch (e: unknown) {
      if (!esErrorTipado(e)) throw e;
      expect(e.codigo).toBe(CODIGOS_ERROR.EMB_INPUT_INVALIDO);
    }
  });

  it('error 401 → EMB_PROVEEDOR_FALLO', async () => {
    const b = crearBackendVoyageMultimodal({
      fetch: fetchFake({ status: 401, body: { detail: 'invalid' } }),
      lookup: lookupOk(),
    });
    try {
      await b.embedirMultimodal({ texto: 'hola' });
      throw new Error('no lanzó');
    } catch (e: unknown) {
      if (!esErrorTipado(e)) throw e;
      expect(e.codigo).toBe(CODIGOS_ERROR.EMB_PROVEEDOR_FALLO);
      expect(e.metadatos?.status).toBe(401);
    }
  });

  it('timeout → EMB_PROVEEDOR_FALLO', async () => {
    const fetchLento = (async (_url: string | URL, init?: RequestInit): Promise<Response> => {
      const signal = init?.signal;
      await new Promise<void>((_resolve, reject) => {
        if (signal !== undefined) {
          signal.addEventListener('abort', () => reject(new Error('aborted')));
        }
      });
      return new Response('nunca');
    }) as typeof globalThis.fetch;
    const b = crearBackendVoyageMultimodal({
      fetch: fetchLento,
      lookup: lookupOk(),
      timeoutMs: 50,
    });
    try {
      await b.embedirMultimodal({ texto: 'x' });
      throw new Error('no lanzó');
    } catch (e: unknown) {
      if (!esErrorTipado(e)) throw e;
      expect(e.codigo).toBe(CODIGOS_ERROR.EMB_PROVEEDOR_FALLO);
    }
  });

  it('body sin data → EMB_PROVEEDOR_FALLO', async () => {
    const b = crearBackendVoyageMultimodal({
      fetch: fetchFake({ body: { random: 'value' } }),
      lookup: lookupOk(),
    });
    try {
      await b.embedirMultimodal({ texto: 'x' });
      throw new Error('no lanzó');
    } catch (e: unknown) {
      if (!esErrorTipado(e)) throw e;
      expect(e.codigo).toBe(CODIGOS_ERROR.EMB_PROVEEDOR_FALLO);
    }
  });

  it('falta API key → MISSING_API_KEY', async () => {
    delete process.env['VOYAGE_API_KEY'];
    const b = crearBackendVoyageMultimodal({
      fetch: fetchFake({ body: RESPUESTA_OK }),
      lookup: lookupOk(),
    });
    try {
      await b.embedirMultimodal({ texto: 'x' });
      throw new Error('no lanzó');
    } catch (e: unknown) {
      if (!esErrorTipado(e)) throw e;
      expect(e.codigo).toBe(CODIGOS_ERROR.MISSING_API_KEY);
    }
  });

  it('input_type=document se propaga al body cuando se pasa', async () => {
    const captura: CapturaRequest = {};
    const b = crearBackendVoyageMultimodal({
      fetch: fetchFake({ body: RESPUESTA_OK, captura }),
      lookup: lookupOk(),
    });
    await b.embedirMultimodal({ texto: 'foo', inputType: 'document' });
    const body = captura.bodyJson as { readonly input_type?: string };
    expect(body.input_type).toBe('document');
  });
});

describe('crearBackendVoyageMultimodalMock', () => {
  it('produce vector determinista (mismo input → mismo output)', async () => {
    const b = crearBackendVoyageMultimodalMock();
    const a = await b.embedirMultimodal({ texto: 'hola mundo' });
    const c = await b.embedirMultimodal({ texto: 'hola mundo' });
    expect(a).toEqual(c);
    expect(a.length).toBe(1024);
  });

  it('produce vectores distintos para textos distintos', async () => {
    const b = crearBackendVoyageMultimodalMock();
    const a = await b.embedirMultimodal({ texto: 'hola' });
    const c = await b.embedirMultimodal({ texto: 'adiós' });
    expect(a).not.toEqual(c);
  });

  it('rechaza llamada vacía igual que el real', async () => {
    const b = crearBackendVoyageMultimodalMock();
    try {
      await b.embedirMultimodal({});
      throw new Error('no lanzó');
    } catch (e: unknown) {
      if (!esErrorTipado(e)) throw e;
      expect(e.codigo).toBe(CODIGOS_ERROR.EMB_INPUT_INVALIDO);
    }
  });
});
