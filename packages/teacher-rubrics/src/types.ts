/**
 * @module @uni-686f6c61/teacher-rubrics/types
 *
 * Tipos canónicos de la rúbrica de evaluación (fase 11 F11-R1).
 *
 * Una rúbrica es un YAML versionado bajo
 * `data/asignaturas/<asignaturaId>/rubrics/<id>.yml` que el paquete
 * `teacher-correction` consume para puntuar entregas de alumnos.
 *
 * Reglas duras (validadas por `schema.ts`):
 *   - `criterios` no vacío.
 *   - Suma de `pesos` = 1.0 ± 0.001.
 *   - Los criterios nuevos pueden declarar categoría, entregable,
 *     evidencias, condiciones y penalizaciones para que la corrección
 *     sea observable y no una impresión general.
 *   - Por cada criterio, `descriptores` no vacío y niveles
 *     consecutivos `1..N` sin huecos.
 *   - `puntuacion` por descriptor ∈ [0, 1].
 *   - `id` coincide con `^[a-z0-9_-]{1,64}$`.
 *   - `asignaturaId` admite letras mayúsculas/minúsculas, dígitos,
 *     guión y guión bajo, para respetar IDs creados por el CLI guiado.
 *
 * @see packages/teacher-rubrics/src/schema.ts
 * @see packages/teacher-correction (consumidor en F11-C1)
 */

export interface DescriptorNivel {
  /** Nivel 1..N (1 = peor). */
  readonly nivel: number;
  /** Etiqueta humano-legible: "Insuficiente", "Aprobado", etc. */
  readonly etiqueta: string;
  /** Descripción del comportamiento esperado en este nivel. */
  readonly descripcion: string;
  /** Puntuación normalizada [0, 1] dentro del criterio. */
  readonly puntuacion: number;
}

export type CategoriaCriterio =
  | 'tecnico'
  | 'realizacion_entrega'
  | 'comunicacion_exposicion'
  | 'habilidades_transversales';

export type TipoArtefactoEvaluable =
  | 'laboratorio'
  | 'practica'
  | 'ejercicio'
  | 'pack_ejercicios'
  | 'otro';

export interface ArtefactoEvaluado {
  /** Tipo de material que se evalúa con la rúbrica. */
  readonly tipo: TipoArtefactoEvaluable;
  /** Id estable del laboratorio, práctica o ejercicio, si existe. */
  readonly id?: string;
  /** Título humano del material evaluado. */
  readonly titulo?: string;
  /** Entregables que el alumnado debe subir o presentar. */
  readonly entregablesEsperados?: ReadonlyArray<string>;
}

export interface Criterio {
  /** Id estable del criterio (slug). Regex `^[a-z0-9_-]{1,64}$`. */
  readonly id: string;
  /** Nombre humano-legible. */
  readonly nombre: string;
  /** Descripción del criterio (qué evalúa). */
  readonly descripcion: string;
  /** Bloque docente del criterio: técnico, entrega o comunicación/soft skills. */
  readonly categoria?: CategoriaCriterio;
  /** Entregable concreto donde el corrector debe buscar la evidencia. */
  readonly entregableAsociado?: string;
  /** Evidencias observables que deben aparecer en la entrega. */
  readonly evidencias?: ReadonlyArray<string>;
  /** Checklist atómico para decidir el nivel de logro. */
  readonly condicionesCumplimiento?: ReadonlyArray<string>;
  /** Reglas objetivas que limitan la nota de este criterio si aparecen. */
  readonly penalizacionesCriticas?: ReadonlyArray<string>;
  /** Instrucción breve de cómo puntuar el criterio de forma determinista. */
  readonly metodoEvaluacion?: string;
  /** Peso del criterio en la nota final ponderada [0, 1]. */
  readonly peso: number;
  /** Descriptores ordenados por nivel ascendente (1..N). */
  readonly descriptores: ReadonlyArray<DescriptorNivel>;
}

export interface MetadatosRubric {
  readonly autor?: string;
  readonly fecha?: string;
  readonly notas?: string;
}

export interface Rubric {
  /** Id estable de la rúbrica. */
  readonly id: string;
  /** Nombre humano-legible. */
  readonly nombre: string;
  /** Id de la asignatura propietaria. */
  readonly asignaturaId: string;
  /** Versión del esquema. Hoy `1` fijo. */
  readonly version: 1;
  /** Nota máxima total (típico 10 o 100). */
  readonly notaMaxima: number;
  /** Laboratorio, práctica o ejercicio al que se asocia esta rúbrica. */
  readonly artefactoEvaluado?: ArtefactoEvaluado;
  /** Criterios de evaluación. Suma de pesos = 1.0 ± 0.001. */
  readonly criterios: ReadonlyArray<Criterio>;
  /** Metadatos opcionales. */
  readonly metadatos?: MetadatosRubric;
}
