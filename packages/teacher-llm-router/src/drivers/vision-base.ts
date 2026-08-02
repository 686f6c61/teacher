/**
 * @module @uni-686f6c61/teacher-llm-router/drivers/vision-base
 *
 * Interfaz canónica `DriverLLMVision` para descripción multimodal
 * (texto + imagen → texto). Es la pieza nueva de la fase 10 bloque
 * A6 que el pipeline de ingesta multimodal consume.
 *
 * **Diseño aditivo**: la interfaz existente `DriverLLM` (chat
 * solo-texto) NO se modifica. Los 5 drivers actuales (Anthropic,
 * OpenAI, Google, Ollama, OpenRouter) siguen exponiendo `chat()` sin
 * cambios. Esta interfaz nueva la implementa quien quiera ofrecer
 * vision; en fase 10 entregamos un mock determinista
 * (`crearDriverVisionMock`) que el pipeline acepta vía DI; los
 * adaptadores reales contra los 5 proveedores se cablearán en
 * iteración posterior con su propio batch de tests.
 *
 */

import type { ProveedorLLM } from '@uni-686f6c61/core';

export interface ImagenEntradaVision {
  /** Bytes de la imagen. */
  readonly blob: Uint8Array;
  /** MIME del blob (`image/png`, `image/jpeg`, `image/webp`, `image/gif`). */
  readonly mime: string;
}

export interface ChatVisionArgs {
  /** Modelo a usar (debe tener `capabilities.vision === true`). */
  readonly modelo: string;
  /** Prompt de sistema opcional. */
  readonly sistema?: string;
  /** Texto del prompt del usuario. Contexto colindante incluido. */
  readonly texto: string;
  /** Imagen sobre la que se pide la descripción. */
  readonly imagen: ImagenEntradaVision;
  /** Tope de tokens en la respuesta. Defecto 256 (descripción corta). */
  readonly maxTokens?: number;
  readonly temperatura?: number;
  readonly señalAbort?: AbortSignal;
}

export interface RespuestaVision {
  /** Descripción textual generada por el LLM. */
  readonly texto: string;
  readonly tokensEntrada: number;
  readonly tokensSalida: number;
  readonly modeloUsado: string;
  readonly proveedor: ProveedorLLM;
}

/**
 * Contrato canónico del driver multimodal. Los implementadores deben
 * validar que el modelo solicitado tiene vision (en práctica el
 * filtrado del wizard ADR-043 garantiza esto antes de llegar aquí).
 */
export interface DriverLLMVision {
  readonly proveedor: ProveedorLLM;
  chatConImagen(args: ChatVisionArgs): Promise<RespuestaVision>;
}
