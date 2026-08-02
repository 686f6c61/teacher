/**
 * @module @uni-686f6c61/teacher/lib/setup-handshake
 *
 * Handshake LLM del wizard `/teacher:setup`. Una llamada chat mínima
 * ("Responde solo OK", `max_tokens` muy bajo) contra el endpoint
 * canónico de cada proveedor. Devuelve `true` si la respuesta es 200
 * con texto generado, `false` en cualquier otro caso (401, 5xx,
 * timeout, JSON inválido, sin texto).
 *
 * NO se exige que la respuesta sea exactamente "OK": los modelos
 * añaden a veces puntuación o saltos de línea. Basta con que el JSON
 * incluya al menos un fragmento de texto no vacío en el campo
 * canónico del proveedor.
 *
 * Todas las llamadas usan `safeFetch` con `permitirHeadersAuth: true`
 * (ADR-041) y `permitirPost: true` (ADR-042). Cero SDK npm. Cero
 * modificación de `process.env`. La API key viaja sólo como parámetro
 * de la función.
 *
 */

import { type LookupSeguro, type RespuestaSegura, safeFetch } from '@uni-686f6c61/teacher-kb';
import { z } from 'zod';

const TIMEOUT_MS_DEFECTO = 30_000;
const PROMPT_HANDSHAKE = 'Responde solo OK';
const MAX_TOKENS = 5;
const MAX_TOKENS_PRUEBA_CAPACIDADES = 24;
const MARCA_DOCUMENTO_OK = 'TEACHER_DOC_OK';
const MARCA_IMAGEN_OK = 'TEACHER_IMAGE_RED';
const PROMPT_DOCUMENTO =
  'Prueba de capacidad de Teacher CLI. Lee este fragmento de documento: ' +
  '"El código docente de verificación es ALFA-7429 y pertenece a una página de temario." ' +
  `Si puedes leer el fragmento, responde exactamente ${MARCA_DOCUMENTO_OK}.`;
const PROMPT_IMAGEN =
  'Mira la imagen adjunta. Si el cuadrado de la imagen es rojo, responde exactamente ' +
  `${MARCA_IMAGEN_OK}. Si no puedes ver la imagen o no es rojo, responde TEACHER_IMAGE_OTHER.`;
const PNG_ROJO_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC';
const PNG_ROJO_DATA_URL = `data:image/png;base64,${PNG_ROJO_BASE64}`;

/** Opciones inyectables para tests y configuración avanzada. */
export interface OpcionesHandshake {
  readonly fetch?: typeof globalThis.fetch;
  readonly lookup?: LookupSeguro;
  readonly timeoutMs?: number;
}

/** Función de handshake para un proveedor concreto. */
export type FuncionHandshake = (
  apiKey: string,
  modelo: string,
  opciones?: OpcionesHandshake,
) => Promise<boolean>;

/** Resultado de la verificación real de capacidades al elegir modelo. */
export interface ResultadoVerificacionModelo {
  readonly ok: boolean;
  readonly documentoOk: boolean;
  readonly imagenOk: boolean;
  readonly detalle?: string;
}

/** Función de verificación enriquecida para un proveedor concreto. */
export type FuncionVerificacionModelo = (
  apiKey: string,
  modelo: string,
  opciones?: OpcionesHandshake,
) => Promise<ResultadoVerificacionModelo>;

// ---------------------------------------------------------------------------
// Helpers comunes
// ---------------------------------------------------------------------------

async function postJson(
  url: string,
  body: string,
  headers: ReadonlyArray<readonly [string, string]>,
  opciones: OpcionesHandshake,
): Promise<RespuestaSegura | undefined> {
  try {
    return await safeFetch(url, {
      method: 'POST',
      permitirPost: true,
      permitirHeadersAuth: true,
      headers,
      body,
      timeoutMs: opciones.timeoutMs ?? TIMEOUT_MS_DEFECTO,
      ...(opciones.fetch !== undefined ? { fetch: opciones.fetch } : {}),
      ...(opciones.lookup !== undefined ? { lookup: opciones.lookup } : {}),
    });
  } catch {
    return undefined;
  }
}

function intentarJson(buf: Uint8Array): unknown {
  try {
    const texto = new TextDecoder('utf-8').decode(buf);
    return JSON.parse(texto);
  } catch {
    return undefined;
  }
}

function noVacio(s: string | undefined): boolean {
  return typeof s === 'string' && s.trim().length > 0;
}

function contieneMarca(s: string | undefined, marca: string): boolean {
  return typeof s === 'string' && s.toUpperCase().includes(marca);
}

function resultadoVerificacion(
  documentoOk: boolean,
  imagenOk: boolean,
  detalle?: string,
): ResultadoVerificacionModelo {
  return {
    ok: documentoOk && imagenOk,
    documentoOk,
    imagenOk,
    ...(detalle !== undefined ? { detalle } : {}),
  };
}

// ---------------------------------------------------------------------------
// Anthropic
// POST https://api.anthropic.com/v1/messages
// headers: x-api-key, anthropic-version: 2023-06-01, content-type: application/json
// body: { model, max_tokens, messages: [{role:"user", content:"..."}] }
// resp 200: { content: [{type:"text", text:"..."}], ... }
// ---------------------------------------------------------------------------

const RespuestaAnthropicSchema = z
  .object({
    content: z.array(
      z
        .object({
          type: z.string().optional(),
          text: z.string().optional(),
        })
        .loose(),
    ),
  })
  .loose();

export async function realizarHandshakeAnthropic(
  apiKey: string,
  modelo: string,
  opciones: OpcionesHandshake = {},
): Promise<boolean> {
  const body = JSON.stringify({
    model: modelo,
    max_tokens: MAX_TOKENS,
    messages: [{ role: 'user', content: PROMPT_HANDSHAKE }],
  });
  const respuesta = await postJson(
    'https://api.anthropic.com/v1/messages',
    body,
    [
      ['x-api-key', apiKey],
      ['anthropic-version', '2023-06-01'],
    ],
    opciones,
  );
  if (respuesta === undefined) return false;
  if (respuesta.status < 200 || respuesta.status >= 300) return false;
  const parseado = intentarJson(respuesta.cuerpo);
  const validado = RespuestaAnthropicSchema.safeParse(parseado);
  if (!validado.success) return false;
  return validado.data.content.some((c) => noVacio(c.text));
}

async function pruebaDocumentoAnthropic(
  apiKey: string,
  modelo: string,
  opciones: OpcionesHandshake,
): Promise<boolean> {
  const body = JSON.stringify({
    model: modelo,
    max_tokens: MAX_TOKENS_PRUEBA_CAPACIDADES,
    temperature: 0,
    messages: [{ role: 'user', content: PROMPT_DOCUMENTO }],
  });
  const respuesta = await postJson(
    'https://api.anthropic.com/v1/messages',
    body,
    [
      ['x-api-key', apiKey],
      ['anthropic-version', '2023-06-01'],
    ],
    opciones,
  );
  if (respuesta === undefined) return false;
  if (respuesta.status < 200 || respuesta.status >= 300) return false;
  const parseado = intentarJson(respuesta.cuerpo);
  const validado = RespuestaAnthropicSchema.safeParse(parseado);
  if (!validado.success) return false;
  return validado.data.content.some((c) => contieneMarca(c.text, MARCA_DOCUMENTO_OK));
}

async function pruebaImagenAnthropic(
  apiKey: string,
  modelo: string,
  opciones: OpcionesHandshake,
): Promise<boolean> {
  const body = JSON.stringify({
    model: modelo,
    max_tokens: MAX_TOKENS_PRUEBA_CAPACIDADES,
    temperature: 0,
    messages: [
      {
        role: 'user',
        content: [
          { type: 'text', text: PROMPT_IMAGEN },
          {
            type: 'image',
            source: { type: 'base64', media_type: 'image/png', data: PNG_ROJO_BASE64 },
          },
        ],
      },
    ],
  });
  const respuesta = await postJson(
    'https://api.anthropic.com/v1/messages',
    body,
    [
      ['x-api-key', apiKey],
      ['anthropic-version', '2023-06-01'],
    ],
    opciones,
  );
  if (respuesta === undefined) return false;
  if (respuesta.status < 200 || respuesta.status >= 300) return false;
  const parseado = intentarJson(respuesta.cuerpo);
  const validado = RespuestaAnthropicSchema.safeParse(parseado);
  if (!validado.success) return false;
  return validado.data.content.some((c) => contieneMarca(c.text, MARCA_IMAGEN_OK));
}

export async function verificarModeloAnthropic(
  apiKey: string,
  modelo: string,
  opciones: OpcionesHandshake = {},
): Promise<ResultadoVerificacionModelo> {
  const documentoOk = await pruebaDocumentoAnthropic(apiKey, modelo, opciones);
  const imagenOk = await pruebaImagenAnthropic(apiKey, modelo, opciones);
  return resultadoVerificacion(documentoOk, imagenOk);
}

// ---------------------------------------------------------------------------
// OpenAI
// POST https://api.openai.com/v1/chat/completions
// headers: authorization: Bearer <key>, content-type: application/json
// body: { model, max_tokens, messages: [{role,content}] }
// resp 200: { choices: [{ message: { content: "..." } }] }
// ---------------------------------------------------------------------------

const RespuestaOpenAISchema = z
  .object({
    choices: z.array(
      z
        .object({
          message: z
            .object({
              content: z.string().optional(),
            })
            .loose()
            .optional(),
        })
        .loose(),
    ),
  })
  .loose();

async function handshakeChatCompletions(
  url: string,
  apiKey: string,
  modelo: string,
  opciones: OpcionesHandshake,
  extraBody: Readonly<Record<string, unknown>> = {},
): Promise<boolean> {
  const body = JSON.stringify({
    model: modelo,
    max_tokens: MAX_TOKENS,
    messages: [{ role: 'user', content: PROMPT_HANDSHAKE }],
    ...extraBody,
  });
  const respuesta = await postJson(url, body, [['authorization', `Bearer ${apiKey}`]], opciones);
  if (respuesta === undefined) return false;
  if (respuesta.status < 200 || respuesta.status >= 300) return false;
  const parseado = intentarJson(respuesta.cuerpo);
  const validado = RespuestaOpenAISchema.safeParse(parseado);
  if (!validado.success) return false;
  return validado.data.choices.some((c) => noVacio(c.message?.content));
}

async function pruebaDocumentoChatCompletions(
  url: string,
  apiKey: string,
  modelo: string,
  opciones: OpcionesHandshake,
  extraBody: Readonly<Record<string, unknown>> = {},
): Promise<boolean> {
  const body = JSON.stringify({
    model: modelo,
    max_tokens: MAX_TOKENS_PRUEBA_CAPACIDADES,
    temperature: 0,
    messages: [{ role: 'user', content: PROMPT_DOCUMENTO }],
    ...extraBody,
  });
  const respuesta = await postJson(url, body, [['authorization', `Bearer ${apiKey}`]], opciones);
  if (respuesta === undefined) return false;
  if (respuesta.status < 200 || respuesta.status >= 300) return false;
  const parseado = intentarJson(respuesta.cuerpo);
  const validado = RespuestaOpenAISchema.safeParse(parseado);
  if (!validado.success) return false;
  return validado.data.choices.some((c) => contieneMarca(c.message?.content, MARCA_DOCUMENTO_OK));
}

async function pruebaImagenChatCompletions(
  url: string,
  apiKey: string,
  modelo: string,
  opciones: OpcionesHandshake,
  extraBody: Readonly<Record<string, unknown>> = {},
): Promise<boolean> {
  const body = JSON.stringify({
    model: modelo,
    max_tokens: MAX_TOKENS_PRUEBA_CAPACIDADES,
    temperature: 0,
    messages: [
      {
        role: 'user',
        content: [
          { type: 'text', text: PROMPT_IMAGEN },
          { type: 'image_url', image_url: { url: PNG_ROJO_DATA_URL } },
        ],
      },
    ],
    ...extraBody,
  });
  const respuesta = await postJson(url, body, [['authorization', `Bearer ${apiKey}`]], opciones);
  if (respuesta === undefined) return false;
  if (respuesta.status < 200 || respuesta.status >= 300) return false;
  const parseado = intentarJson(respuesta.cuerpo);
  const validado = RespuestaOpenAISchema.safeParse(parseado);
  if (!validado.success) return false;
  return validado.data.choices.some((c) => contieneMarca(c.message?.content, MARCA_IMAGEN_OK));
}

async function verificarChatCompletions(
  url: string,
  apiKey: string,
  modelo: string,
  opciones: OpcionesHandshake,
  extraBody: Readonly<Record<string, unknown>> = {},
): Promise<ResultadoVerificacionModelo> {
  const documentoOk = await pruebaDocumentoChatCompletions(
    url,
    apiKey,
    modelo,
    opciones,
    extraBody,
  );
  const imagenOk = await pruebaImagenChatCompletions(url, apiKey, modelo, opciones, extraBody);
  return resultadoVerificacion(documentoOk, imagenOk);
}

export async function realizarHandshakeOpenAI(
  apiKey: string,
  modelo: string,
  opciones: OpcionesHandshake = {},
): Promise<boolean> {
  return handshakeChatCompletions(
    'https://api.openai.com/v1/chat/completions',
    apiKey,
    modelo,
    opciones,
  );
}

export async function verificarModeloOpenAI(
  apiKey: string,
  modelo: string,
  opciones: OpcionesHandshake = {},
): Promise<ResultadoVerificacionModelo> {
  return verificarChatCompletions(
    'https://api.openai.com/v1/chat/completions',
    apiKey,
    modelo,
    opciones,
  );
}

// ---------------------------------------------------------------------------
// OpenRouter (shape compat OpenAI)
// POST https://openrouter.ai/api/v1/chat/completions
// ---------------------------------------------------------------------------

export async function realizarHandshakeOpenRouter(
  apiKey: string,
  modelo: string,
  opciones: OpcionesHandshake = {},
): Promise<boolean> {
  return handshakeChatCompletions(
    'https://openrouter.ai/api/v1/chat/completions',
    apiKey,
    modelo,
    opciones,
  );
}

export async function verificarModeloOpenRouter(
  apiKey: string,
  modelo: string,
  opciones: OpcionesHandshake = {},
): Promise<ResultadoVerificacionModelo> {
  return verificarChatCompletions(
    'https://openrouter.ai/api/v1/chat/completions',
    apiKey,
    modelo,
    opciones,
  );
}

// ---------------------------------------------------------------------------
// NaN (shape compat OpenAI)
// POST https://api.nan.builders/v1/chat/completions
// ---------------------------------------------------------------------------

export async function realizarHandshakeNaN(
  apiKey: string,
  modelo: string,
  opciones: OpcionesHandshake = {},
): Promise<boolean> {
  return handshakeChatCompletions(
    'https://api.nan.builders/v1/chat/completions',
    apiKey,
    modelo,
    opciones,
    { chat_template_kwargs: { enable_thinking: false } },
  );
}

export async function verificarModeloNaN(
  apiKey: string,
  modelo: string,
  opciones: OpcionesHandshake = {},
): Promise<ResultadoVerificacionModelo> {
  return verificarChatCompletions(
    'https://api.nan.builders/v1/chat/completions',
    apiKey,
    modelo,
    opciones,
    { chat_template_kwargs: { enable_thinking: false } },
  );
}

// ---------------------------------------------------------------------------
// Google Gemini
// POST https://generativelanguage.googleapis.com/v1beta/models/${modelo}:generateContent?key=${apiKey}
// body: { contents: [{ parts: [{ text: "..." }] }] }
// resp 200: { candidates: [{ content: { parts: [{ text: "..." }] } }] }
// ---------------------------------------------------------------------------

const RespuestaGoogleSchema = z
  .object({
    candidates: z
      .array(
        z
          .object({
            content: z
              .object({
                parts: z
                  .array(
                    z
                      .object({
                        text: z.string().optional(),
                      })
                      .loose(),
                  )
                  .optional(),
              })
              .loose()
              .optional(),
          })
          .loose(),
      )
      .optional(),
  })
  .loose();

export async function realizarHandshakeGoogle(
  apiKey: string,
  modelo: string,
  opciones: OpcionesHandshake = {},
): Promise<boolean> {
  const url =
    `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(modelo)}:generateContent` +
    `?key=${encodeURIComponent(apiKey)}`;
  const body = JSON.stringify({
    contents: [
      {
        parts: [{ text: PROMPT_HANDSHAKE }],
      },
    ],
    generationConfig: { maxOutputTokens: MAX_TOKENS },
  });
  // Google NO usa headers de autenticación: la key viaja en query string.
  const respuesta = await postJson(url, body, [], opciones);
  if (respuesta === undefined) return false;
  if (respuesta.status < 200 || respuesta.status >= 300) return false;
  const parseado = intentarJson(respuesta.cuerpo);
  const validado = RespuestaGoogleSchema.safeParse(parseado);
  if (!validado.success) return false;
  const candidates = validado.data.candidates ?? [];
  return candidates.some((c) => (c.content?.parts ?? []).some((p) => noVacio(p.text)));
}

async function pruebaGoogle(
  apiKey: string,
  modelo: string,
  opciones: OpcionesHandshake,
  parts: ReadonlyArray<unknown>,
  marcaEsperada: string,
): Promise<boolean> {
  const url =
    `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(modelo)}:generateContent` +
    `?key=${encodeURIComponent(apiKey)}`;
  const body = JSON.stringify({
    contents: [{ parts }],
    generationConfig: {
      maxOutputTokens: MAX_TOKENS_PRUEBA_CAPACIDADES,
      temperature: 0,
    },
  });
  const respuesta = await postJson(url, body, [], opciones);
  if (respuesta === undefined) return false;
  if (respuesta.status < 200 || respuesta.status >= 300) return false;
  const parseado = intentarJson(respuesta.cuerpo);
  const validado = RespuestaGoogleSchema.safeParse(parseado);
  if (!validado.success) return false;
  const candidates = validado.data.candidates ?? [];
  return candidates.some((c) =>
    (c.content?.parts ?? []).some((p) => contieneMarca(p.text, marcaEsperada)),
  );
}

export async function verificarModeloGoogle(
  apiKey: string,
  modelo: string,
  opciones: OpcionesHandshake = {},
): Promise<ResultadoVerificacionModelo> {
  const documentoOk = await pruebaGoogle(
    apiKey,
    modelo,
    opciones,
    [{ text: PROMPT_DOCUMENTO }],
    MARCA_DOCUMENTO_OK,
  );
  const imagenOk = await pruebaGoogle(
    apiKey,
    modelo,
    opciones,
    [{ text: PROMPT_IMAGEN }, { inline_data: { mime_type: 'image/png', data: PNG_ROJO_BASE64 } }],
    MARCA_IMAGEN_OK,
  );
  return resultadoVerificacion(documentoOk, imagenOk);
}

// ---------------------------------------------------------------------------
// Ollama Cloud
// POST https://ollama.com/api/chat
// headers: authorization: Bearer <key>, content-type: application/json
// body: { model, messages: [...], stream: false }
// resp 200: { message: { role: "assistant", content: "..." }, done: true, ... }
// ---------------------------------------------------------------------------

const RespuestaOllamaSchema = z
  .object({
    message: z
      .object({
        content: z.string().optional(),
      })
      .loose()
      .optional(),
  })
  .loose();

export async function realizarHandshakeOllamaCloud(
  apiKey: string,
  modelo: string,
  opciones: OpcionesHandshake = {},
): Promise<boolean> {
  const body = JSON.stringify({
    model: modelo,
    messages: [{ role: 'user', content: PROMPT_HANDSHAKE }],
    stream: false,
    options: { num_predict: MAX_TOKENS },
  });
  const respuesta = await postJson(
    'https://ollama.com/api/chat',
    body,
    [['authorization', `Bearer ${apiKey}`]],
    opciones,
  );
  if (respuesta === undefined) return false;
  if (respuesta.status < 200 || respuesta.status >= 300) return false;
  const parseado = intentarJson(respuesta.cuerpo);
  const validado = RespuestaOllamaSchema.safeParse(parseado);
  if (!validado.success) return false;
  return noVacio(validado.data.message?.content);
}

async function pruebaOllamaCloud(
  apiKey: string,
  modelo: string,
  opciones: OpcionesHandshake,
  mensaje: Readonly<Record<string, unknown>>,
  marcaEsperada: string,
): Promise<boolean> {
  const body = JSON.stringify({
    model: modelo,
    messages: [mensaje],
    stream: false,
    options: {
      num_predict: MAX_TOKENS_PRUEBA_CAPACIDADES,
      temperature: 0,
    },
  });
  const respuesta = await postJson(
    'https://ollama.com/api/chat',
    body,
    [['authorization', `Bearer ${apiKey}`]],
    opciones,
  );
  if (respuesta === undefined) return false;
  if (respuesta.status < 200 || respuesta.status >= 300) return false;
  const parseado = intentarJson(respuesta.cuerpo);
  const validado = RespuestaOllamaSchema.safeParse(parseado);
  if (!validado.success) return false;
  return contieneMarca(validado.data.message?.content, marcaEsperada);
}

export async function verificarModeloOllamaCloud(
  apiKey: string,
  modelo: string,
  opciones: OpcionesHandshake = {},
): Promise<ResultadoVerificacionModelo> {
  const documentoOk = await pruebaOllamaCloud(
    apiKey,
    modelo,
    opciones,
    { role: 'user', content: PROMPT_DOCUMENTO },
    MARCA_DOCUMENTO_OK,
  );
  const imagenOk = await pruebaOllamaCloud(
    apiKey,
    modelo,
    opciones,
    { role: 'user', content: PROMPT_IMAGEN, images: [PNG_ROJO_BASE64] },
    MARCA_IMAGEN_OK,
  );
  return resultadoVerificacion(documentoOk, imagenOk);
}

// ---------------------------------------------------------------------------
// Factory por proveedor
// ---------------------------------------------------------------------------

export function realizarHandshakePara(
  proveedor: 'anthropic' | 'openai' | 'google' | 'nan' | 'ollama-cloud' | 'openrouter',
): FuncionHandshake {
  switch (proveedor) {
    case 'anthropic':
      return realizarHandshakeAnthropic;
    case 'openai':
      return realizarHandshakeOpenAI;
    case 'google':
      return realizarHandshakeGoogle;
    case 'nan':
      return realizarHandshakeNaN;
    case 'ollama-cloud':
      return realizarHandshakeOllamaCloud;
    case 'openrouter':
      return realizarHandshakeOpenRouter;
  }
}

export function verificarModeloPara(
  proveedor: 'anthropic' | 'openai' | 'google' | 'nan' | 'ollama-cloud' | 'openrouter',
): FuncionVerificacionModelo {
  switch (proveedor) {
    case 'anthropic':
      return verificarModeloAnthropic;
    case 'openai':
      return verificarModeloOpenAI;
    case 'google':
      return verificarModeloGoogle;
    case 'nan':
      return verificarModeloNaN;
    case 'ollama-cloud':
      return verificarModeloOllamaCloud;
    case 'openrouter':
      return verificarModeloOpenRouter;
  }
}
