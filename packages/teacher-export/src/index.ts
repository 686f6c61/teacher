/**
 * @module @uni-686f6c61/teacher-export
 *
 * Exportador universal de artefactos del profesor a Markdown y
 * LaTeX (fase 13 F13-X1).
 *
 * Modelo:
 *   - `ArtefactoExportable`: discriminated union de los 7 tipos
 *     soportados (`ejercicio`, `lote_ejercicios`, `rubrica`,
 *     `correccion`, `bibliografia`, `grafo`, `calendar`).
 *   - `FormatoExport`: lista cerrada `{md, latex}`.
 *   - `exportar({ artefacto, formato })`: entrypoint público.
 *     Dispatch exhaustivo con `assertNever` para tipo y formato.
 *
 * **Cero dependencias runtime con paquetes hermanos**: los 6
 * paquetes que aportan tipos (`teacher-generation`, `teacher-rubrics`,
 * `teacher-correction`, `teacher-bibliography`, `teacher-graph`,
 * `teacher-kb`) están en `devDependencies` solo para `import type`.
 * Runtime: solo `core`, `yaml` (calendario) y `zod` (reservado para
 * validación futura).
 *
 * **Defensa anti-inyección**: todo texto procedente de campos
 * abiertos (justificación, resumenGlobal, etiquetas de
 * descriptores, etc.) pasa por `escaparMd`/`escaparLatex` antes de
 * incrustarse en plantilla. Un alumno no puede inyectar
 * `\input{...}` ni cabeceras MD funcionales.
 *
 * @see packages/teacher-export/README.md
 */

import { CODIGOS_ERROR, ErrorTipado } from '@uni-686f6c61/core';
import { exportarArtefactoLatex } from './exportadores-latex.js';
import { exportarArtefactoMd } from './exportadores-md.js';
import type { ArtefactoExportable, FormatoExport } from './types.js';

export const PACKAGE_NAME = '@uni-686f6c61/teacher-export' as const;
export const PACKAGE_VERSION = '0.6.0' as const;

export interface ArgsExportar {
  readonly artefacto: ArtefactoExportable;
  readonly formato: FormatoExport;
}

/**
 * Exporta un artefacto al formato indicado. Switch exhaustivo
 * sobre `formato` con `assertNever`.
 *
 * @throws `ErrorTipado` con:
 *   - `EXPORT_FORMATO_NO_SOPORTADO` si `formato` cae fuera de la lista cerrada.
 *   - `EXPORT_TIPO_NO_SOPORTADO` si `artefacto.tipo` cae fuera de la lista
 *     cerrada (defensa runtime contra cast forzado).
 */
export function exportar(args: ArgsExportar): string {
  switch (args.formato) {
    case 'md':
      return exportarArtefactoMd(args.artefacto);
    case 'latex':
      return exportarArtefactoLatex(args.artefacto);
    default:
      return assertNeverFormato(args.formato);
  }
}

function assertNeverFormato(formato: never): never {
  throw new ErrorTipado({
    codigo: CODIGOS_ERROR.EXPORT_FORMATO_NO_SOPORTADO,
    mensaje: `Formato no soportado: "${String(formato)}".`,
    metadatos: { formatoRecibido: formato },
  });
}

// Re-exports de la API pública.
export { escaparLatex, escaparMd } from './escape.js';
export { exportarArtefactoLatex } from './exportadores-latex.js';
export { exportarArtefactoMd } from './exportadores-md.js';
export type {
  AristaConcepto,
  ArtefactoExportable,
  CalendarioExportable,
  Concepto,
  Ejercicio,
  FormatoExport,
  GrafoExportable,
  InformeCorreccion,
  MetadataReferencia,
  Rubric,
  SesionExportable,
  TipoArtefacto,
} from './types.js';
