/**
 * Tests de la detección de LibreOffice (HU-32, TM2-18).
 *
 * No tocamos el binario real: el `spawn` se inyecta con una factoría que
 * devuelve `ChildProcess` simulados, escritos a partir del subconjunto
 * definido en `tipos.ts` (`ProcesoSpawnLike`).
 */

import { EventEmitter } from 'node:events';
import { Readable } from 'node:stream';
import { CODIGOS_ERROR, esErrorTipado } from '@uni-686f6c61/core';
import { describe, expect, it } from 'vitest';
import { detectarLibreOffice, parsearVersionLibreOffice } from './detect-libreoffice.js';
import type { ProcesoSpawnLike, SpawnLike } from './tipos.js';

function procesoMock(opciones: {
  readonly stdout?: string;
  readonly stderr?: string;
  readonly exitCode?: number | null;
  readonly errorSpawn?: Error;
}): ProcesoSpawnLike {
  const emisor = new EventEmitter() as EventEmitter & ProcesoSpawnLike;
  emisor.stdout = Readable.from([opciones.stdout ?? '']);
  emisor.stderr = Readable.from([opciones.stderr ?? '']);
  emisor.pid = 4242;
  emisor.kill = (): boolean => true;
  setImmediate(() => {
    if (opciones.errorSpawn !== undefined) {
      emisor.emit('error', opciones.errorSpawn);
      // Node real también emite 'exit' tras 'error' (con code=null) cuando
      // el spawn falla (p. ej. ENOENT). Replicamos el comportamiento para
      // que el consumidor pueda resolver sin colgarse.
      setImmediate(() => emisor.emit('exit', null, null));
      return;
    }
    emisor.emit('exit', opciones.exitCode ?? 0, null);
  });
  return emisor;
}

function spawnFactory(
  resultados: ReadonlyMap<string, Parameters<typeof procesoMock>[0]>,
): SpawnLike {
  return (comando: string): ProcesoSpawnLike => {
    const r = resultados.get(comando);
    if (r === undefined) {
      return procesoMock({ errorSpawn: Object.assign(new Error('ENOENT'), { code: 'ENOENT' }) });
    }
    return procesoMock(r);
  };
}

describe('parsearVersionLibreOffice', () => {
  it('parsea la salida típica "LibreOffice 24.8.4.2 50(Build:2)"', () => {
    const v = parsearVersionLibreOffice('LibreOffice 24.8.4.2 50(Build:2)');
    expect(v.version).toBe('24.8.4');
    expect(v.esSegura).toBe(true);
    expect(v.raw).toContain('24.8.4.2');
  });

  it('marca como insegura una versión menor que 24.8.4', () => {
    const v = parsearVersionLibreOffice('LibreOffice 23.5.0.1 20(Build:1)');
    expect(v.version).toBe('23.5.0');
    expect(v.esSegura).toBe(false);
  });

  it('marca como segura una versión mayor (25.0.0)', () => {
    const v = parsearVersionLibreOffice('LibreOffice 25.0.0.0');
    expect(v.version).toBe('25.0.0');
    expect(v.esSegura).toBe(true);
  });

  it('marca como insegura una versión igual a 24.8.3 (justo por debajo del mínimo)', () => {
    const v = parsearVersionLibreOffice('LibreOffice 24.8.3.9');
    expect(v.esSegura).toBe(false);
  });

  it('lanza ErrorTipado LIBREOFFICE_VERSION_UNSUPPORTED si no encuentra patrón de versión', () => {
    try {
      parsearVersionLibreOffice('texto sin versión válida');
      throw new Error('debía haber lanzado');
    } catch (e: unknown) {
      expect(esErrorTipado(e)).toBe(true);
      if (esErrorTipado(e)) {
        expect(e.codigo).toBe(CODIGOS_ERROR.LIBREOFFICE_VERSION_UNSUPPORTED);
      }
    }
  });
});

describe('detectarLibreOffice', () => {
  it('detecta LibreOffice >=24.8.4 con el primer candidato (libreoffice) en Linux', async () => {
    const spawn = spawnFactory(
      new Map([['libreoffice', { stdout: 'LibreOffice 24.8.4.2 50(Build:2)\n', exitCode: 0 }]]),
    );
    const det = await detectarLibreOffice({ spawn, plataforma: 'linux' });
    expect(det.comando).toBe('libreoffice');
    expect(det.version.esSegura).toBe(true);
    expect(det.version.version).toBe('24.8.4');
  });

  it('cae a "soffice" si "libreoffice" no existe (ENOENT)', async () => {
    const spawn = spawnFactory(
      new Map([['soffice', { stdout: 'LibreOffice 25.2.1.3', exitCode: 0 }]]),
    );
    const det = await detectarLibreOffice({ spawn, plataforma: 'darwin' });
    expect(det.comando).toBe('soffice');
    expect(det.version.version).toBe('25.2.1');
  });

  it('lanza KB_CONVERSION_PPTX_FALLO + LIBREOFFICE_NOT_FOUND con hint de Linux cuando no se encuentra ningún candidato', async () => {
    const spawn: SpawnLike = (): ProcesoSpawnLike =>
      procesoMock({ errorSpawn: Object.assign(new Error('ENOENT'), { code: 'ENOENT' }) });
    try {
      await detectarLibreOffice({ spawn, plataforma: 'linux' });
      throw new Error('debía lanzar');
    } catch (e: unknown) {
      expect(esErrorTipado(e)).toBe(true);
      if (!esErrorTipado(e)) return;
      expect(e.codigo).toBe(CODIGOS_ERROR.KB_CONVERSION_PPTX_FALLO);
      expect(e.metadatos['razon']).toBe('LIBREOFFICE_NOT_FOUND');
      expect(String(e.metadatos['hint'])).toContain('apt install libreoffice');
    }
  });

  it('lanza KB_CONVERSION_PPTX_FALLO con razon LIBREOFFICE_VERSION_UNSUPPORTED y CVEs cuando la versión es insegura', async () => {
    const spawn = spawnFactory(
      new Map([['libreoffice', { stdout: 'LibreOffice 23.5.0.1', exitCode: 0 }]]),
    );
    try {
      await detectarLibreOffice({ spawn, plataforma: 'linux' });
      throw new Error('debía lanzar');
    } catch (e: unknown) {
      expect(esErrorTipado(e)).toBe(true);
      if (!esErrorTipado(e)) return;
      expect(e.codigo).toBe(CODIGOS_ERROR.KB_CONVERSION_PPTX_FALLO);
      expect(e.metadatos['razon']).toBe('LIBREOFFICE_VERSION_UNSUPPORTED');
      expect(String(e.message)).toContain('CVE-2024-12425');
      expect(String(e.message)).toContain('CVE-2024-12426');
      expect(String(e.message)).toContain('24.8.4');
    }
  });

  it('usa el hint de macOS cuando la plataforma es darwin', async () => {
    const spawn: SpawnLike = (): ProcesoSpawnLike =>
      procesoMock({ errorSpawn: Object.assign(new Error('ENOENT'), { code: 'ENOENT' }) });
    try {
      await detectarLibreOffice({ spawn, plataforma: 'darwin' });
      throw new Error('debía lanzar');
    } catch (e: unknown) {
      if (!esErrorTipado(e)) throw e;
      expect(String(e.metadatos['hint'])).toContain('brew install --cask libreoffice');
    }
  });

  it('usa el hint de Windows cuando la plataforma es win32', async () => {
    const spawn: SpawnLike = (): ProcesoSpawnLike =>
      procesoMock({ errorSpawn: Object.assign(new Error('ENOENT'), { code: 'ENOENT' }) });
    try {
      await detectarLibreOffice({ spawn, plataforma: 'win32' });
      throw new Error('debía lanzar');
    } catch (e: unknown) {
      if (!esErrorTipado(e)) throw e;
      expect(String(e.metadatos['hint'])).toContain(
        'https://www.libreoffice.org/download/download-libreoffice/',
      );
    }
  });

  it('si el comando termina con código != 0, sigue probando el siguiente candidato', async () => {
    const spawn = spawnFactory(
      new Map([
        ['libreoffice', { stdout: '', exitCode: 1 }],
        ['soffice', { stdout: 'LibreOffice 24.8.4.0', exitCode: 0 }],
      ]),
    );
    const det = await detectarLibreOffice({ spawn, plataforma: 'linux' });
    expect(det.comando).toBe('soffice');
  });

  it('respeta el orden custom de candidatos si se inyecta', async () => {
    const spawn = spawnFactory(
      new Map([['custom-soffice', { stdout: 'LibreOffice 24.8.4.0', exitCode: 0 }]]),
    );
    const det = await detectarLibreOffice({
      spawn,
      plataforma: 'linux',
      candidatos: ['custom-soffice'],
    });
    expect(det.comando).toBe('custom-soffice');
  });

  it('si la salida no es parseable, prueba el siguiente candidato (no asume libreoffice)', async () => {
    const spawn = spawnFactory(
      new Map([
        ['libreoffice', { stdout: 'algo-que-no-es-version\n', exitCode: 0 }],
        ['soffice', { stdout: 'LibreOffice 24.8.4.0', exitCode: 0 }],
      ]),
    );
    const det = await detectarLibreOffice({ spawn, plataforma: 'linux' });
    expect(det.comando).toBe('soffice');
  });

  it('si spawn lanza síncronamente, lo trata como error de spawn y prueba el siguiente candidato', async () => {
    let llamadas = 0;
    const spawn: SpawnLike = (comando: string): ProcesoSpawnLike => {
      llamadas++;
      if (comando === 'libreoffice') {
        // El spawn lanza sincrónicamente al primer candidato.
        throw new Error('spawn fallo sincrónico simulado');
      }
      // El segundo candidato responde bien.
      return procesoMock({ stdout: 'LibreOffice 24.8.4.0', exitCode: 0 });
    };
    const det = await detectarLibreOffice({ spawn, plataforma: 'linux' });
    expect(det.comando).toBe('soffice');
    expect(llamadas).toBeGreaterThanOrEqual(2);
  });

  it('si todos los candidatos devuelven salida no parseable, lanza LIBREOFFICE_NOT_FOUND', async () => {
    const spawn = spawnFactory(
      new Map([
        ['libreoffice', { stdout: 'salida no compatible', exitCode: 0 }],
        ['soffice', { stdout: 'otra salida no compatible', exitCode: 0 }],
      ]),
    );
    try {
      await detectarLibreOffice({ spawn, plataforma: 'linux' });
      throw new Error('debía lanzar');
    } catch (e: unknown) {
      if (!esErrorTipado(e)) throw e;
      expect(e.codigo).toBe(CODIGOS_ERROR.KB_CONVERSION_PPTX_FALLO);
      expect(e.metadatos['razon']).toBe('LIBREOFFICE_NOT_FOUND');
    }
  });
});
