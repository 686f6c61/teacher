/**
 * @module @uni-686f6c61/teacher-correction/types
 *
 * Tipos canónicos del pipeline de corrección de entregas (fase 11
 * F11-C1).
 *
 * Pipeline: `Entrega` → extracción de texto → `corregirEntrega` por
 * criterio → `InformeCorreccion` exportable a Markdown y JSON.
 *
 * Reglas de skin-in-the-game (obligatorias):
 *   - Por cada criterio, el LLM DEBE citar un `fragmentoLiteral` que
 *     aparezca como substring exacto en el texto de la entrega del
 *     alumno (ver `corrector.ts`).
 *   - Si la cita no es verificable tras reintento, el criterio se
 *     puntúa con 0 y `feedbackFormativo` explícito. No se inventa.
 *
 * Las rúbricas se consumen como datos puros: este paquete depende
 * runtime de `@uni-686f6c61/teacher-rubrics` para reutilizar
 * `Rubric` y `Criterio`. El driver LLM se inyecta.
 */

import type { Criterio, Rubric } from '@uni-686f6c61/teacher-rubrics';

/** Formatos de entrega soportados. Lista cerrada (TM equivalente a SLASH-06). */
export type FormatoEntrega = 'texto' | 'markdown' | 'pdf';

/**
 * Entrega de un alumno. El contenido es `string` para `texto` o
 * `markdown`; `Uint8Array` para `pdf`. El extractor convierte ambos
 * formatos a texto plano normalizado antes de invocar al LLM.
 */
export interface Entrega {
  readonly id: string;
  readonly alumnoId: string;
  readonly asignaturaId: string;
  readonly ejercicioId: string;
  readonly formato: FormatoEntrega;
  readonly contenido: string | Uint8Array;
  readonly metadatos?: {
    /** Fecha ISO 8601 de la entrega. */
    readonly fecha?: string;
    /** Nota auto-declarada por el alumno (opcional, solo informativa). */
    readonly nota_alumno?: string;
  };
}

/**
 * Cita literal del alumno usada por el corrector como evidencia para
 * cada criterio. Máximo 300 caracteres para que el alumno pueda
 * localizar la cita rápidamente sin que el informe se vuelva un
 * espejo de la entrega.
 */
export interface CitaEntrega {
  /** Substring EXACTO del texto extraído de la entrega. */
  readonly fragmentoLiteral: string;
  /** Posición aproximada (p. ej. "párrafo 2, línea 5"). Opcional. */
  readonly posicionAprox?: string;
}

/**
 * Resultado de la evaluación de UN criterio. El LLM elige el nivel
 * más cercano dentro de los descriptores de la rúbrica y aporta
 * justificación + cita + feedback formativo orientado al alumno.
 */
export interface PuntuacionCriterio {
  readonly criterioId: string;
  /** Nivel del descriptor elegido (1..N de la rúbrica). */
  readonly nivel: number;
  /** Puntuación normalizada [0, 1] correspondiente al nivel. */
  readonly puntuacion: number;
  /** Justificación del nivel elegido. */
  readonly justificacion: string;
  /** Cita literal del alumno (skin-in-the-game obligatorio). */
  readonly cita: CitaEntrega;
  /** Sugerencia constructiva al alumno para mejorar (formativa). */
  readonly feedbackFormativo: string;
  /** Si el criterio se ha puntuado con 0 por anti-alucinación o JSON inválido. */
  readonly advertencia?: 'cita-no-verificable' | 'llm-json-invalido' | 'driver-fallo';
}

/**
 * Informe completo de corrección listo para exportar a Markdown
 * (entregable al alumno) o a JSON (registro auditable).
 */
export interface InformeCorreccion {
  readonly entregaId: string;
  readonly rubricId: string;
  readonly alumnoId: string;
  readonly ejercicioId: string;
  /** Fecha ISO 8601 generada con el reloj inyectable (tests deterministas). */
  readonly fecha: string;
  readonly puntuaciones: ReadonlyArray<PuntuacionCriterio>;
  /** Nota ponderada final redondeada a 2 decimales (en escala `notaMaxima`). */
  readonly notaFinal: number;
  /** Nota ponderada sin redondear: `sum(peso_i * puntuacion_i) * notaMaxima`. */
  readonly notaPonderada: number;
  /** Resumen global de 100-200 palabras producido por segunda llamada LLM. */
  readonly resumenGlobal: string;
  /** Modelo LLM usado para la corrección. */
  readonly modelo: string;
  /** Tiempo total transcurrido en milisegundos. */
  readonly tiempoMs: number;
}

/**
 * Re-export por comodidad: el caller puede importar `Rubric` y
 * `Criterio` desde aquí sin necesidad de añadir `teacher-rubrics`
 * en su `package.json`.
 */
export type { Criterio, Rubric };
