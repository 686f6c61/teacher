/**
 * Tests del exportador Markdown del informe de corrección
 * (fase 11 F11-C1).
 *
 * Cubre:
 *   - Cabecera con id de entrega + nota destacada.
 *   - Una sección por criterio con peso, nivel, puntuación,
 *     justificación, cita literal del alumno y feedback formativo.
 *   - Resumen global.
 *   - Pie con modelo + fecha.
 *   - Las "respuestas modelo" del profesor NO aparecen (el alumno
 *     solo ve su propia cita y el feedback): test crítico de
 *     no-filtrado.
 *   - Advertencias por criterio se renderizan visibles.
 */

import { describe, expect, it } from 'vitest';
import { exportarInformeMd } from './exportador-md.js';
import type { InformeCorreccion } from './types.js';

const INFORME: InformeCorreccion = {
  entregaId: 'entrega-001',
  rubricId: 'rubric-002',
  alumnoId: 'alu-01',
  ejercicioId: 'ej-001',
  fecha: '2026-05-13T10:00:00.000Z',
  notaFinal: 8,
  notaPonderada: 8,
  resumenGlobal: 'Trabajo sólido con detalles a pulir en la implementación.',
  modelo: 'claude-opus-4-7',
  tiempoMs: 1234,
  puntuaciones: [
    {
      criterioId: 'comprension',
      nivel: 4,
      puntuacion: 1,
      justificacion: 'Describe correctamente g, h y f.',
      cita: {
        fragmentoLiteral: 'A* combina coste real g y heurística admisible h',
        posicionAprox: 'párrafo 1',
      },
      feedbackFormativo: 'Excelente comprensión, sigue así.',
    },
    {
      criterioId: 'implementacion',
      nivel: 2,
      puntuacion: 0.5,
      justificacion: 'Código parcial sin manejo de empates.',
      cita: {
        fragmentoLiteral: 'En Python lo implementé con una cola de prioridad heapq',
      },
      feedbackFormativo: 'Añade comentarios y maneja empates en la cola.',
    },
    {
      criterioId: 'optimalidad',
      nivel: 1,
      puntuacion: 0,
      justificacion: 'Criterio no evaluable; ver feedback formativo.',
      cita: { fragmentoLiteral: '(no verificable)', posicionAprox: 'no disponible' },
      feedbackFormativo: 'No se pudo verificar la respuesta del alumno para este criterio.',
      advertencia: 'cita-no-verificable',
    },
  ],
};

describe('exportarInformeMd — cabecera y nota destacada', () => {
  it('incluye el id de entrega y la nota final destacada', () => {
    const md = exportarInformeMd(INFORME);
    expect(md).toContain('# Informe de valoración de actividad');
    expect(md).toContain('entrega-001');
    expect(md).toContain('**Nota final:** 8.00 / 10');
  });

  it('incluye el alumnoId y el ejercicioId', () => {
    const md = exportarInformeMd(INFORME);
    expect(md).toContain('alu-01');
    expect(md).toContain('ej-001');
  });
});

describe('exportarInformeMd — secciones por criterio', () => {
  it('renderiza cada criterio con nivel y puntuación', () => {
    const md = exportarInformeMd(INFORME);
    expect(md).toContain('## Criterio: comprension');
    expect(md).toContain('Nivel 4');
    expect(md).toContain('Puntuación: 1.00');
    expect(md).toContain('## Criterio: implementacion');
    expect(md).toContain('Nivel 2');
    expect(md).toContain('Puntuación: 0.50');
  });

  it('incluye la justificación y la cita literal del alumno', () => {
    const md = exportarInformeMd(INFORME);
    expect(md).toContain('Describe correctamente g, h y f.');
    expect(md).toContain('A* combina coste real g y heurística admisible h');
  });

  it('incluye feedback formativo orientado al alumno', () => {
    const md = exportarInformeMd(INFORME);
    expect(md).toContain('Añade comentarios y maneja empates en la cola.');
    expect(md).toContain('Excelente comprensión');
  });

  it('renderiza posicionAprox cuando está presente', () => {
    const md = exportarInformeMd(INFORME);
    expect(md).toContain('párrafo 1');
  });
});

describe('exportarInformeMd — advertencias', () => {
  it('muestra una nota visible para criterios con advertencia cita-no-verificable', () => {
    const md = exportarInformeMd(INFORME);
    expect(md).toContain('No se pudo verificar la respuesta del alumno');
    expect(md.toLowerCase()).toContain('advertencia');
  });
});

describe('exportarInformeMd — resumen global y pie', () => {
  it('incluye el resumen global', () => {
    const md = exportarInformeMd(INFORME);
    expect(md).toContain('## Resumen global');
    expect(md).toContain('Trabajo sólido con detalles a pulir');
  });

  it('incluye pie con modelo y fecha', () => {
    const md = exportarInformeMd(INFORME);
    expect(md).toContain('claude-opus-4-7');
    expect(md).toContain('2026-05-13');
  });
});

describe('exportarInformeMd — no filtrado de respuestas modelo', () => {
  it('NO debe filtrarse ningún texto de "respuesta modelo" del profesor que no esté en el informe', () => {
    const md = exportarInformeMd(INFORME);
    // El informe NO contiene "respuesta modelo": el exportador tampoco.
    expect(md.toLowerCase()).not.toContain('respuesta modelo');
    expect(md.toLowerCase()).not.toContain('solucion del profesor');
  });
});
