/**
 * @module @uni-686f6c61/teacher-calendar
 *
 * Fachada pública del calendario docente. Reexporta la implementación
 * real alojada en `@uni-686f6c61/teacher-kb` (YAML nativo, iCal, huecos
 * y binding sesión↔tema) para que integradores no dependan del
 * barrel completo de la base de conocimiento.
 *
 * @see packages/teacher-calendar/README.md
 */

export const PACKAGE_NAME = '@uni-686f6c61/teacher-calendar' as const;
export const PACKAGE_VERSION = '0.6.0' as const;

export type {
  FormatoCalendario,
  FormatoCalendarioOpcion,
  KindSesion,
  OpcionesAplicarBindingCalendario,
  OpcionesDetectarHuecosCurso,
  OpcionesExportarCalendario,
  OpcionesImportarCalendario,
  ResultadoHuecos,
  ResultadoImportarCalendario,
  SesionCalendario,
  UmbralesHuecos,
} from '@uni-686f6c61/teacher-kb';
export {
  aplicarBinding,
  aplicarBindingCalendario,
  detectarHuecos,
  detectarHuecosCurso,
  emitirCalendarioYaml,
  exportarCalendario,
  exportarIcal,
  importarCalendario,
  importarIcal,
  inferirKindDesdeSummary,
  KIND_SESION_VALIDOS,
  MAX_VEVENT_PROCESADOS,
  parsearCalendarioYaml,
  resolverUmbrales,
  TZID_DEFECTO,
  UMBRALES_HUECOS_DEFECTO,
  validarRutaCalendario,
} from '@uni-686f6c61/teacher-kb';
