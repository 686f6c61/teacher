/**
 * @module @uni-686f6c61/teacher-bibliography/store/migrations
 *
 * Wrapper del runner de migraciones para `teacher-bibliography`. Aplica
 * la migración 007 (`bibliography_cache`) sobre el Store compartido de
 * `teacher-kb`. Cumple ADR-037 (caché compartida en el mismo SQLite).
 *
 * El SQL real vive en `migrations/007-bibliography-cache.sql` para que
 * sea revisable por humanos sin abrir TypeScript. Esta capa sólo lee el
 * fichero, lo envuelve en transacción y comprueba `meta.schema_version`
 * para garantizar idempotencia.
 */

import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Store } from '@uni-686f6c61/teacher-kb';

/** Versiones de esquema soportadas por este paquete (sólo la 007). */
export const VERSIONES_SCHEMA: ReadonlyArray<string> = ['007'] as const;

const __dirnameCompat = dirname(fileURLToPath(import.meta.url));

function leerSqlEmbebido(nombreFichero: string): string {
  return readFileSync(join(__dirnameCompat, 'migrations', nombreFichero), 'utf8');
}

/** SQL forward de la migración 007 (lectura on-demand). */
export function sqlMigracion007(): string {
  return leerSqlEmbebido('007-bibliography-cache.sql');
}

/** SQL rollback de la migración 007. */
export function sqlRollbackMigracion007(): string {
  return leerSqlEmbebido('007-bibliography-cache.rollback.sql');
}

/**
 * Aplica la migración 007 si la tabla `bibliography_cache` aún no existe
 * en el store. La detección se hace por presencia de la tabla destino
 * (defensa frente a saltos de `schema_version` cuando otro paquete sube
 * la versión a una posterior; p. ej. HU-49 deja la versión en '009'
 * sin haber pasado por las migraciones opt-in 007 y 008).
 *
 * El SQL DDL es aditivo (CREATE TABLE/INDEX IF NOT EXISTS), por lo que
 * la operación es idempotente intrínsecamente: aplicarla sobre un store
 * que ya tenga la tabla no rompe nada, pero detectamos el caso para
 * devolver `false` y respetar el contrato del retorno.
 *
 * Nota: el método `.exec(...)` invocado sobre la conexión de
 * better-sqlite3 ejecuta SQL multi-sentencia. No tiene nada que ver con
 * `child_process.exec`. Es la API documentada para aplicar bloques DDL.
 *
 * @returns `true` si se aplicó la migración, `false` si ya estaba.
 */
export function aplicarMigracion007(store: Store): boolean {
  const db = store.conexion();
  const filaTabla = db
    .prepare("SELECT 1 AS x FROM sqlite_master WHERE type='table' AND name='bibliography_cache'")
    .get() as { x: number } | undefined;
  if (filaTabla !== undefined) return false;
  const sql = sqlMigracion007();
  db.transaction(() => {
    // better-sqlite3 Database#exec: ejecuta SQL multi-sentencia. No shell.
    db.exec(sql);
  })();
  return true;
}
