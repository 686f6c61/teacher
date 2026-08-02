/**
 * Tests del fixture `pdf-tema-astar` (fase 10 bloque A9).
 *
 * Verifica que el PDF generado:
 *   - Es un PDF válido (cabecera %PDF-1.4, parseable por pdfjs).
 *   - Contiene texto extraíble (5 páginas con teoría del Tema 1).
 *   - Contiene 1 imagen embebida extraíble por `extraerImagenesPdf`.
 *   - El raster del diagrama tiene píxeles no-blancos (es decir, hay
 *     contenido visible y no es un canvas vacío).
 */

import { describe, expect, it } from 'vitest';
import { extraerImagenesPdf } from '../extraction/imagenes.js';
import { parsearPdfDigital } from '../ingest/parsers/pdf-digital.js';
import { construirPdfTemaAstar, rasterDiagramaAstar } from './pdf-tema-astar.js';

describe('pdf-tema-astar — fixture del piloto', () => {
  it('produce un PDF parseable por pdfjs con 5 páginas', async () => {
    const pdf = construirPdfTemaAstar();
    expect(pdf.byteLength).toBeGreaterThan(2000);
    const cabecera = new TextDecoder('utf-8').decode(pdf.slice(0, 8));
    expect(cabecera.startsWith('%PDF-1.4')).toBe(true);
    const r = await parsearPdfDigital(pdf);
    expect(r.totalPaginas).toBe(5);
    expect(r.texto).toContain('Tema 1');
    expect(r.texto).toContain('A*');
    expect(r.texto).toContain('Diagrama');
  });

  it('contiene exactamente 1 imagen embebida extraíble', async () => {
    const pdf = construirPdfTemaAstar();
    const imagenes = await extraerImagenesPdf(pdf);
    expect(imagenes).toHaveLength(1);
    expect(imagenes[0]?.mime).toBe('image/png');
    expect(imagenes[0]?.pageIndex).toBe(2);
    // Bbox: 200×120 pts.
    expect(imagenes[0]?.bbox.w).toBe(200);
    expect(imagenes[0]?.bbox.h).toBe(120);
    expect(imagenes[0]?.blob.byteLength).toBeGreaterThan(0);
    expect(imagenes[0]?.hash).toMatch(/^[0-9a-f]{64}$/);
  });

  it('el raster del diagrama tiene píxeles no-blancos (hay contenido visible)', () => {
    const { width, height, rgb } = rasterDiagramaAstar();
    expect(width).toBe(200);
    expect(height).toBe(120);
    expect(rgb.length).toBe(width * height * 3);
    // Contar píxeles no-blancos: cualquier componente RGB < 255.
    let noBlancos = 0;
    for (let i = 0; i < rgb.length; i += 3) {
      const r = rgb[i] ?? 0;
      const g = rgb[i + 1] ?? 0;
      const b = rgb[i + 2] ?? 0;
      if (r < 255 || g < 255 || b < 255) {
        noBlancos++;
      }
    }
    // Esperamos centenares de píxeles dibujados (4 nodos × área ≥ 400 px
    // cada uno + aristas ≥ 200 px). Umbral conservador.
    expect(noBlancos).toBeGreaterThan(500);
  });

  it('la imagen es determinista (mismo blob entre llamadas)', async () => {
    const a = await extraerImagenesPdf(construirPdfTemaAstar());
    const b = await extraerImagenesPdf(construirPdfTemaAstar());
    expect(a[0]?.hash).toBe(b[0]?.hash);
  });
});
