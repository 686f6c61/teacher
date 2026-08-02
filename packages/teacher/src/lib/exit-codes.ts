/**
 * @module @uni-686f6c61/teacher/lib/exit-codes
 *
 * Códigos de salida tipados para todos los handlers de slash commands.
 * Centraliza el contrato de la sección 9 del documento de arquitectura.
 */
export const ExitCode = {
  OK: 0,
  GENERIC_ERROR: 1,
  TYPED_ERROR: 2,
  CONFIG_INCOMPLETE: 3,
  VERSION_MISMATCH: 4,
  USER_CANCEL: 64,
  INTERNAL_ERROR: 70,
} as const;

export type ExitCodeValor = (typeof ExitCode)[keyof typeof ExitCode];
