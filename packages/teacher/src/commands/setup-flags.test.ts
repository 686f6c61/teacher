/**
 * Tests del modo no interactivo de setup vía flags del CLI (B4).
 */
import { describe, expect, it } from 'vitest';
import { construirArgsSetupDesdeFlags } from './setup-flags.js';

describe('construirArgsSetupDesdeFlags', () => {
  it('sin --proveedor devuelve los args sin tocar (modo interactivo)', () => {
    const args = { lectorPrompts: undefined };
    const r = construirArgsSetupDesdeFlags(args, {});
    expect(r.noInteractivo).not.toBe(true);
  });

  it('con --proveedor y --modelo construye el modo no interactivo leyendo la clave de la env var', () => {
    const r = construirArgsSetupDesdeFlags(
      { proveedor: 'nan', modelo: 'qwen3.6' },
      { NAN_API_KEY: 'sk-clave-de-prueba' },
    );
    expect(r.noInteractivo).toBe(true);
    expect(r.datosNoInteractivo?.proveedores).toEqual(['nan']);
    expect(r.datosNoInteractivo?.apiKeys['nan']).toBe('sk-clave-de-prueba');
    expect(r.datosNoInteractivo?.modelos['nan']).toBe('qwen3.6');
    expect(r.datosNoInteractivo?.guardarCredenciales).toBe(true);
    expect(r.datosNoInteractivo?.activarCifrado).toBe(false);
  });

  it('falla con error tipado si la clave no está en el entorno', () => {
    expect(() =>
      construirArgsSetupDesdeFlags({ proveedor: 'nan', modelo: 'qwen3.6' }, {}),
    ).toThrowError(expect.objectContaining({ codigo: 'MISSING_API_KEY' }));
  });

  it('falla con error tipado si el proveedor no existe', () => {
    expect(() =>
      construirArgsSetupDesdeFlags({ proveedor: 'inventado', modelo: 'x' }, {}),
    ).toThrowError(expect.objectContaining({ codigo: 'SLASH_ARG_INVALIDO' }));
  });

  it('falla con error tipado si falta --modelo', () => {
    expect(() =>
      construirArgsSetupDesdeFlags({ proveedor: 'nan' }, { NAN_API_KEY: 'sk-x' }),
    ).toThrowError(expect.objectContaining({ codigo: 'SLASH_ARG_INVALIDO' }));
  });
});
