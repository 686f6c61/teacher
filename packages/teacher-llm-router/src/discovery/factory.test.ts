/**
 * Tests del factory de descubridores de modelos del wizard
 * `/teacher:setup`. El factory devuelve un `DescubridorModelos`
 * instanciado para cada proveedor soportado. Cualquier
 * proveedor fuera de la lista cerrada lanza `ErrorTipado` con código
 * `LLM_PROVEEDOR_DESCONOCIDO`.
 *
 */

import { CODIGOS_ERROR, esErrorTipado } from '@uni-686f6c61/core';
import { describe, expect, it } from 'vitest';
import type { ProveedorDescubribleLlm } from './base.js';
import { crearDescubridor } from './factory.js';

const PROVEEDORES: ReadonlyArray<ProveedorDescubribleLlm> = [
  'ollama-cloud',
  'anthropic',
  'openai',
  'google',
  'nan',
  'openrouter',
];

describe('crearDescubridor: factory por proveedor', () => {
  for (const proveedor of PROVEEDORES) {
    it(`devuelve un descubridor para "${proveedor}" con método listar`, () => {
      const desc = crearDescubridor(proveedor);
      expect(typeof desc.listar).toBe('function');
      expect(desc.proveedor).toBe(proveedor);
    });
  }

  it('rechaza un proveedor fuera de la lista cerrada con LLM_PROVEEDOR_DESCONOCIDO', () => {
    try {
      crearDescubridor('inexistente' as unknown as ProveedorDescubribleLlm);
      throw new Error('crearDescubridor no lanzó');
    } catch (e: unknown) {
      if (!esErrorTipado(e)) {
        throw e;
      }
      expect(e.codigo).toBe(CODIGOS_ERROR.LLM_PROVEEDOR_DESCONOCIDO);
    }
  });

  it('rechaza ollama-local (driver local sin descubrimiento dinámico)', () => {
    try {
      crearDescubridor('ollama-local' as unknown as ProveedorDescubribleLlm);
      throw new Error('crearDescubridor no lanzó');
    } catch (e: unknown) {
      if (!esErrorTipado(e)) {
        throw e;
      }
      expect(e.codigo).toBe(CODIGOS_ERROR.LLM_PROVEEDOR_DESCONOCIDO);
    }
  });
});
