/**
 * @module @uni-686f6c61/core/types/dominio
 *
 * Tipos del modelo de datos de la suite docente.
 * Cubre los conceptos canónicos compartidos por todos los paquetes:
 * asignatura, curso académico, sesión, tema, calendario, manifiesto de
 * artefacto, registro de verificación y metadatos de chunk.
 *
 * Todos los tipos son `interface`/`type` puros: no contienen lógica.
 * Cualquier campo opcional se marca con `?`; las colecciones son
 * `ReadonlyArray` para reforzar inmutabilidad en el contrato público.
 *
 */

export interface Asignatura {
  readonly id: string;
  readonly nombre: string;
  readonly profesor: string;
  /** BCP-47, defecto "es-ES". */
  readonly idioma: string;
}

export interface CursoAcademico {
  readonly asignaturaId: string;
  /** Curso académico en formato "YYYY-YY", p. ej. "2026-27". */
  readonly año: `${number}-${number}`;
  readonly estado: 'active' | 'frozen';
}

export interface Sesion {
  readonly id: string;
  /** ISO8601 UTC. */
  readonly fecha: string;
  readonly tema?: string;
}

export type EstadoTema = 'proposed' | 'validated' | 'frozen';

export interface FuenteTema {
  readonly pdf?: string;
  readonly sections?: ReadonlyArray<string>;
  readonly chunks: number;
}

export interface Tema {
  readonly id: `tema-${string}`;
  readonly title: string;
  readonly sources: ReadonlyArray<FuenteTema>;
  readonly calendar: { readonly sessions: ReadonlyArray<string> };
  readonly prerequisites: ReadonlyArray<string>;
  readonly status: EstadoTema;
}

export interface Calendario {
  readonly sesiones: ReadonlyArray<Sesion>;
  readonly formato_origen: 'yaml' | 'ics';
}

export interface Manifiesto {
  readonly artefacto: string;
  readonly tipo: string;
  readonly tema: string;
  readonly sources: ReadonlyArray<string>;
  readonly modelo: string;
  readonly verificado: boolean;
  readonly verificaciones: ReadonlyArray<string>;
  /** ISO8601 UTC. */
  readonly fecha: string;
}

export type TipoVerificacion = 'math' | 'code' | 'tabla' | 'cita_interna';
export type ResultadoVerificacion = 'ok' | 'fallo' | 'needs_review';

export interface VerificationRecord {
  readonly id: string;
  readonly artefacto: string;
  readonly tipo: TipoVerificacion;
  readonly resultado: ResultadoVerificacion;
  readonly detalle: string;
  /** ISO8601 UTC. */
  readonly fecha: string;
}

export type ContentType = 'text' | 'formula' | 'table' | 'code' | 'figure_caption';

export interface ChunkMetadata {
  readonly pdf_id: string;
  readonly page: number;
  readonly section_path: string;
  readonly chunk_idx: number;
  /** SHA-256 hex, 64 caracteres. */
  readonly fingerprint: string;
  /** BCP-47. */
  readonly lang: string;
  readonly content_type: ContentType;
}
