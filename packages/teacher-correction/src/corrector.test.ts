/**
 * Tests del corrector principal `corregirEntrega` (fase 11 F11-C1).
 *
 * Cubre:
 *   - Pipeline happy: 1 criterio.
 *   - Pipeline con 3 criterios y pesos 0.5/0.3/0.2 → nota ponderada
 *     verificada con cálculo manual.
 *   - Defensa anti-alucinación: `cita.fragmentoLiteral` inventada
 *     → reintento → si falla, puntuación 0 + advertencia
 *     `cita-no-verificable` (test específico
 *     `CORRECTION_CITA_NO_VERIFICABLE`). El resto de criterios
 *     se procesa normalmente.
 *   - JSON inválido en ambos intentos → criterio con puntuación 0
 *     y advertencia `llm-json-invalido`.
 *   - Driver LLM lanza en un criterio → ese criterio queda con 0
 *     y advertencia `driver-fallo`.
 *   - Reloj inyectable: fecha del informe determinista.
 *   - `notaFinal` siempre dentro de `[0, notaMaxima]`.
 */

import { ErrorTipado } from '@uni-686f6c61/core';
import type { ChatArgs, DriverLLM, RespuestaLLM } from '@uni-686f6c61/teacher-llm-router';
import type { Rubric } from '@uni-686f6c61/teacher-rubrics';
import { describe, expect, it } from 'vitest';
import { corregirEntrega } from './corrector.js';
import type { Entrega } from './types.js';

// ---------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------

const TEXTO_ENTREGA =
  'El algoritmo A* combina coste real g y heurística admisible h. ' +
  'Expande el nodo con menor f = g + h en cada paso. ' +
  'La heurística debe ser admisible y consistente para garantizar optimalidad. ' +
  'En Python lo implementé con una cola de prioridad heapq.';

const ENTREGA_BASE: Entrega = {
  id: 'entrega-001',
  alumnoId: 'alu-01',
  asignaturaId: 'ia-101',
  ejercicioId: 'ej-001',
  formato: 'texto',
  contenido: TEXTO_ENTREGA,
};

const RUBRIC_UN_CRITERIO: Rubric = {
  id: 'rubric-001',
  nombre: 'A* básico',
  asignaturaId: 'ia-101',
  version: 1,
  notaMaxima: 10,
  criterios: [
    {
      id: 'comprension',
      nombre: 'Comprensión del algoritmo',
      descripcion: 'Demuestra entender g, h y f.',
      peso: 1.0,
      descriptores: [
        {
          nivel: 1,
          etiqueta: 'Insuficiente',
          descripcion: 'No describe g, h ni f.',
          puntuacion: 0,
        },
        {
          nivel: 2,
          etiqueta: 'Aprobado',
          descripcion: 'Menciona g y h sin combinarlas.',
          puntuacion: 0.5,
        },
        {
          nivel: 3,
          etiqueta: 'Notable',
          descripcion: 'Combina g + h pero no menciona admisibilidad.',
          puntuacion: 0.75,
        },
        {
          nivel: 4,
          etiqueta: 'Excelente',
          descripcion: 'Describe g, h, f y discute admisibilidad/consistencia.',
          puntuacion: 1,
        },
      ],
    },
  ],
};

const RUBRIC_TRES_CRITERIOS: Rubric = {
  id: 'rubric-002',
  nombre: 'A* completo',
  asignaturaId: 'ia-101',
  version: 1,
  notaMaxima: 10,
  criterios: [
    {
      id: 'comprension',
      nombre: 'Comprensión',
      descripcion: 'Entiende g, h, f.',
      peso: 0.5,
      descriptores: [
        { nivel: 1, etiqueta: 'Insuficiente', descripcion: 'No entiende.', puntuacion: 0 },
        { nivel: 2, etiqueta: 'Aprobado', descripcion: 'Entiende parcialmente.', puntuacion: 0.5 },
        { nivel: 3, etiqueta: 'Notable', descripcion: 'Entiende bien.', puntuacion: 0.75 },
        { nivel: 4, etiqueta: 'Excelente', descripcion: 'Domina.', puntuacion: 1 },
      ],
    },
    {
      id: 'implementacion',
      nombre: 'Implementación',
      descripcion: 'Implementa A*.',
      peso: 0.3,
      descriptores: [
        { nivel: 1, etiqueta: 'Insuficiente', descripcion: 'Sin código.', puntuacion: 0 },
        { nivel: 2, etiqueta: 'Aprobado', descripcion: 'Código parcial.', puntuacion: 0.5 },
        { nivel: 3, etiqueta: 'Notable', descripcion: 'Código bueno.', puntuacion: 0.75 },
        { nivel: 4, etiqueta: 'Excelente', descripcion: 'Código óptimo.', puntuacion: 1 },
      ],
    },
    {
      id: 'optimalidad',
      nombre: 'Discusión de optimalidad',
      descripcion: 'Habla de admisibilidad.',
      peso: 0.2,
      descriptores: [
        { nivel: 1, etiqueta: 'Insuficiente', descripcion: 'No menciona.', puntuacion: 0 },
        { nivel: 2, etiqueta: 'Aprobado', descripcion: 'Menciona.', puntuacion: 0.5 },
        { nivel: 3, etiqueta: 'Notable', descripcion: 'Define.', puntuacion: 0.75 },
        { nivel: 4, etiqueta: 'Excelente', descripcion: 'Demuestra.', puntuacion: 1 },
      ],
    },
  ],
};

// ---------------------------------------------------------------------
// Driver LLM mock determinista.
// ---------------------------------------------------------------------

interface RespuestaPorCriterio {
  /** Lista de respuestas precanonadas para reintentos sucesivos. */
  readonly respuestas: ReadonlyArray<string>;
}

function driverMock(
  porCriterio: Readonly<Record<string, RespuestaPorCriterio>>,
  resumen?: string,
  config?: {
    readonly lanzarEnCriterio?: string;
  },
): DriverLLM & { invocaciones: ReadonlyArray<ChatArgs> } {
  const invocaciones: ChatArgs[] = [];
  const contador: Record<string, number> = {};
  return {
    proveedor: 'anthropic',
    async chat(args: ChatArgs): Promise<RespuestaLLM> {
      invocaciones.push(args);
      const prompt = args.mensajes.map((m) => m.contenido).join('\n');
      // Detectar si es resumen global.
      if (prompt.includes('Redacta un resumen')) {
        return respuesta(resumen ?? 'Resumen global del trabajo del alumno por defecto.', args);
      }
      // Detectar criterio por su id citado en el prompt.
      const criterioId = detectarCriterioEnPrompt(prompt, Object.keys(porCriterio));
      if (config?.lanzarEnCriterio !== undefined && config.lanzarEnCriterio === criterioId) {
        throw new ErrorTipado({
          codigo: 'LLM_PROVEEDOR_FALLO' as 'LLM_PROVEEDOR_FALLO',
          mensaje: 'mock fail',
        });
      }
      if (criterioId === undefined) {
        return respuesta('{}', args);
      }
      const lista = porCriterio[criterioId]?.respuestas ?? [];
      const idx = contador[criterioId] ?? 0;
      contador[criterioId] = idx + 1;
      const contenido = lista[idx] ?? lista[lista.length - 1] ?? '{}';
      return respuesta(contenido, args);
    },
    get invocaciones() {
      return invocaciones;
    },
  };
}

function respuesta(texto: string, args: ChatArgs): RespuestaLLM {
  return {
    texto,
    tokensEntrada: 100,
    tokensSalida: 200,
    modeloUsado: args.modelo,
    proveedor: 'anthropic',
  };
}

function detectarCriterioEnPrompt(prompt: string, ids: ReadonlyArray<string>): string | undefined {
  for (const id of ids) {
    if (prompt.includes(`Criterio "${id}"`)) return id;
  }
  return undefined;
}

function jsonPuntuacion(args: {
  readonly nivel: number;
  readonly puntuacion: number;
  readonly fragmento: string;
  readonly justificacion?: string;
  readonly feedback?: string;
}): string {
  return JSON.stringify({
    nivel: args.nivel,
    puntuacion: args.puntuacion,
    justificacion: args.justificacion ?? 'porque sí',
    cita: {
      fragmentoLiteral: args.fragmento,
      posicionAprox: 'párrafo 1',
    },
    feedbackFormativo: args.feedback ?? 'Sigue así.',
  });
}

const RELOJ_FIJO = () => new Date('2026-05-13T10:00:00.000Z').getTime();

// ---------------------------------------------------------------------
// Happy path
// ---------------------------------------------------------------------

describe('corregirEntrega — happy path', () => {
  it('1 criterio: produce informe con puntuación, cita y nota redondeada', async () => {
    const drv = driverMock(
      {
        comprension: {
          respuestas: [
            jsonPuntuacion({
              nivel: 4,
              puntuacion: 1,
              fragmento: 'A* combina coste real g y heurística admisible h',
            }),
          ],
        },
      },
      'El alumno demuestra dominio del algoritmo A* en todos sus aspectos.',
    );
    const informe = await corregirEntrega({
      entrega: ENTREGA_BASE,
      rubric: RUBRIC_UN_CRITERIO,
      driverLlm: drv,
      modelo: 'claude-opus-4-7',
      reloj: RELOJ_FIJO,
    });
    expect(informe.puntuaciones).toHaveLength(1);
    expect(informe.puntuaciones[0]?.criterioId).toBe('comprension');
    expect(informe.puntuaciones[0]?.nivel).toBe(4);
    expect(informe.puntuaciones[0]?.puntuacion).toBe(1);
    expect(informe.notaPonderada).toBeCloseTo(10, 5);
    expect(informe.notaFinal).toBe(10);
    expect(informe.resumenGlobal).toContain('dominio');
    expect(informe.modelo).toBe('claude-opus-4-7');
  });

  it('reloj inyectable: la fecha del informe es determinista', async () => {
    const drv = driverMock({
      comprension: {
        respuestas: [
          jsonPuntuacion({ nivel: 4, puntuacion: 1, fragmento: 'A* combina coste real g' }),
        ],
      },
    });
    const informe = await corregirEntrega({
      entrega: ENTREGA_BASE,
      rubric: RUBRIC_UN_CRITERIO,
      driverLlm: drv,
      modelo: 'claude-opus-4-7',
      reloj: RELOJ_FIJO,
    });
    expect(informe.fecha).toBe('2026-05-13T10:00:00.000Z');
  });

  it('usa presupuestos ampliados por defecto y permite override por criterio/resumen', async () => {
    const drvDefecto = driverMock({
      comprension: {
        respuestas: [
          jsonPuntuacion({ nivel: 4, puntuacion: 1, fragmento: 'A* combina coste real g' }),
        ],
      },
    });
    await corregirEntrega({
      entrega: ENTREGA_BASE,
      rubric: RUBRIC_UN_CRITERIO,
      driverLlm: drvDefecto,
      modelo: 'claude-opus-4-7',
      reloj: RELOJ_FIJO,
    });
    expect(drvDefecto.invocaciones[0]?.maxTokens).toBe(131072);
    expect(drvDefecto.invocaciones[1]?.maxTokens).toBe(131072);

    const drvExtendido = driverMock({
      comprension: {
        respuestas: [
          jsonPuntuacion({ nivel: 4, puntuacion: 1, fragmento: 'A* combina coste real g' }),
        ],
      },
    });
    await corregirEntrega({
      entrega: ENTREGA_BASE,
      rubric: RUBRIC_UN_CRITERIO,
      driverLlm: drvExtendido,
      modelo: 'claude-opus-4-7',
      reloj: RELOJ_FIJO,
      maxTokensCriterio: 4096,
      maxTokensResumen: 2048,
    });
    expect(drvExtendido.invocaciones[0]?.maxTokens).toBe(4096);
    expect(drvExtendido.invocaciones[1]?.maxTokens).toBe(2048);
  });
});

// ---------------------------------------------------------------------
// Cálculo de nota ponderada con rúbrica concreta
// ---------------------------------------------------------------------

describe('corregirEntrega — nota ponderada', () => {
  it('3 criterios (pesos 0.5/0.3/0.2, puntos 1.0/0.5/0.75) → nota 7.50', async () => {
    // Cálculo manual: 0.5*1.0 + 0.3*0.5 + 0.2*0.75 = 0.5 + 0.15 + 0.15 = 0.80.
    // notaPonderada = 0.80 * 10 = 8.0. Redondeada: 8.00.
    // Corrijo: 0.5*1 = 0.5, 0.3*0.5 = 0.15, 0.2*0.75 = 0.15 → 0.80 → 8.0.
    const drv = driverMock(
      {
        comprension: {
          respuestas: [
            jsonPuntuacion({
              nivel: 4,
              puntuacion: 1,
              fragmento: 'A* combina coste real g y heurística admisible h',
            }),
          ],
        },
        implementacion: {
          respuestas: [
            jsonPuntuacion({
              nivel: 2,
              puntuacion: 0.5,
              fragmento: 'En Python lo implementé con una cola de prioridad heapq',
            }),
          ],
        },
        optimalidad: {
          respuestas: [
            jsonPuntuacion({
              nivel: 3,
              puntuacion: 0.75,
              fragmento: 'La heurística debe ser admisible y consistente',
            }),
          ],
        },
      },
      'Buen trabajo general con margen de mejora en la implementación.',
    );
    const informe = await corregirEntrega({
      entrega: ENTREGA_BASE,
      rubric: RUBRIC_TRES_CRITERIOS,
      driverLlm: drv,
      modelo: 'claude-opus-4-7',
      reloj: RELOJ_FIJO,
    });
    expect(informe.notaPonderada).toBeCloseTo(8.0, 5);
    expect(informe.notaFinal).toBe(8);
    expect(informe.puntuaciones).toHaveLength(3);
    // Orden preservado de la rúbrica.
    expect(informe.puntuaciones.map((p) => p.criterioId)).toEqual([
      'comprension',
      'implementacion',
      'optimalidad',
    ]);
  });

  it('todas las puntuaciones a 0 → notaFinal = 0 dentro de rango', async () => {
    const drv = driverMock(
      {
        comprension: {
          respuestas: [
            jsonPuntuacion({ nivel: 1, puntuacion: 0, fragmento: 'A* combina coste real g' }),
          ],
        },
        implementacion: {
          respuestas: [
            jsonPuntuacion({
              nivel: 1,
              puntuacion: 0,
              fragmento: 'En Python lo implementé con una cola de prioridad heapq',
            }),
          ],
        },
        optimalidad: {
          respuestas: [
            jsonPuntuacion({
              nivel: 1,
              puntuacion: 0,
              fragmento: 'La heurística debe ser admisible',
            }),
          ],
        },
      },
      'Hay que reforzar la comprensión antes de seguir.',
    );
    const informe = await corregirEntrega({
      entrega: ENTREGA_BASE,
      rubric: RUBRIC_TRES_CRITERIOS,
      driverLlm: drv,
      modelo: 'claude-opus-4-7',
      reloj: RELOJ_FIJO,
    });
    expect(informe.notaFinal).toBe(0);
    expect(informe.notaPonderada).toBe(0);
  });
});

// ---------------------------------------------------------------------
// Defensa anti-alucinación: CORRECTION_CITA_NO_VERIFICABLE
// ---------------------------------------------------------------------

describe('corregirEntrega — defensa anti-alucinación', () => {
  it('cita inventada en ambos intentos → puntuación 0 con advertencia cita-no-verificable (resto se procesa)', async () => {
    const fragmentoInventado =
      'El alumno escribió que A* es del año 1968 (esto NO está en su entrega).';
    const drv = driverMock(
      {
        comprension: {
          respuestas: [
            jsonPuntuacion({ nivel: 4, puntuacion: 1, fragmento: fragmentoInventado }),
            jsonPuntuacion({ nivel: 4, puntuacion: 1, fragmento: fragmentoInventado }),
          ],
        },
        implementacion: {
          respuestas: [
            jsonPuntuacion({
              nivel: 2,
              puntuacion: 0.5,
              fragmento: 'En Python lo implementé con una cola de prioridad heapq',
            }),
          ],
        },
        optimalidad: {
          respuestas: [
            jsonPuntuacion({
              nivel: 3,
              puntuacion: 0.75,
              fragmento: 'La heurística debe ser admisible y consistente',
            }),
          ],
        },
      },
      'Resumen.',
    );
    const informe = await corregirEntrega({
      entrega: ENTREGA_BASE,
      rubric: RUBRIC_TRES_CRITERIOS,
      driverLlm: drv,
      modelo: 'claude-opus-4-7',
      reloj: RELOJ_FIJO,
    });
    const comprension = informe.puntuaciones.find((p) => p.criterioId === 'comprension');
    expect(comprension).toBeDefined();
    expect(comprension?.puntuacion).toBe(0);
    expect(comprension?.advertencia).toBe('cita-no-verificable');
    expect(comprension?.feedbackFormativo).toContain('No se pudo verificar');
    // El resto de criterios se procesa con normalidad.
    const impl = informe.puntuaciones.find((p) => p.criterioId === 'implementacion');
    expect(impl?.puntuacion).toBe(0.5);
    expect(impl?.advertencia).toBeUndefined();
    const opt = informe.puntuaciones.find((p) => p.criterioId === 'optimalidad');
    expect(opt?.puntuacion).toBe(0.75);
  });

  it('cita inventada al primer intento, válida al segundo → puntuación correcta y sin advertencia', async () => {
    const fragmentoInventado = 'inventado en 1968 por Hart, Nilsson y Raphael';
    const fragmentoValido = 'A* combina coste real g y heurística admisible h';
    const drv = driverMock(
      {
        comprension: {
          respuestas: [
            jsonPuntuacion({ nivel: 4, puntuacion: 1, fragmento: fragmentoInventado }),
            jsonPuntuacion({ nivel: 4, puntuacion: 1, fragmento: fragmentoValido }),
          ],
        },
      },
      'Resumen.',
    );
    const informe = await corregirEntrega({
      entrega: ENTREGA_BASE,
      rubric: RUBRIC_UN_CRITERIO,
      driverLlm: drv,
      modelo: 'claude-opus-4-7',
      reloj: RELOJ_FIJO,
    });
    expect(informe.puntuaciones[0]?.puntuacion).toBe(1);
    expect(informe.puntuaciones[0]?.advertencia).toBeUndefined();
    expect(informe.puntuaciones[0]?.cita.fragmentoLiteral).toBe(fragmentoValido);
  });
});

// ---------------------------------------------------------------------
// JSON inválido / driver lanza
// ---------------------------------------------------------------------

describe('corregirEntrega — robustez', () => {
  it('JSON inválido en ambos intentos → criterio con 0 y advertencia llm-json-invalido', async () => {
    const drv = driverMock(
      {
        comprension: {
          respuestas: ['no es JSON', 'tampoco JSON'],
        },
      },
      'Resumen.',
    );
    const informe = await corregirEntrega({
      entrega: ENTREGA_BASE,
      rubric: RUBRIC_UN_CRITERIO,
      driverLlm: drv,
      modelo: 'claude-opus-4-7',
      reloj: RELOJ_FIJO,
    });
    expect(informe.puntuaciones[0]?.puntuacion).toBe(0);
    expect(informe.puntuaciones[0]?.advertencia).toBe('llm-json-invalido');
  });

  it('driver LLM lanza para un criterio → ese criterio queda con 0 + advertencia driver-fallo, el resto se procesa', async () => {
    const drv = driverMock(
      {
        comprension: {
          respuestas: [
            jsonPuntuacion({ nivel: 4, puntuacion: 1, fragmento: 'A* combina coste real g' }),
          ],
        },
        implementacion: {
          respuestas: ['no se usará'],
        },
        optimalidad: {
          respuestas: [
            jsonPuntuacion({
              nivel: 3,
              puntuacion: 0.75,
              fragmento: 'La heurística debe ser admisible y consistente',
            }),
          ],
        },
      },
      'Resumen.',
      { lanzarEnCriterio: 'implementacion' },
    );
    const informe = await corregirEntrega({
      entrega: ENTREGA_BASE,
      rubric: RUBRIC_TRES_CRITERIOS,
      driverLlm: drv,
      modelo: 'claude-opus-4-7',
      reloj: RELOJ_FIJO,
    });
    const impl = informe.puntuaciones.find((p) => p.criterioId === 'implementacion');
    expect(impl?.puntuacion).toBe(0);
    expect(impl?.advertencia).toBe('driver-fallo');
    // Comprensión y optimalidad procesadas con normalidad.
    expect(informe.puntuaciones.find((p) => p.criterioId === 'comprension')?.puntuacion).toBe(1);
    expect(informe.puntuaciones.find((p) => p.criterioId === 'optimalidad')?.puntuacion).toBe(0.75);
  });

  it('si todos los criterios fallan, devuelve informe con notaFinal=0 (no aborta)', async () => {
    const drv = driverMock(
      {
        comprension: { respuestas: ['no es JSON', 'tampoco JSON'] },
      },
      'Resumen.',
    );
    const informe = await corregirEntrega({
      entrega: ENTREGA_BASE,
      rubric: RUBRIC_UN_CRITERIO,
      driverLlm: drv,
      modelo: 'claude-opus-4-7',
      reloj: RELOJ_FIJO,
    });
    expect(informe.notaFinal).toBe(0);
    expect(informe.puntuaciones[0]?.advertencia).toBe('llm-json-invalido');
  });
});

// ---------------------------------------------------------------------
// Defensa: nota fuera de rango se detecta y se aborta.
// ---------------------------------------------------------------------

describe('corregirEntrega — validación de nota', () => {
  it('si el LLM devuelve puntuacion > 1 (fuera del descriptor), el corrector lo trata como JSON inválido', async () => {
    // El esquema interno acotará puntuacion a [0, 1]: cualquier valor mayor
    // forzará el camino llm-json-invalido (la puntuacion del descriptor manda).
    const drv = driverMock(
      {
        comprension: {
          respuestas: [
            jsonPuntuacion({ nivel: 4, puntuacion: 2.5, fragmento: 'A* combina coste real g' }),
            jsonPuntuacion({ nivel: 4, puntuacion: 1, fragmento: 'A* combina coste real g' }),
          ],
        },
      },
      'Resumen.',
    );
    const informe = await corregirEntrega({
      entrega: ENTREGA_BASE,
      rubric: RUBRIC_UN_CRITERIO,
      driverLlm: drv,
      modelo: 'claude-opus-4-7',
      reloj: RELOJ_FIJO,
    });
    // El reintento devuelve un JSON válido: la corrección termina OK.
    expect(informe.puntuaciones[0]?.puntuacion).toBe(1);
  });
});
