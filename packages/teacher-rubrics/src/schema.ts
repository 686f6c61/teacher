/**
 * @module @uni-686f6c61/teacher-rubrics/schema
 *
 * Validación zod estricta del shape `Rubric` (fase 11 F11-R1).
 *
 * Errores tipados emitidos:
 *   - `RUBRIC_ID_INVALIDO`: id o asignaturaId fuera del regex.
 *   - `RUBRIC_PESOS_NO_SUMAN_UNO`: |Σ pesos − 1| > 0.001.
 *   - `RUBRIC_DESCRIPTORES_INCOMPLETOS`: descriptores vacíos, niveles
 *     no consecutivos, puntuación fuera de [0, 1].
 *
 * NO se lanza `ZodError` crudo al caller: todos los fallos se
 * envuelven en `ErrorTipado` con metadatos accionables.
 */

import { CODIGOS_ERROR, ErrorTipado } from '@uni-686f6c61/core';
import { z } from 'zod';
import type { Rubric } from './types.js';

/** Tolerancia de la suma de pesos (cierre de redondeo IEEE-754). */
export const TOLERANCIA_PESOS = 0.001;

/** Regex compartida con `keystore.ts` y otros ids del repo. */
const REGEX_ID = /^[a-z0-9_-]{1,64}$/;
const REGEX_ASIGNATURA_ID = /^[a-zA-Z0-9_-]{1,64}$/;
const TextoAtomicoSchema = z.string().min(1).max(512);
const CategoriaCriterioSchema = z.enum([
  'tecnico',
  'realizacion_entrega',
  'comunicacion_exposicion',
  'habilidades_transversales',
]);
const TipoArtefactoEvaluableSchema = z.enum([
  'laboratorio',
  'practica',
  'ejercicio',
  'pack_ejercicios',
  'otro',
]);

// ---------- Schemas base (sin validaciones cruzadas) -----------------

const DescriptorSchema = z
  .object({
    nivel: z.number().int().positive(),
    etiqueta: z.string().min(1).max(64),
    descripcion: z.string().min(1).max(2048),
    puntuacion: z.number().min(0).max(1),
  })
  .strict();

const CriterioSchema = z
  .object({
    id: z.string().regex(REGEX_ID, { message: 'id criterio no cumple ^[a-z0-9_-]{1,64}$' }),
    nombre: z.string().min(1).max(128),
    descripcion: z.string().min(1).max(2048),
    categoria: CategoriaCriterioSchema.optional(),
    entregableAsociado: z.string().min(1).max(256).optional(),
    evidencias: z.array(TextoAtomicoSchema).min(1).max(6).optional(),
    condicionesCumplimiento: z.array(TextoAtomicoSchema).min(1).max(8).optional(),
    penalizacionesCriticas: z.array(TextoAtomicoSchema).max(6).optional(),
    metodoEvaluacion: z.string().min(1).max(1024).optional(),
    peso: z.number().min(0).max(1),
    descriptores: z.array(DescriptorSchema),
  })
  .strict();

const ArtefactoEvaluadoSchema = z
  .object({
    tipo: TipoArtefactoEvaluableSchema,
    id: z.string().min(1).max(128).optional(),
    titulo: z.string().min(1).max(256).optional(),
    entregablesEsperados: z.array(TextoAtomicoSchema).min(1).max(12).optional(),
  })
  .strict();

const MetadatosSchema = z
  .object({
    autor: z.string().max(128).optional(),
    fecha: z.string().max(32).optional(),
    notas: z.string().max(2048).optional(),
  })
  .strict();

const RubricRawSchema = z
  .object({
    id: z.string(),
    nombre: z.string().min(1).max(128),
    asignaturaId: z.string(),
    version: z.literal(1),
    notaMaxima: z.number().positive().max(1000),
    artefactoEvaluado: ArtefactoEvaluadoSchema.optional(),
    criterios: z.array(CriterioSchema),
    metadatos: MetadatosSchema.optional(),
  })
  .strict();

// ---------- Validaciones cruzadas con error tipado -------------------

function validarIds(raw: { id: string; asignaturaId: string }): void {
  if (!REGEX_ID.test(raw.id)) {
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.RUBRIC_ID_INVALIDO,
      mensaje: `Id de rúbrica inválido: "${raw.id}".`,
      metadatos: { campo: 'id', valor: raw.id, regex: REGEX_ID.source },
    });
  }
  if (!REGEX_ASIGNATURA_ID.test(raw.asignaturaId)) {
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.RUBRIC_ID_INVALIDO,
      mensaje: `asignaturaId inválido: "${raw.asignaturaId}".`,
      metadatos: {
        campo: 'asignaturaId',
        valor: raw.asignaturaId,
        regex: REGEX_ASIGNATURA_ID.source,
      },
    });
  }
}

function validarPesos(criterios: ReadonlyArray<{ id: string; peso: number }>): void {
  if (criterios.length === 0) {
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.RUBRIC_DESCRIPTORES_INCOMPLETOS,
      mensaje: 'La rúbrica no tiene criterios.',
      metadatos: { motivo: 'criterios-vacio' },
    });
  }
  let suma = 0;
  for (const c of criterios) suma += c.peso;
  // Comparación inclusiva: `<=` en lugar de `<`. Esto evita el efecto
  // de redondeo IEEE-754 donde `|0.999 - 1| = 0.0010000000000000009`
  // (técnicamente >0.001 por una ulp). Aceptar 0.001 exacto + epsilon
  // de máquina es lo que cualquier profesor espera al escribir
  // "tolerancia 0.001" en un YAML.
  const epsilon = Number.EPSILON * 16; // ~3.5e-15: holgura por agrupación
  if (Math.abs(suma - 1) > TOLERANCIA_PESOS + epsilon) {
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.RUBRIC_PESOS_NO_SUMAN_UNO,
      mensaje: `Los pesos de los criterios suman ${suma.toFixed(4)}, no 1.0 (tolerancia ${String(TOLERANCIA_PESOS)}).`,
      metadatos: {
        pesosSumados: suma,
        tolerancia: TOLERANCIA_PESOS,
        criteriosIds: criterios.map((c) => c.id),
      },
    });
  }
}

function validarDescriptoresCriterio(criterio: {
  id: string;
  descriptores: ReadonlyArray<{ nivel: number; puntuacion: number }>;
}): void {
  const ds = criterio.descriptores;
  if (ds.length === 0) {
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.RUBRIC_DESCRIPTORES_INCOMPLETOS,
      mensaje: `Criterio "${criterio.id}" no tiene descriptores.`,
      metadatos: { criterioId: criterio.id, motivo: 'descriptores-vacio' },
    });
  }
  // Niveles ordenados + consecutivos 1..N.
  const niveles = [...ds.map((d) => d.nivel)].sort((a, b) => a - b);
  for (let i = 0; i < niveles.length; i++) {
    if (niveles[i] !== i + 1) {
      throw new ErrorTipado({
        codigo: CODIGOS_ERROR.RUBRIC_DESCRIPTORES_INCOMPLETOS,
        mensaje:
          `Criterio "${criterio.id}": los niveles deben ser 1..N consecutivos. ` +
          `Recibido: ${niveles.join(', ')}.`,
        metadatos: { criterioId: criterio.id, niveles, motivo: 'niveles-no-consecutivos' },
      });
    }
  }
}

// ---------- API pública ---------------------------------------------

/**
 * Valida y normaliza un objeto desconocido como `Rubric`. Lanza
 * `ErrorTipado` con código específico ante cualquier violación del
 * esquema o de las reglas cruzadas (pesos, niveles).
 */
export function parsearRubric(raw: unknown): Rubric {
  let parsed: z.infer<typeof RubricRawSchema>;
  try {
    parsed = RubricRawSchema.parse(raw);
  } catch (causa: unknown) {
    // ZodError u otro: lo convertimos en ErrorTipado genérico.
    // Heurística: si el campo causante es id/asignaturaId/criterios
    // se reasigna al código específico en la pasada cruzada.
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.RUBRIC_DESCRIPTORES_INCOMPLETOS,
      mensaje: 'La rúbrica no cumple el esquema base.',
      metadatos: {
        motivo: 'schema-base',
        detalle: causa instanceof Error ? causa.message.slice(0, 512) : String(causa).slice(0, 512),
      },
      causa,
    });
  }

  // Validaciones cruzadas (las que zod no expresa cómodamente).
  validarIds(parsed);
  validarPesos(parsed.criterios);
  for (const criterio of parsed.criterios) {
    validarDescriptoresCriterio(criterio);
  }

  return parsed as Rubric;
}

/**
 * Type guard ligero para callers que ya tienen el objeto tipado y
 * quieren confirmar invariantes en runtime (por ejemplo, tras un
 * `cargarRubric`).
 */
export function validarRubric(r: Rubric): boolean {
  try {
    parsearRubric(r as unknown);
    return true;
  } catch {
    return false;
  }
}
