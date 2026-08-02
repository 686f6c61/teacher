import { describe, expect, it } from 'vitest';
import { markdownALatex } from './helpers-formatos.js';

describe('markdownALatex', () => {
  it('genera LaTeX portable sin paquetes no esenciales', () => {
    const tex = markdownALatex(['# Título', '', '- Punto A', '- Punto B'].join('\n'));

    expect(tex).toContain('\\documentclass[11pt]{article}');
    expect(tex).toContain('\\begin{itemize}');
    expect(tex).toContain('\\item Punto A');
    expect(tex).not.toContain('enumitem');
    expect(tex).not.toContain('[leftmargin=*]');
  });
});
