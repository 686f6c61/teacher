/**
 * @module @uni-686f6c61/teacher-kb/calendar/tipos
 *
 * Tipos canónicos compartidos por los módulos `calendar/*` (HU-41 + HU-42).
 *
 * `SesionCalendario` es el modelo interno único: tanto el parser YAML
 * como el parser iCal producen este tipo, y los emisores lo consumen.
 *
 */

/**
 * Tipos de sesión académica admitidos por el modelo canónico. El enum se
 * alinea con el `CHECK` de `calendar_sessions.kind` en la migración 001:
 * `('teoria','laboratorio','examen','tutoria','otro')`.
 *
 * El requisito original de la mini-iteración hablaba de `teorica` /
 * `practica`; mantenemos la nomenclatura del PRD y la BD aprobada para
 * no abrir una migración nueva. Las heurísticas de `ical.ts` siguen
 * reconociendo "teoría", "práctica", "lab", "examen" como entrada.
 */
export type KindSesion = 'teoria' | 'laboratorio' | 'examen' | 'tutoria' | 'otro';

/** Formato de origen persistido en `calendar_sessions.source_format`. */
export type FormatoCalendario = 'yaml' | 'ical';

/** Lista cerrada de kinds — útil para validación runtime y enums Zod. */
export const KIND_SESION_VALIDOS: ReadonlyArray<KindSesion> = [
  'teoria',
  'laboratorio',
  'examen',
  'tutoria',
  'otro',
];

/**
 * Sesión canónica del calendario. Producida por cualquier parser
 * (`yaml.ts`, `ical.ts`) y consumida por los emisores y `binding.ts`.
 *
 * Campos:
 *  - `id`: SHA-256 truncado a 16 hex chars de
 *    `fecha + '\x1f' + kind + '\x1f' + tema_ids ordenados`, salvo que
 *    el `.ics` incluyera `VEVENT.UID` válido (en cuyo caso prevalece).
 *  - `fecha`: ISO 8601 UTC. `"yyyy-mm-dd"` si el evento es full-day.
 *  - `tema_ids`: array de `tema-id` del temario que esta sesión cubre.
 *    Orden preservado del input.
 *  - `metadata.source_format`: trazabilidad del origen.
 *  - `metadata.tzid`: zona horaria original, si la había (RGPD art. 5
 *    minimización: solo se persisten campos del profesor).
 */
export interface SesionCalendario {
  readonly id: string;
  readonly fecha: string;
  readonly kind: KindSesion;
  readonly tema_ids: ReadonlyArray<string>;
  readonly summary?: string;
  readonly duracion_min?: number;
  readonly metadata: {
    readonly source_format: FormatoCalendario;
    readonly tzid?: string;
    readonly source_uid?: string;
  };
}

/**
 * Umbrales configurables para `detectarHuecos` (HU-42, ADR-028).
 *
 * Reglas de detección (estrictas):
 *  - `> overload`: sobrecarga.
 *  - `< underload` y `> 0`: infrasaturación.
 *  - `= 0`: tema sin sesión (lista aparte).
 */
export interface UmbralesHuecos {
  readonly overload: number;
  readonly underload: number;
}

/** Umbrales por defecto (ADR-028). */
export const UMBRALES_HUECOS_DEFECTO: UmbralesHuecos = {
  overload: 3,
  underload: 0.5,
};

/**
 * Resultado de `detectarHuecos`. Cuatro listas disjuntas y la copia
 * efectiva de umbrales aplicados.
 */
export interface ResultadoHuecos {
  readonly sesionesSinTema: ReadonlyArray<string>;
  readonly temasSinSesion: ReadonlyArray<string>;
  readonly sobrecargas: ReadonlyArray<{
    readonly temaId: string;
    readonly sesiones: number;
    readonly umbral: number;
    readonly sugerencia: string;
  }>;
  readonly infrasaturaciones: ReadonlyArray<{
    readonly temaId: string;
    readonly sesiones: number;
    readonly umbral: number;
    readonly sugerencia: string;
  }>;
  readonly umbralesEfectivos: UmbralesHuecos;
}
