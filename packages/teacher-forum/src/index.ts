/**
 * @module @uni-686f6c61/teacher-forum
 *
 * Foro del curso con cita verificable (fase 13 F13-F1).
 *
 * Modelo:
 *   - `PreguntaAlumno`, `ChunkContexto`, `ReferenciaCita`,
 *     `ParrafoRespuesta`, `RespuestaForo`, `ConfianzaForo`
 *     (`types.ts`).
 *   - `recuperarContexto` (`buscador.ts`): top-K por similitud
 *     coseno con `EmbeddingsRouter` inyectado.
 *   - `responderPregunta` (`forero.ts`): pipeline completo con
 *     `DriverLLM` inyectado + defensa anti-alucinación
 *     skin-in-the-game (`FORUM_CITA_NO_VERIFICABLE`).
 *   - `similitudCoseno` (re-export): la implementación interna
 *     queda accesible para tests o consumidores que la necesiten.
 *
 * **Cero dependencias runtime con routers** (regla anti-acoplamiento
 * consolidada en F11): el `DriverLLM` y el `EmbeddingsRouter` se
 * inyectan. `teacher-llm-router` y `teacher-embeddings-router`
 * están en `devDependencies` solo para tipos.
 *
 * @see packages/teacher-forum/README.md
 */

export const PACKAGE_NAME = '@uni-686f6c61/teacher-forum' as const;
export const PACKAGE_VERSION = '0.6.0' as const;

export type {
  ArgsRecuperarContexto,
  ChunkConSimilitud,
} from './buscador.js';
export { recuperarContexto, similitudCoseno } from './buscador.js';
export type { ArgsResponderPregunta } from './forero.js';
export { responderPregunta } from './forero.js';
export type {
  ChunkContexto,
  ConfianzaForo,
  ParrafoRespuesta,
  PreguntaAlumno,
  ReferenciaCita,
  RespuestaForo,
} from './types.js';
