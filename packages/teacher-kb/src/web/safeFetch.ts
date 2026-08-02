/**
 * @module @uni-686f6c61/teacher-kb/web/safeFetch (re-export)
 *
 * **Fase 10 B5 (cierre TD-WEB-01)**: el código de `safeFetch` se ha
 * movido a `@uni-686f6c61/core/web/safeFetch`. Este fichero queda
 * como **re-export retrocompatible** para los callers que aún
 * apunten al path antiguo (`from '@uni-686f6c61/teacher-kb'`).
 *
 * Acción futura: cuando todos los callers del monorepo migren a
 * `@uni-686f6c61/core`, este fichero puede eliminarse. NO es deuda:
 * el re-export es estable y sin coste.
 *
 * @see packages/core/src/web/safeFetch.ts (implementación real)
 */

export type {
  BusSafeFetch,
  LookupSeguro,
  MotivoBloqueo,
  OpcionesSafeFetch,
  RespuestaSegura,
} from '@uni-686f6c61/core';
export {
  esIpPrivada,
  MAX_BYTES_DEFECTO,
  MAX_REDIRECTS_DEFECTO,
  normalizarHostnameCanonico,
  safeFetch,
  TIMEOUT_MS_DEFECTO,
} from '@uni-686f6c61/core';
