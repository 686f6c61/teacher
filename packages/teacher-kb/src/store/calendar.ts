/**
 * @module @uni-686f6c61/teacher-kb/store/calendar
 *
 * Repositorio de `calendar_sessions` y `calendar_bindings` (HU-41).
 *
 * Responsabilidades:
 *   - `upsertSesion`: alta o actualización idempotente por `id`.
 *   - `insertarBinding`: alta puntual con respeto de FK.
 *   - `borrarBindingsDeSesiones`: limpieza por sesión para refrescar bindings.
 *   - `listarSesiones` / `listarBindings`: lecturas defensivas.
 *
 * Política de errores: las violaciones de constraint (FK, UNIQUE) las
 * lanza directamente better-sqlite3 con `SqliteError`. Las capas
 * superiores (`binding.ts`) traducen a `ErrorTipado`.
 *
 * Persistencia: `metadata` se serializa como JSON estable (orden de
 * claves no garantizado por `JSON.stringify`, pero idempotente).
 *
 */

import type { FormatoCalendario, KindSesion } from '../calendar/tipos.js';
import type { Store } from './db.js';

/** Registro persistible: el caller controla todos los campos. */
export interface RegistroCalendarSession {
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

export interface RegistroCalendarBinding {
  readonly sessionId: string;
  readonly topicId: string;
  readonly position: number;
}

/** Resultado de `upsertSesion`: `insertada=true` si fue alta nueva. */
export interface ResultadoUpsertSesion {
  readonly insertada: boolean;
}

const SQL_UPSERT_SESION = `INSERT INTO calendar_sessions
    (id, fecha, kind, summary, source_format, metadata_json)
  VALUES (?, ?, ?, ?, ?, ?)
  ON CONFLICT(id) DO UPDATE SET
    fecha = excluded.fecha,
    kind = excluded.kind,
    summary = excluded.summary,
    source_format = excluded.source_format,
    metadata_json = excluded.metadata_json`;

const SQL_INSERT_BINDING = `INSERT INTO calendar_bindings (session_id, topic_id, position)
  VALUES (?, ?, ?)`;

/**
 * Inserta o actualiza una sesión por `id`. La `tema_ids` del registro
 * NO se persiste en `calendar_sessions` — vive en `calendar_bindings`,
 * gestionada por `aplicarBinding`. Aquí solo guardamos los campos
 * propios de la sesión y su `metadata_json`.
 *
 * `duracion_min` se persiste dentro de `metadata_json` (la tabla
 * existente no la tiene como columna; la guardamos en metadata para
 * preservar el ida-y-vuelta sin migrar schema).
 */
export function upsertSesion(store: Store, reg: RegistroCalendarSession): ResultadoUpsertSesion {
  const db = store.conexion();
  const existia =
    (db.prepare('SELECT 1 AS x FROM calendar_sessions WHERE id=?').get(reg.id) as
      | { x: number }
      | undefined) !== undefined;

  // Empaquetamos `duracion_min` y posibles campos extra dentro de
  // metadata_json para no fragmentar el schema existente.
  const metadataCompleta: Record<string, unknown> = { ...reg.metadata };
  if (reg.duracion_min !== undefined) {
    metadataCompleta['duracion_min'] = reg.duracion_min;
  }

  db.prepare(SQL_UPSERT_SESION).run(
    reg.id,
    reg.fecha,
    reg.kind,
    reg.summary ?? null,
    reg.metadata.source_format,
    JSON.stringify(metadataCompleta),
  );
  return { insertada: !existia };
}

/**
 * Inserta una fila en `calendar_bindings`. Lanza `SqliteError` si la
 * FK contra `topics` o `calendar_sessions` no se cumple, o si la
 * combinación `(session_id, topic_id)` ya existe (UNIQUE PK).
 */
export function insertarBinding(store: Store, reg: RegistroCalendarBinding): void {
  const db = store.conexion();
  db.prepare(SQL_INSERT_BINDING).run(reg.sessionId, reg.topicId, reg.position);
}

/**
 * Elimina todos los bindings de la lista de `sessionId` indicada.
 * Implementación O(n) en SQL: una sentencia preparada por sesión
 * (volumen pequeño en la práctica, ≤ 200 sesiones por curso).
 */
export function borrarBindingsDeSesiones(store: Store, sessionIds: ReadonlyArray<string>): void {
  if (sessionIds.length === 0) return;
  const db = store.conexion();
  const stmt = db.prepare('DELETE FROM calendar_bindings WHERE session_id = ?');
  const trx = db.transaction((ids: ReadonlyArray<string>) => {
    for (const id of ids) stmt.run(id);
  });
  trx(sessionIds);
}

/** Devuelve todas las sesiones ordenadas por fecha. */
export function listarSesiones(store: Store): ReadonlyArray<{
  readonly id: string;
  readonly fecha: string;
  readonly kind: KindSesion;
  readonly summary?: string;
  readonly source_format: FormatoCalendario;
  readonly metadata_json: string;
}> {
  const db = store.conexion();
  const filas = db
    .prepare(
      'SELECT id, fecha, kind, summary, source_format, metadata_json FROM calendar_sessions ORDER BY fecha, id',
    )
    .all() as ReadonlyArray<{
    id: string;
    fecha: string;
    kind: KindSesion;
    summary: string | null;
    source_format: FormatoCalendario;
    metadata_json: string;
  }>;
  return filas.map((f) => ({
    id: f.id,
    fecha: f.fecha,
    kind: f.kind,
    ...(f.summary !== null ? { summary: f.summary } : {}),
    source_format: f.source_format,
    metadata_json: f.metadata_json,
  }));
}

/** Devuelve todos los bindings ordenados por sesión y posición. */
export function listarBindings(store: Store): ReadonlyArray<RegistroCalendarBinding> {
  const db = store.conexion();
  const filas = db
    .prepare(
      'SELECT session_id, topic_id, position FROM calendar_bindings ORDER BY session_id, position, topic_id',
    )
    .all() as ReadonlyArray<{
    session_id: string;
    topic_id: string;
    position: number;
  }>;
  return filas.map((f) => ({
    sessionId: f.session_id,
    topicId: f.topic_id,
    position: f.position,
  }));
}
