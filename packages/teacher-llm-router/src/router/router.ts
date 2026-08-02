/**
 * @module @uni-686f6c61/teacher-llm-router/router/router
 *
 * Router LLM. Une perfil → modelo → driver → presupuesto → respuesta
 * con `decisiones` y `presupuesto` en cada llamada.
 *
 * Ciclo de `chat`:
 * 1. Resolver modelo del perfil.
 * 2. Verificar tier mínimo si la llamada lo exige.
 * 3. Estimar coste contra el contador (rechaza si rebasa).
 * 4. Invocar el driver.
 * 5. Acumular coste real, calcular coste real.
 * 6. Devolver `RespuestaRouter` con todo el contexto.
 *
 * Fallback simple en cascada: si el modelo principal lanza
 * `LLM_PROVEEDOR_FALLO` y hay `fallback` configurado, intenta el
 * siguiente. Si todos fallan, `LLM_TODOS_FALLARON`.
 *
 */

import type { EventBus, ProfesorConfig, ProveedorLLM, TareaLLM, Tier } from '@uni-686f6c61/core';
import { CODIGOS_ERROR, ErrorTipado, esErrorTipado } from '@uni-686f6c61/core';
import type { DriverLLM } from '../drivers/base.js';
import { crearDriver } from '../drivers/factory.js';
import { ContadorPresupuestoSesion, type EstadoPresupuesto } from '../precios/contador.js';
import { calcularCoste, estimarCosteMax, type ModeloDeFacturacion } from '../precios/tabla.js';
import { verificarTierMinimo } from './minimum_tier.js';
import { aProveedorModelo, resolverModelo, resolverPerfil } from './perfil.js';
import { conReintentos, type OpcionesReintentos } from './reintentos.js';

export interface OpcionesRouter {
  readonly config: ProfesorConfig;
  readonly bus?: EventBus;
  readonly mock?: boolean;
  readonly fetch?: typeof fetch;
  readonly onAvisoPresupuesto?: (estado: EstadoPresupuesto) => void;
  /**
   * Cadena de fallback global por intentos: si el primario falla con
   * `LLM_PROVEEDOR_FALLO`, se intenta cada modelo de la lista en orden.
   */
  readonly fallback?: ReadonlyArray<string>;
  /**
   * Inyección de drivers (tests). Si se proporciona, el router usa
   * `crearDriverPersonalizado(proveedor)` en lugar de la factory real.
   */
  readonly crearDriverPersonalizado?: (proveedor: ProveedorLLM) => DriverLLM;
  /**
   * Política de reintentos por proveedor (PRD HU-21). Defecto: 2
   * reintentos con backoff 250 ms / 500 ms.
   */
  readonly reintentos?: OpcionesReintentos;
}

export interface ChatRouterArgs {
  readonly tarea: TareaLLM;
  readonly mensajes: ReadonlyArray<{ rol: 'system' | 'user' | 'assistant'; contenido: string }>;
  readonly minimumTier?: Tier;
  readonly modeloOverride?: string;
  readonly maxTokens?: number;
  readonly temperatura?: number;
}

export interface RespuestaRouter {
  readonly texto: string;
  readonly tokensEntrada: number;
  readonly tokensSalida: number;
  readonly modeloUsado: string;
  readonly proveedorUsado: ProveedorLLM;
  readonly proveedoresIntentados: ReadonlyArray<ProveedorLLM>;
  readonly fallbacksAplicados: number;
  readonly costeUsd: number | null;
  readonly modeloDeFacturacion: ModeloDeFacturacion;
  /** ISO8601 UTC. */
  readonly fecha: string;
  readonly decisiones: ReadonlyArray<string>;
  readonly presupuesto: EstadoPresupuesto;
}

export interface Router {
  chat(args: ChatRouterArgs): Promise<RespuestaRouter>;
  estadoPresupuesto(): EstadoPresupuesto;
}

interface IntentoResultado {
  readonly respuesta: RespuestaRouter;
}

/**
 * Crea un `Router` LLM configurado con el perfil del profesor.
 *
 * El router:
 * 1. Resuelve el modelo según el perfil (A/B/C/custom) y la tarea.
 * 2. Verifica el tier mínimo si la llamada lo exige.
 * 3. Estima y controla el presupuesto antes de tocar la red.
 * 4. Ejecuta el driver con reintentos exponenciales.
 * 5. Aplica fallback en cascada si el proveedor falla.
 * 6. Devuelve la respuesta con trazabilidad completa (`decisiones`).
 *
 * @param opciones - Configuración del router, incluyendo `config` (obligatorio).
 * @returns `Router` con el método `chat` y `estadoPresupuesto`.
 *
 * @throws {ErrorTipado} `LLM_TODOS_FALLARON` si todos los proveedores del fallback fallan.
 * @throws {ErrorTipado} `BUDGET_EXCEEDED` si el presupuesto está agotado.
 * @throws {ErrorTipado} `LLM_TIER_INSUFICIENTE` si el modelo no cumple el `minimumTier`.
 *
 * @example
 * const config = await cargarConfig('./course.config.yml');
 * const router = crearRouter({ config });
 * const r = await router.chat({ tarea: 'reasoning_default', mensajes: [...] });
 * console.log(r.texto, r.costeUsd);
 */
export function crearRouter(opciones: OpcionesRouter): Router {
  const contador = new ContadorPresupuestoSesion({
    maxUsd: opciones.config.limites.presupuesto_usd_max,
    ...(opciones.onAvisoPresupuesto !== undefined ? { onAviso: opciones.onAvisoPresupuesto } : {}),
  });

  function instanciarDriver(proveedor: ProveedorLLM): DriverLLM {
    if (opciones.crearDriverPersonalizado !== undefined) {
      return opciones.crearDriverPersonalizado(proveedor);
    }
    const opcionesFactory: {
      proveedor: ProveedorLLM;
      mock?: boolean;
      fetch?: typeof fetch;
    } = { proveedor };
    if (opciones.mock !== undefined) {
      opcionesFactory.mock = opciones.mock;
    }
    if (opciones.fetch !== undefined) {
      opcionesFactory.fetch = opciones.fetch;
    }
    return crearDriver(opcionesFactory);
  }

  function tokensEntradaAprox(args: ChatRouterArgs): number {
    const longitud = args.mensajes.reduce((acc, m) => acc + m.contenido.length, 0);
    return Math.max(1, Math.ceil(longitud / 4));
  }

  async function intentar(
    modeloId: string,
    args: ChatRouterArgs,
    proveedoresIntentados: ProveedorLLM[],
    decisiones: string[],
    fallbacksAplicados: number,
  ): Promise<IntentoResultado> {
    const { provider, model } = aProveedorModelo(modeloId);
    if (args.minimumTier !== undefined) {
      verificarTierMinimo(model, args.minimumTier);
    }
    const tokensInEstim = tokensEntradaAprox(args);
    const maxTokens = args.maxTokens ?? 1024;
    const estimado = estimarCosteMax(model, tokensInEstim, maxTokens);
    contador.verificarCabe(estimado.costeUsd);

    proveedoresIntentados.push(provider);
    const driver = instanciarDriver(provider);
    decisiones.push(`intento con ${provider}/${model}`);

    const chatArgs: {
      mensajes: ReadonlyArray<{ rol: 'system' | 'user' | 'assistant'; contenido: string }>;
      modelo: string;
      temperatura?: number;
      maxTokens?: number;
    } = { mensajes: args.mensajes, modelo: model };
    if (args.temperatura !== undefined) {
      chatArgs.temperatura = args.temperatura;
    }
    if (args.maxTokens !== undefined) {
      chatArgs.maxTokens = args.maxTokens;
    }
    // HU-21: política de reintentos. La estimación de presupuesto y el
    // `verificarCabe` ya están aplicados arriba; aquí solo reintenta la
    // llamada al driver (errores transitorios).
    const r = await conReintentos(() => driver.chat(chatArgs), {
      ...(opciones.reintentos ?? {}),
      onReintento: (info) => {
        decisiones.push(
          `reintento ${info.intento} con ${provider}/${model} tras ${info.causaCodigo ?? 'error'}`,
        );
        if (opciones.reintentos?.onReintento !== undefined) {
          opciones.reintentos.onReintento(info);
        }
      },
    });

    const coste = calcularCoste(r.modeloUsado, r.tokensEntrada, r.tokensSalida);
    if (coste.costeUsd !== null && coste.costeUsd > 0) {
      contador.confirmarGasto(coste.costeUsd);
    } else if (coste.modeloDeFacturacion === 'suscripcion') {
      // Llamada contabilizada (incrementa contador) aunque el coste sea 0.
      contador.confirmarGasto(0);
    }
    if (
      contador.estado().avisoDisparado &&
      !decisiones.some((d) => d.startsWith('aviso de presupuesto'))
    ) {
      const est = contador.estado();
      decisiones.push(
        `aviso de presupuesto: 80% del límite alcanzado (${est.acumuladoUsd} / ${est.maxUsd} USD)`,
      );
    }

    const respuesta: RespuestaRouter = {
      texto: r.texto,
      tokensEntrada: r.tokensEntrada,
      tokensSalida: r.tokensSalida,
      modeloUsado: r.modeloUsado,
      proveedorUsado: r.proveedor,
      proveedoresIntentados,
      fallbacksAplicados,
      costeUsd: coste.costeUsd,
      modeloDeFacturacion: coste.modeloDeFacturacion,
      fecha: new Date().toISOString(),
      decisiones,
      presupuesto: contador.estado(),
    };
    return { respuesta };
  }

  function resolverModeloConFallbackIntraPerfil(
    perfil: ReturnType<typeof resolverPerfil>,
    tarea: TareaLLM,
    decisiones: string[],
  ): string {
    try {
      return resolverModelo(perfil, tarea).model;
    } catch (causa: unknown) {
      // HU-20: si la tarea es `diagram_codegen` y el perfil no la declara,
      // hacer fallback trazable a `reasoning_default` del mismo perfil.
      if (
        esErrorTipado(causa) &&
        causa.codigo === CODIGOS_ERROR.CFG_MODELO_DESCONOCIDO &&
        tarea === 'diagram_codegen'
      ) {
        const sustituto = resolverModelo(perfil, 'reasoning_default').model;
        decisiones.push(
          `fallback intra-perfil: diagram_codegen no declarado, usando reasoning_default → ${sustituto}`,
        );
        return sustituto;
      }
      throw causa;
    }
  }

  async function chat(args: ChatRouterArgs): Promise<RespuestaRouter> {
    const perfil = resolverPerfil(opciones.config);
    const decisiones: string[] = [];
    const modeloPrincipal =
      args.modeloOverride !== undefined
        ? args.modeloOverride
        : resolverModeloConFallbackIntraPerfil(perfil, args.tarea, decisiones);
    const cadena = [modeloPrincipal, ...(opciones.fallback ?? [])];
    const proveedoresIntentados: ProveedorLLM[] = [];
    let ultimoError: ErrorTipado | undefined;

    for (let i = 0; i < cadena.length; i += 1) {
      const modeloId = cadena[i];
      if (modeloId === undefined) {
        continue;
      }
      try {
        const { respuesta } = await intentar(modeloId, args, proveedoresIntentados, decisiones, i);
        return respuesta;
      } catch (causa: unknown) {
        if (esErrorTipado(causa)) {
          if (causa.codigo === CODIGOS_ERROR.BUDGET_EXCEEDED) {
            // Presupuesto: aborta de inmediato, no salta al siguiente.
            decisiones.push(`fallback abortado por BUDGET_EXCEEDED`);
            throw causa;
          }
          if (causa.codigo === CODIGOS_ERROR.LLM_TIER_INSUFICIENTE) {
            throw causa;
          }
          ultimoError = causa;
          decisiones.push(`fallo con ${modeloId}: ${causa.codigo}`);
          continue;
        }
        ultimoError = new ErrorTipado({
          codigo: CODIGOS_ERROR.LLM_PROVEEDOR_FALLO,
          mensaje: `Driver no tipado falló para ${modeloId}`,
          causa,
        });
        decisiones.push(`fallo no tipado con ${modeloId}`);
      }
    }

    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.LLM_TODOS_FALLARON,
      mensaje: 'Todos los proveedores del fallback han fallado',
      causa: ultimoError,
      metadatos: { proveedoresIntentados, decisiones },
    });
  }

  return {
    chat,
    estadoPresupuesto: () => contador.estado(),
  };
}
