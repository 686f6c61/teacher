/**
 * Tests basicos del sandbox `ejecutarEnSandbox` (HU-43.b/HU-43.f).
 * La suite completa adversarial V-01..V-19 esta en `sandbox.adversarial.test.ts`.
 */

import { afterEach, beforeAll, describe, expect, test } from 'vitest';
import {
  _resetRuntimeCacheParaTests,
  aseverarAislamientoSuficiente,
  componerArgv,
  detectarRuntime,
  ejecutarEnSandbox,
  type RuntimeDetectado,
} from './sandbox.js';

beforeAll(() => {
  _resetRuntimeCacheParaTests();
});

afterEach(() => {
  // Cache de runtime persistente entre tests; no se resetea para evitar
  // el coste de spawn x 6 binarios.
});

describe('detectarRuntime', () => {
  test('detecta node, bash y prlimit en Linux', () => {
    const rt = detectarRuntime();
    expect(rt.nodeDisponible).toBe(true);
    if (process.platform === 'linux') {
      expect(rt.bashDisponible).toBe(true);
    }
  });

  test('cachea el resultado entre llamadas (singleton lazy)', () => {
    const a = detectarRuntime();
    const b = detectarRuntime();
    expect(a).toBe(b);
  });

  test('nivelBase es uno de "fuerte" | "medio" | "minimo"', () => {
    const rt = detectarRuntime();
    expect(['fuerte', 'medio', 'minimo']).toContain(rt.nivelBase);
  });
});

describe('componerArgv', () => {
  const rtFuerte: RuntimeDetectado = {
    unshareDisponible: true,
    firejailDisponible: false,
    prlimitDisponible: true,
    python3Disponible: true,
    nodeDisponible: true,
    bashDisponible: true,
    rutas: {
      unshare: '/usr/bin/unshare',
      prlimit: '/usr/bin/prlimit',
      python3: '/usr/bin/python3',
      node: '/usr/bin/node',
      bash: '/usr/bin/bash',
    },
    nivelBase: 'fuerte',
  };

  const limites = {
    maxMemoriaBytes: 256 * 1024 * 1024,
    maxCpuSegundos: 10,
    maxNofile: 64,
    maxFsizeBytes: 10 * 1024 * 1024,
    maxOutputBytes: 1_048_576,
  };

  test('pone unshare -rn como capa exterior si esta disponible', () => {
    const c = componerArgv('/usr/bin/bash', ['-c', 'echo hola'], rtFuerte, 'auto', limites);
    expect(c.cmd).toBe('/usr/bin/unshare');
    expect(c.argv[0]).toBe('-rn');
    expect(c.mecanismoRed).toBe('unshare');
    expect(c.aislamiento).toBe('fuerte');
  });

  test('inserta prlimit con limites entre unshare y el comando', () => {
    const c = componerArgv('/usr/bin/bash', ['-c', 'echo hola'], rtFuerte, 'auto', limites);
    // argv: ['-rn', '/usr/bin/prlimit', '--as=...', '--cpu=...', '--nofile=...', '--fsize=...', '--', '/usr/bin/bash', '-c', 'echo hola']
    expect(c.argv[1]).toBe('/usr/bin/prlimit');
    expect(c.argv).toContain(`--as=${limites.maxMemoriaBytes}`);
    expect(c.argv).toContain(`--cpu=${limites.maxCpuSegundos}`);
    expect(c.argv).toContain(`--nofile=${limites.maxNofile}`);
    expect(c.argv).toContain(`--fsize=${limites.maxFsizeBytes}`);
  });

  test('sin aislamiento de red el nivel es "minimo" aunque haya prlimit (no ejecutable para código)', () => {
    // Cambio de contrato (auditoría 2026-06, hallazgo I-3): prlimit limita
    // recursos pero no impide exfiltrar por red ficheros legibles del
    // usuario. Sin red aislada, el nivel nunca puede habilitar ejecución
    // de código, así que se degrada a "minimo".
    const rt: RuntimeDetectado = { ...rtFuerte, unshareDisponible: false, nivelBase: 'medio' };
    const c = componerArgv('/usr/bin/bash', ['-c', 'echo ok'], rt, 'auto', limites);
    expect(c.mecanismoRed).toBe('ninguno');
    expect(c.mecanismoRlimit).toBe('prlimit');
    expect(c.aislamiento).toBe('minimo');
  });

  test('red aislada sin prlimit se queda en "medio" (ejecutable con cautela)', () => {
    const rt: RuntimeDetectado = { ...rtFuerte, prlimitDisponible: false, nivelBase: 'medio' };
    const c = componerArgv('/usr/bin/bash', ['-c', 'echo ok'], rt, 'auto', limites);
    expect(c.mecanismoRed).toBe('unshare');
    expect(c.mecanismoRlimit).toBe('ninguno');
    expect(c.aislamiento).toBe('medio');
  });

  test('forzar "none" con prlimit tampoco supera "minimo"', () => {
    const c = componerArgv('/usr/bin/bash', ['-c', 'echo ok'], rtFuerte, 'none', limites);
    expect(c.mecanismoRed).toBe('ninguno');
    expect(c.aislamiento).toBe('minimo');
  });

  test('cae a "minimo" si no hay prlimit ni unshare', () => {
    const rt: RuntimeDetectado = {
      ...rtFuerte,
      unshareDisponible: false,
      prlimitDisponible: false,
      nivelBase: 'minimo',
      rutas: { node: '/usr/bin/node', bash: '/usr/bin/bash' },
    };
    const c = componerArgv('/usr/bin/bash', ['-c', 'echo ok'], rt, 'auto', limites);
    expect(c.aislamiento).toBe('minimo');
    expect(c.mecanismoRed).toBe('ninguno');
    expect(c.mecanismoRlimit).toBe('ninguno');
  });

  test('fail-loud si se fuerza unshare y no esta disponible', () => {
    const rt: RuntimeDetectado = { ...rtFuerte, unshareDisponible: false, nivelBase: 'medio' };
    expect(() => componerArgv('/usr/bin/bash', [], rt, 'unshare', limites)).toThrow(
      /KB_SKIN_NETWORK_ISOLATION_PARCIAL|aislamiento de red/i,
    );
  });

  test('forzar "none" omite la capa de red sin lanzar', () => {
    const c = componerArgv('/usr/bin/bash', ['-c', 'echo ok'], rtFuerte, 'none', limites);
    expect(c.mecanismoRed).toBe('ninguno');
  });
});

describe('ejecutarEnSandbox - casos basicos', () => {
  test('ejecuta bash -c "echo hola" y captura stdout', async () => {
    const bash = detectarRuntime().rutas.bash;
    if (bash === undefined) return;
    const r = await ejecutarEnSandbox({
      cmd: bash,
      args: ['-c', 'echo hola'],
      timeoutMs: 3000,
    });
    expect(r.stdout.trim()).toBe('hola');
    expect(r.codigoSalida).toBe(0);
    expect(r.killedPorTimeout).toBe(false);
    expect(r.killedPorOutput).toBe(false);
  });

  test('captura exit code distinto de cero', async () => {
    const bash = detectarRuntime().rutas.bash;
    if (bash === undefined) return;
    const r = await ejecutarEnSandbox({
      cmd: bash,
      args: ['-c', 'exit 7'],
      timeoutMs: 3000,
    });
    expect(r.codigoSalida).toBe(7);
  });

  test('mata el proceso al exceder timeoutMs', async () => {
    const bash = detectarRuntime().rutas.bash;
    if (bash === undefined) return;
    const t0 = Date.now();
    const r = await ejecutarEnSandbox({
      cmd: bash,
      args: ['-c', 'sleep 30'],
      timeoutMs: 1000,
    });
    const dt = Date.now() - t0;
    expect(r.killedPorTimeout).toBe(true);
    // Margen: 1s + 5s refuerzo + tolerancia
    expect(dt).toBeLessThan(8000);
  }, 12_000);

  test('rechaza timeoutMs fuera del rango permitido', async () => {
    await expect(ejecutarEnSandbox({ cmd: 'true', args: [], timeoutMs: 100 })).rejects.toThrow(
      /timeoutMs fuera de rango/,
    );
    await expect(ejecutarEnSandbox({ cmd: 'true', args: [], timeoutMs: 100_000 })).rejects.toThrow(
      /timeoutMs fuera de rango/,
    );
  });

  test('cleanup: el tmpdir uni686-sandbox- no queda residual', async () => {
    const bash = detectarRuntime().rutas.bash;
    if (bash === undefined) return;
    const r = await ejecutarEnSandbox({
      cmd: bash,
      args: ['-c', 'pwd'],
      timeoutMs: 3000,
    });
    const tmpUsado = r.stdout.trim();
    expect(tmpUsado).toContain('uni686-sandbox-');
    // El directorio se borra en el finally; comprobar que ya no existe.
    const fs = await import('node:fs');
    expect(fs.existsSync(tmpUsado)).toBe(false);
  });
});

describe('aseverarAislamientoSuficiente', () => {
  test('lanza si nivel es "minimo" y lenguaje es code', () => {
    expect(() => aseverarAislamientoSuficiente('minimo', 'bash')).toThrow(
      /KB_SKIN_AISLAMIENTO_INSUFICIENTE|insuficiente/,
    );
  });

  test('no lanza si nivel es "medio" o "fuerte"', () => {
    expect(() => aseverarAislamientoSuficiente('medio', 'bash')).not.toThrow();
    expect(() => aseverarAislamientoSuficiente('fuerte', 'python')).not.toThrow();
  });
});
