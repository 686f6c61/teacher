/**
 * @module @uni-686f6c61/core/types/llm
 *
 * Tipos de plataforma del routing LLM: proveedores soportados, tareas
 * conocidas, tier mínimo y la forma del perfil de modelos que cada
 * profesor declara en su `course.config.yml`.
 *
 */

export type ProveedorLLM =
  | 'anthropic'
  | 'openai'
  | 'google'
  | 'nan'
  | 'ollama-cloud'
  | 'ollama-local'
  | 'openrouter';

/**
 * Tareas LLM declaradas por el PRD fase 1 (HU-19/HU-20). El valor
 * `embeddings` no aparece en esta unión: los embeddings se enrutan por
 * el paquete `teacher-embeddings-router`, no por el router LLM, según
 * ADR-010 (un backend por familia).
 */
export type TareaLLM =
  | 'reasoning_heavy'
  | 'reasoning_default'
  | 'creative_cheap'
  | 'vision_ocr'
  | 'diagram_codegen';

export type Tier = 'frontier' | 'balanced' | 'cheap';

export interface ProveedorModelo {
  readonly provider: ProveedorLLM;
  readonly model: string;
}

/** Una entrada del perfil puede ser un id de modelo plano o un par {provider, model}. */
export type ModeloOId = string | ProveedorModelo;

export interface PerfilModelos {
  readonly embeddings: ModeloOId;
  readonly reasoning_heavy: ModeloOId;
  readonly reasoning_default: ModeloOId;
  readonly creative_cheap: ModeloOId;
  readonly vision_ocr: ModeloOId;
  readonly diagram_codegen?: ModeloOId;
}

export type PerfilNombrado = 'A' | 'B' | 'C' | 'custom';
