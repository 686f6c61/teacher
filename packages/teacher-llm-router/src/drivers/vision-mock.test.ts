/**
 * Tests del driver vision mock determinista (fase 10 bloque A6).
 * El pipeline multimodal lo usa por defecto en piloto/tests.
 */

import { CODIGOS_ERROR, esErrorTipado } from '@uni-686f6c61/core';
import { describe, expect, it } from 'vitest';
import { crearDriverVisionMock, descripcionPrecanonadaPorHash } from './vision-mock.js';

const PNG_DUMMY = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

describe('crearDriverVisionMock', () => {
  it('devuelve descripción determinista (mismo input → mismo output)', async () => {
    const drv = crearDriverVisionMock();
    const a = await drv.chatConImagen({
      modelo: 'claude-opus-4-5',
      texto: 'contexto',
      imagen: { blob: PNG_DUMMY, mime: 'image/png' },
    });
    const b = await drv.chatConImagen({
      modelo: 'claude-opus-4-5',
      texto: 'contexto',
      imagen: { blob: PNG_DUMMY, mime: 'image/png' },
    });
    expect(a.texto).toBe(b.texto);
  });

  it('permite precanonar descripciones por prefijo del hash hex', async () => {
    // sha256([1,2,3]) = 039058c6f2... → prefijo válido '039058'.
    const drv = crearDriverVisionMock({
      precanonadas: new Map([['039058', 'Diagrama de A* con 4 nodos.']]),
    });
    const blob = Uint8Array.from([1, 2, 3]);
    const r = await drv.chatConImagen({
      modelo: 'claude-opus-4-5',
      texto: 'A*',
      imagen: { blob, mime: 'image/png' },
    });
    expect(r.texto).toBe('Diagrama de A* con 4 nodos.');
  });

  it('rechaza modelo no multimodal con LLM_PROVEEDOR_FALLO si se pasa modeloNoVision', async () => {
    const drv = crearDriverVisionMock({ modelosSinVision: new Set(['gpt-3.5-turbo']) });
    try {
      await drv.chatConImagen({
        modelo: 'gpt-3.5-turbo',
        texto: 'x',
        imagen: { blob: PNG_DUMMY, mime: 'image/png' },
      });
      throw new Error('no lanzó');
    } catch (e: unknown) {
      if (!esErrorTipado(e)) throw e;
      expect(e.codigo).toBe(CODIGOS_ERROR.LLM_PROVEEDOR_FALLO);
    }
  });

  it('puede simular fallo por bandera `forzarError`', async () => {
    const drv = crearDriverVisionMock({ forzarError: 'timeout' });
    try {
      await drv.chatConImagen({
        modelo: 'claude-opus-4-5',
        texto: 'x',
        imagen: { blob: PNG_DUMMY, mime: 'image/png' },
      });
      throw new Error('no lanzó');
    } catch (e: unknown) {
      if (!esErrorTipado(e)) throw e;
      expect(e.codigo).toBe(CODIGOS_ERROR.LLM_PROVEEDOR_FALLO);
      expect(e.metadatos?.['simulado']).toBe('timeout');
    }
  });

  it('respeta señalAbort si ya está aborted al entrar', async () => {
    const drv = crearDriverVisionMock();
    const ac = new AbortController();
    ac.abort();
    try {
      await drv.chatConImagen({
        modelo: 'claude-opus-4-5',
        texto: 'x',
        imagen: { blob: PNG_DUMMY, mime: 'image/png' },
        señalAbort: ac.signal,
      });
      throw new Error('no lanzó');
    } catch (e: unknown) {
      if (!esErrorTipado(e)) throw e;
      expect(e.codigo).toBe(CODIGOS_ERROR.LLM_PROVEEDOR_FALLO);
    }
  });

  it('devuelve metadatos coherentes (modeloUsado, proveedor, tokens)', async () => {
    const drv = crearDriverVisionMock({ proveedor: 'google' });
    const r = await drv.chatConImagen({
      modelo: 'gemini-3-flash-preview',
      texto: 'foo',
      imagen: { blob: PNG_DUMMY, mime: 'image/png' },
    });
    expect(r.modeloUsado).toBe('gemini-3-flash-preview');
    expect(r.proveedor).toBe('google');
    expect(r.tokensEntrada).toBeGreaterThan(0);
    expect(r.tokensSalida).toBeGreaterThan(0);
  });

  it('proveedor por defecto = anthropic', async () => {
    const drv = crearDriverVisionMock();
    const r = await drv.chatConImagen({
      modelo: 'claude-opus-4-5',
      texto: 'x',
      imagen: { blob: PNG_DUMMY, mime: 'image/png' },
    });
    expect(r.proveedor).toBe('anthropic');
  });
});

describe('descripcionPrecanonadaPorHash', () => {
  it('genera prefijo estable a partir del primer carácter del hash', () => {
    const t1 = descripcionPrecanonadaPorHash('aaaaaaaaaa');
    const t2 = descripcionPrecanonadaPorHash('aaaaaaaaaa');
    expect(t1).toBe(t2);
  });

  it('inputs distintos → outputs distintos', () => {
    expect(descripcionPrecanonadaPorHash('aaaa')).not.toBe(descripcionPrecanonadaPorHash('bbbb'));
  });
});
