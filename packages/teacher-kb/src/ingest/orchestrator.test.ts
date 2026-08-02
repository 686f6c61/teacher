/**
 * Tests del orquestador de ingesta (dispatcher por MIME).
 *
 * Implementados en este slice: `application/pdf` y `application/x-ipynb+json`.
 * El resto de MIMEs reconocidos (pptx, code, url, video) lanza
 * `PARSER_NOT_IMPLEMENTED` con metadatos del MIME recibido.
 */

import { EventEmitter } from 'node:events';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { CODIGOS_ERROR, esErrorTipado } from '@uni-686f6c61/core';
import { describe, expect, it } from 'vitest';
import { construirPdfMinimo } from '../fixtures/pdf-minimo.js';
import { dispatchIngesta } from './orchestrator.js';
import type { DeteccionLibreOffice, ProcesoSpawnLike, SpawnLike } from './parsers/pptx/tipos.js';

function modeloOcrFake(seed: number, tamano = 120_000): Uint8Array {
  return Uint8Array.from({ length: tamano }, (_, i) => (seed + i) % 251);
}

describe('dispatchIngesta', () => {
  it('despacha application/pdf al parser pdf-digital', async () => {
    // Texto largo para que la heurística HU-30 (densidad >= 50 chars
    // por pagina) NO clasifique el PDF como escaneado y derive a OCR.
    const pdf = construirPdfMinimo([
      [
        'Hola mundo desde el orquestador del slice vertical de fase 2.',
        'Esta linea adicional asegura que la densidad supera el umbral.',
      ],
    ]);
    const resultado = await dispatchIngesta({
      mime: 'application/pdf',
      ruta: '/tmp/x.pdf',
      datos: pdf,
    });
    expect(resultado.tipo).toBe('pdf-digital');
    expect(resultado.texto).toContain('Hola mundo');
    expect(resultado.paginas).toHaveLength(1);
  });

  it('detecta PDF escaneado (texto extraido < umbral) y deriva a OCR (HU-30)', async () => {
    // PDF con 2 paginas, ambas con texto muy corto (< 50 chars) ->
    // se considera escaneado. Inyectamos renderer y workerFactory mock
    // para no tocar canvas ni tesseract real. El cacheDir temporal evita
    // que el test dependa de modelos OCR descargados en la máquina local.
    const cacheDir = mkdtempSync(path.join(tmpdir(), 'ocr-orchestrator-test-'));
    const pdf = construirPdfMinimo([['xx'], ['yy']]);
    const textoOcr = 'El capitulo presenta una definicion del algebra lineal y la matematica.';
    try {
      const resultado = await dispatchIngesta({
        mime: 'application/pdf',
        ruta: '/tmp/scan.pdf',
        datos: pdf,
        ocr: {
          idiomas: ['es'],
          cacheDir,
          manifest: {
            spa: {
              url: 'https://github.com/tesseract-ocr/tessdata_fast/raw/main/spa.traineddata',
              sha256: 'SELLAR_AL_PRIMER_USO',
            },
            eng: {
              url: 'https://github.com/tesseract-ocr/tessdata_fast/raw/main/eng.traineddata',
              sha256: 'SELLAR_AL_PRIMER_USO',
            },
            cat: {
              url: 'https://github.com/tesseract-ocr/tessdata_fast/raw/main/cat.traineddata',
              sha256: 'SELLAR_AL_PRIMER_USO',
            },
          },
          fetch: (async (): Promise<Response> =>
            new Response(modeloOcrFake(1), { status: 200 })) as typeof fetch,
          renderPaginas: async () => [
            { numero: 1, bytes: new Uint8Array([0]), anchura: 10, altura: 10 },
            { numero: 2, bytes: new Uint8Array([0]), anchura: 10, altura: 10 },
          ],
          workerFactory: async () => ({
            recognize: async () => ({ texto: textoOcr, confianza: 0.85 }),
            terminate: async () => undefined,
          }),
        },
      });
      expect(resultado.tipo).toBe('pdf-scanned');
      expect(resultado.texto).toContain('algebra');
      expect(resultado.paginas).toHaveLength(2);
      expect(resultado.necesitaRevision).toBe(false);
    } finally {
      rmSync(cacheDir, { recursive: true, force: true });
    }
  });

  it('despacha application/x-ipynb+json al parser ipynb (HU-31)', async () => {
    const notebook = {
      nbformat: 4,
      nbformat_minor: 5,
      metadata: { kernelspec: { language: 'python', name: 'python3' } },
      cells: [
        { cell_type: 'markdown', source: 'Texto introductorio' },
        { cell_type: 'code', source: 'print("hola")', outputs: [] },
      ],
    };
    const buf = new TextEncoder().encode(JSON.stringify(notebook));
    const resultado = await dispatchIngesta({
      mime: 'application/x-ipynb+json',
      ruta: '/tmp/x.ipynb',
      datos: buf,
    });
    expect(resultado.tipo).toBe('ipynb');
    expect(resultado.texto).toContain('Texto introductorio');
    expect(resultado.texto).toContain('print("hola")');
    expect(resultado.paginas).toEqual([]);
  });

  it('lanza PARSER_NOT_IMPLEMENTED para mimes diferidos', async () => {
    const mimes = ['text/html', 'video/mp4'] as const;
    for (const mime of mimes) {
      try {
        await dispatchIngesta({ mime, ruta: '/tmp/x', datos: new Uint8Array() });
        throw new Error(`esperaba lanzar para mime=${mime}`);
      } catch (e: unknown) {
        if (!esErrorTipado(e)) {
          throw new Error(`Error no tipado para mime=${mime}`);
        }
        expect(e.codigo).toBe(CODIGOS_ERROR.PARSER_NOT_IMPLEMENTED);
        expect(e.metadatos['mime']).toBe(mime);
      }
    }
  });

  it('despacha text/x-python al parser de código (HU-33)', async () => {
    const codigo = new TextEncoder().encode('def saluda():\n    return 1\n');
    const resultado = await dispatchIngesta({
      mime: 'text/x-python',
      ruta: '/tmp/x.py',
      datos: codigo,
    });
    expect(resultado.tipo).toBe('code');
    expect(resultado.texto).toContain('saluda');
    expect(resultado.paginas).toEqual([]);
  });

  it('despacha text/x-typescript al parser de código (HU-33)', async () => {
    const codigo = new TextEncoder().encode('function suma(a: number) { return a; }\n');
    const resultado = await dispatchIngesta({
      mime: 'text/x-typescript',
      ruta: '/tmp/x.ts',
      datos: codigo,
    });
    expect(resultado.tipo).toBe('code');
    expect(resultado.texto).toContain('suma');
  });

  it('text/plain con extensión .go detecta código por heurística (HU-33)', async () => {
    const codigo = new TextEncoder().encode(
      'package main\nfunc Saluda() string { return "hola" }\n',
    );
    const resultado = await dispatchIngesta({
      mime: 'text/plain',
      ruta: '/tmp/x.go',
      datos: codigo,
    });
    expect(resultado.tipo).toBe('code');
    expect(resultado.texto).toContain('Saluda');
  });

  it('despacha application/vnd.openxmlformats-officedocument.presentationml.presentation al parser PPTX (HU-32)', async () => {
    const pdfBytes = construirPdfMinimo([
      [
        'Diapositiva uno con texto largo para superar densidad heuristica del parser pdf-digital.',
        'Linea de relleno adicional para asegurar la densidad de caracteres.',
      ],
    ]);
    const deteccion: DeteccionLibreOffice = {
      comando: 'libreoffice',
      version: { version: '24.8.4', esSegura: true, raw: 'LibreOffice 24.8.4.2' },
    };
    const spawn: SpawnLike = (_c, args): ProcesoSpawnLike => {
      const emisor = new EventEmitter() as EventEmitter & ProcesoSpawnLike;
      emisor.stdout = Readable.from(['']);
      emisor.stderr = Readable.from(['']);
      emisor.pid = 7777;
      emisor.kill = (): boolean => true;
      const idxOutdir = args.indexOf('--outdir');
      const outdir = args[idxOutdir + 1] ?? '';
      const inputArg = args[args.length - 1] ?? '';
      const base = path.basename(inputArg, path.extname(inputArg));
      setImmediate(() => {
        writeFileSync(path.join(outdir, `${base}.pdf`), Buffer.from(pdfBytes));
        emisor.emit('exit', 0, null);
      });
      return emisor;
    };

    const resultado = await dispatchIngesta({
      mime: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
      ruta: '/tmp/x.pptx',
      datos: new Uint8Array([0x50, 0x4b, 0x03, 0x04]),
      pptx: { deteccion, spawn, tieneUnshareNet: () => false, plataforma: 'linux' },
    });
    expect(resultado.tipo).toBe('pptx');
    expect(resultado.paginas.length).toBeGreaterThan(0);
    expect(resultado.texto).toContain('Diapositiva');
  });

  it('HU-34: despacha modo URL a parsearUrl cuando hostname no es vídeo', async () => {
    const safeFetchStub = async (): Promise<import('../web/safeFetch.js').RespuestaSegura> => ({
      url: 'https://blog.ejemplo.com/x',
      urlFinal: 'https://blog.ejemplo.com/x',
      status: 200,
      contentType: 'text/html; charset=utf-8',
      headers: { 'content-type': 'text/html; charset=utf-8' },
      cuerpo: new TextEncoder().encode('<h1>Tema</h1><p>Cuerpo lectura.</p>'),
      redirectsSeguidos: 0,
    });
    const resultado = await dispatchIngesta({
      url: 'https://blog.ejemplo.com/x',
      safeFetch: safeFetchStub as unknown as typeof import('../web/safeFetch.js').safeFetch,
    });
    expect(resultado.tipo).toBe('url');
    expect(resultado.texto.toLowerCase()).toContain('cuerpo lectura.');
  });

  it('HU-34: despacha modo URL a transcribirVideo cuando hostname es youtu.be', async () => {
    const vtt = 'WEBVTT\n\n00:00:01.000 --> 00:00:02.000\ntranscripcion vid';
    const safeFetchStub = (async (
      url: string,
    ): Promise<import('../web/safeFetch.js').RespuestaSegura> => ({
      url,
      urlFinal: url,
      status: 200,
      contentType: 'text/vtt',
      headers: { 'content-type': 'text/vtt' },
      cuerpo: new TextEncoder().encode(vtt),
      redirectsSeguidos: 0,
    })) as typeof import('../web/safeFetch.js').safeFetch;
    const resultado = await dispatchIngesta({
      url: 'https://youtu.be/dQw4w9WgXcQ',
      safeFetch: safeFetchStub,
    });
    expect(resultado.tipo).toBe('video');
    expect(resultado.texto).toContain('transcripcion vid');
  });

  it('HU-34: despacha modo URL a transcribirVideo cuando termina en .vtt', async () => {
    const vtt = 'WEBVTT\n\n00:00:01.000 --> 00:00:02.000\nclase grabada';
    const safeFetchStub = (async (
      url: string,
    ): Promise<import('../web/safeFetch.js').RespuestaSegura> => ({
      url,
      urlFinal: url,
      status: 200,
      contentType: 'text/vtt',
      headers: { 'content-type': 'text/vtt' },
      cuerpo: new TextEncoder().encode(vtt),
      redirectsSeguidos: 0,
    })) as typeof import('../web/safeFetch.js').safeFetch;
    const resultado = await dispatchIngesta({
      url: 'https://aula.example.edu/clase.vtt',
      safeFetch: safeFetchStub,
    });
    expect(resultado.tipo).toBe('video');
    expect(resultado.texto).toContain('clase grabada');
  });

  it('lanza INGEST_MIME_DESCONOCIDO si el mime no encaja con ninguno conocido', async () => {
    try {
      await dispatchIngesta({
        mime: 'application/octet-stream',
        ruta: '/tmp/x.bin',
        datos: new Uint8Array(),
      });
      throw new Error('esperaba lanzar');
    } catch (e: unknown) {
      expect(esErrorTipado(e)).toBe(true);
      if (esErrorTipado(e)) {
        expect(e.codigo).toBe(CODIGOS_ERROR.INGEST_MIME_DESCONOCIDO);
      }
    }
  });
});
