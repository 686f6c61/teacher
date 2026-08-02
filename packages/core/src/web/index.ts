/**
 * @module @uni-686f6c61/core/web
 *
 * Barrel del subsistema HTTP defensivo (`safeFetch`). Fase 10 B5
 * (cierre TD-WEB-01): movido desde `teacher-kb` a `core` para que
 * cualquier paquete del monorepo lo use sin acoplarse a `teacher-kb`.
 */

export type {
  BusSafeFetch,
  LookupSeguro,
  MotivoBloqueo,
  OpcionesSafeFetch,
  RespuestaSegura,
} from './safeFetch.js';
export {
  esIpPrivada,
  MAX_BYTES_DEFECTO,
  MAX_REDIRECTS_DEFECTO,
  normalizarHostnameCanonico,
  safeFetch,
  TIMEOUT_MS_DEFECTO,
} from './safeFetch.js';
