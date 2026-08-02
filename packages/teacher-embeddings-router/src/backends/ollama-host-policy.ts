/**
 * @module @uni-686f6c61/teacher-embeddings-router/backends/ollama-host-policy
 *
 * **Re-export retrocompatible** (D1, plan de mejora 2026-06): la política
 * `OLLAMA_HOST` vive ahora en `@uni-686f6c61/core` (estaba duplicada bit a
 * bit con `teacher-llm-router`). Los callers antiguos siguen funcionando.
 *
 * @see packages/core/src/web/ollama-host-policy.ts (implementación real)
 */
export type { ResultadoVerificacionHost } from '@uni-686f6c61/core';
export { verificarHostOllama } from '@uni-686f6c61/core';
