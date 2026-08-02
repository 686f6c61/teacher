import { CODIGOS_ERROR, ErrorTipado } from '@uni-686f6c61/core';
import { describe, expect, it, vi } from 'vitest';
import { conFallbackMaterial, ERROR_REQUIERE_LLM } from './fallback-material.js';

describe('conFallbackMaterial', () => {
  it('devuelve el material del LLM sin marcas cuando la generación funciona', async () => {
    const md = await conFallbackMaterial(
      async () => '# Guión docente: Tema 1\n\nContenido del modelo.',
      () => '# Guión determinista',
      { etiqueta: 'material' },
    );

    expect(md).toBe('# Guión docente: Tema 1\n\nContenido del modelo.');
    expect(md).not.toContain('modo determinista');
  });

  it('degrada con una cabecera visible que incluye el motivo cuando el LLM falla', async () => {
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const md = await conFallbackMaterial(
        async () => {
          throw new Error('timeout del proveedor tras 120 s');
        },
        (motivo) => `# Guión docente: Tema 1\n\nPlantilla (${motivo}).`,
        { etiqueta: 'material' },
      );

      expect(md).toContain('# Guión docente: Tema 1');
      expect(md).toContain('generado en modo determinista, sin modelo LLM');
      expect(md).toContain('timeout del proveedor tras 120 s');
      const avisos = errSpy.mock.calls.map((c) => c.join(' ')).join('\n');
      expect(avisos).toContain('timeout del proveedor tras 120 s');
      expect(avisos).toContain('--require-llm');
    } finally {
      errSpy.mockRestore();
    }
  });

  it('con requireLlm lanza un ErrorTipado LLM_REQUIERE_NO_DEGRADAR', async () => {
    await expect(
      conFallbackMaterial(
        async () => {
          throw new Error('timeout del proveedor');
        },
        () => '# Plantilla',
        { etiqueta: 'material', requireLlm: true },
      ),
    ).rejects.toSatisfy((e: unknown) => {
      expect(e).toBeInstanceOf(ErrorTipado);
      if (!(e instanceof ErrorTipado)) return false;
      expect(e.codigo).toBe(CODIGOS_ERROR.LLM_REQUIERE_NO_DEGRADAR);
      expect(e.message).toContain(ERROR_REQUIERE_LLM);
      expect(e.message).toContain('timeout del proveedor');
      return true;
    });
  });

  it('inserta la cabecera tras el título H1 para no romper el formato del artefacto', async () => {
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const md = await conFallbackMaterial(
        async () => {
          throw new Error('fallo');
        },
        () => '# Título\n\nCuerpo.',
        { etiqueta: 'material' },
      );

      const lineas = md.split('\n');
      expect(lineas[0]).toBe('# Título');
      expect(md.indexOf('modo determinista')).toBeLessThan(md.indexOf('Cuerpo.'));
    } finally {
      errSpy.mockRestore();
    }
  });
});
