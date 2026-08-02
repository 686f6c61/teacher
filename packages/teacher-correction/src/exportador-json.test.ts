/**
 * Tests del exportador JSON estable (fase 11 F11-C1).
 *
 * Cubre:
 *   - Estabilidad: mismo input → mismo output byte a byte (claves
 *     ordenadas alfabéticamente en cada nivel).
 *   - Preserva todos los campos del informe (round-trip JSON.parse).
 *   - Fechas en ISO 8601 tal como vienen.
 */

import { describe, expect, it } from 'vitest';
import { exportarInformeJson } from './exportador-json.js';
import type { InformeCorreccion } from './types.js';

const INFORME: InformeCorreccion = {
  entregaId: 'entrega-001',
  rubricId: 'rubric-002',
  alumnoId: 'alu-01',
  ejercicioId: 'ej-001',
  fecha: '2026-05-13T10:00:00.000Z',
  notaFinal: 8,
  notaPonderada: 8,
  resumenGlobal: 'Trabajo sólido.',
  modelo: 'claude-opus-4-7',
  tiempoMs: 1234,
  puntuaciones: [
    {
      criterioId: 'comprension',
      nivel: 4,
      puntuacion: 1,
      justificacion: 'Describe g, h y f.',
      cita: {
        fragmentoLiteral: 'A* combina coste real g',
        posicionAprox: 'párrafo 1',
      },
      feedbackFormativo: 'Sigue así.',
    },
  ],
};

describe('exportarInformeJson — estabilidad', () => {
  it('produce el mismo output byte a byte para el mismo input', () => {
    const a = exportarInformeJson(INFORME);
    const b = exportarInformeJson(INFORME);
    expect(a).toBe(b);
  });

  it('las claves del objeto raíz están ordenadas alfabéticamente', () => {
    const json = exportarInformeJson(INFORME);
    const obj = JSON.parse(json) as Record<string, unknown>;
    const keys = Object.keys(obj);
    const sorted = [...keys].sort();
    expect(keys).toEqual(sorted);
  });

  it('las claves de los objetos anidados están ordenadas alfabéticamente', () => {
    const json = exportarInformeJson(INFORME);
    const obj = JSON.parse(json) as { puntuaciones: Array<Record<string, unknown>> };
    const keysPunt = Object.keys(obj.puntuaciones[0] as object);
    expect(keysPunt).toEqual([...keysPunt].sort());
    const cita = (obj.puntuaciones[0] as { cita: Record<string, unknown> }).cita;
    expect(Object.keys(cita)).toEqual([...Object.keys(cita)].sort());
  });

  it('round-trip: el JSON re-parseado tiene los mismos campos', () => {
    const json = exportarInformeJson(INFORME);
    const obj = JSON.parse(json) as InformeCorreccion;
    expect(obj.entregaId).toBe('entrega-001');
    expect(obj.notaFinal).toBe(8);
    expect(obj.puntuaciones).toHaveLength(1);
    expect(obj.puntuaciones[0]?.cita.fragmentoLiteral).toBe('A* combina coste real g');
    expect(obj.fecha).toBe('2026-05-13T10:00:00.000Z');
  });
});

describe('exportarInformeJson — formato', () => {
  it('termina con un salto de línea para amistad POSIX', () => {
    const json = exportarInformeJson(INFORME);
    expect(json.endsWith('\n')).toBe(true);
  });

  it('usa indentación de 2 espacios para legibilidad', () => {
    const json = exportarInformeJson(INFORME);
    expect(json).toContain('\n  ');
  });
});
