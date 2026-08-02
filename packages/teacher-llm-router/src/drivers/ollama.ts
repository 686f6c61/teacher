/**
 * @module @uni-686f6c61/teacher-llm-router/drivers/ollama
 *
 * Driver Ollama (cloud y local) usando `fetch` nativo de Node 22 LTS.
 * Sin dependencia `undici` por defecto (ADR-013).
 *
 * Cumple la política de host del ADR-008 v1.1:
 *
 * - Lee `OLLAMA_HOST` (defecto `http://localhost:11434`).
 * - Valida con `verificarHostOllama` antes de la primera llamada.
 * - Si el host es remoto y `UNI_ALLOW_REMOTE_OLLAMA !== '1'`,
 *   lanza `ErrorTipado(OLLAMA_HOST_NOT_ALLOWED)`.
 *
 * El proveedor reportado (`ollama-local` o `ollama-cloud`) se infiere
 * del host o se pasa explícito en `opciones.proveedor`.
 *
 */

import { CODIGOS_ERROR, ErrorTipado, type ProveedorLLM } from '@uni-686f6c61/core';
import type { ChatArgs, DriverLLM, RespuestaLLM } from './base.js';
import { verificarHostOllama, verificarHostOllamaCloud } from './ollama-host-policy.js';

export interface OpcionesOllama {
  /** Proveedor reportado. Si no se pasa, se infiere del host y del modelo (sufijo :cloud). */
  readonly proveedor?: ProveedorLLM;
  readonly host?: string;
  readonly fetch?: typeof fetch;
  /** Override del valor de la env var `UNI_ALLOW_REMOTE_OLLAMA` (tests). */
  readonly optInRemoto?: string;
  /** Override del nombre de env var de la API key (defecto `OLLAMA_API_KEY`). */
  readonly envVarApiKey?: string;
  /** Controla el campo `think` de Ollama para modelos razonadores. */
  readonly think?: boolean;
}

interface RespuestaApiChat {
  message?: { content?: string };
  prompt_eval_count?: number;
  eval_count?: number;
}

function inferirProveedor(modelo: string, host: string | undefined): ProveedorLLM {
  if (host !== undefined && host !== '' && !/localhost|127\.0\.0\.1|::1|0\.0\.0\.0/i.test(host)) {
    return 'ollama-cloud';
  }
  return modelo.endsWith(':cloud') ? 'ollama-cloud' : 'ollama-local';
}

export function crearDriverOllama(opciones: OpcionesOllama = {}): DriverLLM {
  const hostEfectivo =
    opciones.host ??
    process.env['OLLAMA_HOST'] ??
    (opciones.proveedor === 'ollama-cloud' ? 'https://ollama.com' : 'http://localhost:11434');
  const optIn = opciones.optInRemoto ?? process.env['UNI_ALLOW_REMOTE_OLLAMA'];
  // Verificación temprana (fail-fast). Ollama Cloud tiene host cerrado
  // y seguro; Ollama local/remoto mantiene el opt-in anti-SSRF.
  if (opciones.proveedor === 'ollama-cloud') {
    verificarHostOllamaCloud(hostEfectivo);
  } else {
    verificarHostOllama(hostEfectivo, optIn);
  }

  const fetchFn = opciones.fetch ?? globalThis.fetch;
  const envVarApiKey = opciones.envVarApiKey ?? 'OLLAMA_API_KEY';

  return {
    proveedor: opciones.proveedor ?? 'ollama-local',
    async chat(args: ChatArgs): Promise<RespuestaLLM> {
      const proveedor = opciones.proveedor ?? inferirProveedor(args.modelo, hostEfectivo);
      const url = `${hostEfectivo.replace(/\/$/, '')}/api/chat`;
      const cabeceras: Record<string, string> = { 'content-type': 'application/json' };
      // Si es cloud, exige API key.
      if (proveedor === 'ollama-cloud') {
        const apiKey = process.env[envVarApiKey];
        if (apiKey === undefined || apiKey === '') {
          throw new ErrorTipado({
            codigo: CODIGOS_ERROR.MISSING_API_KEY,
            mensaje:
              `Falta la variable de entorno ${envVarApiKey}. Establece tu clave de Ollama ` +
              'Cloud o ejecuta con TEACHER_DRIVERS_MOCK=1 y NODE_ENV=test para usar el modo mock.',
            metadatos: { proveedor, envVar: envVarApiKey },
          });
        }
        cabeceras['authorization'] = `Bearer ${apiKey}`;
      }
      const cuerpo = {
        model: args.modelo,
        messages: args.mensajes.map((m) => ({ role: m.rol, content: m.contenido })),
        stream: false,
        ...(opciones.think !== undefined ? { think: opciones.think } : {}),
        ...(args.temperatura !== undefined || args.maxTokens !== undefined
          ? {
              options: {
                ...(args.temperatura !== undefined ? { temperature: args.temperatura } : {}),
                ...(args.maxTokens !== undefined ? { num_predict: args.maxTokens } : {}),
              },
            }
          : {}),
      };
      let respuesta: Response;
      try {
        const init: RequestInit = {
          method: 'POST',
          headers: cabeceras,
          body: JSON.stringify(cuerpo),
        };
        if (args.señalAbort !== undefined) {
          init.signal = args.señalAbort;
        }
        respuesta = await fetchFn(url, init);
      } catch (causa: unknown) {
        // SF1-04: la causa puede venir de `fetch` con headers
        // `Authorization: Bearer <api_key>` volcados en el mensaje. No
        // propagamos `cause`; solo el tipo del error original.
        const causaTipo = causa instanceof Error ? causa.constructor.name : typeof causa;
        throw new ErrorTipado({
          codigo: CODIGOS_ERROR.LLM_PROVEEDOR_FALLO,
          mensaje: `Ollama no responde en ${hostEfectivo}`,
          metadatos: { proveedor, modelo: args.modelo, causaTipo },
        });
      }
      if (!respuesta.ok) {
        throw new ErrorTipado({
          codigo: CODIGOS_ERROR.LLM_PROVEEDOR_FALLO,
          mensaje: `Ollama respondió ${respuesta.status} para ${args.modelo}`,
          metadatos: { proveedor, modelo: args.modelo, status: respuesta.status },
        });
      }
      const body = (await respuesta.json()) as RespuestaApiChat;
      return {
        texto: body.message?.content ?? '',
        tokensEntrada: body.prompt_eval_count ?? 0,
        tokensSalida: body.eval_count ?? 0,
        modeloUsado: args.modelo,
        proveedor,
      };
    },
  };
}
