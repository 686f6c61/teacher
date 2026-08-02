/**
 * @module @uni-686f6c61/teacher-bibliography/cache/store
 *
 * CRUD sobre la tabla `bibliography_cache` (migración 007).
 *
 * Cumple las siguientes condiciones del threat model:
 *   - **Condición 2 (TM-BIB-03 SQLi)**: prepared statements **exclusivos**.
 *     Cero string interpolation. La `lookup_key` se valida ANTES de tocar
 *     la BD con la regex `^(doi|isbn|arxiv|openalex):[A-Za-z0-9._\-/+=]{1,128}$`.
 *   - **Condición 3 (TM-BIB-04 XSS)**: sanitización TM2-17 (strip HTML)
 *     aplicada AL GUARDAR en `titulo`, `autores[].apellido`,
 *     `autores[].iniciales`, `revista`, `editorial`, `abstract`. Defensa
 *     en profundidad: si el consumidor downstream renderiza HTML, no hay
 *     vector XSS.
 *   - **Condición 9 (stale-while-error opt-in)**: `obtener` filtra por TTL;
 *     `obtenerIgnorandoTtl` ignora el TTL y se usa SÓLO cuando el caller
 *     activa `permitirCacheVencida`.
 *
 * Decisión de seguridad: el campo `kind` debe coincidir con el prefijo de
 * `lookup_key`. Validamos en aplicación además del CHECK SQL (defensa
 * belt-and-braces).
 */

import { CODIGOS_ERROR, ErrorTipado } from '@uni-686f6c61/core';
import type { Store } from '@uni-686f6c61/teacher-kb';
import { LIMITES_CAMPOS, stripHtml } from '../saneamiento/strip-html.js';
import type { Autor, FuenteProveedor, MetadataReferencia } from '../tipos.js';
import { validarLookupKey } from '../validate.js';

export type KindCache = 'doi' | 'isbn' | 'arxiv' | 'openalex';
export type FuenteCache = Exclude<FuenteProveedor, 'cache'>;

export interface EntradaCache {
  readonly id: string;
  readonly lookupKey: string;
  readonly kind: KindCache;
  readonly fuente: FuenteCache;
  readonly metadata: MetadataReferencia;
  readonly citaApa: string;
  /** ISO 8601 UTC `YYYY-MM-DDTHH:MM:SSZ`. */
  readonly fetchedAt: string;
  /** ISO 8601 UTC. */
  readonly expiresAt: string;
}

interface FilaSql {
  readonly id: string;
  readonly lookup_key: string;
  readonly kind: string;
  readonly source: string;
  readonly metadata_json: string;
  readonly apa_citation: string;
  readonly fetched_at: string;
  readonly expires_at: string;
  readonly created_at: string;
}

function sanearAutor(autor: Autor): Autor {
  return {
    apellido: stripHtml(autor.apellido, LIMITES_CAMPOS.autorApellido),
    iniciales: stripHtml(autor.iniciales, LIMITES_CAMPOS.autorIniciales),
    ...(autor.nombreCompleto !== undefined
      ? { nombreCompleto: stripHtml(autor.nombreCompleto, LIMITES_CAMPOS.autorApellido) }
      : {}),
  };
}

/**
 * Aplica TM2-17 (strip HTML) y límites de longitud a los campos textuales
 * de la metadata ANTES de persistir. Función pura.
 */
export function sanearMetadata(metadata: MetadataReferencia): MetadataReferencia {
  return {
    ...metadata,
    titulo: stripHtml(metadata.titulo, LIMITES_CAMPOS.titulo),
    autores: metadata.autores.map(sanearAutor),
    ...(metadata.revista !== undefined
      ? { revista: stripHtml(metadata.revista, LIMITES_CAMPOS.journal) }
      : {}),
    ...(metadata.editorial !== undefined
      ? { editorial: stripHtml(metadata.editorial, LIMITES_CAMPOS.editorial) }
      : {}),
    ...(metadata.libroContenedor !== undefined
      ? { libroContenedor: stripHtml(metadata.libroContenedor, LIMITES_CAMPOS.journal) }
      : {}),
    ...(metadata.conferencia !== undefined
      ? { conferencia: stripHtml(metadata.conferencia, LIMITES_CAMPOS.journal) }
      : {}),
    ...(metadata.editores !== undefined ? { editores: metadata.editores.map(sanearAutor) } : {}),
    ...(metadata.abstract !== undefined
      ? { abstract: stripHtml(metadata.abstract, LIMITES_CAMPOS.abstract) }
      : {}),
  };
}

function verificarCoherenciaPrefijoKind(lookupKey: string, kind: KindCache): void {
  const prefijo = lookupKey.split(':', 1)[0] ?? '';
  if (prefijo !== kind) {
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.KB_BIB_LOOKUP_KEY_INVALID,
      mensaje: `Incoherencia: lookup_key prefijo='${prefijo}', kind='${kind}'`,
      metadatos: { prefijo, kind },
    });
  }
}

/**
 * Guarda (o actualiza vía upsert) una entrada en `bibliography_cache`.
 * Aplica:
 *   1. validación de `lookup_key` (regex).
 *   2. coherencia `prefijo lookup_key` == `kind`.
 *   3. sanitización TM2-17 sobre los campos textuales de la metadata.
 *   4. JSON.stringify de la metadata saneada.
 *   5. INSERT ... ON CONFLICT(lookup_key) DO UPDATE preparado.
 */
export function guardar(store: Store, entrada: EntradaCache): void {
  validarLookupKey(entrada.lookupKey);
  verificarCoherenciaPrefijoKind(entrada.lookupKey, entrada.kind);
  const metaSaneada = sanearMetadata(entrada.metadata);
  const citaSaneada = stripHtml(entrada.citaApa, LIMITES_CAMPOS.abstract);
  const db = store.conexion();
  const stmt = db.prepare(
    `INSERT INTO bibliography_cache (
        id, lookup_key, kind, source, metadata_json, apa_citation, fetched_at, expires_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(lookup_key) DO UPDATE SET
        kind = excluded.kind,
        source = excluded.source,
        metadata_json = excluded.metadata_json,
        apa_citation = excluded.apa_citation,
        fetched_at = excluded.fetched_at,
        expires_at = excluded.expires_at`,
  );
  stmt.run(
    entrada.id,
    entrada.lookupKey,
    entrada.kind,
    entrada.fuente,
    JSON.stringify(metaSaneada),
    citaSaneada,
    entrada.fetchedAt,
    entrada.expiresAt,
  );
}

function aEntrada(fila: FilaSql): EntradaCache {
  const metadata = JSON.parse(fila.metadata_json) as MetadataReferencia;
  return {
    id: fila.id,
    lookupKey: fila.lookup_key,
    kind: fila.kind as KindCache,
    fuente: fila.source as FuenteCache,
    metadata,
    citaApa: fila.apa_citation,
    fetchedAt: fila.fetched_at,
    expiresAt: fila.expires_at,
  };
}

/**
 * Devuelve la entrada con TTL vigente o `undefined` si no existe o ya
 * está vencida. Valida la `lookup_key` antes de la consulta.
 */
export function obtener(store: Store, lookupKey: string, ahora: Date): EntradaCache | undefined {
  validarLookupKey(lookupKey);
  const db = store.conexion();
  const filaUnknown = db
    .prepare(
      `SELECT id, lookup_key, kind, source, metadata_json, apa_citation,
              fetched_at, expires_at, created_at
         FROM bibliography_cache
        WHERE lookup_key = ? AND expires_at > ?`,
    )
    .get(lookupKey, ahora.toISOString().replace(/\.\d{3}Z$/, 'Z')) as FilaSql | undefined;
  if (filaUnknown === undefined) return undefined;
  return aEntrada(filaUnknown);
}

/**
 * Devuelve la entrada exista o no esté vencida. Para uso SÓLO bajo
 * `permitirCacheVencida` (stale-while-error). Valida la lookup_key.
 */
export function obtenerIgnorandoTtl(store: Store, lookupKey: string): EntradaCache | undefined {
  validarLookupKey(lookupKey);
  const db = store.conexion();
  const filaUnknown = db
    .prepare(
      `SELECT id, lookup_key, kind, source, metadata_json, apa_citation,
              fetched_at, expires_at, created_at
         FROM bibliography_cache
        WHERE lookup_key = ?`,
    )
    .get(lookupKey) as FilaSql | undefined;
  if (filaUnknown === undefined) return undefined;
  return aEntrada(filaUnknown);
}

/**
 * Borra todas las filas con `expires_at <= ahora`. Devuelve cuántas se
 * borraron. Útil para mantenimiento; no se invoca automáticamente.
 */
export function purgarExpiradas(store: Store, ahora: Date): number {
  const db = store.conexion();
  const isoAhora = ahora.toISOString().replace(/\.\d{3}Z$/, 'Z');
  const info = db.prepare('DELETE FROM bibliography_cache WHERE expires_at <= ?').run(isoAhora);
  return typeof info.changes === 'number' ? info.changes : 0;
}
