/**
 * @module @uni-686f6c61/teacher-embeddings-router
 *
 * Selección de backend de embeddings según `course.config.yml`.
 * Política dura: un backend por familia (texto / código). Cambio de
 * backend exige confirmación y emite evento al bus de `core` para que
 * `teacher-kb` orqueste el reindexado en fase 2.
 *
 * Punto de entrada principal: `crearEmbeddingsRouter(opciones)`.
 *
 */

export const PACKAGE_NAME = '@uni-686f6c61/teacher-embeddings-router' as const;
export const PACKAGE_VERSION = '0.6.0' as const;

// Backend base y tipos compartidos
export type {
  ArgsEmbeddear,
  BackendEmbeddings,
  BackendEmbeddingsId,
  FamiliaContenido,
  OpcionesBackend,
  RespuestaEmbeddings,
} from './backends/base.js';
export { crearBackendBgeM3Ollama } from './backends/bge-m3-ollama.js';
// CLIP local (fase 10 bloque A5, ADR-012 v1.2)
export type {
  BackendClipLocal,
  FactoryTextoClip,
  FactoryVisionClip,
  OpcionesClipLocal,
  TensorClip,
  TextoClipEjecutor,
  VisionClipEjecutor,
} from './backends/clip-local.js';
export { crearBackendClipLocal, similitudCoseno } from './backends/clip-local.js';
export type { OpcionesFactoryBackend } from './backends/factory.js';
// Backends concretos
export { crearBackend } from './backends/factory.js';
export type { ResultadoVerificacionHost } from './backends/ollama-host-policy.js';
export { verificarHostOllama } from './backends/ollama-host-policy.js';
export { crearBackendSnowflakeOllama } from './backends/snowflake-ollama.js';
export type {
  OpcionesTransformersLocal,
  PipelineExtractor,
} from './backends/transformers-local.js';
export { crearBackendTransformersLocal } from './backends/transformers-local.js';
export type { OpcionesVoyage } from './backends/voyage.js';
export { crearBackendVoyage, crearBackendVoyageMock } from './backends/voyage.js';
// Voyage multimodal (fase 10 bloque A4)
export type {
  ArgsEmbedirMultimodal,
  BackendVoyageMultimodal,
  OpcionesVoyageMultimodal,
  VoyageInputType,
} from './backends/voyage-multimodal.js';
export {
  crearBackendVoyageMultimodal,
  crearBackendVoyageMultimodalMock,
} from './backends/voyage-multimodal.js';
export { MODELOS_TRANSFORMERS_LOCAL_PERMITIDOS } from './backends/whitelist.js';
export type { ManifiestoVector } from './manifiesto/registro.js';
// Manifiesto
export { construirManifiesto } from './manifiesto/registro.js';
export type { ArgsCambiarBackend, ContextoCambio } from './router/cambio.js';
export { ejecutarCambioBackend } from './router/cambio.js';
export type {
  ArgsCambiarBackendRouter,
  ArgsEmbeddearRouter,
  EmbeddingsRouter,
  OpcionesEmbeddingsRouter,
} from './router/router.js';
// Router y cambio de backend
export { crearEmbeddingsRouter } from './router/router.js';
