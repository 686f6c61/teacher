/**
 * @module @uni-686f6c61/teacher-llm-router/discovery/base
 *
 * Interfaz canónica `DescubridorModelos` y tipos compartidos por los
 * cinco descubridores del wizard `/teacher:setup` de primer uso
 * (Anthropic, OpenAI, Google Gemini, Ollama Cloud y OpenRouter).
 *
 * Cada descubridor realiza una llamada `GET` al endpoint público de
 * listado de modelos del proveedor y traduce la respuesta a una lista
 * tipada `ModeloDescubierto[]` independiente del shape del proveedor.
 *
 * Todas las llamadas salen por `safeFetch` con
 * `permitirHeadersAuth: true` (ADR-041). La cadena SSRF protege contra
 * DNS rebinding, redirects a IPs privadas y notaciones patológicas de
 * IPv4 / IPv6.
 *
 */

import type { ProveedorLLM } from '@uni-686f6c61/core';

/**
 * Subconjunto de `ProveedorLLM` que admite descubrimiento dinámico de
 * modelos. Excluye `ollama-local` (el daemon local no tiene catálogo
 * autenticado online) y los proveedores reservados a tests (`mock`).
 */
export type ProveedorDescubribleLlm =
  | 'ollama-cloud'
  | 'anthropic'
  | 'openai'
  | 'google'
  | 'nan'
  | 'openrouter';

/** Modalidades que un modelo puede admitir según el proveedor. */
export type ModalidadModelo = 'text' | 'vision' | 'audio' | 'embedding' | 'tool';

/** Precio orientativo en dólares por millón de tokens. */
export interface PrecioModelo {
  readonly entrada?: number;
  readonly salida?: number;
}

/**
 * Capacidades por modelo (ADR-043, fase 10). Campos opcionales para
 * mantener retrocompatibilidad con consumidores existentes que sólo
 * inspeccionan `modalidades`.
 *
 * Contrato: `undefined` significa "desconocida" (el descubridor no
 * tiene fuente fiable). `false` significa "verificada como NO
 * soportada". El wizard distingue ambos casos: un modelo con vision
 * desconocida NO se incluye en el listado multimodal; un modelo con
 * vision `false` se descarta explícitamente.
 */
export interface CapacidadesModelo {
  /** Acepta imágenes como entrada (multimodal vision). */
  readonly vision?: boolean;
  /** Acepta audio como entrada. */
  readonly audio?: boolean;
  /** Soporta function-calling / tool use. */
  readonly tools?: boolean;
  /** Soporta cadena de pensamiento extendida (Claude thinking,
   *  OpenAI o-series, DeepSeek-R1, Gemini thinking, etc.). */
  readonly thinking?: boolean;
}

/**
 * Representación normalizada de un modelo descubierto. Los campos
 * opcionales reflejan la realidad asimétrica de los proveedores: no
 * todos exponen ventana de contexto, modalidades o precio en el mismo
 * endpoint.
 */
export interface ModeloDescubierto {
  readonly id: string;
  readonly contextWindow?: number;
  readonly modalidades: ReadonlyArray<ModalidadModelo>;
  readonly precio?: PrecioModelo;
  readonly observaciones?: string;
  /**
   * Capacidades del modelo (vision/audio/tools/thinking). Opcional:
   * los descubridores rellenan lo que conocen, en línea o por
   * catálogo estático verificado. Consumidores antiguos que sólo
   * leen `modalidades` siguen funcionando sin tocar.
   */
  readonly capabilities?: CapacidadesModelo;
}

/** Resultado de una llamada de descubrimiento. */
export interface ResultadoDescubrimiento {
  readonly modelos: ReadonlyArray<ModeloDescubierto>;
  readonly origenEndpoint?: string;
  readonly durationMs: number;
}

/** Opciones inyectables para tests y para configuración avanzada. */
export interface OpcionesDescubrimiento {
  /** fetch inyectado (los tests pasan su mock; producción usa el global). */
  readonly fetch?: typeof globalThis.fetch;
  /** Lookup DNS inyectado (los tests evitan I/O real). */
  readonly lookup?: import('@uni-686f6c61/core').LookupSeguro;
  /** Override del host. Aplica sólo a Ollama Cloud y se valida contra la política. */
  readonly hostOverride?: string;
  /** Timeout por llamada. Defecto 10 000 ms. */
  readonly timeoutMs?: number;
}

/**
 * Contrato común de los 5 descubridores. La implementación concreta
 * decide qué endpoint llamar, cómo autenticar y cómo parsear la
 * respuesta. Errores tipados conocidos:
 *
 *   - `KB_SETUP_API_KEY_INVALIDA` cuando el proveedor responde 401/403.
 *   - `KB_SETUP_PROVEEDOR_DESCUBRIMIENTO_FALLIDO` cuando responde 5xx,
 *     timeout, JSON inválido o agota los endpoints de fallback.
 *   - `OLLAMA_HOST_NOT_ALLOWED` cuando se intenta forzar Ollama Cloud
 *     a un host distinto de `ollama.com`.
 */
export interface DescubridorModelos {
  readonly proveedor: ProveedorLLM;
  listar(apiKey: string, opciones?: OpcionesDescubrimiento): Promise<ResultadoDescubrimiento>;
}
