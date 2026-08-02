/**
 * Tests del stub `render-svg.ts`. PRD §5.o exige stub que lanza error.
 */

import { CODIGOS_ERROR, esErrorTipado } from '@uni-686f6c61/core';
import { describe, expect, it } from 'vitest';
import { renderizarSvg } from './render-svg.js';

describe('render-svg.ts -- stub', () => {
  it('lanza KB_GRAPH_RENDER_FAILED con mensaje claro', async () => {
    try {
      await renderizarSvg('flowchart TB\n  n1["A"]\n');
    } catch (e: unknown) {
      if (!esErrorTipado(e)) throw e;
      expect(e.codigo).toBe(CODIGOS_ERROR.KB_GRAPH_RENDER_FAILED);
      expect(e.message).toMatch(/mermaid-cli|diferido/);
      return;
    }
    throw new Error('Esperaba KB_GRAPH_RENDER_FAILED');
  });
});
