/**
 * @module @uni-686f6c61/teacher-rubrics
 *
 * Rúbricas de evaluación para la suite `@uni-686f6c61/teacher`
 * (fase 11 F11-R1).
 *
 * Modelo:
 *   - `Rubric` (`types.ts`): cabecera + N criterios. Cada criterio
 *     tiene peso (suma 1.0 ± 0.001) y N descriptores con niveles
 *     consecutivos 1..N y puntuación normalizada [0, 1].
 *   - `parsearRubric` (`schema.ts`): zod estricto + validaciones
 *     cruzadas. Emite errores tipados `RUBRIC_*` con metadatos.
 *   - `guardarRubric` / `cargarRubric` / `listarRubrics` /
 *     `eliminarRubric` (`store.ts`): persistencia YAML atómica bajo
 *     `<rutaBase>/<asignaturaId>/rubrics/<id>.yml` (0644/0755).
 *   - `generarRubricDesdeDescripcion` (`generador-asistido.ts`):
 *     generación con LLM inyectado (driver `DriverLLM`). Extracción
 *     defensiva del JSON + validación con `parsearRubric`.
 *
 * **Sin dependencia runtime con `teacher-kb` ni `teacher-llm-router`**:
 * el caller inyecta el driver LLM cuando quiera usar el generador
 * asistido. El paquete es ligero (`yaml` + `zod` + `core`).
 *
 * Consumidores: `teacher-correction` (F11-C1), handler CLI
 * `/teacher:rubric` (F11-CLI).
 *
 * @see packages/teacher-rubrics/README.md
 */

export const PACKAGE_NAME = '@uni-686f6c61/teacher-rubrics' as const;
export const PACKAGE_VERSION = '0.6.0' as const;

export type { ArgsGenerarRubric } from './generador-asistido.js';
export { generarRubricDesdeDescripcion } from './generador-asistido.js';
export { parsearRubric, TOLERANCIA_PESOS, validarRubric } from './schema.js';
export {
  cargarRubric,
  dirRubrics,
  eliminarRubric,
  guardarRubric,
  listarRubrics,
  rutaRubric,
} from './store.js';
export type {
  ArtefactoEvaluado,
  CategoriaCriterio,
  Criterio,
  DescriptorNivel,
  MetadatosRubric,
  Rubric,
  TipoArtefactoEvaluable,
} from './types.js';
