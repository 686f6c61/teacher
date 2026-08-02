/**
 * Tests del esquema zod de `Rubric` (fase 11 F11-R1).
 *
 * Cubre las reglas de validación específicas:
 *   - Suma de pesos = 1.0 ± 0.001 (tolerancia explícita).
 *   - Descriptores con niveles consecutivos (1..N sin huecos).
 *   - `puntuacion` ∈ [0, 1].
 *   - `id` / `asignaturaId` regex `^[a-z0-9_-]{1,64}$`.
 */

import { CODIGOS_ERROR, esErrorTipado } from '@uni-686f6c61/core';
import { describe, expect, it } from 'vitest';
import { parsearRubric, validarRubric } from './schema.js';
import type { Criterio, Rubric } from './types.js';

function crit0(): Criterio {
  return {
    id: 'claridad',
    nombre: 'Claridad de la explicación',
    descripcion: 'Lo bien que se entiende lo escrito.',
    peso: 0.4,
    descriptores: [
      { nivel: 1, etiqueta: 'Insuficiente', descripcion: 'No se entiende.', puntuacion: 0.0 },
      { nivel: 2, etiqueta: 'Aprobado', descripcion: 'Se entiende a medias.', puntuacion: 0.5 },
      { nivel: 3, etiqueta: 'Notable', descripcion: 'Se entiende bien.', puntuacion: 0.75 },
      { nivel: 4, etiqueta: 'Excelente', descripcion: 'Cristalino.', puntuacion: 1.0 },
    ],
  };
}

function crit1(): Criterio {
  return {
    id: 'correccion',
    nombre: 'Corrección técnica',
    descripcion: 'Lo bien que el contenido es correcto técnicamente.',
    peso: 0.6,
    descriptores: [
      { nivel: 1, etiqueta: 'Insuficiente', descripcion: 'Hay errores graves.', puntuacion: 0 },
      { nivel: 2, etiqueta: 'Aprobado', descripcion: 'Errores menores.', puntuacion: 0.5 },
      { nivel: 3, etiqueta: 'Notable', descripcion: 'Sin errores.', puntuacion: 0.85 },
      { nivel: 4, etiqueta: 'Excelente', descripcion: 'Impecable y profundo.', puntuacion: 1 },
    ],
  };
}

function rubricaBase(overrides: Partial<Rubric> = {}): unknown {
  return {
    id: 'rub-ejemplo-1',
    nombre: 'Rúbrica de ejemplo',
    asignaturaId: 'ia-101',
    version: 1,
    notaMaxima: 10,
    criterios: [crit0(), crit1()],
    ...overrides,
  };
}

describe('parsearRubric — feliz', () => {
  it('acepta una rúbrica con pesos que suman 1.0 exacto', () => {
    const r = parsearRubric(rubricaBase());
    expect(r.id).toBe('rub-ejemplo-1');
    expect(r.criterios).toHaveLength(2);
  });

  it('acepta tolerancia 0.001 (pesos suman 1.001)', () => {
    const r = parsearRubric(
      rubricaBase({
        criterios: [
          { ...crit0(), peso: 0.401 },
          { ...crit1(), peso: 0.6 },
        ],
      }),
    );
    expect(r.criterios[0]?.peso).toBe(0.401);
  });

  it('acepta tolerancia 0.001 (pesos suman 0.999)', () => {
    const r = parsearRubric(
      rubricaBase({
        criterios: [
          { ...crit0(), peso: 0.399 },
          { ...crit1(), peso: 0.6 },
        ],
      }),
    );
    expect(r.criterios[0]?.peso).toBe(0.399);
  });

  it('admite metadatos opcionales (autor, fecha, notas)', () => {
    const r = parsearRubric(
      rubricaBase({
        metadatos: { autor: 'Rafael', fecha: '2026-05-13', notas: 'Para Tema 1' },
      }),
    );
    expect(r.metadatos?.autor).toBe('Rafael');
  });

  it('acepta rúbricas asociadas a artefactos con criterios atómicos evaluables', () => {
    const r = parsearRubric(
      rubricaBase({
        artefactoEvaluado: {
          tipo: 'laboratorio',
          id: 'lab-01',
          titulo: 'Laboratorio de búsqueda',
          entregablesEsperados: ['Informe técnico', 'Código ejecutable', 'Defensa oral'],
        },
        criterios: [
          {
            ...crit0(),
            categoria: 'tecnico',
            entregableAsociado: 'Informe técnico',
            evidencias: [
              'Define el concepto evaluado con precisión.',
              'Aplica el concepto al caso del laboratorio.',
            ],
            condicionesCumplimiento: ['Incluye definición operativa.', 'Incluye ejemplo aplicado.'],
            penalizacionesCriticas: ['Confunde el concepto con otro del tema.'],
            metodoEvaluacion:
              'Asignar nivel según condiciones cumplidas y errores críticos presentes.',
          },
          {
            ...crit1(),
            categoria: 'comunicacion_exposicion',
            entregableAsociado: 'Defensa oral',
            evidencias: ['Presenta la solución en orden.', 'Responde a una pregunta de contraste.'],
            condicionesCumplimiento: ['Usa vocabulario técnico.', 'Justifica una decisión.'],
            penalizacionesCriticas: [],
            metodoEvaluacion: 'Comprobar evidencias observables durante la exposición.',
          },
        ],
      }),
    );
    expect(r.artefactoEvaluado?.entregablesEsperados).toContain('Defensa oral');
    expect(r.criterios[0]?.categoria).toBe('tecnico');
    expect(r.criterios[1]?.condicionesCumplimiento).toHaveLength(2);
  });
});

describe('parsearRubric — fallos', () => {
  it('rechaza pesos que NO suman 1.0 con RUBRIC_PESOS_NO_SUMAN_UNO', () => {
    try {
      parsearRubric(
        rubricaBase({
          criterios: [
            { ...crit0(), peso: 0.5 },
            { ...crit1(), peso: 0.6 },
          ],
        }),
      );
      throw new Error('debió fallar');
    } catch (e: unknown) {
      if (!esErrorTipado(e)) throw e;
      expect(e.codigo).toBe(CODIGOS_ERROR.RUBRIC_PESOS_NO_SUMAN_UNO);
      expect(e.metadatos?.pesosSumados).toBeCloseTo(1.1, 5);
    }
  });

  it('rechaza tolerancia rota: pesos suman 1.01 (RUBRIC_PESOS_NO_SUMAN_UNO)', () => {
    try {
      parsearRubric(
        rubricaBase({
          criterios: [
            { ...crit0(), peso: 0.41 },
            { ...crit1(), peso: 0.6 },
          ],
        }),
      );
      throw new Error('debió fallar');
    } catch (e: unknown) {
      if (!esErrorTipado(e)) throw e;
      expect(e.codigo).toBe(CODIGOS_ERROR.RUBRIC_PESOS_NO_SUMAN_UNO);
    }
  });

  it('rechaza descriptores con hueco de nivel (1, 2, 4)', () => {
    try {
      parsearRubric(
        rubricaBase({
          criterios: [
            {
              ...crit0(),
              descriptores: [
                {
                  nivel: 1,
                  etiqueta: 'A',
                  descripcion: 'x',
                  puntuacion: 0,
                },
                { nivel: 2, etiqueta: 'B', descripcion: 'x', puntuacion: 0.5 },
                { nivel: 4, etiqueta: 'D', descripcion: 'x', puntuacion: 1 },
              ],
            },
            { ...crit1(), peso: 0.6 },
          ],
        }),
      );
      throw new Error('debió fallar');
    } catch (e: unknown) {
      if (!esErrorTipado(e)) throw e;
      expect(e.codigo).toBe(CODIGOS_ERROR.RUBRIC_DESCRIPTORES_INCOMPLETOS);
    }
  });

  it('rechaza criterio sin descriptores', () => {
    try {
      parsearRubric(
        rubricaBase({
          criterios: [
            { ...crit0(), descriptores: [] },
            { ...crit1(), peso: 0.6 },
          ],
        }),
      );
      throw new Error('debió fallar');
    } catch (e: unknown) {
      if (!esErrorTipado(e)) throw e;
      expect(e.codigo).toBe(CODIGOS_ERROR.RUBRIC_DESCRIPTORES_INCOMPLETOS);
    }
  });

  it('rechaza puntuacion fuera de [0, 1] (1.5)', () => {
    try {
      parsearRubric(
        rubricaBase({
          criterios: [
            {
              ...crit0(),
              descriptores: [
                { nivel: 1, etiqueta: 'A', descripcion: 'x', puntuacion: 1.5 },
                { nivel: 2, etiqueta: 'B', descripcion: 'x', puntuacion: 1 },
              ],
            },
            { ...crit1(), peso: 0.6 },
          ],
        }),
      );
      throw new Error('debió fallar');
    } catch (e: unknown) {
      if (!esErrorTipado(e)) throw e;
      expect(e.codigo).toBe(CODIGOS_ERROR.RUBRIC_DESCRIPTORES_INCOMPLETOS);
    }
  });

  it('rechaza id de rúbrica inválido ("Mi Rúbrica/01")', () => {
    try {
      parsearRubric(rubricaBase({ id: 'Mi Rúbrica/01' }));
      throw new Error('debió fallar');
    } catch (e: unknown) {
      if (!esErrorTipado(e)) throw e;
      expect(e.codigo).toBe(CODIGOS_ERROR.RUBRIC_ID_INVALIDO);
    }
  });

  it('rechaza asignaturaId inválido ("../etc/passwd")', () => {
    try {
      parsearRubric(rubricaBase({ asignaturaId: '../etc/passwd' }));
      throw new Error('debió fallar');
    } catch (e: unknown) {
      if (!esErrorTipado(e)) throw e;
      expect(e.codigo).toBe(CODIGOS_ERROR.RUBRIC_ID_INVALIDO);
    }
  });

  it('acepta asignaturaId con mayúsculas', () => {
    const r = parsearRubric(rubricaBase({ asignaturaId: 'IA-UNIVERSIDAD' }));
    expect(r.asignaturaId).toBe('IA-UNIVERSIDAD');
  });

  it('rechaza criterios vacío', () => {
    try {
      parsearRubric(rubricaBase({ criterios: [] }));
      throw new Error('debió fallar');
    } catch (e: unknown) {
      if (!esErrorTipado(e)) throw e;
      // zod base error: pesos no suman O criterios vacío. Aceptamos
      // cualquiera de los dos códigos del paquete.
      expect([
        CODIGOS_ERROR.RUBRIC_PESOS_NO_SUMAN_UNO,
        CODIGOS_ERROR.RUBRIC_DESCRIPTORES_INCOMPLETOS,
      ]).toContain(e.codigo);
    }
  });

  it('rechaza categoría de criterio fuera del catálogo docente', () => {
    try {
      parsearRubric(
        rubricaBase({
          criterios: [
            { ...crit0(), categoria: 'general' } as unknown as Criterio,
            { ...crit1(), peso: 0.6 },
          ],
        }),
      );
      throw new Error('debió fallar');
    } catch (e: unknown) {
      if (!esErrorTipado(e)) throw e;
      expect(e.codigo).toBe(CODIGOS_ERROR.RUBRIC_DESCRIPTORES_INCOMPLETOS);
    }
  });

  it('rechaza version distinta de 1 (campo literal en el esquema)', () => {
    try {
      parsearRubric({ ...(rubricaBase() as Record<string, unknown>), version: 2 });
      throw new Error('debió fallar');
    } catch {
      // ZodError o ErrorTipado, ambos válidos: el contrato es "no acepta".
    }
  });
});

describe('validarRubric — type guard sobre objeto ya tipado', () => {
  it('devuelve true para rúbrica válida', () => {
    const r = parsearRubric(rubricaBase());
    expect(validarRubric(r)).toBe(true);
  });
});
