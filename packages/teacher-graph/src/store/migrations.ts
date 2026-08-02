/**
 * @module @uni-686f6c61/teacher-graph/store/migrations
 *
 * Aplicador idempotente de la migración 008 sobre el `Store` compartido de
 * `teacher-kb`. Cumple ADR-039: el DDL vive en
 * `teacher-graph/src/store/migrations/008-concept-graph.sql`, y la capa de
 * uso lo aplica vía `Store.conexion()` (mismo patrón que
 * `teacher-bibliography/store/migrations.ts`).
 *
 * El SQL real está en el fichero `.sql` para que sea revisable por humanos
 * sin abrir TypeScript. Este módulo lo lee on-demand y lo aplica dentro de
 * una transacción.
 *
 * Idempotencia: comprueba `meta.schema_version` antes de aplicar. Si la
 * versión ya es `>= '008'`, no hace nada.
 *
 * Precondición: la BD tiene aplicada al menos la migración 001 (existe la
 * tabla `meta` y la tabla `topics`). En condiciones normales el Store de
 * teacher-kb aplica 001..005 al abrir. Migraciones 006/007 son opt-in.
 */

import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Store } from '@uni-686f6c61/teacher-kb';

/** Versiones de esquema gestionadas por este paquete. */
export const VERSIONES_SCHEMA: ReadonlyArray<string> = ['008'] as const;

const __dirnameCompat = dirname(fileURLToPath(import.meta.url));

function leerSqlEmbebido(nombreFichero: string): string {
  return readFileSync(join(__dirnameCompat, 'migrations', nombreFichero), 'utf8');
}

/** SQL forward de la migración 008 (lectura on-demand). */
export function sqlMigracion008(): string {
  return leerSqlEmbebido('008-concept-graph.sql');
}

/** SQL rollback de la migración 008 (lectura on-demand). */
export function sqlRollbackMigracion008(): string {
  return leerSqlEmbebido('008-concept-graph.rollback.sql');
}

/**
 * Aplica la migración 008 si las tablas `concept_graph_*` aún no existen
 * en el store. La detección se hace por presencia de la tabla destino y
 * no por `schema_version`: cuando otro paquete sube la versión a una
 * posterior (p. ej. HU-49 deja la versión en '009' tras `abrirStore`),
 * un check basado en `version >= '008'` daría falso negativo.
 *
 * El SQL DDL es aditivo (CREATE TABLE/INDEX IF NOT EXISTS), por lo que
 * la operación es idempotente intrínsecamente. La versión final se
 * preserva en su valor máximo mediante el CASE WHEN del SQL.
 *
 * Nota: el método `Database.exec(...)` de better-sqlite3 envía SQL DDL
 * multi-sentencia al motor. No invoca shell. Es la API documentada para
 * aplicar migraciones completas.
 *
 * @param store Store de teacher-kb con conexión abierta.
 * @returns `true` si se aplicó la migración, `false` si ya estaba al día.
 */
export function aplicarMigracion008(store: Store): boolean {
  const db = store.conexion();
  const filaTabla = db
    .prepare("SELECT 1 AS x FROM sqlite_master WHERE type='table' AND name='concept_graph_nodes'")
    .get() as { x: number } | undefined;
  if (filaTabla !== undefined) return false;
  const sql = sqlMigracion008();
  const aplicar = db.transaction(() => db.exec(sql));
  aplicar();
  return true;
}
