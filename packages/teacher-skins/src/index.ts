/**
 * @module @uni-686f6c61/teacher-skins
 *
 * Fachada pública de los verificadores skin-in-the-game (citas, código,
 * fórmulas, tablas e imágenes). Reexporta la implementación de
 * `@uni-686f6c61/teacher-kb` para ofrecer un punto de entrada estable
 * sin acoplar a todo el store de conocimiento.
 *
 * @see packages/teacher-skins/README.md
 */

export const PACKAGE_NAME = '@uni-686f6c61/teacher-skins' as const;
export const PACKAGE_VERSION = '0.6.0' as const;

export type {
  ArgsSandbox,
  KindArtefactoVerificable,
  NivelAislamiento,
  OpcionesVerificarArtefacto,
  ResultadoFormula,
  ResultadoSandbox,
  ResultadoVerificarArtefacto,
  RuntimeDetectado,
} from '@uni-686f6c61/teacher-kb';
export {
  detectarRuntime,
  ejecutarEnSandbox,
  MAX_EXPRESION_CHARS,
  verificarArtefacto,
  verificarCitas,
  verificarCodigo,
  verificarFormula,
  verificarImagen,
  verificarTabla,
} from '@uni-686f6c61/teacher-kb';
