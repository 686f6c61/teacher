/**
 * @module @uni-686f6c61/teacher-bibliography/api
 *
 * Punto de entrada público del paquete. Orquesta validación → caché →
 * dispatch a proveedor → format APA → persistencia en `verifications` y
 * `bibliography_cache`. Implementa el flujo del § 3 del architecture.
 *
 * Decisiones operativas:
 *   - **Persistencia de verifications**: la tabla `verifications` de
 *     `teacher-kb` no admite `kind='cita_externa'` en su CHECK (versión
 *     actual del esquema, migraciones 001-006). Persistimos con
 *     `kind='cita_interna'` + `evidence.bibliography_externa=true` y
 *     `evidence.fuente`, `evidence.lookupKey`. `generarBibliografia` y
 *     `generarReporteVerificacion` filtran por esa marca.
 *   - **PII**: el `contactEmail` NO se incluye en `evidence_json` ni se
 *     loguea. Sólo viaja en el `User-Agent` del request (TM-BIB-05).
 *   - **Stale-while-error**: condición 9 — opt-in. Si la red falla y
 *     existe entrada vencida, se devuelve con `stale: true` y se
 *     persiste verificación con `status='needs_review'`.
 */

import { createHash, randomUUID } from 'node:crypto';
import { CODIGOS_ERROR, ErrorTipado, esErrorTipado } from '@uni-686f6c61/core';
import { insertarVerificacion, listarPorArtefacto, type Store } from '@uni-686f6c61/teacher-kb';
import { guardar, obtener, obtenerIgnorandoTtl } from './cache/store.js';
import { formatearApa } from './format/apa.js';
import { consultarArxiv } from './providers/arxiv.js';
import { consultarCrossref } from './providers/crossref.js';
import { consultarGoogleBooks } from './providers/google-books.js';
import { consultarOpenAlex } from './providers/openalex.js';
import { consultarOpenLibrary } from './providers/openlibrary.js';
import type {
  EntradaReferencia,
  EntradaReporte,
  FuenteProveedor,
  MetadataReferencia,
  OpcionesVerificarReferencia,
  ReporteVerificacion,
  ResultadoVerificacion,
} from './tipos.js';
import { TTL_DEFECTO_MS } from './tipos.js';
import { validarArxivId, validarDoi, validarIsbn } from './validate.js';

interface DespachoProveedor {
  readonly fuente: Exclude<FuenteProveedor, 'cache'>;
  readonly kind: 'doi' | 'isbn' | 'arxiv' | 'openalex';
  readonly lookupKey: string;
  readonly ejecutar: () => Promise<MetadataReferencia | null>;
}

function hashTituloAutores(titulo: string, autores: ReadonlyArray<string>): string {
  // Hash determinista para la lookup_key OpenAlex. SHA-256 truncado a
  // 16 hex chars (64 bits): suficiente para evitar colisiones prácticas
  // dentro de la caché del profesor.
  return createHash('sha256')
    .update(`${titulo}\n${autores.join('\n')}`)
    .digest('hex')
    .slice(0, 16);
}

function elegirProveedor(
  entrada: EntradaReferencia,
  opciones: OpcionesVerificarReferencia,
): DespachoProveedor {
  const opt = {
    ...(opciones.fetch !== undefined ? { fetch: opciones.fetch } : {}),
    ...(opciones.lookup !== undefined ? { lookup: opciones.lookup } : {}),
    ...(opciones.contactEmail !== undefined ? { contactEmail: opciones.contactEmail } : {}),
  };
  if (entrada.doi !== undefined) {
    const doi = validarDoi(entrada.doi);
    return {
      fuente: 'crossref',
      kind: 'doi',
      lookupKey: `doi:${doi}`,
      ejecutar: () => consultarCrossref(doi, opt),
    };
  }
  if (entrada.arxivId !== undefined) {
    const id = validarArxivId(entrada.arxivId);
    return {
      fuente: 'arxiv',
      kind: 'arxiv',
      lookupKey: `arxiv:${id}`,
      ejecutar: () => consultarArxiv(id, opt),
    };
  }
  if (entrada.isbn !== undefined) {
    const isbn = validarIsbn(entrada.isbn);
    return {
      fuente: 'openlibrary',
      kind: 'isbn',
      lookupKey: `isbn:${isbn}`,
      ejecutar: () => consultarOpenLibrary(isbn, opt),
    };
  }
  if (entrada.titulo !== undefined && entrada.autores !== undefined && entrada.autores.length > 0) {
    const hash = hashTituloAutores(entrada.titulo, [...entrada.autores]);
    return {
      fuente: 'openalex',
      kind: 'openalex',
      lookupKey: `openalex:${hash}`,
      ejecutar: () =>
        consultarOpenAlex({ titulo: entrada.titulo ?? '', autores: entrada.autores ?? [] }, opt),
    };
  }
  throw new ErrorTipado({
    codigo: CODIGOS_ERROR.KB_BIB_PROVIDER_UNAVAILABLE,
    mensaje: 'Entrada sin identificadores válidos (DOI, ISBN, arXivId, o título+autores)',
    metadatos: {},
  });
}

function aIso(d: Date): string {
  return d.toISOString().replace(/\.\d{3}Z$/, 'Z');
}

function persistirVerificacion(
  store: Store,
  args: {
    readonly temaId: string;
    readonly status: 'ok' | 'fallo' | 'needs_review';
    readonly fuente: FuenteProveedor;
    readonly lookupKey: string;
    readonly motivo?: string;
    readonly stale?: boolean;
    readonly ahora: Date;
  },
): void {
  const evidence: Record<string, unknown> = {
    bibliography_externa: true,
    fuente: args.fuente,
    lookupKey: args.lookupKey,
  };
  if (args.motivo !== undefined) evidence['motivo'] = args.motivo;
  if (args.stale === true) evidence['stale'] = true;
  insertarVerificacion(store, {
    id: randomUUID(),
    targetKind: 'artifact',
    targetId: args.temaId,
    kind: 'cita_interna',
    status: args.status,
    evidence,
    createdAt: aIso(args.ahora),
  });
}

/**
 * Verifica una referencia bibliográfica contra el proveedor correspondiente.
 * Cumple el flujo del § 3 del architecture y todas las condiciones del
 * threat model que aplican a esta capa (sanitización ya está en cache,
 * SSRF ya está en safeFetch, etc.).
 */
export async function verificarReferencia(
  entrada: EntradaReferencia,
  opciones: OpcionesVerificarReferencia,
): Promise<ResultadoVerificacion> {
  const ahora = (opciones.ahora ?? (() => new Date()))();
  const ttlMs = opciones.ttlMs ?? TTL_DEFECTO_MS;
  const despacho = elegirProveedor(entrada, opciones);

  // 1. Cache hit válido.
  const hit = obtener(opciones.store, despacho.lookupKey, ahora);
  if (hit !== undefined) {
    if (opciones.temaId !== undefined) {
      persistirVerificacion(opciones.store, {
        temaId: opciones.temaId,
        status: 'ok',
        fuente: 'cache',
        lookupKey: despacho.lookupKey,
        ahora,
      });
    }
    return {
      encontrada: true,
      fuente: 'cache',
      metadata: hit.metadata,
      citaApa: hit.citaApa,
    };
  }

  // 2. Cache miss / vencido → red.
  let metadata: MetadataReferencia | null;
  try {
    metadata = await despacho.ejecutar();
    // Escalera de respaldo (plan calidad 2026-06): los manuales
    // docentes sin DOI muchas veces solo aparecen en Google Books. Si
    // el proveedor primario no encuentra la referencia, se intenta el
    // respaldo antes de declararla 'para revisar'.
    if (metadata === null && (entrada.isbn !== undefined || entrada.titulo !== undefined)) {
      const respaldo = await consultarGoogleBooks(
        entrada.isbn !== undefined ? { isbn: entrada.isbn } : { titulo: entrada.titulo ?? '' },
        {
          ...(opciones.fetch !== undefined ? { fetch: opciones.fetch } : {}),
          ...(opciones.lookup !== undefined ? { lookup: opciones.lookup } : {}),
          ...(opciones.contactEmail !== undefined ? { contactEmail: opciones.contactEmail } : {}),
        },
      ).catch(() => null);
      if (respaldo !== null) metadata = respaldo;
    }
  } catch (err) {
    // 2.a. Stale-while-error si flag activo.
    if (opciones.permitirCacheVencida === true) {
      const stale = obtenerIgnorandoTtl(opciones.store, despacho.lookupKey);
      if (stale !== undefined) {
        if (opciones.temaId !== undefined) {
          persistirVerificacion(opciones.store, {
            temaId: opciones.temaId,
            status: 'needs_review',
            fuente: despacho.fuente,
            lookupKey: despacho.lookupKey,
            motivo: 'stale-while-error',
            stale: true,
            ahora,
          });
        }
        return {
          encontrada: true,
          fuente: despacho.fuente,
          metadata: stale.metadata,
          citaApa: stale.citaApa,
          stale: true,
        };
      }
    }
    // 2.b. Persistir fallo si tenemos temaId.
    if (opciones.temaId !== undefined) {
      persistirVerificacion(opciones.store, {
        temaId: opciones.temaId,
        status: 'fallo',
        fuente: despacho.fuente,
        lookupKey: despacho.lookupKey,
        motivo: esErrorTipado(err) ? err.codigo : 'desconocido',
        ahora,
      });
    }
    // 2.c. Re-lanzar errores tipados; envolver el resto en PROVIDER_UNAVAILABLE.
    if (esErrorTipado(err)) {
      throw err;
    }
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.KB_BIB_PROVIDER_UNAVAILABLE,
      mensaje: 'Proveedor falló por error no tipado',
      metadatos: { proveedor: despacho.fuente },
      causa: err,
    });
  }

  // 3. No encontrada (404, {}, sin match): persistir fallo y devolver.
  if (metadata === null) {
    if (opciones.temaId !== undefined) {
      persistirVerificacion(opciones.store, {
        temaId: opciones.temaId,
        status: 'fallo',
        fuente: despacho.fuente,
        lookupKey: despacho.lookupKey,
        motivo: 'no encontrada',
        ahora,
      });
    }
    return {
      encontrada: false,
      fuente: despacho.fuente,
      motivo: 'No se encontró la referencia en el proveedor',
    };
  }

  // 4. Encontrada: formato APA + cache + verifications.
  const citaApa = formatearApa(metadata);
  guardar(opciones.store, {
    id: randomUUID(),
    lookupKey: despacho.lookupKey,
    kind: despacho.kind,
    fuente: despacho.fuente,
    metadata,
    citaApa,
    fetchedAt: aIso(ahora),
    expiresAt: aIso(new Date(ahora.getTime() + ttlMs)),
  });
  if (opciones.temaId !== undefined) {
    persistirVerificacion(opciones.store, {
      temaId: opciones.temaId,
      status: 'ok',
      fuente: despacho.fuente,
      lookupKey: despacho.lookupKey,
      ahora,
    });
  }
  return {
    encontrada: true,
    fuente: despacho.fuente,
    metadata,
    citaApa,
  };
}

/**
 * Lista las citas APA de un tema, ordenadas alfabéticamente por primer
 * apellido normalizado.
 */
export async function generarBibliografia(
  temaId: string,
  store: Store,
): Promise<ReadonlyArray<string>> {
  const verificaciones = listarPorArtefacto(store, temaId).filter(
    (v) =>
      v.kind === 'cita_interna' && v.status === 'ok' && v.evidence['bibliography_externa'] === true,
  );
  // Dedupe por lookupKey (puede haber varias verifications por hits sucesivos).
  const claves = new Set<string>();
  const citas: Array<{ apellido: string; cita: string }> = [];
  for (const v of verificaciones) {
    const key = String(v.evidence['lookupKey'] ?? '');
    if (key.length === 0 || claves.has(key)) continue;
    claves.add(key);
    const entrada = obtenerIgnorandoTtl(store, key);
    if (entrada === undefined) continue;
    const apellido = entrada.metadata.autores[0]?.apellido ?? '';
    citas.push({ apellido, cita: entrada.citaApa });
  }
  citas.sort((a, b) =>
    a.apellido
      .normalize('NFD')
      .replace(/[̀-ͯ]/g, '')
      .localeCompare(b.apellido.normalize('NFD').replace(/[̀-ͯ]/g, ''), 'es', {
        sensitivity: 'base',
      }),
  );
  return citas.map((c) => c.cita);
}

/**
 * Devuelve un reporte agrupado por status para un tema.
 */
export async function generarReporteVerificacion(
  temaId: string,
  store: Store,
): Promise<ReporteVerificacion> {
  const verificaciones = listarPorArtefacto(store, temaId);
  const ok: EntradaReporte[] = [];
  const fallo: EntradaReporte[] = [];
  const needsReview: EntradaReporte[] = [];
  for (const v of verificaciones) {
    if (v.kind !== 'cita_interna') continue;
    const esExterna = v.evidence['bibliography_externa'] === true;
    const entrada: EntradaReporte = {
      kind: esExterna ? 'cita_externa' : 'cita_interna',
      targetId: v.targetId,
      status: v.status,
      ...(typeof v.evidence['fuente'] === 'string'
        ? { fuente: v.evidence['fuente'] as FuenteProveedor }
        : {}),
      ...(typeof v.evidence['motivo'] === 'string'
        ? { motivo: v.evidence['motivo'] as string }
        : {}),
    };
    if (v.status === 'ok') ok.push(entrada);
    else if (v.status === 'fallo') fallo.push(entrada);
    else needsReview.push(entrada);
  }
  return { temaId, ok, fallo, needsReview };
}
