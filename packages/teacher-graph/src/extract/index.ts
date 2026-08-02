/**
 * @module @uni-686f6c61/teacher-graph/extract
 *
 * Orquestador del pipeline de extracción del grafo conceptual:
 *
 *   1. Carga los chunks del tema desde teacher-kb.
 *   2. Aplica los 5 detectores heurísticos en paralelo lógico.
 *   3. Resuelve conflictos por especificidad (`prioridad.ts`).
 *   4. Devuelve un `Grafo` validado.
 *
 * Las heurísticas son funciones puras; el determinismo del pipeline está
 * garantizado por el orden estable de la salida de cada detector + la
 * resolución determinista en `resolverConflictos`.
 *
 */

import { CODIGOS_ERROR, ErrorTipado } from '@uni-686f6c61/core';
import type { Store } from '@uni-686f6c61/teacher-kb';
import type { Grafo } from '../model.js';
import { LIMITES, validarGrafo, validarIdRegex } from '../model.js';
import { detectarAplicaciones } from './aplicaciones.js';
import { detectarContrastes } from './contrastes.js';
import { detectarDefiniciones } from './definiciones.js';
import { detectarEjemplos } from './ejemplos.js';
import { resolverConflictos } from './prioridad.js';
import { detectarRelaciones } from './relaciones.js';
import type { ChunkConTexto } from './tipos.js';

interface FilaChunkTema {
  readonly id: string;
  readonly content: string;
}

/**
 * Extrae el grafo conceptual del tema indicado a partir de sus chunks.
 *
 * @param topicId Id del tema (debe cumplir `LIMITES.REGEX_ID`).
 * @param store Store con conexión abierta y migración 008 aplicada.
 * @returns Grafo conceptual validado.
 * @throws {ErrorTipado} `KB_GRAPH_TEMA_NO_ENCONTRADO`, `KB_GRAPH_INVALID_ID`,
 *   `KB_GRAPH_LIMIT_EXCEEDED`.
 */
export function extraerGrafo(topicId: string, store: Store): Grafo {
  validarIdRegex(topicId, 'topicId');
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

  const filas = db
    .prepare(
      `SELECT c.id AS id, c.content AS content
       FROM chunks c
       JOIN topic_chunks tc ON tc.chunk_id = c.id
       WHERE tc.topic_id = ?
       ORDER BY c.id ASC`,
    )
    .all(topicId) as ReadonlyArray<FilaChunkTema>;

  const chunks: ReadonlyArray<ChunkConTexto> = filas.map((f) => ({
    id: f.id,
    contenido: f.content ?? '',
  }));

  const nodos = detectarDefiniciones(chunks, topicId);
  const aristasCandidatas = [
    ...detectarEjemplos(chunks),
    ...detectarAplicaciones(chunks),
    ...detectarContrastes(chunks),
    ...detectarRelaciones(chunks, { umbral: 0.5 }),
  ];

  // Filtrar candidatas a nodos existentes en `nodos` (evita aristas a
  // ids que no existen como Concepto).
  const idsNodos = new Set(nodos.map((n) => n.id));
  const aristasFiltradas = aristasCandidatas.filter(
    (a) => idsNodos.has(a.source) && idsNodos.has(a.target),
  );

  const aristasResueltas = resolverConflictos(aristasFiltradas);

  // Cota dura: si el extractor produce más de MAX_NODOS / MAX_ARISTAS,
  // recortamos por seguridad. En la práctica no debería suceder.
  const nodosRecortados = nodos.slice(0, LIMITES.MAX_NODOS);
  const aristasRecortadas = aristasResueltas.slice(0, LIMITES.MAX_ARISTAS);

  const grafo: Grafo = { nodos: nodosRecortados, aristas: aristasRecortadas };
  validarGrafo(grafo);
  return grafo;
}
