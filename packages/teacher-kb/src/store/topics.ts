/**
 * @module @uni-686f6c61/teacher-kb/store/topics
 *
 * Repositorio mínimo de `topics`. La creación masiva de topics es
 * responsabilidad de `categorize/proposal.ts` (HU-39); aquí exponemos:
 *
 *   - `insertarTopic`: alta simple de una fila (uso de smokes y tests).
 *   - `existenTopics`: dado un array de ids, devuelve los que NO existen.
 *     Defensa en profundidad de HU-41 antes de aplicar bindings.
 *   - `listarTopicsIds`: enumeración ordenada (usada por `detectarHuecos`).
 *
 */

import type { Store } from './db.js';

export type EstadoTopic = 'proposed' | 'validated' | 'frozen';

export interface RegistroTopic {
  readonly id: string;
  readonly title: string;
  readonly description?: string;
  readonly status: EstadoTopic;
  readonly parentId?: string;
  readonly position: number;
  readonly createdAt: string;
  readonly validatedAt?: string;
  readonly metadata: Readonly<Record<string, unknown>>;
}

const SQL_INSERT_TOPIC = `INSERT INTO topics
    (id, title, description, status, parent_id, position, created_at, validated_at, metadata_json)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`;

/**
 * Inserta una fila en `topics`. No es transaccional por sí misma; el
 * caller la usa dentro de su propia transacción si necesita atomicidad.
 */
export function insertarTopic(store: Store, reg: RegistroTopic): void {
  const db = store.conexion();
  db.prepare(SQL_INSERT_TOPIC).run(
    reg.id,
    reg.title,
    reg.description ?? null,
    reg.status,
    reg.parentId ?? null,
    reg.position,
    reg.createdAt,
    reg.validatedAt ?? null,
    JSON.stringify(reg.metadata ?? {}),
  );
}

/**
 * Dada una lista de `temaId`, devuelve los que NO existen en `topics`.
 * Si la lista está vacía, devuelve `[]` sin tocar la BD.
 *
 * Implementación O(n) en BD: una sentencia preparada por id (volúmenes
 * pequeños del orden de docenas, no merece la pena un IN dinámico).
 */
export function existenTopics(store: Store, ids: ReadonlyArray<string>): ReadonlyArray<string> {
  if (ids.length === 0) return [];
  const db = store.conexion();
  const stmt = db.prepare('SELECT 1 AS x FROM topics WHERE id = ? LIMIT 1');
  const faltantes: string[] = [];
  for (const id of ids) {
    const fila = stmt.get(id) as { x: number } | undefined;
    if (fila === undefined) faltantes.push(id);
  }
  return faltantes;
}

/** Devuelve todos los `id` de `topics` ordenados por inserción. */
export function listarTopicsIds(store: Store): ReadonlyArray<string> {
  const db = store.conexion();
  const filas = db.prepare('SELECT id FROM topics ORDER BY position, id').all() as ReadonlyArray<{
    id: string;
  }>;
  return filas.map((f) => f.id);
}
