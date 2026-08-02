/**
 * @module @uni-686f6c61/teacher-llm-router/drivers/anthropic
 *
 * Driver real Claude (Anthropic) usando `@anthropic-ai/sdk@0.95.1`.
 * Fail-fast: lee la clave desde `ANTHROPIC_API_KEY` al construir el
 * driver. Si la clave falta, lanza `ErrorTipado(MISSING_API_KEY)` con
 * un mensaje que no incluye el valor de la clave.
 *
 * Para tests, `crearDriverAnthropic` acepta un cliente inyectable que
 * implementa el método `messages.create` con la forma del SDK real.
 *
 */

import { CODIGOS_ERROR, ErrorTipado, type ProveedorLLM } from '@uni-686f6c61/core';
import type { ChatArgs, DriverLLM, RespuestaLLM } from './base.js';

/**
 * Subconjunto del SDK que usamos. Definirlo aquí desacopla el driver
 * de la firma cambiante del cliente real (Anthropic está en 0.x).
 */
interface BodyMensajesAnthropic {
  model: string;
  max_tokens: number;
  system?: string;
  temperature?: number;
  messages: Array<{ role: 'user' | 'assistant'; content: string }>;
}

interface RespuestaMensajeAnthropic {
  content: Array<{ type: string; text?: string }>;
  usage?: { input_tokens?: number; output_tokens?: number };
}

export interface ClienteAnthropic {
  messages: {
    create(args: BodyMensajesAnthropic): Promise<RespuestaMensajeAnthropic>;
    /**
     * Streaming del SDK oficial. Obligatorio para peticiones largas:
     * el SDK rechaza `create` cuando `max_tokens` implica operaciones
     * que pueden superar 10 minutos.
     */
    stream?(args: BodyMensajesAnthropic): {
      finalMessage(): Promise<RespuestaMensajeAnthropic>;
    };
  };
}

export interface OpcionesAnthropic {
  /** Cliente inyectado (para tests). Si se omite, se construye con `ANTHROPIC_API_KEY`. */
  readonly cliente?: ClienteAnthropic;
  /** Override opcional del nombre de env var (para tests). Defecto `ANTHROPIC_API_KEY`. */
  readonly envVar?: string;
}

const PROVEEDOR: ProveedorLLM = 'anthropic';

function leerApiKey(envVar: string): string {
  const valor = process.env[envVar];
  if (valor === undefined || valor === '') {
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.MISSING_API_KEY,
      mensaje:
        `Falta la variable de entorno ${envVar}. Establece tu clave de Anthropic o ` +
        'ejecuta con TEACHER_DRIVERS_MOCK=1 y NODE_ENV=test para usar el modo mock.',
      metadatos: { proveedor: PROVEEDOR, envVar },
    });
  }
  return valor;
}

async function construirClienteOficial(envVar: string): Promise<ClienteAnthropic> {
  const apiKey = leerApiKey(envVar);
  // Import dinámico: el SDK solo se carga si se usa el driver real.
  const mod = await import('@anthropic-ai/sdk');
  const Anthropic = (mod as { default?: new (opts: { apiKey: string }) => ClienteAnthropic })
    .default;
  if (Anthropic === undefined) {
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.LLM_PROVEEDOR_FALLO,
      mensaje: 'No se ha podido cargar @anthropic-ai/sdk',
      metadatos: { proveedor: PROVEEDOR },
    });
  }
  return new Anthropic({ apiKey });
}

export function crearDriverAnthropic(opciones: OpcionesAnthropic = {}): DriverLLM {
  const envVar = opciones.envVar ?? 'ANTHROPIC_API_KEY';
  let clientePromesa: Promise<ClienteAnthropic> | undefined =
    opciones.cliente !== undefined ? Promise.resolve(opciones.cliente) : undefined;

  function obtenerCliente(): Promise<ClienteAnthropic> {
    if (clientePromesa === undefined) {
      clientePromesa = construirClienteOficial(envVar);
    }
    return clientePromesa;
  }

  return {
    proveedor: PROVEEDOR,
    async chat(args: ChatArgs): Promise<RespuestaLLM> {
      const cliente = await obtenerCliente();
      const system = args.mensajes.find((m) => m.rol === 'system')?.contenido;
      const messages = args.mensajes
        .filter((m) => m.rol !== 'system')
        .map((m) => ({
          role: m.rol as 'user' | 'assistant',
          content: m.contenido,
        }));
      const construirBody = (incluirTemperatura: boolean) => ({
        model: args.modelo,
        max_tokens: args.maxTokens ?? 1024,
        ...(system !== undefined ? { system } : {}),
        ...(incluirTemperatura && args.temperatura !== undefined
          ? { temperature: args.temperatura }
          : {}),
        messages,
      });
      const ejecutar = async (incluirTemperatura: boolean): Promise<RespuestaMensajeAnthropic> => {
        const body = construirBody(incluirTemperatura);
        try {
          return await cliente.messages.create(body);
        } catch (causa: unknown) {
          // El SDK exige streaming para peticiones que pueden superar
          // 10 minutos (max_tokens altos). Reintentamos en streaming y
          // devolvemos el mensaje final acumulado.
          if (exigeStreamingAnthropic(causa) && cliente.messages.stream !== undefined) {
            return await cliente.messages.stream(body).finalMessage();
          }
          throw causa;
        }
      };
      try {
        let respuesta: RespuestaMensajeAnthropic;
        try {
          respuesta = await ejecutar(true);
        } catch (causa: unknown) {
          // Los modelos Claude 4.7+ rechazan `temperature` como
          // deprecada (mismo patrón que los gpt-5.x). Reintentamos una
          // vez sin ella para no excluirlos del CLI.
          if (args.temperatura !== undefined && esRechazoDeTemperaturaAnthropic(causa)) {
            respuesta = await ejecutar(false);
          } else {
            throw causa;
          }
        }
        const texto = respuesta.content
          .filter((c) => c.type === 'text' && typeof c.text === 'string')
          .map((c) => c.text as string)
          .join('');
        return {
          texto,
          tokensEntrada: respuesta.usage?.input_tokens ?? 0,
          tokensSalida: respuesta.usage?.output_tokens ?? 0,
          modeloUsado: args.modelo,
          proveedor: PROVEEDOR,
        };
      } catch (causa: unknown) {
        if (causa instanceof ErrorTipado) {
          throw causa;
        }
        // SF1-04: no propagamos la causa hacia `Error.cause` porque
        // algunos SDKs no oficiales o stacks de fetch pueden incluir la
        // API key en `message`/`stack`. Solo registramos el tipo de la
        // causa para diagnóstico sin filtrar la clave (TM1-02).
        const causaTipo = causa instanceof Error ? causa.constructor.name : typeof causa;
        throw new ErrorTipado({
          codigo: CODIGOS_ERROR.LLM_PROVEEDOR_FALLO,
          mensaje: `Anthropic falló para el modelo ${args.modelo}`,
          metadatos: { proveedor: PROVEEDOR, modelo: args.modelo, causaTipo },
        });
      }
    },
  };
}

/**
 * Detecta el 400 "`temperature` is deprecated for this model" que
 * devuelven los modelos Claude 4.7+ cuando se envía temperatura.
 */
function esRechazoDeTemperaturaAnthropic(causa: unknown): boolean {
  if (!(causa instanceof Error)) return false;
  const conStatus = causa as Error & { status?: number };
  return conStatus.status === 400 && causa.message.includes('temperature');
}

/**
 * Detecta el rechazo del SDK "Streaming is required for operations that
 * may take longer than 10 minutes" (max_tokens altos).
 */
function exigeStreamingAnthropic(causa: unknown): boolean {
  return causa instanceof Error && causa.message.includes('Streaming is required');
}
