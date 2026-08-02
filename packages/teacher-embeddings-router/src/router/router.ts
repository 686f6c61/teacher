/**
 * @module @uni-686f6c61/teacher-embeddings-router/router/router
 *
 * `EmbeddingsRouter`: dos slots de backend (texto / código), cambio
 * con confirmación, manifiesto por respuesta. API pública alineada con
 * la sección 4.1 de la arquitectura fase 1.
 *
 */

import type { EventBus } from '@uni-686f6c61/core';
import { CODIGOS_ERROR, ErrorTipado } from '@uni-686f6c61/core';
import type {
  ArgsEmbeddear,
  BackendEmbeddings,
  BackendEmbeddingsId,
  FamiliaContenido,
  RespuestaEmbeddings,
} from '../backends/base.js';
import { crearBackend } from '../backends/factory.js';
import { ejecutarCambioBackend } from './cambio.js';

export interface OpcionesEmbeddingsRouter {
  readonly asignaturaId: string;
  readonly backendTexto: BackendEmbeddingsId;
  readonly backendCodigo?: BackendEmbeddingsId;
  readonly dimTexto?: 256 | 512 | 1024 | 2048;
  readonly bus?: EventBus;
  readonly mock?: boolean;
  readonly fetch?: typeof fetch;
  /** Inyección para tests: crea el backend a partir del id. */
  readonly crearBackendPersonalizado?: (id: BackendEmbeddingsId) => BackendEmbeddings;
}

export interface ArgsEmbeddearRouter {
  readonly textos: ReadonlyArray<string>;
  readonly familia: FamiliaContenido;
}

export interface ArgsCambiarBackendRouter {
  readonly familia: FamiliaContenido;
  readonly nuevo: BackendEmbeddingsId;
  readonly confirmado: boolean;
}

export interface EmbeddingsRouter {
  embeddear(args: ArgsEmbeddearRouter): Promise<RespuestaEmbeddings>;
  cambiarBackend(args: ArgsCambiarBackendRouter): Promise<void>;
  backendActual(familia: FamiliaContenido): BackendEmbeddingsId;
}

/**
 * Crea un `EmbeddingsRouter` con dos slots de backend (texto / código).
 *
 * El router:
 * 1. Selecciona el backend según `args.familia` (`backendTexto` o `backendCodigo`).
 * 2. Instancia el backend una sola vez y lo cachea (PERF-02) para evitar
 *    recargar modelos locales (Transformers.js ~118 MB) en cada llamada.
 * 3. Devuelve `RespuestaEmbeddings` con manifiesto de modelo obligatorio.
 *
 * El cambio de backend exige `confirmado: true` y emite `EMBEDDINGS_BACKEND_CHANGED`
 * al bus de `core` para que `teacher-kb` orqueste el reindexado en fase 2.
 *
 * @param opciones - Configuración del router; `asignaturaId` y `backendTexto` son obligatorios.
 * @returns `EmbeddingsRouter` con `embeddear`, `cambiarBackend` y `backendActual`.
 *
 * @throws {ErrorTipado} `EMB_CAMBIO_BACKEND_SIN_CONFIRMAR` al intentar cambiar sin confirmación.
 * @throws {ErrorTipado} `EMB_DIM_NO_SOPORTADA` si la dim solicitada no es válida para el backend.
 * @throws {ErrorTipado} `MISSING_API_KEY` si falta la clave del proveedor.
 *
 * @example
 * const router = crearEmbeddingsRouter({
 *   asignaturaId: 'algebra-lineal-2026',
 *   backendTexto: 'voyage-4-large',
 *   dimTexto: 1024,
 * });
 * const r = await router.embeddear({ textos: ['texto'], familia: 'text' });
 * console.log(r.dim, r.modelo, r.generadoEn);
 */
export function crearEmbeddingsRouter(opciones: OpcionesEmbeddingsRouter): EmbeddingsRouter {
  let actualTexto = opciones.backendTexto;
  let actualCodigo: BackendEmbeddingsId = opciones.backendCodigo ?? opciones.backendTexto;

  // PERF-02: cache de instancias por id. Evita que Transformers.js
  // recargue el modelo de 118 MB en cada llamada y elimina la
  // re-construcción innecesaria del resto de backends.
  const cacheInstancias = new Map<BackendEmbeddingsId, BackendEmbeddings>();

  function instanciar(id: BackendEmbeddingsId): BackendEmbeddings {
    const cacheada = cacheInstancias.get(id);
    if (cacheada !== undefined) {
      return cacheada;
    }
    const construida = construir(id);
    cacheInstancias.set(id, construida);
    return construida;
  }

  function construir(id: BackendEmbeddingsId): BackendEmbeddings {
    if (opciones.crearBackendPersonalizado !== undefined) {
      return opciones.crearBackendPersonalizado(id);
    }
    const base: { backend: BackendEmbeddingsId; mock?: boolean; fetch?: typeof fetch } = {
      backend: id,
    };
    if (opciones.mock !== undefined) {
      base.mock = opciones.mock;
    }
    if (opciones.fetch !== undefined) {
      base.fetch = opciones.fetch;
    }
    return crearBackend(base);
  }

  function backendActual(familia: FamiliaContenido): BackendEmbeddingsId {
    return familia === 'code' ? actualCodigo : actualTexto;
  }

  async function embeddear(args: ArgsEmbeddearRouter): Promise<RespuestaEmbeddings> {
    const id = backendActual(args.familia);
    const backend = instanciar(id);
    if (!backend.familias.includes(args.familia)) {
      throw new ErrorTipado({
        codigo: CODIGOS_ERROR.EMB_BACKEND_DESCONOCIDO,
        mensaje: `El backend "${id}" no soporta la familia "${args.familia}".`,
        metadatos: { backend: id, familia: args.familia, soportadas: backend.familias },
      });
    }
    const embeddearArgs: ArgsEmbeddear = {
      textos: args.textos,
      familia: args.familia,
      ...(opciones.dimTexto !== undefined && args.familia === 'text'
        ? { dim: opciones.dimTexto }
        : {}),
    };
    return backend.embeddear(embeddearArgs);
  }

  async function cambiarBackend(args: ArgsCambiarBackendRouter): Promise<void> {
    const anterior = backendActual(args.familia);
    const ctx: { asignaturaId: string; anterior: BackendEmbeddingsId; bus?: EventBus } = {
      asignaturaId: opciones.asignaturaId,
      anterior,
    };
    if (opciones.bus !== undefined) {
      ctx.bus = opciones.bus;
    }
    await ejecutarCambioBackend(args, ctx);
    if (args.familia === 'code') {
      actualCodigo = args.nuevo;
    } else {
      actualTexto = args.nuevo;
    }
    // Invalida la cache del id anterior: si se reactivara más tarde,
    // queremos reconstruir (puede que el backend mantuviera estado
    // interno que ya no es válido tras el cambio).
    cacheInstancias.delete(anterior);
  }

  return { embeddear, cambiarBackend, backendActual };
}
