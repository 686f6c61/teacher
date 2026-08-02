/**
 * @module @uni-686f6c61/teacher-generation/schema
 *
 * Validación zod de `Ejercicio` (discriminator por `tipo`) y de
 * `ParametrosGeneracion` (fase 11 F11-G1).
 *
 * Reglas duras por tipo:
 *   - Opción única: exactamente 4 opciones, ids únicos en
 *     {A,B,C,D}, exactamente 1 correcta.
 *   - Pregunta abierta: 3..5 puntos clave.
 *   - Problema de cálculo: `pasos` no vacío.
 *   - Código: `casosPrueba` no vacío, `lenguaje` en whitelist.
 *
 * Cita: `fragmentoLiteral` ∈ [1..300] chars.
 *
 * Errores se emiten como `ErrorTipado(GEN_*)`. zod base lanza
 * `ZodError`; lo envolvemos en `GEN_LLM_JSON_INVALIDO` con metadatos.
 */

import { CODIGOS_ERROR, ErrorTipado } from '@uni-686f6c61/core';
import { z } from 'zod';
import type { Ejercicio, ParametrosGeneracion } from './types.js';

const REGEX_ID = /^[a-zA-Z0-9_-]{1,64}$/;

const IDS_OPCION = ['A', 'B', 'C', 'D'] as const;

// ---------- CitaChunk ----------------------------------------------

const CitaSchema = z
  .object({
    chunkId: z.string().min(1).max(128),
    fragmentoLiteral: z.string().min(1).max(300),
    fuente: z.string().min(1).max(256),
  })
  .strict();

// ---------- OpcionMultiple ----------------------------------------

const OpcionMultipleSchema = z
  .object({
    id: z.enum(IDS_OPCION),
    texto: z.string().min(1).max(512),
    correcta: z.boolean(),
    explicacion: z.string().max(1024).optional(),
  })
  .strict();

// ---------- Base común --------------------------------------------

const baseFields = {
  id: z.string().regex(REGEX_ID),
  enunciado: z.string().min(1).max(4096),
  cita: CitaSchema,
  dificultad: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4), z.literal(5)]),
  temaSugerido: z.string().max(128).optional(),
};

// ---------- Schemas por tipo --------------------------------------

const EjercicioOpcionMultipleSchema = z
  .object({
    ...baseFields,
    tipo: z.literal('test_opcion_multiple'),
    opciones: z.array(OpcionMultipleSchema).length(4),
  })
  .strict();

const EjercicioPreguntaAbiertaSchema = z
  .object({
    ...baseFields,
    tipo: z.literal('pregunta_abierta'),
    respuestaModelo: z.string().min(1).max(12_000),
    puntosClave: z.array(z.string().min(1).max(512)).min(3).max(5),
  })
  .strict();

const EjercicioProblemaCalculoSchema = z
  .object({
    ...baseFields,
    tipo: z.literal('problema_calculo'),
    enunciadoFormal: z.string().min(1).max(2048),
    solucion: z.string().min(1).max(8192),
    pasos: z.array(z.string().min(1).max(2048)).min(1),
  })
  .strict();

const CasoPruebaSchema = z
  .object({
    entrada: z.string().min(0).max(4096),
    salida: z.string().min(0).max(4096),
  })
  .strict();

const EjercicioCodigoSchema = z
  .object({
    ...baseFields,
    tipo: z.literal('ejercicio_codigo'),
    lenguaje: z.enum(['python', 'typescript', 'java', 'cpp']),
    codigoInicial: z.string().max(8192).optional(),
    solucion: z.string().min(1).max(32_768),
    casosPrueba: z.array(CasoPruebaSchema).min(1),
  })
  .strict();

const EjercicioSchema = z.discriminatedUnion('tipo', [
  EjercicioOpcionMultipleSchema,
  EjercicioPreguntaAbiertaSchema,
  EjercicioProblemaCalculoSchema,
  EjercicioCodigoSchema,
]);

// ---------- Validación cruzada por tipo ---------------------------

function validarCruzadasOpcionMultiple(e: z.infer<typeof EjercicioOpcionMultipleSchema>): void {
  // 1) Ids únicos.
  const ids = new Set(e.opciones.map((o) => o.id));
  if (ids.size !== 4) {
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.GEN_LLM_JSON_INVALIDO,
      mensaje: 'Las opciones deben tener ids únicos en {A, B, C, D}.',
      metadatos: {
        motivo: 'opciones-ids-no-unicos',
        ejercicioId: e.id,
        idsRecibidos: e.opciones.map((o) => o.id),
      },
    });
  }
  // 2) Exactamente 1 correcta.
  const correctas = e.opciones.filter((o) => o.correcta).length;
  if (correctas !== 1) {
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.GEN_LLM_JSON_INVALIDO,
      mensaje: `Debe haber exactamente una opción correcta, encontradas ${String(correctas)}.`,
      metadatos: {
        motivo: 'opciones-sin-correcta-unica',
        ejercicioId: e.id,
        correctas,
      },
    });
  }
}

// ---------- API pública ------------------------------------------

/**
 * Valida un objeto desconocido como `Ejercicio`. Lanza
 * `ErrorTipado(GEN_LLM_JSON_INVALIDO)` ante cualquier fallo,
 * preservando el detalle como metadatos.
 */
export function parsearEjercicio(raw: unknown): Ejercicio {
  let parsed: z.infer<typeof EjercicioSchema>;
  try {
    parsed = EjercicioSchema.parse(raw);
  } catch (causa: unknown) {
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.GEN_LLM_JSON_INVALIDO,
      mensaje: 'El ejercicio no cumple el esquema base.',
      metadatos: {
        motivo: 'schema-base',
        detalle: causa instanceof Error ? causa.message.slice(0, 512) : String(causa).slice(0, 512),
      },
      causa,
    });
  }
  if (parsed.tipo === 'test_opcion_multiple') {
    validarCruzadasOpcionMultiple(parsed);
  }
  return parsed as Ejercicio;
}

// ---------- ParametrosGeneracion ---------------------------------

const ParametrosSchema = z
  .object({
    asignaturaId: z.string(),
    numEjercicios: z.number().int().min(1).max(50),
    tipos: z
      .array(
        z.enum([
          'test_opcion_multiple',
          'pregunta_abierta',
          'problema_calculo',
          'ejercicio_codigo',
        ]),
      )
      .min(1),
    distribucionPorTema: z.record(z.string(), z.number().min(0).max(100)).optional(),
    dificultadMin: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4), z.literal(5)]),
    dificultadMax: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4), z.literal(5)]),
    idioma: z.literal('es-ES').optional(),
  })
  .strict();

/** Tolerancia inclusiva para la suma del mapa de distribución por tema. */
export const TOLERANCIA_DISTRIBUCION = 0.5;

export function parsearParametrosGeneracion(raw: unknown): ParametrosGeneracion {
  let parsed: z.infer<typeof ParametrosSchema>;
  try {
    parsed = ParametrosSchema.parse(raw);
  } catch (causa: unknown) {
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.GEN_PARAMETROS_INVALIDOS,
      mensaje: 'Los parámetros de generación no cumplen el esquema base.',
      metadatos: {
        motivo: 'schema-base',
        detalle: causa instanceof Error ? causa.message.slice(0, 512) : String(causa).slice(0, 512),
      },
      causa,
    });
  }
  // Validaciones cruzadas.
  if (!REGEX_ID.test(parsed.asignaturaId)) {
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.GEN_PARAMETROS_INVALIDOS,
      mensaje: `asignaturaId inválido: "${parsed.asignaturaId}".`,
      metadatos: {
        motivo: 'asignaturaId-invalido',
        valor: parsed.asignaturaId,
        regex: REGEX_ID.source,
      },
    });
  }
  if (parsed.dificultadMin > parsed.dificultadMax) {
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.GEN_PARAMETROS_INVALIDOS,
      mensaje: `dificultadMin (${String(parsed.dificultadMin)}) > dificultadMax (${String(parsed.dificultadMax)}).`,
      metadatos: {
        motivo: 'dificultadMin-mayor-que-Max',
        dificultadMin: parsed.dificultadMin,
        dificultadMax: parsed.dificultadMax,
      },
    });
  }
  if (parsed.distribucionPorTema !== undefined) {
    const valores = Object.values(parsed.distribucionPorTema);
    const suma = valores.reduce((a, b) => a + b, 0);
    if (Math.abs(suma - 100) > TOLERANCIA_DISTRIBUCION + Number.EPSILON * 16) {
      throw new ErrorTipado({
        codigo: CODIGOS_ERROR.GEN_PARAMETROS_INVALIDOS,
        mensaje: `distribucionPorTema suma ${suma.toFixed(2)}, no 100.`,
        metadatos: {
          motivo: 'distribucion-no-suma-100',
          suma,
          tolerancia: TOLERANCIA_DISTRIBUCION,
        },
      });
    }
  }
  return parsed as ParametrosGeneracion;
}
