/**
 * @module @uni-686f6c61/teacher-llm-router/drivers/vision-shared
 *
 * Helpers compartidos por los 5 adaptadores `DriverLLMVision` (fase 10
 * bloque A6.5). MIME whitelist, codificación base64 e
 * `Helper de lectura de API key` con el mismo patrón que los drivers
 * estándar (ADR-008).
 */

import { Buffer } from 'node:buffer';
import { CODIGOS_ERROR, ErrorTipado, type ProveedorLLM } from '@uni-686f6c61/core';
import type { ImagenEntradaVision } from './vision-base.js';

/**
 * MIME comunes aceptados por TODOS los proveedores multimodales del
 * catálogo. La intersección de:
 *   - Anthropic: image/jpeg, image/png, image/gif, image/webp
 *   - OpenAI: image/jpeg, image/png, image/gif, image/webp
 *   - Google: image/jpeg, image/png, image/gif, image/webp, image/heic, image/heif
 *   - Ollama (LLaVA/Qwen-VL): image/png, image/jpeg
 *   - OpenRouter: el del modelo subyacente
 */
export const MIMES_VISION_PERMITIDOS: ReadonlySet<string> = new Set([
  'image/png',
  'image/jpeg',
  'image/gif',
  'image/webp',
]);

export function validarImagenVision(imagen: ImagenEntradaVision, proveedor: ProveedorLLM): void {
  if (!(imagen.blob instanceof Uint8Array) || imagen.blob.length === 0) {
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.LLM_PROVEEDOR_FALLO,
      mensaje: 'La imagen multimodal está vacía o no es un Uint8Array.',
      metadatos: { proveedor, motivo: 'blob-vacio' },
    });
  }
  if (!MIMES_VISION_PERMITIDOS.has(imagen.mime)) {
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.LLM_PROVEEDOR_FALLO,
      mensaje:
        `MIME "${imagen.mime}" no está soportado por el adaptador vision. ` +
        `Aceptados: ${[...MIMES_VISION_PERMITIDOS].join(', ')}.`,
      metadatos: { proveedor, motivo: 'mime-no-soportado', mime: imagen.mime },
    });
  }
}

export function aBase64(blob: Uint8Array): string {
  return Buffer.from(blob).toString('base64');
}

export function aDataUrl(blob: Uint8Array, mime: string): string {
  return `data:${mime};base64,${aBase64(blob)}`;
}

/**
 * Lee `apiKey` directa o desde la variable de entorno `envVar`. Si no
 * hay clave, lanza `MISSING_API_KEY` sin filtrar valores.
 */
export function obtenerApiKey(
  proveedor: ProveedorLLM,
  envVar: string,
  apiKeyDirecta?: string,
): string {
  if (apiKeyDirecta !== undefined && apiKeyDirecta.length > 0) {
    return apiKeyDirecta;
  }
  const valor = process.env[envVar];
  if (valor === undefined || valor.length === 0) {
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.MISSING_API_KEY,
      mensaje:
        `Falta la variable de entorno ${envVar} (ni se ha pasado apiKey por opciones). ` +
        `Configura tu clave para ${proveedor} antes de usar el driver vision.`,
      metadatos: { proveedor, envVar },
    });
  }
  return valor;
}

/**
 * Constante compartida: tope de tokens por defecto para una
 * descripción de imagen. Las descripciones de la fase 10 son cortas
 * (≤200 palabras según el prompt del pipeline). 512 tokens son
 * suficientes para 200 palabras castellanas con margen.
 */
export const MAX_TOKENS_DEFECTO = 512;

/** Timeout por defecto (vision puede tardar más que chat de texto). */
export const TIMEOUT_MS_DEFECTO = 60_000;
