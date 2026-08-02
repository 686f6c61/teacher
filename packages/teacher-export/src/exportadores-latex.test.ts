/**
 * Tests del exportador LaTeX (fase 13 F13-X1).
 *
 * Cubre los 7 tipos de artefacto. Cada test verifica claves
 * estructurales (preamble, contenido, cierre). NO se ejecuta
 * `pdflatex`: validamos el `string` con regex y `toContain`.
 *
 * **Defensa anti-inyección crítica**: un alumno entrega texto con
 * `\input{/etc/passwd}` o `\def\bad{...}`; el exportador escapa
 * antes de pasar al template para que pdflatex no ejecute esos
 * comandos.
 */

import { describe, expect, it } from 'vitest';
import {
  artefactoBibliografia,
  artefactoCalendario,
  artefactoCorreccion,
  artefactoEjercicio,
  artefactoGrafo,
  artefactoLote,
  artefactoRubrica,
} from './_fixtures-test.js';
import { exportarArtefactoLatex } from './exportadores-latex.js';
import type { ArtefactoExportable, InformeCorreccion } from './types.js';

describe('exportarArtefactoLatex — estructura común', () => {
  it('todos los exports incluyen \\documentclass y \\end{document}', () => {
    const muestras = [
      artefactoEjercicio(),
      artefactoLote(),
      artefactoRubrica(),
      artefactoCorreccion(),
      artefactoBibliografia(),
      artefactoGrafo(),
      artefactoCalendario(),
    ];
    for (const art of muestras) {
      const tex = exportarArtefactoLatex(art);
      expect(tex).toMatch(/\\documentclass\{article\}/);
      expect(tex).toContain('\\begin{document}');
      expect(tex).toContain('\\end{document}');
      expect(tex).toContain('\\usepackage[utf8]{inputenc}');
      expect(tex).toContain('\\usepackage[spanish]{babel}');
    }
  });

  it('cada export termina con \\n', () => {
    const tex = exportarArtefactoLatex(artefactoEjercicio());
    expect(tex.endsWith('\n')).toBe(true);
  });
});

describe('exportarArtefactoLatex — ejercicio', () => {
  it('renderiza un ejercicio de opción única con itemize', () => {
    const tex = exportarArtefactoLatex(artefactoEjercicio());
    expect(tex).toContain('\\section*{Ejercicio}');
    expect(tex).toContain('\\begin{itemize}');
    expect(tex).toContain('\\end{itemize}');
    expect(tex).toContain('f = g + h');
  });
});

describe('exportarArtefactoLatex — lote_ejercicios', () => {
  it('renderiza el lote con título personalizado', () => {
    const tex = exportarArtefactoLatex(artefactoLote('Hoja 1'));
    expect(tex).toContain('Hoja 1');
    expect(tex).toContain('\\subsection*{Ejercicio 1}');
    expect(tex).toContain('\\subsection*{Ejercicio 2}');
  });
});

describe('exportarArtefactoLatex — rubrica', () => {
  it('renderiza criterios con tabular para los descriptores', () => {
    const tex = exportarArtefactoLatex(artefactoRubrica());
    expect(tex).toContain('Nota máxima');
    expect(tex).toContain('\\subsection*{Artefacto evaluado}');
    expect(tex).toContain('\\subsection*{Resumen de criterios}');
    expect(tex).toContain('Entregables esperados');
    expect(tex).toContain('\\begin{tabular}');
    expect(tex).toContain('\\end{tabular}');
    expect(tex).toContain('Evidencias observables');
    expect(tex).toContain('Condiciones de cumplimiento');
    expect(tex).toContain('Técnico');
    expect(tex).toContain('60%');
    expect(tex).toContain('Comprensión');
  });
});

describe('exportarArtefactoLatex — correccion', () => {
  it('renderiza la nota final y el resumen global', () => {
    const tex = exportarArtefactoLatex(artefactoCorreccion());
    expect(tex).toContain('Nota final');
    expect(tex).toContain('8.00');
    expect(tex).toContain('Resumen global');
  });
});

describe('exportarArtefactoLatex — bibliografia', () => {
  it('renderiza lista enumerada con \\enumerate', () => {
    const tex = exportarArtefactoLatex(artefactoBibliografia());
    expect(tex).toContain('\\begin{enumerate}');
    expect(tex).toContain('\\end{enumerate}');
    expect(tex).toContain('Knuth');
  });
});

describe('exportarArtefactoLatex — grafo', () => {
  it('usa tikz cuando hay pocos nodos', () => {
    const tex = exportarArtefactoLatex(artefactoGrafo());
    expect(tex).toContain('\\usepackage{tikz}');
    expect(tex).toContain('\\begin{tikzpicture}');
    expect(tex).toContain('\\end{tikzpicture}');
  });
});

describe('exportarArtefactoLatex — calendar', () => {
  it('renderiza tabular con fechas y temas', () => {
    const tex = exportarArtefactoLatex(artefactoCalendario());
    expect(tex).toContain('\\begin{tabular}');
    expect(tex).toContain('2026-09-15');
  });
});

describe('exportarArtefactoLatex — defensa anti-inyección', () => {
  it('texto de corrección con `\\input{/etc/passwd}` queda LITERAL escapado', () => {
    const informe = artefactoCorreccion();
    const inyectado: ArtefactoExportable = {
      tipo: 'correccion',
      dato: {
        ...(informe.dato as InformeCorreccion),
        resumenGlobal: '\\input{/etc/passwd}',
      },
    };
    const tex = exportarArtefactoLatex(inyectado);
    // El `\input{...}` NO debe quedar ejecutable.
    expect(tex.includes('\\input{/etc/passwd}')).toBe(false);
    expect(tex).toContain('\\textbackslash{}input');
    expect(tex).toContain('\\{/etc/passwd\\}');
  });

  it('etiqueta de un descriptor con `$x^2$` no abre modo math', () => {
    const r = artefactoRubrica();
    if (r.tipo !== 'rubrica') throw new Error('fixture inválida');
    const primero = r.dato.criterios[0];
    if (primero === undefined) throw new Error('fixture sin criterios');
    const inyectado: ArtefactoExportable = {
      tipo: 'rubrica',
      dato: {
        ...r.dato,
        criterios: [{ ...primero, descripcion: '$x^2 + y^2 = z^2$' }, ...r.dato.criterios.slice(1)],
      },
    };
    const tex = exportarArtefactoLatex(inyectado);
    // El `$` debe estar escapado.
    expect(tex).toContain('\\$');
    expect(tex).toContain('\\textasciicircum');
  });

  it('texto del alumno con `100% acierto` se escapa correctamente', () => {
    const c = artefactoCorreccion();
    if (c.tipo !== 'correccion') throw new Error('fixture inválida');
    const inyectado: ArtefactoExportable = {
      tipo: 'correccion',
      dato: {
        ...c.dato,
        resumenGlobal: '100% de acierto en el primer intento.',
      },
    };
    const tex = exportarArtefactoLatex(inyectado);
    expect(tex).toContain('100\\%');
  });
});

describe('exportarArtefactoLatex — estabilidad', () => {
  it('mismo input → mismo output byte a byte', () => {
    const art = artefactoRubrica();
    expect(exportarArtefactoLatex(art)).toBe(exportarArtefactoLatex(art));
  });
});
