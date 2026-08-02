/**
 * Tests del helper SIGINT (fase 10 B4, cierre TD-UX-CANCELACION-01).
 *
 * El helper se prueba con inyección de dependencias (clock, exit,
 * borrarFicherosTemp). No envía SIGINT real al proceso de vitest.
 */

import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { LectorPrompts } from './cli-prompts.js';
import { crearAccionCancelacionSIGINT } from './setup-sigint.js';

describe('crearAccionCancelacionSIGINT (TD-UX-CANCELACION-01)', () => {
  let dirPerfil: string;
  beforeEach(() => {
    dirPerfil = mkdtempSync(join(tmpdir(), 'setup-sigint-'));
  });
  afterEach(() => {
    rmSync(dirPerfil, { recursive: true, force: true });
  });

  function lectorMock(): LectorPrompts & { readonly cerrado: boolean } {
    let cerrado = false;
    return {
      async question() {
        return '';
      },
      close() {
        cerrado = true;
      },
      get cerrado() {
        return cerrado;
      },
    };
  }

  it('borra ficheros `.tmp.<pid>.<ts>` huérfanos en dirPerfil', () => {
    // Crear ficheros temporales con el patrón esperado.
    writeFileSync(join(dirPerfil, '.tmp.12345.1700000000.yml'), 'previo');
    writeFileSync(join(dirPerfil, '.tmp.99.1.txt'), 'previo');
    // Y uno que NO debe tocarse (no es .tmp.<pid>.<ts>).
    writeFileSync(join(dirPerfil, 'profile.yml'), 'real');

    const lector = lectorMock();
    const emisiones: string[] = [];
    let exitCode: number | undefined;

    const accion = crearAccionCancelacionSIGINT({
      lector,
      dirPerfil,
      escribir: (s) => emisiones.push(s),
      exit: (c) => {
        exitCode = c;
      },
    });
    accion();

    expect(lector.cerrado).toBe(true);
    expect(existsSync(join(dirPerfil, '.tmp.12345.1700000000.yml'))).toBe(false);
    expect(existsSync(join(dirPerfil, '.tmp.99.1.txt'))).toBe(false);
    expect(existsSync(join(dirPerfil, 'profile.yml'))).toBe(true);
    expect(exitCode).toBe(130);
    expect(emisiones.some((e) => e.includes('Configuración cancelada'))).toBe(true);
  });

  it('si no hay ficheros temp, no falla', () => {
    const lector = lectorMock();
    let exitCode: number | undefined;
    const accion = crearAccionCancelacionSIGINT({
      lector,
      dirPerfil,
      escribir: () => {},
      exit: (c) => {
        exitCode = c;
      },
    });
    expect(() => accion()).not.toThrow();
    expect(exitCode).toBe(130);
  });

  it('si dirPerfil no existe, no falla (best effort)', () => {
    const lector = lectorMock();
    let exitCode: number | undefined;
    const accion = crearAccionCancelacionSIGINT({
      lector,
      dirPerfil: '/no/existe/jamas',
      escribir: () => {},
      exit: (c) => {
        exitCode = c;
      },
    });
    expect(() => accion()).not.toThrow();
    expect(exitCode).toBe(130);
  });

  it('si el cierre del lector lanza, sigue saliendo con 130', () => {
    const lectorRoto: LectorPrompts = {
      async question() {
        return '';
      },
      close() {
        throw new Error('readline cerrado en estado raro');
      },
    };
    let exitCode: number | undefined;
    const accion = crearAccionCancelacionSIGINT({
      lector: lectorRoto,
      dirPerfil,
      escribir: () => {},
      exit: (c) => {
        exitCode = c;
      },
    });
    expect(() => accion()).not.toThrow();
    expect(exitCode).toBe(130);
  });

  it('NO toca ficheros con nombre `.tmp` corto o sin patrón pid.ts', () => {
    writeFileSync(join(dirPerfil, '.tmp'), 'A');
    writeFileSync(join(dirPerfil, '.tmpfoo'), 'B');
    writeFileSync(join(dirPerfil, 'noempieza.tmp.123.456'), 'C');

    const lector = lectorMock();
    const accion = crearAccionCancelacionSIGINT({
      lector,
      dirPerfil,
      escribir: () => {},
      exit: () => {},
    });
    accion();

    expect(existsSync(join(dirPerfil, '.tmp'))).toBe(true);
    expect(existsSync(join(dirPerfil, '.tmpfoo'))).toBe(true);
    expect(existsSync(join(dirPerfil, 'noempieza.tmp.123.456'))).toBe(true);
  });
});
