/**
 * Tests de la lógica de descarga y verificación de modelos OCR.
 *
 * No se contacta con red ni se descargan modelos reales: el `fetch` se
 * mockea por completo. Los ficheros se escriben en un tmpdir aislado.
 */

import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CODIGOS_ERROR, esErrorTipado } from '@uni-686f6c61/core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { asegurarModelo, asegurarModelos } from './asegurar-modelos.js';
import { type ManifestLangdata, SELLO_PLACEHOLDER } from './tipos.js';

const URL_SPA = 'https://github.com/tesseract-ocr/tessdata_fast/raw/main/spa.traineddata';
const URL_ENG = 'https://github.com/tesseract-ocr/tessdata_fast/raw/main/eng.traineddata';
const URL_CAT = 'https://github.com/tesseract-ocr/tessdata_fast/raw/main/cat.traineddata';

function sha256(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

function fetchFake(mapa: Map<string, Uint8Array>): typeof fetch {
  const fn: typeof fetch = (async (url: unknown): Promise<Response> => {
    const bytes = mapa.get(String(url));
    if (bytes === undefined) {
      return new Response('not found', { status: 404 });
    }
    return new Response(bytes, { status: 200 });
  }) as typeof fetch;
  return fn;
}

function modeloFake(seed: number, tamano = 120_000): Uint8Array {
  return Uint8Array.from({ length: tamano }, (_, i) => (seed + i) % 251);
}

describe('asegurarModelo', () => {
  let cacheDir: string;

  beforeEach(() => {
    cacheDir = mkdtempSync(join(tmpdir(), 'ocr-cache-test-'));
  });

  afterEach(() => {
    rmSync(cacheDir, { recursive: true, force: true });
  });

  it('descarga y guarda el modelo cuando no está en caché (placeholder)', async () => {
    const bytes = modeloFake(1);
    const manifest: ManifestLangdata = {
      spa: { url: URL_SPA, sha256: SELLO_PLACEHOLDER },
      eng: { url: URL_ENG, sha256: SELLO_PLACEHOLDER },
      cat: { url: URL_CAT, sha256: SELLO_PLACEHOLDER },
    };
    const fetchFn = fetchFake(new Map([[URL_SPA, bytes]]));
    const avisos: string[] = [];
    const r = await asegurarModelo({
      idioma: 'spa',
      cacheDir,
      manifest,
      fetch: fetchFn,
      logger: {
        warn: (m: string): void => {
          avisos.push(m);
        },
      },
    });
    expect(r.origen).toBe('red');
    expect(r.selladoPendiente).toBe(true);
    expect(r.sha256Observado).toBe(sha256(bytes));
    // Fichero escrito
    const escrito = readFileSync(r.rutaFichero);
    expect(escrito.length).toBe(bytes.length);
    // Advertencia emitida porque el sello es placeholder
    expect(avisos.some((m) => m.includes('sin sellar'))).toBe(true);
  });

  it('verifica permisos 0o600 en POSIX', async () => {
    if (process.platform === 'win32') return; // No aplica en Windows
    const bytes = modeloFake(10);
    const manifest: ManifestLangdata = {
      spa: { url: URL_SPA, sha256: SELLO_PLACEHOLDER },
      eng: { url: URL_ENG, sha256: SELLO_PLACEHOLDER },
      cat: { url: URL_CAT, sha256: SELLO_PLACEHOLDER },
    };
    const fetchFn = fetchFake(new Map([[URL_SPA, bytes]]));
    const r = await asegurarModelo({
      idioma: 'spa',
      cacheDir,
      manifest,
      fetch: fetchFn,
      logger: { warn: (): void => undefined },
    });
    const modo = statSync(r.rutaFichero).mode & 0o777;
    expect(modo).toBe(0o600);
  });

  it('lanza OCR_LANGDATA_CHECKSUM_MISMATCH si el sello no coincide', async () => {
    const bytes = modeloFake(1);
    const selloIncorrecto = 'abcdef0123456789'.repeat(4); // 64 chars distintos del real
    const manifest: ManifestLangdata = {
      spa: { url: URL_SPA, sha256: selloIncorrecto },
      eng: { url: URL_ENG, sha256: SELLO_PLACEHOLDER },
      cat: { url: URL_CAT, sha256: SELLO_PLACEHOLDER },
    };
    const fetchFn = fetchFake(new Map([[URL_SPA, bytes]]));
    try {
      await asegurarModelo({
        idioma: 'spa',
        cacheDir,
        manifest,
        fetch: fetchFn,
        logger: { warn: (): void => undefined },
      });
      throw new Error('No lanzó');
    } catch (e: unknown) {
      expect(esErrorTipado(e)).toBe(true);
      if (esErrorTipado(e)) {
        expect(e.codigo).toBe(CODIGOS_ERROR.OCR_LANGDATA_CHECKSUM_MISMATCH);
      }
    }
  });

  it('acepta el modelo cuando el sello sellado coincide', async () => {
    const bytes = modeloFake(42);
    const selloCorrecto = sha256(bytes);
    const manifest: ManifestLangdata = {
      spa: { url: URL_SPA, sha256: selloCorrecto },
      eng: { url: URL_ENG, sha256: SELLO_PLACEHOLDER },
      cat: { url: URL_CAT, sha256: SELLO_PLACEHOLDER },
    };
    const fetchFn = fetchFake(new Map([[URL_SPA, bytes]]));
    const r = await asegurarModelo({
      idioma: 'spa',
      cacheDir,
      manifest,
      fetch: fetchFn,
      logger: { warn: (): void => undefined },
    });
    expect(r.selladoPendiente).toBe(false);
    expect(r.sha256Observado).toBe(selloCorrecto);
  });

  it('reutiliza el modelo en caché si ya existe y el sha coincide con manifest placeholder', async () => {
    const bytes = modeloFake(7);
    const ruta = join(cacheDir, 'spa.traineddata');
    writeFileSync(ruta, bytes);
    const manifest: ManifestLangdata = {
      spa: { url: URL_SPA, sha256: SELLO_PLACEHOLDER },
      eng: { url: URL_ENG, sha256: SELLO_PLACEHOLDER },
      cat: { url: URL_CAT, sha256: SELLO_PLACEHOLDER },
    };
    // fetch nunca debe ser llamado
    const fetchFn: typeof fetch = (async (): Promise<Response> => {
      throw new Error('fetch llamado pero el modelo ya está en caché');
    }) as typeof fetch;
    const r = await asegurarModelo({
      idioma: 'spa',
      cacheDir,
      manifest,
      fetch: fetchFn,
      logger: { warn: (): void => undefined },
    });
    expect(r.origen).toBe('cache');
  });

  it('elimina un modelo en caché demasiado pequeño y lo redescarga', async () => {
    const corrupto = new Uint8Array([4, 0, 4]);
    const valido = modeloFake(9);
    const ruta = join(cacheDir, 'spa.traineddata');
    writeFileSync(ruta, corrupto);
    const manifest: ManifestLangdata = {
      spa: { url: URL_SPA, sha256: SELLO_PLACEHOLDER },
      eng: { url: URL_ENG, sha256: SELLO_PLACEHOLDER },
      cat: { url: URL_CAT, sha256: SELLO_PLACEHOLDER },
    };
    const avisos: string[] = [];
    const r = await asegurarModelo({
      idioma: 'spa',
      cacheDir,
      manifest,
      fetch: fetchFake(new Map([[URL_SPA, valido]])),
      logger: {
        warn: (m: string): void => {
          avisos.push(m);
        },
      },
    });
    expect(r.origen).toBe('red');
    expect(readFileSync(r.rutaFichero).length).toBe(valido.length);
    expect(avisos.some((m) => m.includes('demasiado pequeño'))).toBe(true);
  });

  it('rechaza una descarga demasiado pequeña aunque el manifest esté en placeholder', async () => {
    const manifest: ManifestLangdata = {
      spa: { url: URL_SPA, sha256: SELLO_PLACEHOLDER },
      eng: { url: URL_ENG, sha256: SELLO_PLACEHOLDER },
      cat: { url: URL_CAT, sha256: SELLO_PLACEHOLDER },
    };
    try {
      await asegurarModelo({
        idioma: 'spa',
        cacheDir,
        manifest,
        fetch: fetchFake(new Map([[URL_SPA, new Uint8Array([1, 2, 3])]])),
        logger: { warn: (): void => undefined },
      });
      throw new Error('No lanzó');
    } catch (e: unknown) {
      expect(esErrorTipado(e)).toBe(true);
      if (esErrorTipado(e)) {
        expect(e.codigo).toBe(CODIGOS_ERROR.OCR_LANGDATA_UNAVAILABLE);
      }
    }
  });

  it('rechaza URL no HTTPS', async () => {
    const manifest: ManifestLangdata = {
      spa: { url: 'http://insecure.example/spa.traineddata', sha256: SELLO_PLACEHOLDER },
      eng: { url: URL_ENG, sha256: SELLO_PLACEHOLDER },
      cat: { url: URL_CAT, sha256: SELLO_PLACEHOLDER },
    };
    try {
      await asegurarModelo({
        idioma: 'spa',
        cacheDir,
        manifest,
        fetch: fetchFake(new Map()),
        logger: { warn: (): void => undefined },
      });
      throw new Error('No lanzó');
    } catch (e: unknown) {
      expect(esErrorTipado(e)).toBe(true);
      if (esErrorTipado(e)) {
        expect(e.codigo).toBe(CODIGOS_ERROR.OCR_LANGDATA_UNAVAILABLE);
      }
    }
  });

  it('lanza OCR_LANGDATA_UNAVAILABLE si la descarga responde 404', async () => {
    const manifest: ManifestLangdata = {
      spa: { url: URL_SPA, sha256: SELLO_PLACEHOLDER },
      eng: { url: URL_ENG, sha256: SELLO_PLACEHOLDER },
      cat: { url: URL_CAT, sha256: SELLO_PLACEHOLDER },
    };
    const fetchFn = fetchFake(new Map()); // sin entradas → 404
    try {
      await asegurarModelo({
        idioma: 'spa',
        cacheDir,
        manifest,
        fetch: fetchFn,
        logger: { warn: (): void => undefined },
      });
      throw new Error('No lanzó');
    } catch (e: unknown) {
      expect(esErrorTipado(e)).toBe(true);
      if (esErrorTipado(e)) {
        expect(e.codigo).toBe(CODIGOS_ERROR.OCR_LANGDATA_UNAVAILABLE);
      }
    }
  });
});

describe('asegurarModelos (multi-idioma)', () => {
  let cacheDir: string;

  beforeEach(() => {
    cacheDir = mkdtempSync(join(tmpdir(), 'ocr-cache-test-multi-'));
  });

  afterEach(() => {
    rmSync(cacheDir, { recursive: true, force: true });
  });

  it('descarga los tres idiomas en orden', async () => {
    const b1 = modeloFake(1);
    const b2 = modeloFake(2);
    const b3 = modeloFake(3);
    const manifest: ManifestLangdata = {
      spa: { url: URL_SPA, sha256: SELLO_PLACEHOLDER },
      eng: { url: URL_ENG, sha256: SELLO_PLACEHOLDER },
      cat: { url: URL_CAT, sha256: SELLO_PLACEHOLDER },
    };
    const fetchFn = fetchFake(
      new Map([
        [URL_SPA, b1],
        [URL_ENG, b2],
        [URL_CAT, b3],
      ]),
    );
    const r = await asegurarModelos({
      idiomas: ['spa', 'eng', 'cat'],
      cacheDir,
      manifest,
      fetch: fetchFn,
      logger: { warn: (): void => undefined },
    });
    expect(r).toHaveLength(3);
    expect(r.map((x) => x.idioma)).toEqual(['spa', 'eng', 'cat']);
  });
});
