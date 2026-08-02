/**
 * Tests de la conversión PPTX → PDF vía LibreOffice headless con
 * sandbox temporal (HU-32, TM2-18 mitigations).
 *
 * Ningún test ejecuta LibreOffice real: el `spawn` se inyecta y los
 * efectos sobre el filesystem se hacen sobre un `mkdtempSync` real bajo
 * `os.tmpdir()` con cleanup garantizado en `afterEach`.
 */

import { EventEmitter } from 'node:events';
import { existsSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { CODIGOS_ERROR, esErrorTipado } from '@uni-686f6c61/core';
import { afterEach, describe, expect, it } from 'vitest';
import { convertirPptxAPdf } from './convert.js';
import type {
  DeteccionLibreOffice,
  ProcesoSpawnLike,
  ResultadoConversionPptx,
  SpawnLike,
} from './tipos.js';

const DETECCION_MOCK: DeteccionLibreOffice = {
  comando: 'libreoffice',
  version: {
    version: '24.8.4',
    esSegura: true,
    raw: 'LibreOffice 24.8.4.2 50(Build:2)',
  },
};

const PPTX_BYTES = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x01, 0x02, 0x03]); // cabecera ZIP

/**
 * Crea un proceso simulado. Si `crearPdf` se proporciona, el proceso
 * "fabrica" el PDF en `<tmpdir>/<basename>.pdf` antes de emitir `exit`.
 */
function procesoSimulado(opciones: {
  readonly exitCode?: number | null;
  readonly stderr?: string;
  readonly delayMs?: number;
  readonly crearPdf?: (outdir: string, basename: string) => void;
  readonly outdir?: string;
  readonly basename?: string;
  readonly errorSpawn?: Error;
  readonly nuncaTermina?: boolean;
}): ProcesoSpawnLike {
  const emisor = new EventEmitter() as EventEmitter & ProcesoSpawnLike;
  emisor.stdout = Readable.from(['']);
  emisor.stderr = Readable.from([opciones.stderr ?? '']);
  emisor.pid = 5151;
  let killed = false;
  emisor.kill = (signal?: NodeJS.Signals): boolean => {
    killed = true;
    if (signal === 'SIGKILL') {
      setImmediate(() => emisor.emit('exit', null, 'SIGKILL'));
    } else {
      setImmediate(() => emisor.emit('exit', null, signal ?? 'SIGTERM'));
    }
    return true;
  };
  const ejecutar = (): void => {
    if (opciones.errorSpawn !== undefined) {
      emisor.emit('error', opciones.errorSpawn);
      // Node real emite 'exit' con code=null tras un fallo de spawn.
      setImmediate(() => emisor.emit('exit', null, null));
      return;
    }
    if (opciones.nuncaTermina === true && !killed) {
      // No emitimos exit a propósito; el timeout debe disparar kill.
      return;
    }
    if (opciones.crearPdf !== undefined && opciones.outdir && opciones.basename) {
      opciones.crearPdf(opciones.outdir, opciones.basename);
    }
    emisor.emit('exit', opciones.exitCode ?? 0, null);
  };
  if (opciones.delayMs !== undefined && opciones.delayMs > 0) {
    setTimeout(ejecutar, opciones.delayMs);
  } else {
    setImmediate(ejecutar);
  }
  return emisor;
}

interface CapturaSpawn {
  readonly comando: string;
  readonly args: ReadonlyArray<string>;
  readonly env: NodeJS.ProcessEnv | undefined;
  readonly cwd: string | undefined;
}

function spawnEspia(
  capturas: CapturaSpawn[],
  fabricarProceso: (outdir: string, basename: string) => ProcesoSpawnLike,
): SpawnLike {
  return (comando: string, args: ReadonlyArray<string>, opciones): ProcesoSpawnLike => {
    const outdirIdx = args.indexOf('--outdir');
    const inputIdx = args.length - 1;
    const outdir = outdirIdx >= 0 ? (args[outdirIdx + 1] ?? '') : '';
    const inputArg = args[inputIdx] ?? '';
    const basename = path.basename(inputArg, path.extname(inputArg));
    capturas.push({
      comando,
      args: [...args],
      env: opciones.env,
      cwd: opciones.cwd,
    });
    return fabricarProceso(outdir, basename);
  };
}

const cleanupsPendientes: ResultadoConversionPptx[] = [];

afterEach(async () => {
  while (cleanupsPendientes.length > 0) {
    const r = cleanupsPendientes.pop();
    if (r !== undefined) {
      await r.cleanup();
    }
  }
});

describe('convertirPptxAPdf — sandbox y argumentos', () => {
  it('llama a LibreOffice con los argumentos seguros (--headless --safe-mode --convert-to pdf)', async () => {
    const capturas: CapturaSpawn[] = [];
    const spawn = spawnEspia(capturas, (outdir, basename) =>
      procesoSimulado({
        outdir,
        basename,
        crearPdf: (od, bn) => writeFileSync(path.join(od, `${bn}.pdf`), '%PDF-1.4 simulado'),
      }),
    );
    const resultado = await convertirPptxAPdf({
      datos: PPTX_BYTES,
      deteccion: DETECCION_MOCK,
      spawn,
      tieneUnshareNet: () => false,
      plataforma: 'linux',
    });
    cleanupsPendientes.push(resultado);

    expect(capturas).toHaveLength(1);
    const captura = capturas[0];
    if (captura === undefined) throw new Error('no captura');
    const args = captura.args;
    expect(args).toContain('--headless');
    expect(args).toContain('--safe-mode');
    expect(args).toContain('--norestore');
    expect(args).toContain('--nofirststartwizard');
    expect(args).toContain('--nologo');
    expect(args).toContain('--convert-to');
    expect(args).toContain('pdf');
    expect(args).toContain('--outdir');
    // El input siempre va al final.
    expect(args[args.length - 1]).toMatch(/\.pptx$/);
    expect(existsSync(resultado.rutaPdf)).toBe(true);
    expect(resultado.rutaPdf.endsWith('.pdf')).toBe(true);
  });

  it('limpia el entorno: PATH/HOME/TMPDIR/LANG, sin AWS_*/GOOGLE_*/ANTHROPIC_*', async () => {
    process.env['AWS_SECRET_ACCESS_KEY'] = 'NUNCA_DEBE_PROPAGARSE';
    process.env['GOOGLE_API_KEY'] = 'NUNCA_GOOGLE';
    process.env['ANTHROPIC_API_KEY'] = 'NUNCA_ANTHROPIC';
    process.env['OPENAI_API_KEY'] = 'NUNCA_OPENAI';
    try {
      const capturas: CapturaSpawn[] = [];
      const spawn = spawnEspia(capturas, (outdir, basename) =>
        procesoSimulado({
          outdir,
          basename,
          crearPdf: (od, bn) => writeFileSync(path.join(od, `${bn}.pdf`), '%PDF-1.4'),
        }),
      );
      const resultado = await convertirPptxAPdf({
        datos: PPTX_BYTES,
        deteccion: DETECCION_MOCK,
        spawn,
        tieneUnshareNet: () => false,
        plataforma: 'linux',
      });
      cleanupsPendientes.push(resultado);

      const captura = capturas[0];
      if (captura === undefined) throw new Error('sin captura');
      const env = captura.env ?? {};
      expect(env['PATH']).toBe(process.env['PATH']);
      expect(env['HOME']).toBe(resultado.tmpdir);
      expect(env['TMPDIR']).toBe(resultado.tmpdir);
      expect(env['LANG']).toBeDefined();
      // Las claves sensibles no se propagan.
      for (const clave of [
        'AWS_SECRET_ACCESS_KEY',
        'GOOGLE_API_KEY',
        'ANTHROPIC_API_KEY',
        'OPENAI_API_KEY',
      ]) {
        expect(env[clave]).toBeUndefined();
      }
    } finally {
      delete process.env['AWS_SECRET_ACCESS_KEY'];
      delete process.env['GOOGLE_API_KEY'];
      delete process.env['ANTHROPIC_API_KEY'];
      delete process.env['OPENAI_API_KEY'];
    }
  });

  it('crea el sandbox con permisos 0o700', async () => {
    const spawn = spawnEspia([], (outdir, basename) =>
      procesoSimulado({
        outdir,
        basename,
        crearPdf: (od, bn) => writeFileSync(path.join(od, `${bn}.pdf`), '%PDF'),
      }),
    );
    const resultado = await convertirPptxAPdf({
      datos: PPTX_BYTES,
      deteccion: DETECCION_MOCK,
      spawn,
      tieneUnshareNet: () => false,
      plataforma: 'linux',
    });
    cleanupsPendientes.push(resultado);
    const stat = statSync(resultado.tmpdir);
    // En POSIX, los 9 bits bajos deben ser 0o700. En Windows se ignora.
    if (process.platform !== 'win32') {
      // eslint-disable-next-line no-bitwise
      const modo = stat.mode & 0o777;
      expect(modo).toBe(0o700);
    }
  });

  it('en Linux, si unshare --net está disponible, envuelve el comando con "unshare -n"', async () => {
    const capturas: CapturaSpawn[] = [];
    const spawn = spawnEspia(capturas, (outdir, basename) =>
      procesoSimulado({
        outdir,
        basename,
        crearPdf: (od, bn) => writeFileSync(path.join(od, `${bn}.pdf`), '%PDF'),
      }),
    );
    const resultado = await convertirPptxAPdf({
      datos: PPTX_BYTES,
      deteccion: DETECCION_MOCK,
      spawn,
      tieneUnshareNet: () => true,
      plataforma: 'linux',
    });
    cleanupsPendientes.push(resultado);
    const captura = capturas[0];
    if (captura === undefined) throw new Error('sin captura');
    expect(captura.comando).toBe('unshare');
    expect(captura.args[0]).toBe('-n');
    expect(captura.args[1]).toBe('libreoffice');
  });

  it('en Linux, si unshare NO está disponible, advierte por logger y NO envuelve', async () => {
    const capturas: CapturaSpawn[] = [];
    const avisos: string[] = [];
    const spawn = spawnEspia(capturas, (outdir, basename) =>
      procesoSimulado({
        outdir,
        basename,
        crearPdf: (od, bn) => writeFileSync(path.join(od, `${bn}.pdf`), '%PDF'),
      }),
    );
    const resultado = await convertirPptxAPdf({
      datos: PPTX_BYTES,
      deteccion: DETECCION_MOCK,
      spawn,
      tieneUnshareNet: () => false,
      plataforma: 'linux',
      logger: { warn: (m) => avisos.push(m) },
    });
    cleanupsPendientes.push(resultado);
    const captura = capturas[0];
    if (captura === undefined) throw new Error('sin captura');
    expect(captura.comando).toBe('libreoffice');
    expect(avisos.some((m) => m.includes('unshare'))).toBe(true);
  });

  it('en macOS no aplica unshare aunque tieneUnshareNet() devuelva true', async () => {
    const capturas: CapturaSpawn[] = [];
    const spawn = spawnEspia(capturas, (outdir, basename) =>
      procesoSimulado({
        outdir,
        basename,
        crearPdf: (od, bn) => writeFileSync(path.join(od, `${bn}.pdf`), '%PDF'),
      }),
    );
    const resultado = await convertirPptxAPdf({
      datos: PPTX_BYTES,
      deteccion: DETECCION_MOCK,
      spawn,
      tieneUnshareNet: () => true,
      plataforma: 'darwin',
    });
    cleanupsPendientes.push(resultado);
    const captura = capturas[0];
    if (captura === undefined) throw new Error('sin captura');
    expect(captura.comando).toBe('libreoffice');
  });
});

describe('convertirPptxAPdf — errores y timeout', () => {
  it('si LibreOffice termina con código != 0, lanza KB_CONVERSION_PPTX_FALLO y limpia el sandbox', async () => {
    let tmpCapturado = '';
    const spawn: SpawnLike = (_c, args): ProcesoSpawnLike => {
      const idxOutdir = args.indexOf('--outdir');
      tmpCapturado = args[idxOutdir + 1] ?? '';
      return procesoSimulado({ exitCode: 77, stderr: 'fallo simulado' });
    };
    try {
      await convertirPptxAPdf({
        datos: PPTX_BYTES,
        deteccion: DETECCION_MOCK,
        spawn,
        tieneUnshareNet: () => false,
        plataforma: 'linux',
      });
      throw new Error('debía lanzar');
    } catch (e: unknown) {
      expect(esErrorTipado(e)).toBe(true);
      if (esErrorTipado(e)) {
        expect(e.codigo).toBe(CODIGOS_ERROR.KB_CONVERSION_PPTX_FALLO);
        expect(e.metadatos['exitCode']).toBe(77);
      }
    }
    expect(existsSync(tmpCapturado)).toBe(false);
  });

  it('si el proceso emite "error" (ENOENT) durante el spawn, lanza KB_CONVERSION_PPTX_FALLO', async () => {
    const spawn: SpawnLike = (): ProcesoSpawnLike =>
      procesoSimulado({
        errorSpawn: Object.assign(new Error('ENOENT spawn'), { code: 'ENOENT' }),
      });
    try {
      await convertirPptxAPdf({
        datos: PPTX_BYTES,
        deteccion: DETECCION_MOCK,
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

  it('si LibreOffice no genera el PDF esperado en outdir, lanza KB_CONVERSION_PPTX_FALLO', async () => {
    const spawn: SpawnLike = (): ProcesoSpawnLike => procesoSimulado({ exitCode: 0 });
    try {
      await convertirPptxAPdf({
        datos: PPTX_BYTES,
        deteccion: DETECCION_MOCK,
        spawn,
        tieneUnshareNet: () => false,
        plataforma: 'linux',
      });
      throw new Error('debía lanzar');
    } catch (e: unknown) {
      expect(esErrorTipado(e)).toBe(true);
      if (esErrorTipado(e)) {
        expect(e.codigo).toBe(CODIGOS_ERROR.KB_CONVERSION_PPTX_FALLO);
        expect(String(e.metadatos['razon'])).toContain('PDF');
      }
    }
  });

  it('aplica el timeout y envía SIGTERM si el proceso no termina a tiempo', async () => {
    const senalesRecibidas: NodeJS.Signals[] = [];
    const spawn: SpawnLike = (): ProcesoSpawnLike => {
      const emisor = new EventEmitter() as EventEmitter & ProcesoSpawnLike;
      emisor.stdout = Readable.from(['']);
      emisor.stderr = Readable.from(['']);
      emisor.pid = 9999;
      emisor.kill = (signal?: NodeJS.Signals): boolean => {
        const senal = signal ?? 'SIGTERM';
        senalesRecibidas.push(senal);
        if (senal === 'SIGKILL') {
          setImmediate(() => emisor.emit('exit', null, 'SIGKILL'));
        }
        // SIGTERM no provoca exit (proceso "no responde") -> fuerza SIGKILL.
        return true;
      };
      // No emite exit por sí mismo.
      return emisor;
    };
    try {
      await convertirPptxAPdf({
        datos: PPTX_BYTES,
        deteccion: DETECCION_MOCK,
        spawn,
        tieneUnshareNet: () => false,
        plataforma: 'linux',
        timeoutMs: 30,
        graciaSigkillMs: 30,
      });
      throw new Error('debía lanzar');
    } catch (e: unknown) {
      expect(esErrorTipado(e)).toBe(true);
      if (esErrorTipado(e)) {
        expect(e.codigo).toBe(CODIGOS_ERROR.KB_CONVERSION_PPTX_FALLO);
        expect(e.metadatos['razon']).toBe('TIMEOUT');
      }
    }
    expect(senalesRecibidas).toContain('SIGTERM');
    expect(senalesRecibidas).toContain('SIGKILL');
  });

  it('rechaza versión insegura antes de spawn (defensa en profundidad)', async () => {
    const spawn: SpawnLike = (): ProcesoSpawnLike => {
      throw new Error('no debe llamarse a spawn con versión insegura');
    };
    try {
      await convertirPptxAPdf({
        datos: PPTX_BYTES,
        deteccion: {
          comando: 'libreoffice',
          version: { version: '23.5.0', esSegura: false, raw: 'LibreOffice 23.5.0.1' },
        },
        spawn,
        tieneUnshareNet: () => false,
        plataforma: 'linux',
      });
      throw new Error('debía lanzar');
    } catch (e: unknown) {
      expect(esErrorTipado(e)).toBe(true);
      if (esErrorTipado(e)) {
        expect(e.codigo).toBe(CODIGOS_ERROR.KB_CONVERSION_PPTX_FALLO);
        expect(e.metadatos['razon']).toBe('LIBREOFFICE_VERSION_UNSUPPORTED');
      }
    }
  });
});

describe('convertirPptxAPdf — guardas defensivas', () => {
  it('si deteccion es undefined, lanza KB_CONVERSION_PPTX_FALLO con razon DETECCION_REQUERIDA', async () => {
    const spawn: SpawnLike = (): ProcesoSpawnLike => {
      throw new Error('no debe llamarse');
    };
    try {
      await convertirPptxAPdf({
        datos: PPTX_BYTES,
        spawn,
        tieneUnshareNet: () => false,
        plataforma: 'linux',
      });
      throw new Error('debía lanzar');
    } catch (e: unknown) {
      expect(esErrorTipado(e)).toBe(true);
      if (esErrorTipado(e)) {
        expect(e.codigo).toBe(CODIGOS_ERROR.KB_CONVERSION_PPTX_FALLO);
        expect(e.metadatos['razon']).toBe('DETECCION_REQUERIDA');
      }
    }
  });

  it('si spawn lanza sincrónicamente, lanza KB_CONVERSION_PPTX_FALLO con razon SPAWN_ERROR', async () => {
    const spawn: SpawnLike = (): ProcesoSpawnLike => {
      throw new Error('spawn sincrónico explota');
    };
    try {
      await convertirPptxAPdf({
        datos: PPTX_BYTES,
        deteccion: DETECCION_MOCK,
        spawn,
        tieneUnshareNet: () => false,
        plataforma: 'linux',
      });
      throw new Error('debía lanzar');
    } catch (e: unknown) {
      expect(esErrorTipado(e)).toBe(true);
      if (esErrorTipado(e)) {
        expect(e.codigo).toBe(CODIGOS_ERROR.KB_CONVERSION_PPTX_FALLO);
        expect(e.metadatos['razon']).toBe('SPAWN_ERROR');
      }
    }
  });
});

describe('convertirPptxAPdf — verificación magic bytes ZIP (defensa en profundidad)', () => {
  it('si el buffer no empieza con PK\\x03\\x04, lanza KB_CONVERSION_PPTX_FALLO con razon MAGIC_BYTES_INVALIDOS antes de spawn', async () => {
    const spawn: SpawnLike = (): ProcesoSpawnLike => {
      throw new Error('no debe invocarse spawn con un buffer no-ZIP');
    };
    // Buffer arbitrario sin firma ZIP: el binario que envía no se debe
    // escribir en disco ni pasar a LibreOffice.
    const bufferNoZip = new Uint8Array([0x25, 0x50, 0x44, 0x46]); // "%PDF" (sospechosamente un PDF)
    try {
      await convertirPptxAPdf({
        datos: bufferNoZip,
        deteccion: DETECCION_MOCK,
        spawn,
        tieneUnshareNet: () => false,
        plataforma: 'linux',
      });
      throw new Error('debía lanzar');
    } catch (e: unknown) {
      expect(esErrorTipado(e)).toBe(true);
      if (esErrorTipado(e)) {
        expect(e.codigo).toBe(CODIGOS_ERROR.KB_CONVERSION_PPTX_FALLO);
        expect(e.metadatos['razon']).toBe('MAGIC_BYTES_INVALIDOS');
      }
    }
  });

  it('si el buffer tiene menos de 4 bytes, lanza KB_CONVERSION_PPTX_FALLO con razon MAGIC_BYTES_INVALIDOS', async () => {
    const spawn: SpawnLike = (): ProcesoSpawnLike => {
      throw new Error('no debe invocarse spawn');
    };
    const bufferCorto = new Uint8Array([0x50, 0x4b]); // "PK" sin el resto
    try {
      await convertirPptxAPdf({
        datos: bufferCorto,
        deteccion: DETECCION_MOCK,
        spawn,
        tieneUnshareNet: () => false,
        plataforma: 'linux',
      });
      throw new Error('debía lanzar');
    } catch (e: unknown) {
      expect(esErrorTipado(e)).toBe(true);
      if (esErrorTipado(e)) {
        expect(e.codigo).toBe(CODIGOS_ERROR.KB_CONVERSION_PPTX_FALLO);
        expect(e.metadatos['razon']).toBe('MAGIC_BYTES_INVALIDOS');
      }
    }
  });

  it('si el buffer empieza con la firma ZIP exacta PK\\x03\\x04, no lanza por magic bytes', async () => {
    const spawn = spawnEspia([], (outdir, basename) =>
      procesoSimulado({
        outdir,
        basename,
        crearPdf: (od, bn) => writeFileSync(path.join(od, `${bn}.pdf`), '%PDF'),
      }),
    );
    const resultado = await convertirPptxAPdf({
      datos: PPTX_BYTES,
      deteccion: DETECCION_MOCK,
      spawn,
      tieneUnshareNet: () => false,
      plataforma: 'linux',
    });
    cleanupsPendientes.push(resultado);
    expect(existsSync(resultado.rutaPdf)).toBe(true);
  });
});

describe('convertirPptxAPdf — caminos por defecto', () => {
  it('si tieneUnshareNet no se inyecta, usa el detector por defecto (no lanza por la ausencia)', async () => {
    // Forzamos que el spawn devuelva un error de spawn sintético: la
    // primera línea ejecutable que toca el detector por defecto es la
    // función `tieneUnshareNetPorDefecto`. Aunque el comando "unshare"
    // existe o no según el SO, el test sirve para ejercer la rama del
    // ?? de la línea 265.
    const spawn: SpawnLike = (): ProcesoSpawnLike =>
      procesoSimulado({
        errorSpawn: Object.assign(new Error('ENOENT spawn'), { code: 'ENOENT' }),
      });
    try {
      await convertirPptxAPdf({
        datos: PPTX_BYTES,
        deteccion: DETECCION_MOCK,
        spawn,
        // tieneUnshareNet OMITIDO: ejerce el path tieneUnshareNetPorDefecto.
        plataforma: 'linux',
      });
      throw new Error('debía lanzar');
    } catch (e: unknown) {
      expect(esErrorTipado(e)).toBe(true);
    }
  });

  it('si logger no se inyecta, usa el logger silencioso por defecto (no lanza)', async () => {
    const spawn = spawnEspia([], (outdir, basename) =>
      procesoSimulado({
        outdir,
        basename,
        crearPdf: (od, bn) => writeFileSync(path.join(od, `${bn}.pdf`), '%PDF'),
      }),
    );
    const resultado = await convertirPptxAPdf({
      datos: PPTX_BYTES,
      deteccion: DETECCION_MOCK,
      spawn,
      tieneUnshareNet: () => false,
      plataforma: 'linux',
      // logger OMITIDO: ejerce el path del logger por defecto.
    });
    cleanupsPendientes.push(resultado);
    expect(existsSync(resultado.rutaPdf)).toBe(true);
  });
});

describe('convertirPptxAPdf — cleanup', () => {
  it('cleanup elimina el sandbox (idempotente: llamadas repetidas no fallan)', async () => {
    const spawn = spawnEspia([], (outdir, basename) =>
      procesoSimulado({
        outdir,
        basename,
        crearPdf: (od, bn) => writeFileSync(path.join(od, `${bn}.pdf`), '%PDF'),
      }),
    );
    const resultado = await convertirPptxAPdf({
      datos: PPTX_BYTES,
      deteccion: DETECCION_MOCK,
      spawn,
      tieneUnshareNet: () => false,
      plataforma: 'linux',
    });
    expect(existsSync(resultado.tmpdir)).toBe(true);
    await resultado.cleanup();
    expect(existsSync(resultado.tmpdir)).toBe(false);
    // Idempotencia.
    await resultado.cleanup();
    expect(existsSync(resultado.tmpdir)).toBe(false);
  });
});
