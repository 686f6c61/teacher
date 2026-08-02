/**
 * Tests del factory `crearDriverVision(proveedor)`.
 */

import { CODIGOS_ERROR, esErrorTipado, type ProveedorLLM } from '@uni-686f6c61/core';
import { describe, expect, it } from 'vitest';
import { crearDriverVision } from './vision-factory.js';

describe('crearDriverVision', () => {
  const proveedoresVision: ReadonlyArray<ProveedorLLM> = [
    'anthropic',
    'openai',
    'google',
    'nan',
    'ollama-cloud',
    'openrouter',
  ];

  for (const p of proveedoresVision) {
    it(`devuelve un DriverLLMVision para "${p}"`, () => {
      const drv = crearDriverVision(p);
      expect(drv.proveedor).toBe(p);
      expect(typeof drv.chatConImagen).toBe('function');
    });
  }

  it('rechaza ollama-local (Ollama local no se cablea como vision)', () => {
    try {
      crearDriverVision('ollama-local');
      throw new Error('no lanzó');
    } catch (e: unknown) {
      if (!esErrorTipado(e)) throw e;
      expect(e.codigo).toBe(CODIGOS_ERROR.LLM_PROVEEDOR_DESCONOCIDO);
    }
  });

  it('rechaza un proveedor inventado (assertNever exhaustivo)', () => {
    try {
      crearDriverVision('inventado' as ProveedorLLM);
      throw new Error('no lanzó');
    } catch (e: unknown) {
      if (!esErrorTipado(e)) throw e;
      expect(e.codigo).toBe(CODIGOS_ERROR.LLM_PROVEEDOR_DESCONOCIDO);
    }
  });

  it('pasa opciones al adaptador concreto (apiKey directa)', () => {
    const drv = crearDriverVision('anthropic', { apiKey: 'sk-ant-LARGA' });
    expect(drv.proveedor).toBe('anthropic');
  });
});
