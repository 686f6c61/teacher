/**
 * Tests del extractor de texto de entregas (fase 11 F11-C1).
 *
 * Cubre: `texto`, `markdown`, `pdf` (con stub del parser inyectable),
 * entregas vacías (< 50 chars) → `CORRECTION_ENTREGA_VACIA`, formato
 * fuera de la lista cerrada → `CORRECTION_FORMATO_NO_SOPORTADO`.
 *
 * El parser PDF real (`teacher-kb/parsearPdfDigital`) NO se invoca
 * desde estos tests: el extractor admite un parser inyectable
 * `parsearPdf?` opcional para que los tests no carguen `pdfjs-dist`.
 * En producción, si no se inyecta nada, se usa el parser real.
 */

import { CODIGOS_ERROR, esErrorTipado } from '@uni-686f6c61/core';
import { describe, expect, it } from 'vitest';
import { extraerTextoEntrega } from './extractor.js';
import type { Entrega } from './types.js';

const TEXTO_LARGO =
  'A* combina coste real (g) y heurística (h). El nodo expandido es el de menor f = g + h. '.repeat(
    3,
  );

describe('extraerTextoEntrega — formato texto', () => {
  it('devuelve el contenido normalizado para entregas en texto plano', async () => {
    const e: Entrega = {
      id: 'entrega-001',
      alumnoId: 'alu-01',
      asignaturaId: 'ia-101',
      ejercicioId: 'ej-001',
      formato: 'texto',
      contenido: TEXTO_LARGO,
    };
    const r = await extraerTextoEntrega(e);
    expect(r).toContain('A* combina coste real (g) y heurística (h).');
    expect(r.length).toBeGreaterThanOrEqual(50);
  });

  it('normaliza espacios en blanco preservando saltos de línea', async () => {
    const e: Entrega = {
      id: 'entrega-002',
      alumnoId: 'alu-01',
      asignaturaId: 'ia-101',
      ejercicioId: 'ej-001',
      formato: 'texto',
      contenido: `${TEXTO_LARGO}\r\nsegunda línea con contenido extenso para superar el umbral`,
    };
    const r = await extraerTextoEntrega(e);
    // CRLF → LF.
    expect(r.includes('\r\n')).toBe(false);
    expect(r.includes('segunda línea')).toBe(true);
  });
});

describe('extraerTextoEntrega — formato markdown', () => {
  it('devuelve el contenido markdown tal cual (sin reescribir)', async () => {
    const md = `# Solución\n\n${TEXTO_LARGO}\n\n- punto uno\n- punto dos`;
    const e: Entrega = {
      id: 'entrega-003',
      alumnoId: 'alu-01',
      asignaturaId: 'ia-101',
      ejercicioId: 'ej-001',
      formato: 'markdown',
      contenido: md,
    };
    const r = await extraerTextoEntrega(e);
    expect(r).toContain('# Solución');
    expect(r).toContain('- punto uno');
  });
});

describe('extraerTextoEntrega — formato pdf', () => {
  it('usa el parser inyectable y devuelve el texto unificado', async () => {
    const bytes = new Uint8Array([0x25, 0x50, 0x44, 0x46]); // %PDF mínimo (falso pero coherente)
    const e: Entrega = {
      id: 'entrega-004',
      alumnoId: 'alu-01',
      asignaturaId: 'ia-101',
      ejercicioId: 'ej-001',
      formato: 'pdf',
      contenido: bytes,
    };
    const r = await extraerTextoEntrega(e, {
      parsearPdf: async (_buf) => ({
        paginas: [
          { numero: 1, texto: TEXTO_LARGO },
          { numero: 2, texto: 'segunda página con contenido suficiente para sumar caracteres' },
        ],
        texto: `${TEXTO_LARGO}\n\nsegunda página con contenido suficiente para sumar caracteres`,
        totalPaginas: 2,
      }),
    });
    expect(r).toContain('A* combina coste real');
    expect(r).toContain('segunda página');
  });

  it('propaga el ErrorTipado del parser PDF (INGEST_PDF_INVALIDO) sin envolverlo', async () => {
    const bytes = new Uint8Array([0x00]);
    const e: Entrega = {
      id: 'entrega-005',
      alumnoId: 'alu-01',
      asignaturaId: 'ia-101',
      ejercicioId: 'ej-001',
      formato: 'pdf',
      contenido: bytes,
    };
    try {
      await extraerTextoEntrega(e, {
        parsearPdf: async () => {
          const { ErrorTipado } = await import('@uni-686f6c61/core');
          throw new ErrorTipado({
            codigo: 'INGEST_PDF_INVALIDO',
            mensaje: 'PDF inválido (test)',
          });
        },
      });
      throw new Error('debió fallar');
    } catch (err: unknown) {
      if (!esErrorTipado(err)) throw err;
      expect(err.codigo).toBe(CODIGOS_ERROR.INGEST_PDF_INVALIDO);
    }
  });

  it('rechaza un PDF con contenido string (tipo incompatible) con CORRECTION_FORMATO_NO_SOPORTADO', async () => {
    const e: Entrega = {
      id: 'entrega-006',
      alumnoId: 'alu-01',
      asignaturaId: 'ia-101',
      ejercicioId: 'ej-001',
      formato: 'pdf',
      contenido: 'esto no es un buffer',
    };
    try {
      await extraerTextoEntrega(e);
      throw new Error('debió fallar');
    } catch (err: unknown) {
      if (!esErrorTipado(err)) throw err;
      expect(err.codigo).toBe(CODIGOS_ERROR.CORRECTION_FORMATO_NO_SOPORTADO);
    }
  });
});

describe('extraerTextoEntrega — entregas vacías', () => {
  it('texto con < 50 chars → CORRECTION_ENTREGA_VACIA', async () => {
    const e: Entrega = {
      id: 'entrega-007',
      alumnoId: 'alu-01',
      asignaturaId: 'ia-101',
      ejercicioId: 'ej-001',
      formato: 'texto',
      contenido: 'demasiado corto',
    };
    try {
      await extraerTextoEntrega(e);
      throw new Error('debió fallar');
    } catch (err: unknown) {
      if (!esErrorTipado(err)) throw err;
      expect(err.codigo).toBe(CODIGOS_ERROR.CORRECTION_ENTREGA_VACIA);
      expect(err.metadatos?.entregaId).toBe('entrega-007');
      expect(err.metadatos?.formato).toBe('texto');
    }
  });

  it('markdown con solo título (< 50 chars) → CORRECTION_ENTREGA_VACIA', async () => {
    const e: Entrega = {
      id: 'entrega-008',
      alumnoId: 'alu-01',
      asignaturaId: 'ia-101',
      ejercicioId: 'ej-001',
      formato: 'markdown',
      contenido: '# Solución',
    };
    try {
      await extraerTextoEntrega(e);
      throw new Error('debió fallar');
    } catch (err: unknown) {
      if (!esErrorTipado(err)) throw err;
      expect(err.codigo).toBe(CODIGOS_ERROR.CORRECTION_ENTREGA_VACIA);
    }
  });

  it('pdf con todas las páginas vacías → CORRECTION_ENTREGA_VACIA', async () => {
    const bytes = new Uint8Array([0x25, 0x50, 0x44, 0x46]);
    const e: Entrega = {
      id: 'entrega-009',
      alumnoId: 'alu-01',
      asignaturaId: 'ia-101',
      ejercicioId: 'ej-001',
      formato: 'pdf',
      contenido: bytes,
    };
    try {
      await extraerTextoEntrega(e, {
        parsearPdf: async () => ({
          paginas: [{ numero: 1, texto: '' }],
          texto: '',
          totalPaginas: 1,
        }),
      });
      throw new Error('debió fallar');
    } catch (err: unknown) {
      if (!esErrorTipado(err)) throw err;
      expect(err.codigo).toBe(CODIGOS_ERROR.CORRECTION_ENTREGA_VACIA);
    }
  });
});

describe('extraerTextoEntrega — formato no soportado', () => {
  it('formato fuera de la lista cerrada → CORRECTION_FORMATO_NO_SOPORTADO', async () => {
    const e = {
      id: 'entrega-010',
      alumnoId: 'alu-01',
      asignaturaId: 'ia-101',
      ejercicioId: 'ej-001',
      formato: 'docx',
      contenido: 'irrelevante',
    } as unknown as Entrega;
    try {
      await extraerTextoEntrega(e);
      throw new Error('debió fallar');
    } catch (err: unknown) {
      if (!esErrorTipado(err)) throw err;
      expect(err.codigo).toBe(CODIGOS_ERROR.CORRECTION_FORMATO_NO_SOPORTADO);
      expect(err.metadatos?.formatoRecibido).toBe('docx');
    }
  });

  it('texto con contenido binario (Uint8Array) → CORRECTION_FORMATO_NO_SOPORTADO', async () => {
    const e: Entrega = {
      id: 'entrega-011',
      alumnoId: 'alu-01',
      asignaturaId: 'ia-101',
      ejercicioId: 'ej-001',
      formato: 'texto',
      contenido: new Uint8Array([1, 2, 3]),
    };
    try {
      await extraerTextoEntrega(e);
      throw new Error('debió fallar');
    } catch (err: unknown) {
      if (!esErrorTipado(err)) throw err;
      expect(err.codigo).toBe(CODIGOS_ERROR.CORRECTION_FORMATO_NO_SOPORTADO);
    }
  });
});
