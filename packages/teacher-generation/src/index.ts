/**
 * @module @uni-686f6c61/teacher-generation
 *
 * Generador de ejercicios desde el temario indexado (fase 11 F11-G1).
 *
 * Los 4 tipos soportados:
 *   - `test_opcion_multiple` (opción única: 4 opciones, 1 correcta).
 *   - `pregunta_abierta` (respuesta modelo + 3..5 puntos clave).
 *   - `problema_calculo` (enunciado formal + solución + pasos).
 *   - `ejercicio_codigo` (lenguaje + casos de prueba).
 *
 * **Skin-in-the-game obligatorio**: cada ejercicio cita un fragmento
 * literal del chunk fuente. La defensa anti-alucinación en
 * `generador.ts` verifica que el fragmento aparece como substring
 * exacto en el chunk; si no, omite el ejercicio (`GEN_CITA_NO_VERIFICABLE`).
 *
 * **Sin dependencia runtime con `teacher-kb` ni `teacher-llm-router`**:
 * el caller inyecta los chunks (datos puros) y el `DriverLLM`
 * (interfaz). El paquete arrastra solo `zod` + `core`.
 *
 * Consumidores: handler CLI `/teacher:generate` (F11-CLI).
 *
 * @see packages/teacher-generation/README.md
 */

export const PACKAGE_NAME = '@uni-686f6c61/teacher-generation' as const;
export const PACKAGE_VERSION = '0.6.0' as const;

// Distribución / selección de chunks
export {
  distribuirNumeroPorTipos,
  seleccionarChunksPorTema,
} from './distribucion.js';

// Exportador MD
export type { OpcionesExportador } from './exportador-md.js';
export { exportarEjerciciosMd } from './exportador-md.js';

// Generador principal
export type { ArgsGenerarEjercicios } from './generador.js';
export { generarEjercicios, generarEjerciciosDeterministas } from './generador.js';

// Prompts (exportados para extensibilidad de tests/handlers)
export type { ContextoPrompt } from './prompts.js';
export {
  promptCodigo,
  promptOpcionMultiple,
  promptParaTipo,
  promptPreguntaAbierta,
  promptProblemaCalculo,
  promptSistema,
} from './prompts.js';

// Schema
export {
  parsearEjercicio,
  parsearParametrosGeneracion,
  TOLERANCIA_DISTRIBUCION,
} from './schema.js';

// Tipos canónicos
export type {
  CasoPrueba,
  ChunkEntrada,
  CitaChunk,
  Dificultad,
  Ejercicio,
  EjercicioBase,
  EjercicioCodigo,
  EjercicioOpcionMultiple,
  EjercicioPreguntaAbierta,
  EjercicioProblemaCalculo,
  IdOpcion,
  LenguajeCodigo,
  OpcionMultiple,
  ParametrosGeneracion,
  TipoEjercicio,
} from './types.js';
