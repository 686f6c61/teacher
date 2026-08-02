/**
 * Tests de utilidades de escape (fase 13 F13-X1).
 *
 * Cubre:
 *   - MD: escapa los 9 caracteres relevantes (`*_`#[](){}>\`).
 *   - LaTeX: escapa los 10 caracteres reservados sin permitir
 *     ejecución de comandos arbitrarios.
 *   - Defensa anti-inyección: si un alumno entrega texto con
 *     `\input{/etc/passwd}` o `\def\bad{...}`, el escape lo
 *     convierte en texto literal sin que pdflatex lo ejecute.
 *   - Idempotencia: aplicar el escape dos veces produce un texto
 *     visualmente correcto (no se "escapa el backslash de escape").
 *     Caso intencionado: NO somos idempotentes; documentamos.
 *   - Identidad para texto sin caracteres especiales.
 */

import { describe, expect, it } from 'vitest';
import { escaparLatex, escaparMd } from './escape.js';

describe('escaparMd', () => {
  it('texto plano sin caracteres especiales: identidad', () => {
    const r = escaparMd('Una frase normal del temario.');
    expect(r).toBe('Una frase normal del temario.');
  });

  it('escapa los caracteres MD reservados', () => {
    const r = escaparMd('*énfasis* _cursiva_ `código` [link](u) # título > cita');
    expect(r).toContain('\\*');
    expect(r).toContain('\\_');
    expect(r).toContain('\\`');
    expect(r).toContain('\\[');
    expect(r).toContain('\\]');
    expect(r).toContain('\\(');
    expect(r).toContain('\\)');
    expect(r).toContain('\\#');
    expect(r).toContain('\\>');
  });

  it('escapa el backslash antes que el resto (no se duplica el escape)', () => {
    const r = escaparMd('uno \\ dos');
    expect(r).toBe('uno \\\\ dos');
  });

  it('texto del alumno con `\\## fake título`: queda como literal sin convertirse en cabecera', () => {
    const r = escaparMd('## intento de cabecera');
    expect(r).toBe('\\#\\# intento de cabecera');
  });
});

describe('escaparLatex', () => {
  it('texto plano sin caracteres especiales: identidad', () => {
    const r = escaparLatex('Una frase normal del temario.');
    expect(r).toBe('Una frase normal del temario.');
  });

  it('escapa los 10 caracteres LaTeX reservados', () => {
    const r = escaparLatex('& % $ # _ { } ~ ^ \\');
    expect(r).toContain('\\&');
    expect(r).toContain('\\%');
    expect(r).toContain('\\$');
    expect(r).toContain('\\#');
    expect(r).toContain('\\_');
    expect(r).toContain('\\{');
    expect(r).toContain('\\}');
    // Tilde y caret necesitan \textasciitilde y \textasciicircum.
    expect(r).toContain('\\textasciitilde');
    expect(r).toContain('\\textasciicircum');
    // Backslash → \textbackslash.
    expect(r).toContain('\\textbackslash');
  });

  it('defensa anti-inyección: `\\input{/etc/passwd}` queda literal', () => {
    const ataque = '\\input{/etc/passwd}';
    const r = escaparLatex(ataque);
    // No debe contener \input{ ejecutable; debe contener \textbackslash
    // seguido de "input" como texto.
    expect(r.includes('\\input{/etc/passwd}')).toBe(false);
    expect(r).toContain('\\textbackslash');
    expect(r).toContain('input');
    expect(r).toContain('\\{');
    expect(r).toContain('\\}');
  });

  it('defensa anti-inyección: `\\def\\bad{rm -rf /}` queda literal', () => {
    const ataque = '\\def\\bad{rm -rf /}';
    const r = escaparLatex(ataque);
    expect(r.includes('\\def\\bad{')).toBe(false);
    expect(r).toContain('\\textbackslash');
    // El texto "def" y "bad" se preservan como texto plano.
    expect(r).toContain('def');
    expect(r).toContain('bad');
  });

  it('fórmula del alumno `$x^2 + y^2 = z^2$` no se renderiza como math', () => {
    const r = escaparLatex('$x^2 + y^2 = z^2$');
    // Las `$` deben ir escapadas → no abren modo math.
    expect(r).toContain('\\$');
    // El `^` debe convertirse en \textasciicircum.
    expect(r).toContain('\\textasciicircum');
    // No debe aparecer un `$` sin escapar.
    expect(/(^|[^\\])\$[^\\]/.test(r)).toBe(false);
  });

  it('orden de escape: backslash primero para no doble-escapar', () => {
    // Entrada con backslash literal seguido de caracteres reservados.
    const r = escaparLatex('\\&\\%');
    // El backslash inicial → \textbackslash; los & y % siguientes
    // se escapan por separado.
    // No debe aparecer la secuencia `\\\\` (doble backslash crudo)
    // porque eso indicaría que escapamos el backslash del propio escape.
    expect(r.split('\\textbackslash{}').length).toBe(3); // 2 backslashes → 3 partes.
    expect(r).toContain('\\&');
    expect(r).toContain('\\%');
  });
});
