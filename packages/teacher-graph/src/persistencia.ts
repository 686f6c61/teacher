/**
 * @module @uni-686f6c61/teacher-graph/persistencia
 *
 * Capa de uso de la persistencia del grafo:
 *
 *   - `guardarGrafo`: transaccional. Valida ciclos en subgrafo
 *     `kind='prerequisito'` ANTES del commit; si hay ciclo, todo se
 *     revierte.
 *   - `cargarGrafo`: lee nodos + aristas del tema y los devuelve como
 *     `Grafo` validado.
 *
 * La transaccionalidad la garantiza `better-sqlite3.transaction(...)`:
 * cualquier excepción lanzada dentro revierte el `BEGIN` automáticamente.
 *
 */

import { randomUUID } from 'node:crypto';
import { CODIGOS_ERROR, ErrorTipado, esErrorTipado } from '@uni-686f6c61/core';
import type { Store } from '@uni-686f6c61/teacher-kb';
import { detectarCiclosFiltro } from './ciclos.js';
import type { Grafo } from './model.js';
import { LIMITES, validarGrafo, validarIdRegex } from './model.js';
import {
  type AristaPersistible,
  borrarGrafoTema,
  cargarAristasTema,
  cargarNodosTema,
  insertarAristas,
  insertarNodos,
} from './store/concept-graph.js';

/**
 * Guarda el grafo completo de un tema. Operación atómica:
 *
 *   1. Valida invariantes del grafo (`validarGrafo`).
 *   2. Verifica que el tema existe en `topics`.
 *   3. Detecta ciclos en el subgrafo `kind='prerequisito'` ANTES del
 *      commit. Si hay ciclo, lanza `KB_GRAPH_CICLO_DETECTADO`.
 *   4. Borra el grafo anterior del tema.
 *   5. Inserta los nuevos nodos y aristas.
 *
 * Todo dentro de una transacción `BEGIN ... COMMIT`. Cualquier excepción
 * revierte por completo.
 *
 * @throws {ErrorTipado} `KB_GRAPH_LIMIT_EXCEEDED`, `KB_GRAPH_CICLO_DETECTADO`,
 *   `KB_GRAPH_TEMA_NO_ENCONTRADO`, `KB_GRAPH_INVALID_ID`, etc.
 */
export function guardarGrafo(grafo: Grafo, topicId: string, store: Store): void {
  validarIdRegex(topicId, 'topicId');
  validarGrafo(grafo);
  if (grafo.nodos.length > LIMITES.MAX_NODOS) {
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.KB_GRAPH_LIMIT_EXCEEDED,
      mensaje: `grafo con ${grafo.nodos.length} nodos excede ${LIMITES.MAX_NODOS}`,
    });
  }
  if (grafo.aristas.length > LIMITES.MAX_ARISTAS) {
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.KB_GRAPH_LIMIT_EXCEEDED,
      mensaje: `grafo con ${grafo.aristas.length} aristas excede ${LIMITES.MAX_ARISTAS}`,
    });
  }

  const ciclos = detectarCiclosFiltro(grafo, ['prerequisito']);
  const primerCiclo = ciclos[0];
  if (primerCiclo !== undefined) {
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.KB_GRAPH_CICLO_DETECTADO,
      mensaje: `ciclo detectado en subgrafo prereq: ${primerCiclo.nodos.join(' -> ')}`,
      metadatos: { ciclos: ciclos.map((c) => c.nodos) },
    });
  }

  // Verificar existencia del tema.
  const db = store.conexion();
  const filaTema = db.prepare('SELECT id FROM topics WHERE id = ?').get(topicId) as
    | { id: string }
    | undefined;
  if (filaTema === undefined) {
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.KB_GRAPH_TEMA_NO_ENCONTRADO,
      mensaje: `tema no encontrado: ${topicId}`,
    });
  }

  // Asignar id a cada arista (PK de la fila).
  const aristasPersistibles: AristaPersistible[] = grafo.aristas.map((a) => ({
    ...a,
    id: `${a.source}__${a.kind}__${a.target}__${randomUUID().slice(0, 8)}`,
  }));

  const transaccion = db.transaction(() => {
    borrarGrafoTema(store, topicId);
    insertarNodos(store, grafo.nodos);
    insertarAristas(store, aristasPersistibles);
  });
  try {
    transaccion();
  } catch (e: unknown) {
    // Traducción de errores SQL crudos a códigos KB_GRAPH_*.
    if (esErrorTipado(e)) throw e;
    const mensaje = e instanceof Error ? e.message : String(e);
    if (/CHECK constraint failed.*kind/i.test(mensaje)) {
      throw new ErrorTipado({
        codigo: CODIGOS_ERROR.KB_GRAPH_KIND_INVALIDO,
        mensaje: `motor SQLite rechazo kind: ${mensaje}`,
        causa: e,
      });
    }
    if (/CHECK constraint failed.*score/i.test(mensaje)) {
      throw new ErrorTipado({
        codigo: CODIGOS_ERROR.KB_GRAPH_SCORE_INVALIDO,
        mensaje: `motor SQLite rechazo score: ${mensaje}`,
        causa: e,
      });
    }
    if (/CHECK constraint failed.*label|definicion/i.test(mensaje)) {
      throw new ErrorTipado({
        codigo: CODIGOS_ERROR.KB_GRAPH_FIELD_TRUNCATED,
        mensaje: `motor SQLite rechazo longitud de campo: ${mensaje}`,
        causa: e,
      });
    }
    throw e;
  }
}

/**
 * Carga el grafo completo de un tema desde la BD y devuelve un `Grafo`
 * validado.
 *
 * @throws {ErrorTipado} `KB_GRAPH_INVALID_ID` si `topicId` no cumple regex.
 */
export function cargarGrafo(topicId: string, store: Store): Grafo {
  validarIdRegex(topicId, 'topicId');
  const nodos = cargarNodosTema(store, topicId);
  const aristasPersistidas = cargarAristasTema(store, topicId);
  // Despojar el id de fila para devolver `AristaConcepto` puro.
  const aristas = aristasPersistidas.map(({ id: _id, ...resto }) => resto);
  return { nodos, aristas };
}
