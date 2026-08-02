/**
 * @module @uni-686f6c61/teacher-llm-router/drivers/ollama-host-policy
 *
 * **Re-export retrocompatible** (D1, plan de mejora 2026-06): la política
 * `OLLAMA_HOST` vive ahora en `@uni-686f6c61/core` (estaba duplicada bit a
 * bit con `teacher-embeddings-router`). Los callers antiguos siguen
 * funcionando.
 *
 * @see packages/core/src/web/ollama-host-policy.ts (implementación real)
 */
export type { ResultadoVerificacionHost } from '@uni-686f6c61/core';
export { verificarHostOllama, verificarHostOllamaCloud } from '@uni-686f6c61/core';
