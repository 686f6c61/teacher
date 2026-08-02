/**
 * Tests del entrypoint público `exportar()` (fase 13 F13-X1).
 *
 * Cubre:
 *   - PACKAGE_NAME / PACKAGE_VERSION (preservado del paquete).
 *   - Dispatch correcto a MD vs LaTeX.
 *   - Formato no soportado → `EXPORT_FORMATO_NO_SOPORTADO`.
 *   - Tipo no soportado (vía cast forzado) → `EXPORT_TIPO_NO_SOPORTADO`.
 */

import { esErrorTipado } from '@uni-686f6c61/core';
import { describe, expect, it } from 'vitest';
import { artefactoEjercicio, artefactoRubrica } from './_fixtures-test.js';
import { exportar, PACKAGE_NAME, PACKAGE_VERSION } from './index.js';
import type { ArtefactoExportable, FormatoExport } from './types.js';

describe('@uni-686f6c61/teacher-export', () => {
  it('expone el nombre del paquete', () => {
    expect(PACKAGE_NAME).toBe('@uni-686f6c61/teacher-export');
  });
  it('expone la versión del paquete 0.6.0', () => {
    expect(PACKAGE_VERSION).toBe('0.6.0');
  });
});

describe('exportar — dispatch', () => {
  it('formato md devuelve Markdown', () => {
    const r = exportar({ artefacto: artefactoEjercicio(), formato: 'md' });
    expect(r.startsWith('# ')).toBe(true);
    expect(r).toContain('## Enunciado');
  });

  it('formato latex devuelve un documento LaTeX standalone', () => {
    const r = exportar({ artefacto: artefactoRubrica(), formato: 'latex' });
    expect(r).toContain('\\documentclass');
    expect(r).toContain('\\end{document}');
  });
});

describe('exportar — errores', () => {
  it('formato no soportado → EXPORT_FORMATO_NO_SOPORTADO', () => {
    try {
      exportar({
        artefacto: artefactoRubrica(),
        formato: 'docx' as unknown as FormatoExport,
      });
      throw new Error('debió fallar');
    } catch (e: unknown) {
      if (!esErrorTipado(e)) throw e;
      expect(e.codigo).toBe('EXPORT_FORMATO_NO_SOPORTADO');
    }
  });

  it('tipo de artefacto no soportado → EXPORT_TIPO_NO_SOPORTADO', () => {
    const malo = {
      tipo: 'tipo_inventado',
      dato: {},
    } as unknown as ArtefactoExportable;
    try {
      exportar({ artefacto: malo, formato: 'md' });
      throw new Error('debió fallar');
    } catch (e: unknown) {
      if (!esErrorTipado(e)) throw e;
      expect(e.codigo).toBe('EXPORT_TIPO_NO_SOPORTADO');
    }
  });
});
