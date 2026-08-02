/**
 * Tests del exportador Markdown (fase 13 F13-X1).
 *
 * Cubre los 7 tipos de artefacto. Cada test verifica claves clave
 * del output (no snapshot completo) para que los cambios cosméticos
 * no rompan tests. La estabilidad byte a byte se cubre en un test
 * dedicado: mismo input → mismo output.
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
import { exportarArtefactoMd } from './exportadores-md.js';
import type { ArtefactoExportable } from './types.js';

describe('exportarArtefactoMd — ejercicio', () => {
  it('renderiza un ejercicio de opción única con cita al pie', () => {
    const md = exportarArtefactoMd(artefactoEjercicio());
    expect(md).toContain('# Ejercicio');
    expect(md).toContain('## Enunciado');
    expect(md).toContain('Cuál es la fórmula');
    expect(md).toContain('A) f = g + h');
    expect(md).toContain('Basado en:');
  });
});

describe('exportarArtefactoMd — lote_ejercicios', () => {
  it('renderiza cabecera con número de ejercicios y título opcional', () => {
    const md = exportarArtefactoMd(artefactoLote('Ejercicios curso'));
    expect(md).toContain('# Ejercicios curso');
    expect(md).toContain('2 ejercicios');
    expect(md).toContain('## Ejercicio 1');
    expect(md).toContain('## Ejercicio 2');
  });

  it('lote sin título usa cabecera por defecto', () => {
    const md = exportarArtefactoMd(artefactoLote());
    expect(md).toContain('# Ejercicios');
  });
});

describe('exportarArtefactoMd — rubrica', () => {
  it('renderiza criterios con peso, descriptores y nota máxima', () => {
    const md = exportarArtefactoMd(artefactoRubrica());
    expect(md).toContain('# Rúbrica');
    expect(md).toContain('Nota máxima: **10**');
    expect(md).toContain('## Artefacto evaluado');
    expect(md).toContain('Entregables esperados');
    expect(md).toContain('## Resumen de criterios');
    expect(md).toContain('| Criterio | Categoría | Entregable | Peso |');
    expect(md).toContain('| Comprensión | Técnico | Informe técnico en PDF | 60% |');
    expect(md).toContain('## Criterio: Comprensión');
    expect(md).toContain('Peso: 60%');
    expect(md).toContain('Categoría: Técnico');
    expect(md).toContain('Evidencias observables');
    expect(md).toContain('Condiciones de cumplimiento');
    expect(md).toContain('Penalizaciones críticas');
    expect(md).toContain('Método de evaluación');
    // La tabla de descriptores muestra "| 4 | Excelente | 1.00 | ... |".
    expect(md).toContain('Excelente');
    expect(md).toMatch(/\|\s*4\s*\|\s*Excelente/);
  });
});

describe('exportarArtefactoMd — correccion', () => {
  it('renderiza el informe con nota final destacada y feedback por criterio', () => {
    const md = exportarArtefactoMd(artefactoCorreccion());
    expect(md).toContain('# Informe de corrección');
    expect(md).toContain('Nota final: **8.00 / 10**');
    expect(md).toContain('## Criterio: comprension');
    expect(md).toContain('Buen trabajo.');
  });
});

describe('exportarArtefactoMd — bibliografia', () => {
  it('renderiza lista numerada con referencias en APA aproximado', () => {
    const md = exportarArtefactoMd(artefactoBibliografia());
    expect(md).toContain('# Bibliografía');
    expect(md).toContain('1. ');
    expect(md).toContain('2. ');
    expect(md).toContain('Knuth');
    expect(md).toContain('(2020)');
  });
});

describe('exportarArtefactoMd — grafo', () => {
  it('renderiza un bloque mermaid con nodos y aristas', () => {
    const md = exportarArtefactoMd(artefactoGrafo());
    expect(md).toContain('```mermaid');
    expect(md).toContain('graph TD');
    expect(md).toContain('```');
    // Las aristas mermaid usan flechas `-->`.
    expect(md).toContain('-->');
  });
});

describe('exportarArtefactoMd — calendar', () => {
  it('renderiza tabla con fecha, tipo y temas + bloque YAML adyacente', () => {
    const md = exportarArtefactoMd(artefactoCalendario());
    expect(md).toContain('# Calendario');
    expect(md).toContain('| Fecha | Tipo |');
    expect(md).toContain('2026-09-15');
    expect(md).toContain('```yaml');
    expect(md).toContain('sesiones:');
  });
});

describe('exportarArtefactoMd — estabilidad', () => {
  it('mismo input → mismo output byte a byte', () => {
    const art = artefactoRubrica();
    expect(exportarArtefactoMd(art)).toBe(exportarArtefactoMd(art));
  });

  it('output termina con \\n para amistad POSIX', () => {
    const md = exportarArtefactoMd(artefactoEjercicio());
    expect(md.endsWith('\n')).toBe(true);
  });
});

describe('exportarArtefactoMd — defensa anti-inyección desde el alumno', () => {
  it('texto de corrección con `## fake título` queda como literal', () => {
    const informe = artefactoCorreccion();
    // Inyectamos un intento de cabecera MD en el resumen global.
    const inyectado: ArtefactoExportable = {
      tipo: 'correccion',
      dato: {
        ...informe.dato,
        resumenGlobal: '## Intento de cabecera MD del alumno.',
      } as never,
    };
    const md = exportarArtefactoMd(inyectado);
    // El `##` original NO debería aparecer como cabecera funcional;
    // está escapado en el texto del párrafo "resumen global".
    // Buscamos `\#\#` en el output.
    expect(md).toContain('\\#\\#');
  });
});
