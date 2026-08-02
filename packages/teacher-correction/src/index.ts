/**
 * @module @uni-686f6c61/teacher-correction
 *
 * Pipeline de corrección de entregas de alumnado (fase 11 F11-C1).
 *
 * Modelo:
 *   - `Entrega`, `InformeCorreccion`, `PuntuacionCriterio`,
 *     `CitaEntrega`, `FormatoEntrega` (`types.ts`).
 *   - `extraerTextoEntrega` (`extractor.ts`): convierte una entrega
 *     en texto plano según su formato (texto, markdown, pdf).
 *   - `corregirEntrega` (`corrector.ts`): aplica la rúbrica criterio
 *     a criterio con `DriverLLM` inyectado + defensa
 *     anti-alucinación skin-in-the-game.
 *   - `exportarInformeMd` (`exportador-md.ts`): documento legible
 *     para el alumno.
 *   - `exportarInformeJson` (`exportador-json.ts`): serialización
 *     estable para auditoría.
 *
 * Acoplamientos runtime declarados:
 *   - `@uni-686f6c61/core`: errores tipados.
 *   - `@uni-686f6c61/teacher-rubrics`: tipo `Rubric` consumido como
 *     dato puro (NO se invoca persistencia, solo se lee).
 *   - `@uni-686f6c61/teacher-kb`: SOLO por el parser PDF
 *     (`parsearPdfDigital`). Justificación detallada en
 *     `extractor.ts` (cabecera del módulo).
 *
 * `@uni-686f6c61/teacher-llm-router` solo es `devDependencies`: el
 * `DriverLLM` se inyecta desde el caller.
 *
 * @see packages/teacher-correction/README.md
 */

export const PACKAGE_NAME = '@uni-686f6c61/teacher-correction' as const;
export const PACKAGE_VERSION = '0.6.0' as const;

export type { ArgsCorregirEntrega } from './corrector.js';
export { corregirEntrega } from './corrector.js';
export { exportarInformeJson } from './exportador-json.js';
export type { OpcionesExportarInforme } from './exportador-md.js';
export { exportarInformeMd } from './exportador-md.js';
export type { OpcionesExtraerTexto, ParserPdf } from './extractor.js';
export { extraerTextoEntrega } from './extractor.js';
export type {
  CitaEntrega,
  Criterio,
  Entrega,
  FormatoEntrega,
  InformeCorreccion,
  PuntuacionCriterio,
  Rubric,
} from './types.js';
