/**
 * @module @uni-686f6c61/teacher-kb/calendar/binding
 *
 * Aplicación idempotente de bindings sesión↔tema (HU-41.c).
 *
 * Garantías:
 *   - Idempotencia: invocar dos veces con el mismo input deja el mismo
 *     estado en `calendar_bindings` (no duplica filas, no falla).
 *   - Atomicidad: todo dentro de una `BEGIN TRANSACTION`. Si alguna
 *     validación falla, no se persiste nada.
 *   - Validación previa: `tema_ids` y `sessionId` se comprueban contra
 *     `topics` y `calendar_sessions` antes de tocar la tabla destino,
 *     traduciendo cualquier ausencia a un `ErrorTipado` específico
 *     (KB_CALENDAR_TEMA_DESCONOCIDO / KB_CALENDAR_SESION_NO_ENCONTRADA).
 *
 * Implementación: para cada sesión, `DELETE` de sus bindings previos
 * y `INSERT` del nuevo conjunto en orden. Esto rebasa también la
 * columna `position` cuando el caller reordena temas.
 *
 */

import { CODIGOS_ERROR, ErrorTipado } from '@uni-686f6c61/core';
import { borrarBindingsDeSesiones, insertarBinding } from '../store/calendar.js';
import type { Store } from '../store/db.js';
import { existenTopics } from '../store/topics.js';
import type { SesionCalendario } from './tipos.js';

export interface ResultadoAplicarBinding {
  readonly bindingsInsertados: number;
  readonly sesionesAfectadas: number;
}

/**
 * Comprueba que todos los `sessionId` existen en `calendar_sessions`.
 * Devuelve los ids huérfanos (vacío si todos existen).
 */
function sessionsHuerfanas(store: Store, ids: ReadonlyArray<string>): ReadonlyArray<string> {
  if (ids.length === 0) return [];
  const stmt = store.conexion().prepare('SELECT 1 AS x FROM calendar_sessions WHERE id=?');
  const faltantes: string[] = [];
  for (const id of ids) {
    const fila = stmt.get(id) as { x: number } | undefined;
    if (fila === undefined) faltantes.push(id);
  }
  return faltantes;
}

/**
 * Aplica el binding sesión↔temas en una transacción atómica.
 *
 * @param sesiones - Sesiones canónicas con sus `tema_ids` ordenados.
 *   Las sesiones sin `tema_ids` (lista vacía) simplemente eliminan
 *   sus bindings previos sin insertar nuevos.
 * @param store - Store abierto.
 * @returns totales de la operación.
 *
 * @throws KB_CALENDAR_SESION_NO_ENCONTRADA si alguna `sesion.id` falta
 *   en `calendar_sessions`.
 * @throws KB_CALENDAR_TEMA_DESCONOCIDO si algún `tema_id` falta en
 *   `topics`.
 */
export function aplicarBinding(
  sesiones: ReadonlyArray<SesionCalendario>,
  store: Store,
): ResultadoAplicarBinding {
  if (sesiones.length === 0) {
    return { bindingsInsertados: 0, sesionesAfectadas: 0 };
  }

  // 1. Validar existencia de sesiones (FK defensivo).
  const sessionIds = sesiones.map((s) => s.id);
  const sessionsFaltantes = sessionsHuerfanas(store, sessionIds);
  if (sessionsFaltantes.length > 0) {
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.KB_CALENDAR_SESION_NO_ENCONTRADA,
      mensaje: 'aplicarBinding: hay sessionIds que no existen en calendar_sessions.',
      metadatos: { session_ids_huerfanos: sessionsFaltantes },
    });
  }

  // 2. Validar existencia de tema_ids (FK defensivo). Deduplicamos para
  // minimizar consultas a la BD.
  const temaIdsUnicos = Array.from(
    new Set(sesiones.flatMap((s) => s.tema_ids as ReadonlyArray<string>)),
  );
  const temasFaltantes = existenTopics(store, temaIdsUnicos);
  if (temasFaltantes.length > 0) {
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.KB_CALENDAR_TEMA_DESCONOCIDO,
      mensaje: 'aplicarBinding: hay tema_ids que no existen en topics.',
      metadatos: { tema_ids_huerfanos: temasFaltantes },
    });
  }

  // 3. Borrar bindings previos e insertar los nuevos. Todo en transacción.
  const db = store.conexion();
  let bindingsInsertados = 0;
  const ejecutar = db.transaction(() => {
    borrarBindingsDeSesiones(store, sessionIds);
    for (const s of sesiones) {
      let posicion = 0;
      for (const temaId of s.tema_ids) {
        insertarBinding(store, { sessionId: s.id, topicId: temaId, position: posicion });
        bindingsInsertados += 1;
        posicion += 1;
      }
    }
  });
  ejecutar();

  return { bindingsInsertados, sesionesAfectadas: sesiones.length };
}
