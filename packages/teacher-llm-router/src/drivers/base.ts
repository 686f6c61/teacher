/**
 * @module @uni-686f6c61/teacher-llm-router/drivers/base
 *
 * Interfaz canónica `DriverLLM` y tipos compartidos por los cinco
 * proveedores (Anthropic, OpenAI, Google, Ollama, OpenRouter) y por el
 * driver mock determinista.
 *
 * Cualquier paquete que quiera hablar con un LLM debe hacerlo a través
 * del `Router` (no directamente de los drivers). Los drivers se exponen
 * para que los tests puedan inyectarlos.
 *
 */

import type { ProveedorLLM } from '@uni-686f6c61/core';

export interface MensajeLLM {
  readonly rol: 'system' | 'user' | 'assistant';
  readonly contenido: string;
}

export interface ChatArgs {
  readonly mensajes: ReadonlyArray<MensajeLLM>;
  readonly modelo: string;
  readonly temperatura?: number;
  readonly maxTokens?: number;
  readonly señalAbort?: AbortSignal;
}

export interface RespuestaLLM {
  readonly texto: string;
  readonly tokensEntrada: number;
  readonly tokensSalida: number;
  readonly modeloUsado: string;
  readonly proveedor: ProveedorLLM;
}

export interface DriverLLM {
  readonly proveedor: ProveedorLLM;
  chat(args: ChatArgs): Promise<RespuestaLLM>;
}

export interface OpcionesDriver {
  readonly proveedor: ProveedorLLM;
  readonly mock?: boolean;
  readonly baseUrl?: string;
  readonly fetch?: typeof fetch;
  /** Controla el campo `think` de Ollama para modelos razonadores. */
  readonly think?: boolean;
}
