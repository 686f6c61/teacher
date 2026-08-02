/**
 * Tests del entrypoint `parsearPptx` que orquesta:
 *
 *   detectarLibreOffice → convertirPptxAPdf → parsearPdfDigital → cleanup
 *
 * Como en el resto del módulo, ningún test ejecuta LibreOffice real:
 * inyectamos `deteccion`, `spawn` y un fixture PDF mínimo válido.
 */

import { EventEmitter } from 'node:events';
import { existsSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { CODIGOS_ERROR, esErrorTipado } from '@uni-686f6c61/core';
import { describe, expect, it } from 'vitest';
import { construirPdfMinimo } from '../../../fixtures/pdf-minimo.js';
import { parsearPptx } from './index.js';
import type { DeteccionLibreOffice, ProcesoSpawnLike, SpawnLike } from './tipos.js';

const DETECCION_MOCK: DeteccionLibreOffice = {
  comando: 'libreoffice',
  version: { version: '24.8.4', esSegura: true, raw: 'LibreOffice 24.8.4.2' },
};

const PPTX_BYTES = new Uint8Array([0x50, 0x4b, 0x03, 0x04]); // ZIP header

function spawnQueGeneraPdf(pdfBytes: Uint8Array): SpawnLike {
  return (_comando: string, args: ReadonlyArray<string>): ProcesoSpawnLike => {
    const emisor = new EventEmitter() as EventEmitter & ProcesoSpawnLike;
    emisor.stdout = Readable.from(['']);
    emisor.stderr = Readable.from(['']);
    emisor.pid = 1234;
    emisor.kill = (): boolean => true;
    const idxOutdir = args.indexOf('--outdir');
    const outdir = args[idxOutdir + 1] ?? '';
    const inputArg = args[args.length - 1] ?? '';
    const basename = path.basename(inputArg, path.extname(inputArg));
    setImmediate(() => {
      writeFileSync(path.join(outdir, `${basename}.pdf`), Buffer.from(pdfBytes));
      emisor.emit('exit', 0, null);
    });
    return emisor;
  };
}

describe('parsearPptx', () => {
  it('convierte PPTX a PDF y delega en parsearPdfDigital devolviendo el texto', async () => {
    const pdfBytes = construirPdfMinimo([
      [
        'Diapositiva uno con texto suficiente para superar densidad heurística.',
        'Segunda linea para reforzar densidad.',
      ],
    ]);
    const spawn = spawnQueGeneraPdf(pdfBytes);

    const resultado = await parsearPptx(PPTX_BYTES, {
      deteccion: DETECCION_MOCK,
      spawn,
      tieneUnshareNet: () => false,
      plataforma: 'linux',
    });

    expect(resultado.paginas.length).toBeGreaterThan(0);
    expect(resultado.texto.length).toBeGreaterThan(0);
    expect(resultado.totalPaginas).toBe(resultado.paginas.length);
  });

  it('limpia el sandbox tras éxito (no se filtran directorios temporales)', async () => {
    const pdfBytes = construirPdfMinimo([['x'.repeat(60)]]);
    const spawn = spawnQueGeneraPdf(pdfBytes);

    let tmpdirObservado = '';
    // Interceptamos el outdir mediante el spawn capturando args.
    const spawnCaptura: SpawnLike = (comando, args, opciones): ProcesoSpawnLike => {
      const idxOutdir = args.indexOf('--outdir');
      tmpdirObservado = args[idxOutdir + 1] ?? '';
      return spawn(comando, args, opciones);
    };

    const resultado = await parsearPptx(PPTX_BYTES, {
      deteccion: DETECCION_MOCK,
      spawn: spawnCaptura,
      tieneUnshareNet: () => false,
      plataforma: 'linux',
    });
    expect(resultado.texto.length).toBeGreaterThan(0);
    expect(existsSync(tmpdirObservado)).toBe(false);
  });

  it('propaga KB_CONVERSION_PPTX_FALLO si falla la detección', async () => {
    // No le pasamos deteccion y forzamos spawn de detección que falla.
    const spawn: SpawnLike = (): ProcesoSpawnLike => {
      const emisor = new EventEmitter() as EventEmitter & ProcesoSpawnLike;
      emisor.stdout = Readable.from(['']);
      emisor.stderr = Readable.from(['']);
      emisor.pid = 1;
      emisor.kill = (): boolean => true;
      setImmediate(() => {
        emisor.emit('error', Object.assign(new Error('ENOENT'), { code: 'ENOENT' }));
        setImmediate(() => emisor.emit('exit', null, null));
      });
      return emisor;
    };

    try {
      await parsearPptx(PPTX_BYTES, {
        spawn,
        tieneUnshareNet: () => false,
        plataforma: 'linux',
      });
      throw new Error('debía lanzar');
    } catch (e: unknown) {
      expect(esErrorTipado(e)).toBe(true);
      if (esErrorTipado(e)) {
        expect(e.codigo).toBe(CODIGOS_ERROR.KB_CONVERSION_PPTX_FALLO);
      }
    }
  });

  it('propaga timeoutMs, graciaSigkillMs, logger y candidatosLibreOffice si se inyectan', async () => {
    const pdfBytes = construirPdfMinimo([['Texto suficiente para densidad superior al umbral.']]);
    // Forzamos detección via spawn (sin pasar deteccion) y custom candidates.
    let comandoUsado = '';
    const spawn: SpawnLike = (comando, args): ProcesoSpawnLike => {
      comandoUsado = comando;
      const emisor = new EventEmitter() as EventEmitter & ProcesoSpawnLike;
      emisor.stdout = Readable.from([
        // version --version
        args[0] === '--version' ? 'LibreOffice 24.8.4.0' : '',
      ]);
      emisor.stderr = Readable.from(['']);
      emisor.pid = 8888;
      emisor.kill = (): boolean => true;
      if (args[0] === '--version') {
        setImmediate(() => emisor.emit('exit', 0, null));
      } else {
        // Es la conversión real
        const idxOutdir = args.indexOf('--outdir');
        const outdir = args[idxOutdir + 1] ?? '';
        const inputArg = args[args.length - 1] ?? '';
        const base = path.basename(inputArg, path.extname(inputArg));
        setImmediate(() => {
          writeFileSync(path.join(outdir, `${base}.pdf`), Buffer.from(pdfBytes));
          emisor.emit('exit', 0, null);
        });
      }
      return emisor;
    };

    const avisos: string[] = [];
    const resultado = await parsearPptx(PPTX_BYTES, {
      spawn,
      plataforma: 'linux',
      tieneUnshareNet: () => false,
      timeoutMs: 60_000,
      graciaSigkillMs: 1_000,
      logger: { warn: (m): void => void avisos.push(m) },
      candidatosLibreOffice: ['custom-lo'],
    });
    expect(resultado.texto.length).toBeGreaterThan(0);
    // El detector debe haber probado el candidato custom-lo, luego soffice ya no es la cadena por defecto.
    expect(comandoUsado).toBe('custom-lo');
    // Y el aviso de unshare debe haberse emitido.
    expect(avisos.some((m) => m.includes('unshare'))).toBe(true);
  });

  it('limpia el sandbox también cuando falla la conversión', async () => {
    let tmpdirObservado = '';
    const spawn: SpawnLike = (_c, args): ProcesoSpawnLike => {
      const idxOutdir = args.indexOf('--outdir');
      tmpdirObservado = args[idxOutdir + 1] ?? '';
      const emisor = new EventEmitter() as EventEmitter & ProcesoSpawnLike;
      emisor.stdout = Readable.from(['']);
      emisor.stderr = Readable.from(['boom']);
      emisor.pid = 1;
      emisor.kill = (): boolean => true;
      setImmediate(() => emisor.emit('exit', 99, null));
      return emisor;
    };

    try {
      await parsearPptx(PPTX_BYTES, {
        deteccion: DETECCION_MOCK,
        spawn,
        tieneUnshareNet: () => false,
        plataforma: 'linux',
      });
      throw new Error('debía lanzar');
    } catch (e: unknown) {
      expect(esErrorTipado(e)).toBe(true);
    }
    expect(tmpdirObservado).not.toBe('');
    expect(existsSync(tmpdirObservado)).toBe(false);
  });
});
