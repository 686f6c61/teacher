/**
 * @module @uni-686f6c61/teacher-llm-router
 *
 * Selección de LLM, routing por capacidad y coste, fallback en cascada
 * y contador de presupuesto por sesión. Abstrae al resto de la suite la
 * elección del modelo (Claude, OpenAI, Gemini, Ollama, OpenRouter)
 * según la tarea y el perfil de coste configurado por el profesor.
 *
 * Punto de entrada principal: `crearRouter(opciones)`.
 *
 */

export const PACKAGE_NAME = '@uni-686f6c61/teacher-llm-router' as const;
export const PACKAGE_VERSION = '0.6.0' as const;

// Discovery (fase 9: wizard /teacher:setup; fase 10: capabilities)
export type {
  CapacidadesModelo,
  DescubridorModelos,
  ModalidadModelo,
  ModeloDescubierto,
  OpcionesDescubrimiento,
  PrecioModelo as PrecioModeloDescubierto,
  ProveedorDescubribleLlm,
  ResultadoDescubrimiento,
} from './discovery/base.js';
export type {
  CapacidadesEnriquecidas,
  ResultadoCombinacion,
} from './discovery/capabilities-catalog.js';
export {
  capacidadesPorCatalogo,
  combinarCapacidades,
} from './discovery/capabilities-catalog.js';
export { crearDescubridor } from './discovery/factory.js';
export type { ClienteAnthropic, OpcionesAnthropic } from './drivers/anthropic.js';
export { crearDriverAnthropic } from './drivers/anthropic.js';
// Driver base e implementaciones
export type {
  ChatArgs,
  DriverLLM,
  MensajeLLM,
  OpcionesDriver,
  RespuestaLLM,
} from './drivers/base.js';
export { crearDriver } from './drivers/factory.js';
export type { ClienteGoogle, OpcionesGoogle } from './drivers/google.js';
export { crearDriverGoogle } from './drivers/google.js';
export { crearDriverMock } from './drivers/mock.js';
export type { OpcionesNaN } from './drivers/nan.js';
export { crearDriverNaN, NAN_BASE_URL_DEFECTO } from './drivers/nan.js';
export type { OpcionesOllama } from './drivers/ollama.js';
export { crearDriverOllama } from './drivers/ollama.js';
export type { ResultadoVerificacionHost } from './drivers/ollama-host-policy.js';
export { verificarHostOllama, verificarHostOllamaCloud } from './drivers/ollama-host-policy.js';
export type { ClienteOpenAI, OpcionesOpenAI } from './drivers/openai.js';
export { crearDriverOpenAI } from './drivers/openai.js';
export type { OpcionesOpenRouter } from './drivers/openrouter.js';
export { crearDriverOpenRouter } from './drivers/openrouter.js';
// Adaptadores reales (fase 10 bloque A6.5): 5 proveedores autenticados
export type { OpcionesVisionAnthropic } from './drivers/vision-anthropic.js';
export { crearDriverVisionAnthropic } from './drivers/vision-anthropic.js';
// Driver multimodal (fase 10 bloques A6 + A6.5)
export type {
  ChatVisionArgs,
  DriverLLMVision,
  ImagenEntradaVision,
  RespuestaVision,
} from './drivers/vision-base.js';
export type { OpcionesCrearDriverVision } from './drivers/vision-factory.js';
export { crearDriverVision } from './drivers/vision-factory.js';
export type { OpcionesVisionGoogle } from './drivers/vision-google.js';
export { crearDriverVisionGoogle } from './drivers/vision-google.js';
export type { OpcionesVisionMock } from './drivers/vision-mock.js';
export {
  crearDriverVisionMock,
  descripcionPrecanonadaPorHash,
} from './drivers/vision-mock.js';
export type { OpcionesVisionNaN } from './drivers/vision-nan.js';
export { crearDriverVisionNaN } from './drivers/vision-nan.js';
export type { OpcionesVisionOllamaCloud } from './drivers/vision-ollama-cloud.js';
export { crearDriverVisionOllamaCloud } from './drivers/vision-ollama-cloud.js';
export type { OpcionesVisionOpenAI } from './drivers/vision-openai.js';
export { crearDriverVisionOpenAI } from './drivers/vision-openai.js';
export type { OpcionesVisionOpenRouter } from './drivers/vision-openrouter.js';
export { crearDriverVisionOpenRouter } from './drivers/vision-openrouter.js';
export type { EstadoPresupuesto, OpcionesPresupuestoSesion } from './precios/contador.js';
export { ContadorPresupuestoSesion } from './precios/contador.js';
export type { ModeloDeFacturacion, PrecioModelo, ResultadoCoste } from './precios/tabla.js';
// Precios y presupuesto
export {
  buscarPrecio,
  calcularCoste,
  estimarCosteMax,
  FECHA_VERIFICACION_PRECIOS,
  FUENTE_PRECIOS,
  PRECIOS,
} from './precios/tabla.js';
export type { ModeloDeclarado } from './router/catalogo.js';
export { buscarModelo, CATALOGO_MODELOS } from './router/catalogo.js';
export { cumpleTierMinimo, tierDe, verificarTierMinimo } from './router/minimum_tier.js';
export { aProveedorModelo, PERFILES, resolverModelo, resolverPerfil } from './router/perfil.js';
export type {
  Clasificacion,
  InfoReintento,
  OpcionesReintentos,
} from './router/reintentos.js';
// Política de reintentos (HU-21)
export { clasificarError, conReintentos } from './router/reintentos.js';
export type { ChatRouterArgs, OpcionesRouter, RespuestaRouter, Router } from './router/router.js';
// Router
export { crearRouter } from './router/router.js';
