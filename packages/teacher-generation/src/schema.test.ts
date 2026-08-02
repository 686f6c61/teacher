/**
 * Tests del esquema de ejercicios (fase 11 F11-G1).
 *
 * Cubre las reglas de validación por tipo + validación cruzada de
 * `ParametrosGeneracion`.
 */

import { CODIGOS_ERROR, esErrorTipado } from '@uni-686f6c61/core';
import { describe, expect, it } from 'vitest';
import { parsearEjercicio, parsearParametrosGeneracion } from './schema.js';
import type {
  CitaChunk,
  EjercicioCodigo,
  EjercicioOpcionMultiple,
  EjercicioPreguntaAbierta,
  EjercicioProblemaCalculo,
  ParametrosGeneracion,
} from './types.js';

function citaBase(): CitaChunk {
  return {
    chunkId: 'c-tema-01-0-abc123',
    fragmentoLiteral: 'El algoritmo A* combina coste real (g) y heurística (h).',
    fuente: 'Tema 1, p. 1',
  };
}

function ejercicioOpcionMultipleBase(over: Partial<EjercicioOpcionMultiple> = {}): unknown {
  return {
    id: 'ej-001',
    tipo: 'test_opcion_multiple',
    enunciado: '¿Qué evalúa A* en cada paso?',
    cita: citaBase(),
    dificultad: 2,
    opciones: [
      { id: 'A', texto: 'g + h', correcta: true, explicacion: 'Definición canónica.' },
      { id: 'B', texto: 'g - h', correcta: false },
      { id: 'C', texto: 'g · h', correcta: false },
      { id: 'D', texto: 'g / h', correcta: false },
    ],
    ...over,
  };
}

function ejercicioPreguntaAbiertaBase(over: Partial<EjercicioPreguntaAbierta> = {}): unknown {
  return {
    id: 'ej-002',
    tipo: 'pregunta_abierta',
    enunciado: 'Explica con tus palabras la diferencia entre heurística admisible y consistente.',
    cita: citaBase(),
    dificultad: 3,
    respuestaModelo:
      'Admisible nunca sobreestima h*; consistente cumple la desigualdad triangular.',
    puntosClave: [
      'Define admisible.',
      'Define consistente.',
      'Relación entre ambas.',
      'Ejemplo concreto.',
    ],
    ...over,
  };
}

function ejercicioProblemaCalculoBase(over: Partial<EjercicioProblemaCalculo> = {}): unknown {
  return {
    id: 'ej-003',
    tipo: 'problema_calculo',
    enunciado: 'Calcula f(n) con g=70 y h=260.',
    cita: citaBase(),
    dificultad: 1,
    enunciadoFormal: 'f(n) = g(n) + h(n)',
    solucion: '330',
    pasos: ['Sustituimos g=70 y h=260.', 'Sumamos: 70 + 260 = 330.'],
    ...over,
  };
}

function ejercicioCodigoBase(over: Partial<EjercicioCodigo> = {}): unknown {
  return {
    id: 'ej-004',
    tipo: 'ejercicio_codigo',
    enunciado: 'Implementa una función `sumar(a, b)` que devuelva la suma.',
    cita: citaBase(),
    dificultad: 1,
    lenguaje: 'python',
    solucion: 'def sumar(a, b):\n    return a + b',
    casosPrueba: [
      { entrada: 'sumar(1, 2)', salida: '3' },
      { entrada: 'sumar(-1, 1)', salida: '0' },
    ],
    ...over,
  };
}

// ----------------------------------------------------------------
// Schema válido por cada tipo
// ----------------------------------------------------------------

describe('parsearEjercicio — feliz por tipo', () => {
  it('valida un test de opción única con 4 opciones y 1 correcta', () => {
    const e = parsearEjercicio(ejercicioOpcionMultipleBase());
    expect(e.tipo).toBe('test_opcion_multiple');
    if (e.tipo === 'test_opcion_multiple') {
      expect(e.opciones).toHaveLength(4);
      expect(e.opciones.filter((o) => o.correcta)).toHaveLength(1);
    }
  });

  it('valida una pregunta abierta con 3..5 puntos clave', () => {
    const e = parsearEjercicio(ejercicioPreguntaAbiertaBase());
    expect(e.tipo).toBe('pregunta_abierta');
    if (e.tipo === 'pregunta_abierta') {
      expect(e.puntosClave.length).toBeGreaterThanOrEqual(3);
      expect(e.puntosClave.length).toBeLessThanOrEqual(5);
    }
  });

  it('valida un problema de cálculo con pasos no vacíos', () => {
    const e = parsearEjercicio(ejercicioProblemaCalculoBase());
    expect(e.tipo).toBe('problema_calculo');
    if (e.tipo === 'problema_calculo') {
      expect(e.pasos.length).toBeGreaterThan(0);
    }
  });

  it('valida un ejercicio de código con ≥1 caso de prueba', () => {
    const e = parsearEjercicio(ejercicioCodigoBase());
    expect(e.tipo).toBe('ejercicio_codigo');
    if (e.tipo === 'ejercicio_codigo') {
      expect(e.casosPrueba.length).toBeGreaterThan(0);
    }
  });
});

// ----------------------------------------------------------------
// Fallos por tipo
// ----------------------------------------------------------------

describe('parsearEjercicio — opción única: validación específica', () => {
  it('rechaza 3 opciones (debe ser exactamente 4)', () => {
    const e = ejercicioOpcionMultipleBase() as { opciones: ReadonlyArray<unknown> };
    expect(() => parsearEjercicio({ ...e, opciones: e.opciones.slice(0, 3) })).toThrow();
  });

  it('rechaza 5 opciones', () => {
    const base = ejercicioOpcionMultipleBase() as { opciones: ReadonlyArray<unknown> };
    expect(() =>
      parsearEjercicio({
        ...base,
        opciones: [...base.opciones, { id: 'A', texto: 'extra', correcta: false }],
      }),
    ).toThrow();
  });

  it('rechaza 0 opciones correctas', () => {
    const base = ejercicioOpcionMultipleBase() as {
      opciones: ReadonlyArray<{ correcta: boolean }>;
    };
    const opcionesSinCorrecta = base.opciones.map((o) => ({ ...o, correcta: false }));
    try {
      parsearEjercicio({ ...base, opciones: opcionesSinCorrecta });
      throw new Error('debió fallar');
    } catch (e: unknown) {
      if (!esErrorTipado(e)) throw e;
      expect(e.codigo).toBe(CODIGOS_ERROR.GEN_LLM_JSON_INVALIDO);
      expect(e.metadatos?.motivo).toBe('opciones-sin-correcta-unica');
    }
  });

  it('rechaza 2 opciones correctas', () => {
    const base = ejercicioOpcionMultipleBase() as {
      opciones: ReadonlyArray<{ id: string; texto: string; correcta: boolean }>;
    };
    const opciones = base.opciones.map((o, i) => ({ ...o, correcta: i < 2 }));
    try {
      parsearEjercicio({ ...base, opciones });
      throw new Error('debió fallar');
    } catch (e: unknown) {
      if (!esErrorTipado(e)) throw e;
      expect(e.codigo).toBe(CODIGOS_ERROR.GEN_LLM_JSON_INVALIDO);
    }
  });

  it('rechaza ids de opción duplicados (dos veces A)', () => {
    const base = ejercicioOpcionMultipleBase() as {
      opciones: ReadonlyArray<{ id: string; texto: string; correcta: boolean }>;
    };
    const opcionesDup = base.opciones.map((o, i) => ({ ...o, id: i === 1 ? 'A' : o.id }));
    expect(() => parsearEjercicio({ ...base, opciones: opcionesDup })).toThrow();
  });
});

describe('parsearEjercicio — pregunta abierta', () => {
  it('rechaza menos de 3 puntos clave', () => {
    const e = ejercicioPreguntaAbiertaBase({
      puntosClave: ['solo uno', 'dos'],
    } as Partial<EjercicioPreguntaAbierta>);
    expect(() => parsearEjercicio(e)).toThrow();
  });

  it('rechaza más de 5 puntos clave', () => {
    const e = ejercicioPreguntaAbiertaBase({
      puntosClave: ['1', '2', '3', '4', '5', '6'],
    } as Partial<EjercicioPreguntaAbierta>);
    expect(() => parsearEjercicio(e)).toThrow();
  });
});

describe('parsearEjercicio — código', () => {
  it('rechaza 0 casos de prueba', () => {
    const e = ejercicioCodigoBase({ casosPrueba: [] } as Partial<EjercicioCodigo>);
    expect(() => parsearEjercicio(e)).toThrow();
  });

  it('rechaza lenguaje fuera de la whitelist', () => {
    const base = ejercicioCodigoBase() as Record<string, unknown>;
    expect(() => parsearEjercicio({ ...base, lenguaje: 'cobol' })).toThrow();
  });
});

// ----------------------------------------------------------------
// Cita: fragmentoLiteral ≤ 300 chars
// ----------------------------------------------------------------

describe('parsearEjercicio — cita', () => {
  it('rechaza fragmentoLiteral > 300 caracteres', () => {
    const fragmentoLargo = 'a'.repeat(301);
    expect(() =>
      parsearEjercicio(
        ejercicioOpcionMultipleBase({
          cita: { ...citaBase(), fragmentoLiteral: fragmentoLargo },
        }),
      ),
    ).toThrow();
  });

  it('rechaza fragmentoLiteral vacío', () => {
    expect(() =>
      parsearEjercicio(
        ejercicioOpcionMultipleBase({
          cita: { ...citaBase(), fragmentoLiteral: '' },
        }),
      ),
    ).toThrow();
  });
});

// ----------------------------------------------------------------
// ParametrosGeneracion
// ----------------------------------------------------------------

describe('parsearParametrosGeneracion', () => {
  function paramsBase(over: Partial<ParametrosGeneracion> = {}): unknown {
    return {
      asignaturaId: 'ia-101',
      numEjercicios: 10,
      tipos: ['test_opcion_multiple', 'pregunta_abierta'],
      dificultadMin: 1,
      dificultadMax: 3,
      ...over,
    };
  }

  it('valida parámetros canónicos', () => {
    const p = parsearParametrosGeneracion(paramsBase());
    expect(p.numEjercicios).toBe(10);
  });

  it('rechaza numEjercicios=0 con GEN_PARAMETROS_INVALIDOS', () => {
    try {
      parsearParametrosGeneracion(paramsBase({ numEjercicios: 0 }));
      throw new Error('debió fallar');
    } catch (e: unknown) {
      if (!esErrorTipado(e)) throw e;
      expect(e.codigo).toBe(CODIGOS_ERROR.GEN_PARAMETROS_INVALIDOS);
    }
  });

  it('rechaza numEjercicios=51 (cota dura 50)', () => {
    try {
      parsearParametrosGeneracion(paramsBase({ numEjercicios: 51 }));
      throw new Error('debió fallar');
    } catch (e: unknown) {
      if (!esErrorTipado(e)) throw e;
      expect(e.codigo).toBe(CODIGOS_ERROR.GEN_PARAMETROS_INVALIDOS);
    }
  });

  it('rechaza tipos vacío', () => {
    try {
      parsearParametrosGeneracion(paramsBase({ tipos: [] }));
      throw new Error('debió fallar');
    } catch (e: unknown) {
      if (!esErrorTipado(e)) throw e;
      expect(e.codigo).toBe(CODIGOS_ERROR.GEN_PARAMETROS_INVALIDOS);
    }
  });

  it('rechaza dificultadMin > dificultadMax', () => {
    try {
      parsearParametrosGeneracion(paramsBase({ dificultadMin: 4, dificultadMax: 2 }));
      throw new Error('debió fallar');
    } catch (e: unknown) {
      if (!esErrorTipado(e)) throw e;
      expect(e.codigo).toBe(CODIGOS_ERROR.GEN_PARAMETROS_INVALIDOS);
      expect(e.metadatos?.motivo).toBe('dificultadMin-mayor-que-Max');
    }
  });

  it('rechaza distribucionPorTema que no suma 100', () => {
    try {
      parsearParametrosGeneracion(
        paramsBase({ distribucionPorTema: { 'tema-01': 60, 'tema-02': 30 } }),
      );
      throw new Error('debió fallar');
    } catch (e: unknown) {
      if (!esErrorTipado(e)) throw e;
      expect(e.codigo).toBe(CODIGOS_ERROR.GEN_PARAMETROS_INVALIDOS);
      expect(e.metadatos?.motivo).toBe('distribucion-no-suma-100');
    }
  });

  it('acepta distribucionPorTema con tolerancia 0.5 (suma 100.4)', () => {
    const p = parsearParametrosGeneracion(
      paramsBase({ distribucionPorTema: { 'tema-01': 60.2, 'tema-02': 40.2 } }),
    );
    expect(p.distribucionPorTema).toBeDefined();
  });

  it('rechaza asignaturaId con barras (../etc/passwd)', () => {
    try {
      parsearParametrosGeneracion(paramsBase({ asignaturaId: '../etc/passwd' }));
      throw new Error('debió fallar');
    } catch (e: unknown) {
      if (!esErrorTipado(e)) throw e;
      expect(e.codigo).toBe(CODIGOS_ERROR.GEN_PARAMETROS_INVALIDOS);
    }
  });
});
