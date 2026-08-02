/**
 * @module @uni-686f6c61/teacher-kb/validate/reanudacion
 *
 * Reanudación de sesión de validación humana (HU-40, criterio "abandono y
 * reanudación"). El profesor puede abandonar la sesión a mitad y volver
 * más tarde; al reanudar:
 *
 *   1. `temasPendientes(taxonomiaId, store)` devuelve los temas que aún
 *      tienen `status='proposed'`, listos para presentar al profesor.
 *   2. `reanudar({ ... })` aplica únicamente las decisiones nuevas sobre
 *      el estado parcial existente, sin duplicar `TOPIC_VALIDATED` para
 *      los temas ya validados en sesiones previas.
 *
 * La invariante crítica es: `TOPIC_VALIDATED` se emite SOLO por los
 * topics modificados con éxito en ESTA invocación. Esto se delega a
 * `aplicarAcciones`, que ya acumula los topicIds tocados en un Set
 * durante la transacción.
 *
 */

import type { EventBusFase2 } from '../events/topics.js';
import type { Store } from '../store/db.js';
import type { DecisionTaxonomia } from './actions.js';
import { aplicarAcciones } from './apply.js';

export interface TemaPendiente {
  readonly id: string;
  readonly titulo: string;
  readonly descripcion: string;
}

export interface OpcionesReanudar {
  readonly taxonomiaId: string;
  readonly decisionesNuevas: ReadonlyArray<DecisionTaxonomia>;
  readonly store: Store;
  readonly bus: EventBusFase2;
  /** Opcional: si se proporciona, se pasa a `aplicarAcciones`. */
  readonly asignaturaId?: string;
}

export interface ResultadoReanudar {
  /** Topics validados con éxito en ESTA sesión (no incluye sesiones previas). */
  readonly temasValidadosEnSesion: ReadonlyArray<string>;
  /** True si la taxonomía completa quedó `validated` tras aplicar la sesión. */
  readonly taxonomiaValidada: boolean;
}

interface FilaTema {
  readonly id: string;
  readonly title: string;
  readonly description: string;
}

/**
 * Devuelve los temas que aún no tienen decisión aplicada (status='proposed').
 * Lectura sin transacción; no muta nada. Devuelve lista vacía si la
 * taxonomía no existe (operación idempotente para consumidores).
 *
 * @param taxonomiaId - Identificador de la taxonomía.
 * @param store - Store abierto.
 * @returns Lista de temas pendientes en orden de `position` ASC.
 */
export function temasPendientes(taxonomiaId: string, store: Store): ReadonlyArray<TemaPendiente> {
  const db = store.conexion();
  const filas = db
    .prepare(
      "SELECT id, title, description FROM topics WHERE taxonomy_id=? AND status='proposed' ORDER BY position",
    )
    .all(taxonomiaId) as ReadonlyArray<FilaTema>;
  return filas.map((f) => ({
    id: f.id,
    titulo: f.title,
    descripcion: f.description,
  }));
}

/**
 * Aplica las decisiones nuevas sobre el estado parcial de la taxonomía.
 * Garantiza que `TOPIC_VALIDATED` no se emita para topics validados en
 * sesiones previas (PRD §5.2): el filtrado lo hace `aplicarAcciones`
 * usando el Set de topicIds tocados en la transacción.
 *
 * Si `decisionesNuevas` está vacío, no hace nada y devuelve el estado
 * actual sin emitir eventos.
 *
 * @param opciones - taxonomiaId, decisionesNuevas, store, bus, asignaturaId.
 * @returns Resultado con temas validados en ESTA sesión y flag de completado.
 */
export async function reanudar(opciones: OpcionesReanudar): Promise<ResultadoReanudar> {
  if (opciones.decisionesNuevas.length === 0) {
    const db = opciones.store.conexion();
    const fila = db.prepare('SELECT status FROM taxonomies WHERE id=?').get(opciones.taxonomiaId) as
      | { status: string }
      | undefined;
    return {
      temasValidadosEnSesion: [],
      taxonomiaValidada: fila?.status === 'validated',
    };
  }
  const resultado = await aplicarAcciones({
    taxonomiaId: opciones.taxonomiaId,
    decisiones: opciones.decisionesNuevas,
    store: opciones.store,
    bus: opciones.bus,
    ...(opciones.asignaturaId !== undefined ? { asignaturaId: opciones.asignaturaId } : {}),
  });
  return {
    temasValidadosEnSesion: resultado.temasValidados,
    taxonomiaValidada: resultado.taxonomiaValidada,
  };
}
