/**
 * @module @uni-686f6c61/teacher-bibliography/tipos
 *
 * Tipos compartidos del paquete `teacher-bibliography`. Sigue el contrato
 * publicado en `(documentación interna retirada)` § 5.2.
 *
 * Decisiones clave reflejadas aquí:
 *   - `FuenteProveedor` cierra el dominio a los 4 proveedores externos +
 *     `cache` para representar cache hits sin tocar la red.
 *   - `MetadataReferencia` es inmutable (`readonly`) — ninguna capa muta
 *     la entrada de otra.
 *   - `OpcionesVerificarReferencia` acepta `fetch`, `lookup` y `ahora`
 *     inyectables: cero acoplamiento a la red en los tests.
 *
 * Sin `any`, sin `object` genérico, sin enums (`as const` literal types).
 */

import type { LookupSeguro, Store } from '@uni-686f6c61/teacher-kb';

/** Tipo bibliográfico soportado por el formateador APA 7. */
export type TipoReferencia = 'article' | 'book' | 'chapter' | 'conference' | 'web';

/** Origen del dato resultante. `cache` indica hit sin red. */
export type FuenteProveedor =
  | 'crossref'
  | 'openalex'
  | 'arxiv'
  | 'openlibrary'
  | 'google-books'
  | 'cache';

export interface Autor {
  readonly apellido: string;
  /** Iniciales con punto, p. ej. "M." o "M. A.". */
  readonly iniciales: string;
  /** Opcional, sólo si el proveedor lo da. */
  readonly nombreCompleto?: string;
}

export interface MetadataReferencia {
  readonly tipo: TipoReferencia;
  readonly titulo: string;
  readonly autores: ReadonlyArray<Autor>;
  readonly anio: number;
  readonly doi?: string;
  readonly isbn?: string;
  readonly arxivId?: string;
  readonly revista?: string;
  readonly volumen?: string;
  readonly numero?: string;
  readonly paginas?: string;
  readonly editorial?: string;
  readonly editores?: ReadonlyArray<Autor>;
  readonly libroContenedor?: string;
  readonly conferencia?: string;
  readonly url?: string;
  readonly fechaAcceso?: string;
  readonly abstract?: string;
}

export interface EntradaReferencia {
  readonly doi?: string;
  readonly isbn?: string;
  readonly arxivId?: string;
  readonly titulo?: string;
  readonly autores?: ReadonlyArray<string>;
}

export interface OpcionesVerificarReferencia {
  readonly store: Store;
  readonly fetch?: typeof globalThis.fetch;
  readonly lookup?: LookupSeguro;
  readonly ahora?: () => Date;
  /** TTL de caché en ms. Defecto: 30 días. */
  readonly ttlMs?: number;
  /** Defecto: false (estricto). Activa stale-while-error. */
  readonly permitirCacheVencida?: boolean;
  /** Polite pool Crossref opt-in. Sin email = User-Agent genérico. */
  readonly contactEmail?: string;
  /** Para `verifications.target_id` cuando se persiste la verificación. */
  readonly temaId?: string;
}

export interface ResultadoVerificacion {
  readonly encontrada: boolean;
  readonly fuente: FuenteProveedor;
  readonly metadata?: MetadataReferencia;
  readonly citaApa?: string;
  readonly motivo?: string;
  /** Marcado sólo si `permitirCacheVencida` y se sirvió dato vencido. */
  readonly stale?: true;
}

export interface EntradaReporte {
  readonly kind: 'cita_interna' | 'cita_externa';
  readonly targetId: string;
  readonly status: 'ok' | 'fallo' | 'needs_review';
  readonly fuente?: FuenteProveedor;
  readonly motivo?: string;
}

export interface ReporteVerificacion {
  readonly temaId: string;
  readonly ok: ReadonlyArray<EntradaReporte>;
  readonly fallo: ReadonlyArray<EntradaReporte>;
  readonly needsReview: ReadonlyArray<EntradaReporte>;
}

/** TTL por defecto: 30 días en milisegundos. */
export const TTL_DEFECTO_MS = 30 * 24 * 60 * 60 * 1000;

/** Allowlist obligatoria de dominios proveedores (TM-BIB-07 + condición 6). */
export const DOMINIOS_PROVEEDORES_PERMITIDOS: ReadonlyArray<string> = [
  'api.crossref.org',
  'api.openalex.org',
  'export.arxiv.org',
  'openlibrary.org',
  'www.googleapis.com',
];
