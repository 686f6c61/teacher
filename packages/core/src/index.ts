/**
 * @module @uni-686f6c61/core
 *
 * Raíz del DAG: tipos del dominio, tipos de plataforma, schema y loader
 * de `course.config.yml`, event bus tipado, errores tipados y utilidades.
 *
 * Único paquete sin dependencias internas. Todo lo demás del monorepo
 * depende de él y solo de él para los símbolos comunes.
 *
 */

// Identidad del paquete
export const PACKAGE_NAME = '@uni-686f6c61/core' as const;
export const PACKAGE_VERSION = '0.6.0' as const;

export type { OpcionesCargarConfig } from './config/loader.js';
export { cargarConfig, parsearConfig, TAMANO_MAXIMO_CONFIG_BYTES } from './config/loader.js';
export {
  DimEmbeddingsSchema,
  LimitesSchema,
  ModeloOIdSchema,
  PerfilModelosParcialSchema,
  PerfilModelosSchema,
  PerfilNombradoSchema,
  ProfesorConfigSchema,
  ProveedorLLMSchema,
  ProveedorModeloSchema,
} from './config/schema.js';
// Constantes compartidas
export { esMimeSoportado, MIME_SOPORTADOS, SCHEMA_VERSION_TIPOS } from './constants/index.js';
export type { CodigoError } from './errors/codigos.js';
// Errores tipados
export { CODIGOS_ERROR } from './errors/codigos.js';
export type { ErrorTipadoJSON, OpcionesErrorTipado } from './errors/errores.js';
export { ErrorTipado, esErrorTipado } from './errors/errores.js';
export type {
  ErrorHandler,
  EventBus,
  EventMapFase1,
  EventName,
  Handler,
} from './events/bus.js';
// Event bus
export { crearEventBus, EVENTS } from './events/bus.js';
// Config (tipo inferido y schema)
export type { ProfesorConfig } from './types/config.js';
// Tipos del dominio
export type {
  Asignatura,
  Calendario,
  ChunkMetadata,
  ContentType,
  CursoAcademico,
  EstadoTema,
  FuenteTema,
  Manifiesto,
  ResultadoVerificacion,
  Sesion,
  Tema,
  TipoVerificacion,
  VerificationRecord,
} from './types/dominio.js';
// Tipos de plataforma (LLM)
export type {
  ModeloOId,
  PerfilModelos,
  PerfilNombrado,
  ProveedorLLM,
  ProveedorModelo,
  TareaLLM,
  Tier,
} from './types/llm.js';

// Utilidades
export { fingerprint } from './utilidades/hash.js';
export { validarId } from './utilidades/ids.js';
export type { OpcionesNormalizarRAE } from './utilidades/normalizacion.js';
export { LATINISMOS_RAE, normalizarRAE } from './utilidades/normalizacion.js';
export type { OpcionesEjecutarProcesoSinShell } from './utilidades/procesos.js';
export { ejecutarProcesoSinShell } from './utilidades/procesos.js';
// C6/D1 (plan de mejora 2026-06): política OLLAMA_HOST unificada aquí;
// estaba duplicada entre teacher-embeddings-router y teacher-llm-router.
export type { ResultadoVerificacionHost } from './web/ollama-host-policy.js';
export {
  verificarHostOllama,
  verificarHostOllamaCloud,
} from './web/ollama-host-policy.js';
export type {
  BusSafeFetch,
  LookupSeguro,
  MotivoBloqueo,
  OpcionesSafeFetch,
  RespuestaSegura,
} from './web/safeFetch.js';
// Fase 10 B5 (cierre TD-WEB-01): `safeFetch` movido desde teacher-kb.
// Cualquier paquete consume `import { safeFetch } from '@uni-686f6c61/core'`.
// El re-export en `teacher-kb/src/web/safeFetch.ts` queda como
// retrocompatibilidad durante la transición de v0.16.0.
export {
  esIpPrivada,
  MAX_BYTES_DEFECTO,
  MAX_REDIRECTS_DEFECTO,
  normalizarHostnameCanonico,
  safeFetch,
  TIMEOUT_MS_DEFECTO,
} from './web/safeFetch.js';
