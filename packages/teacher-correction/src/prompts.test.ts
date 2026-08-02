import { describe, expect, it } from 'vitest';
import { promptPorCriterio } from './prompts.js';
import type { Criterio } from './types.js';

const CRITERIO_ATOMICO: Criterio = {
  id: 'validacion_resultados',
  nombre: 'Validación de resultados',
  descripcion: 'Comprueba que el resultado entregado corresponde al caso pedido.',
  categoria: 'tecnico',
  entregableAsociado: 'Informe técnico',
  evidencias: [
    'Incluye el resultado final del caso pedido.',
    'Compara el resultado con una comprobación independiente.',
  ],
  condicionesCumplimiento: [
    'El resultado final es explícito.',
    'La comprobación usa datos de la entrega.',
  ],
  penalizacionesCriticas: ['El resultado final no corresponde al enunciado.'],
  metodoEvaluacion: 'Elegir el nivel por condiciones cumplidas y penalizaciones detectadas.',
  peso: 0.2,
  descriptores: [
    { nivel: 1, etiqueta: 'Insuficiente', descripcion: 'No valida el resultado.', puntuacion: 0 },
    { nivel: 2, etiqueta: 'Aprobado', descripcion: 'Valida parcialmente.', puntuacion: 0.5 },
    { nivel: 3, etiqueta: 'Notable', descripcion: 'Valida correctamente.', puntuacion: 0.75 },
    {
      nivel: 4,
      etiqueta: 'Excelente',
      descripcion: 'Valida y explica límites.',
      puntuacion: 1,
    },
  ],
};

describe('promptPorCriterio', () => {
  it('incluye evidencias, condiciones y penalizaciones para corregir de forma determinista', () => {
    const prompt = promptPorCriterio({
      criterio: CRITERIO_ATOMICO,
      textoEntrega: 'Resultado final: 7. Comprobación: se recalcula el coste total.',
    });

    expect(prompt).toContain('Categoría del criterio: tecnico');
    expect(prompt).toContain('Entregable asociado: Informe técnico');
    expect(prompt).toContain('Evidencias observables que debes buscar');
    expect(prompt).toContain('Condiciones atómicas de cumplimiento');
    expect(prompt).toContain('Penalizaciones críticas objetivas');
    expect(prompt).toContain('Método de evaluación determinista');
    expect(prompt).toContain('no uses impresiones generales');
    expect(prompt).toContain('qué condiciones cumple y cuáles faltan');
  });
});
