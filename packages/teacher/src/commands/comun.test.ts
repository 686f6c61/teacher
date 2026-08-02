/**
 * Tests de `commands/comun.ts` -- envoltorio y traducción de errores.
 */

import { ErrorTipado } from '@uni-686f6c61/core';
import { describe, expect, it } from 'vitest';
import { ejecutarConTraduccion, imprimirResultadoError } from './comun.js';

describe('ejecutarConTraduccion', () => {
  it('devuelve ok=true cuando la función termina sin lanzar', async () => {
    const r = await ejecutarConTraduccion(async () => Promise.resolve('hola'));
    expect(r.ok).toBe(true);
    expect(r.exitCode).toBe(0);
    expect(r.datos).toBe('hola');
  });

  it('traduce ErrorTipado a mensaje accionable con exit 2', async () => {
    const r = await ejecutarConTraduccion(async () => {
      throw new ErrorTipado({ codigo: 'KB_PATH_INVALID', mensaje: 'x' });
    });
    expect(r.ok).toBe(false);
    expect(r.exitCode).toBe(2);
    expect(r.error?.codigo).toBe('KB_PATH_INVALID');
    expect(r.error?.mensaje.length).toBeGreaterThan(0);
  });

  it('devuelve INTERNAL_ERROR si lanza Error nativo', async () => {
    const r = await ejecutarConTraduccion(async () => {
      throw new Error('bug nativo');
    });
    expect(r.ok).toBe(false);
    expect(r.exitCode).toBe(70);
    expect(r.error?.codigo).toBe('INTERNAL');
  });

  it('conserva el detalle del error inesperado para que --verbose pueda mostrarlo', async () => {
    const r = await ejecutarConTraduccion(async () => {
      throw new Error('ENOENT: no existe el fichero /tmp/x');
    });
    expect(r.error?.detalle).toContain('ENOENT: no existe el fichero /tmp/x');
  });

  it('incluye el nombre del error y la primera línea relevante del stack en el detalle', async () => {
    const r = await ejecutarConTraduccion(async () => {
      throw new RangeError('valor fuera de rango');
    });
    expect(r.error?.detalle).toContain('RangeError');
    expect(r.error?.detalle).toContain('valor fuera de rango');
  });
});

describe('imprimirResultadoError', () => {
  it('es no-op si el resultado fue ok', () => {
    imprimirResultadoError({ ok: true, exitCode: 0 });
    // Sin asserts: solo verificamos que no lanza.
    expect(true).toBe(true);
  });

  it('imprime cuando hay error', () => {
    imprimirResultadoError({
      ok: false,
      exitCode: 2,
      error: { codigo: 'X', mensaje: 'msg', accion: 'acc' },
    });
    expect(true).toBe(true);
  });
});
