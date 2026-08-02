/**
 * @module @uni-686f6c61/teacher-llm-router/router/perfil
 *
 * Resolución del perfil A/B/C/custom contra el `ProfesorConfig`.
 * Cada perfil declara un modelo por tarea.
 *
 * Fuente funcional: design interno, sección 5.3.
 */

import type {
  PerfilModelos,
  PerfilNombrado,
  ProfesorConfig,
  ProveedorLLM,
  ProveedorModelo,
  TareaLLM,
} from '@uni-686f6c61/core';
import { CODIGOS_ERROR, ErrorTipado } from '@uni-686f6c61/core';
import { buscarModelo } from './catalogo.js';

export const PERFILES: Readonly<Record<Exclude<PerfilNombrado, 'custom'>, PerfilModelos>> = {
  A: {
    embeddings: 'voyage-4-large',
    reasoning_heavy: 'claude-opus-4-7',
    reasoning_default: 'claude-sonnet-4-6',
    creative_cheap: 'claude-haiku-4-5',
    vision_ocr: 'claude-sonnet-4-6',
  },
  B: {
    embeddings: 'snowflake-arctic-embed2:cloud',
    reasoning_heavy: 'deepseek-v4-pro:cloud',
    reasoning_default: 'qwen3.5:122b-cloud',
    creative_cheap: 'gemma4:26b-cloud',
    vision_ocr: 'qwen3-vl:cloud',
    diagram_codegen: 'qwen3-coder-next:cloud',
  },
  C: {
    embeddings: 'snowflake-arctic-embed2:cloud',
    reasoning_heavy: 'claude-opus-4-7',
    reasoning_default: 'deepseek-v4-pro:cloud',
    creative_cheap: 'gemma4:26b-cloud',
    vision_ocr: 'qwen3-vl:cloud',
    diagram_codegen: 'qwen3-coder-next:cloud',
  },
};

/**
 * Devuelve el `PerfilModelos` efectivo, aplicando overrides del
 * profesor sobre el perfil base.
 */
export function resolverPerfil(config: ProfesorConfig): PerfilModelos {
  // El tipo inferido por Zod incluye `| undefined` en campos opcionales,
  // así que normalizamos a un `Record<string, unknown>` y reconstruimos.
  let base: Record<string, unknown>;
  if (config.perfil === 'custom') {
    if (config.modelos === undefined) {
      // Defensa adicional. El schema ya lo previene en superRefine.
      throw new ErrorTipado({
        codigo: CODIGOS_ERROR.CFG_CUSTOM_SIN_MODELOS,
        mensaje: 'perfil "custom" requiere el campo "modelos" completo',
      });
    }
    base = clonarSinUndefined(config.modelos as unknown as Record<string, unknown>);
  } else {
    base = clonarSinUndefined(PERFILES[config.perfil] as unknown as Record<string, unknown>);
  }
  if (config.overrides !== undefined) {
    for (const [clave, valor] of Object.entries(config.overrides)) {
      if (valor !== undefined) {
        base[clave] = valor;
      }
    }
  }
  return base as unknown as PerfilModelos;
}

function clonarSinUndefined(obj: Record<string, unknown>): Record<string, unknown> {
  const r: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v !== undefined) {
      r[k] = v;
    }
  }
  return r;
}

function inferirProveedor(modeloId: string): ProveedorLLM {
  const declarado = buscarModelo(modeloId);
  if (declarado !== undefined) {
    return declarado.proveedor;
  }
  if (modeloId.endsWith(':cloud')) {
    return 'ollama-cloud';
  }
  if (modeloId.startsWith('claude-')) {
    return 'anthropic';
  }
  if (modeloId.startsWith('gpt-')) {
    return 'openai';
  }
  if (modeloId.startsWith('gemini-')) {
    return 'google';
  }
  if (modeloId === 'qwen3.6' || modeloId === 'gemma4') {
    return 'nan';
  }
  // Si no se infiere, asume openrouter como puerta universal.
  return 'openrouter';
}

/**
 * Normaliza una entrada del perfil (string o `ProveedorModelo`) a un
 * `{provider, model}` siempre completo.
 */
export function aProveedorModelo(entrada: string | ProveedorModelo): ProveedorModelo {
  if (typeof entrada === 'string') {
    return { provider: inferirProveedor(entrada), model: entrada };
  }
  return entrada;
}

/**
 * Resuelve la tarea contra el perfil efectivo y devuelve el modelo a usar.
 */
export function resolverModelo(perfil: PerfilModelos, tarea: TareaLLM): ProveedorModelo {
  const entrada = (perfil as unknown as Record<string, string | ProveedorModelo | undefined>)[
    tarea
  ];
  if (entrada === undefined) {
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.CFG_MODELO_DESCONOCIDO,
      mensaje: `La tarea "${tarea}" no está declarada en el perfil actual`,
      metadatos: { tarea },
    });
  }
  return aProveedorModelo(entrada);
}
