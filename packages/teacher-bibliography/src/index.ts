/**
 * @module @uni-686f6c61/teacher-bibliography
 *
 * Verificación de referencias bibliográficas contra fuentes externas
 * reales: Crossref, OpenAlex, arXiv, Open Library. Genera bibliografías
 * en formato APA por tema y persiste verificaciones en `teacher-kb`.
 *
 * Restricción de oro: cualquier llamada saliente pasa por `safeFetch`
 * (HU-34, ADR-020 v2). Cero `fetch` directo en el paquete.
 *
 */

export const PACKAGE_NAME = '@uni-686f6c61/teacher-bibliography' as const;
export const PACKAGE_VERSION = '0.6.0' as const;

// API pública
export {
  generarBibliografia,
  generarReporteVerificacion,
  verificarReferencia,
} from './api.js';
// Cache CRUD (uso avanzado y tests)
export {
  type EntradaCache,
  type FuenteCache,
  guardar as guardarEnCache,
  type KindCache,
  obtener as obtenerDeCache,
  obtenerIgnorandoTtl,
  purgarExpiradas,
  sanearMetadata,
} from './cache/store.js';
// Formateador APA (función pura, expuesta por utilidad)
export { formatearApa } from './format/apa.js';
// Helpers de matching (utilidad pública)
export { apellidoDe, coincide, levenshtein, normalizarTitulo } from './matching/similarity.js';
export { validarEmailPolitePool } from './saneamiento/email.js';
// Saneamiento
export { LIMITES_CAMPOS, stripHtml } from './saneamiento/strip-html.js';

// Migración 007
export {
  aplicarMigracion007,
  sqlMigracion007,
  sqlRollbackMigracion007,
  VERSIONES_SCHEMA,
} from './store/migrations.js';
// Tipos
export type {
  Autor,
  EntradaReferencia,
  EntradaReporte,
  FuenteProveedor,
  MetadataReferencia,
  OpcionesVerificarReferencia,
  ReporteVerificacion,
  ResultadoVerificacion,
  TipoReferencia,
} from './tipos.js';
export { DOMINIOS_PROVEEDORES_PERMITIDOS, TTL_DEFECTO_MS } from './tipos.js';
// Validadores
export {
  validarArxivId,
  validarDoi,
  validarIsbn,
  validarLookupKey,
} from './validate.js';

// Parser arXiv (uso avanzado y tests adversariales)
export { MAX_BYTES_ARXIV, parsearAtomArxiv } from './xml/atomParse.js';
