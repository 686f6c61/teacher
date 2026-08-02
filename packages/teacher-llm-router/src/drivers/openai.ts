/**
 * @module @uni-686f6c61/teacher-llm-router/drivers/openai
 *
 * Driver real OpenAI usando `openai@6.37.0`. Mismo patrón que el de
 * Anthropic: lectura fail-fast de `OPENAI_API_KEY`, mensaje sin filtrar
 * la clave, cliente inyectable para tests.
 *
 */

import { CODIGOS_ERROR, ErrorTipado, type ProveedorLLM } from '@uni-686f6c61/core';
import type { ChatArgs, DriverLLM, RespuestaLLM } from './base.js';

export interface ClienteOpenAI {
  chat: {
    completions: {
      create(
        args: {
          model: string;
          max_completion_tokens?: number;
          temperature?: number;
          messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }>;
        } & Record<string, unknown>,
        options?: { signal?: AbortSignal },
      ): Promise<{
        choices: Array<{ message: { content: string | null } }>;
        usage?: { prompt_tokens?: number; completion_tokens?: number };
      }>;
    };
  };
}

export interface OpcionesOpenAI {
  readonly cliente?: ClienteOpenAI;
  readonly envVar?: string;
  /** Identificador de proveedor reportado en la respuesta (OpenAI por defecto, OpenRouter sobrescribe). */
  readonly proveedor?: ProveedorLLM;
  readonly baseUrl?: string;
  readonly extraBody?: Readonly<Record<string, unknown>>;
}

function leerApiKey(envVar: string, proveedor: ProveedorLLM): string {
  const valor = process.env[envVar];
  if (valor === undefined || valor === '') {
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.MISSING_API_KEY,
      mensaje:
        `Falta la variable de entorno ${envVar}. Establece tu clave o ` +
        'ejecuta con TEACHER_DRIVERS_MOCK=1 y NODE_ENV=test para usar el modo mock.',
      metadatos: { proveedor, envVar },
    });
  }
  return valor;
}

async function construirClienteOficial(
  envVar: string,
  proveedor: ProveedorLLM,
  baseUrl?: string,
): Promise<ClienteOpenAI> {
  const apiKey = leerApiKey(envVar, proveedor);
  const mod = await import('openai');
  const OpenAI = (
    mod as { default?: new (opts: { apiKey: string; baseURL?: string }) => ClienteOpenAI }
  ).default;
  if (OpenAI === undefined) {
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.LLM_PROVEEDOR_FALLO,
      mensaje: 'No se ha podido cargar el SDK de openai',
      metadatos: { proveedor },
    });
  }
  return new OpenAI(baseUrl !== undefined ? { apiKey, baseURL: baseUrl } : { apiKey });
}

export function crearDriverOpenAI(opciones: OpcionesOpenAI = {}): DriverLLM {
  const proveedor: ProveedorLLM = opciones.proveedor ?? 'openai';
  const envVar =
    opciones.envVar ??
    (proveedor === 'openrouter'
      ? 'OPENROUTER_API_KEY'
      : proveedor === 'nan'
        ? 'NAN_API_KEY'
        : 'OPENAI_API_KEY');
  let clientePromesa: Promise<ClienteOpenAI> | undefined =
    opciones.cliente !== undefined ? Promise.resolve(opciones.cliente) : undefined;

  function obtenerCliente(): Promise<ClienteOpenAI> {
    if (clientePromesa === undefined) {
      clientePromesa = construirClienteOficial(envVar, proveedor, opciones.baseUrl);
    }
    return clientePromesa;
  }

  return {
    proveedor,
    async chat(args: ChatArgs): Promise<RespuestaLLM> {
      const cliente = await obtenerCliente();
      const construirBody = (incluirTemperatura: boolean) => ({
        model: args.modelo,
        // Los modelos gpt-5.x rechazan max_tokens; el parámetro moderno
        // max_completion_tokens vale para todos los modelos actuales y
        // OpenRouter (que reutiliza este driver) acepta ambos.
        ...(args.maxTokens !== undefined ? { max_completion_tokens: args.maxTokens } : {}),
        ...(incluirTemperatura && args.temperatura !== undefined
          ? { temperature: args.temperatura }
          : {}),
        messages: args.mensajes.map((m) => ({ role: m.rol, content: m.contenido })),
        ...(opciones.extraBody !== undefined ? opciones.extraBody : {}),
      });
      const llamar = async (incluirTemperatura: boolean) =>
        cliente.chat.completions.create(
          construirBody(incluirTemperatura),
          args.señalAbort !== undefined ? { signal: args.señalAbort } : undefined,
        );
      try {
        let respuesta: Awaited<ReturnType<typeof llamar>>;
        try {
          respuesta = await llamar(true);
        } catch (causa: unknown) {
          // Los modelos razonadores (gpt-5.x, o-series) solo admiten la
          // temperatura por defecto y devuelven 400 con param temperature.
          // Reintentamos una vez sin ella para no excluirlos del CLI.
          if (args.temperatura !== undefined && esRechazoDeTemperatura(causa)) {
            respuesta = await llamar(false);
          } else {
            throw causa;
          }
        }
        const texto = respuesta.choices[0]?.message?.content ?? '';
        return {
          texto,
          tokensEntrada: respuesta.usage?.prompt_tokens ?? 0,
          tokensSalida: respuesta.usage?.completion_tokens ?? 0,
          modeloUsado: args.modelo,
          proveedor,
        };
      } catch (causa: unknown) {
        if (causa instanceof ErrorTipado) {
          throw causa;
        }
        // SF1-04: no propagamos la causa hacia `Error.cause` porque
        // algunos SDKs vuelcan headers (incluida la API key) en su
        // `message` o `stack`. Solo guardamos el tipo de la causa.
        const causaTipo = causa instanceof Error ? causa.constructor.name : typeof causa;
        throw new ErrorTipado({
          codigo: CODIGOS_ERROR.LLM_PROVEEDOR_FALLO,
          mensaje: `${proveedor} falló para el modelo ${args.modelo}`,
          metadatos: { proveedor, modelo: args.modelo, causaTipo },
        });
      }
    },
  };
}

/**
 * Detecta el 400 "Unsupported value: 'temperature' ..." que devuelven los
 * modelos razonadores de OpenAI cuando se envía una temperatura distinta
 * de la de defecto.
 */
function esRechazoDeTemperatura(causa: unknown): boolean {
  if (!(causa instanceof Error)) return false;
  const conCampos = causa as Error & { status?: number; param?: string };
  if (conCampos.param === 'temperature') return true;
  return conCampos.status === 400 && causa.message.includes("'temperature'");
}
