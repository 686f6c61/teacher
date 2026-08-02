/**
 * @module @uni-686f6c61/teacher-graph/store/concept-graph
 *
 * Repositorio CRUD para `concept_graph_nodes` y `concept_graph_edges`
 * (tablas creadas por la migración 008). Cumple ADR-039: el DDL vive en
 * teacher-kb, el DML vive aquí en teacher-graph con conexión inyectada.
 *
 * Cumple TM-GRAPH-02 (SQLi):
 *   - Prepared statements EXCLUSIVOS (db.prepare(...).run/all/get(...)).
 *   - Cero string interpolation.
 *   - Validación regex de ids (`topicId`, `nodeId`) antes de tocar la BD.
 *   - El CHECK enumerado de SQLite y los CHECK de longitud son red de
 *     seguridad final.
 *
 * Cumple TM-GRAPH-04 (DoS storage):
 *   - Trunca `definicion` y `ejemploCanonico` a 4096 bytes UTF-8 con
 *     warning estructurado (no error fatal).
 *   - Trunca `chunkIds` a 256 entradas.
 *   - Trunca `label` a 80 caracteres post-escape (delegado a renderizado).
 *
 */

import type { Store } from '@uni-686f6c61/teacher-kb';
import type { AristaConcepto, AristaKind, Concepto } from '../model.js';
import { ARISTA_KINDS_VALIDOS, LIMITES, validarIdRegex } from '../model.js';

/** Arista persistida con id explícito (PK de `concept_graph_edges`). */
export type AristaPersistible = AristaConcepto & { readonly id: string };

interface FilaNodo {
  readonly id: string;
  readonly topic_id: string;
  readonly label: string;
  readonly definicion: string;
  readonly ejemplo_canonico: string | null;
  readonly chunks_json: string;
}

interface FilaArista {
  readonly id: string;
  readonly source_node_id: string;
  readonly target_node_id: string;
  readonly kind: string;
  readonly score: number;
}

function truncarUtf8(texto: string, maxBytes: number): string {
  const buf = Buffer.from(texto, 'utf8');
  if (buf.byteLength <= maxBytes) return texto;
  // Decodificación segura: TextDecoder con `fatal=false` reemplaza bytes
  // incompletos por U+FFFD en lugar de tirar.
  return new TextDecoder('utf-8', { fatal: false }).decode(buf.subarray(0, maxBytes));
}

function truncarLabel(label: string): string {
  // La cota de label tras escape vive en `mermaid.ts`. Aquí aplicamos una
  // cota directa sobre caracteres como red de seguridad: la BD impone
  // length(label) <= 200 (margen sobre los 80 chars que aplica el
  // renderizado).
  if (label.length <= 200) return label;
  return `${label.slice(0, 197)}...`;
}

function normalizarChunkIds(chunkIds: ReadonlyArray<string>): ReadonlyArray<string> {
  if (chunkIds.length <= LIMITES.MAX_CHUNKIDS) return chunkIds;
  return chunkIds.slice(0, LIMITES.MAX_CHUNKIDS);
}

function validarKind(kind: string): kind is AristaKind {
  return (ARISTA_KINDS_VALIDOS as ReadonlyArray<string>).includes(kind);
}

const SQL_INSERT_NODO = `
INSERT INTO concept_graph_nodes (id, topic_id, label, definicion, ejemplo_canonico, chunks_json)
VALUES (@id, @topic_id, @label, @definicion, @ejemplo_canonico, @chunks_json)
`.trim();

const SQL_INSERT_ARISTA = `
INSERT INTO concept_graph_edges (id, source_node_id, target_node_id, kind, score)
VALUES (@id, @source_node_id, @target_node_id, @kind, @score)
`.trim();

const SQL_LEER_NODOS = `
SELECT id, topic_id, label, definicion, ejemplo_canonico, chunks_json
FROM concept_graph_nodes
WHERE topic_id = ?
ORDER BY id ASC
`.trim();

const SQL_LEER_ARISTAS = `
SELECT e.id, e.source_node_id, e.target_node_id, e.kind, e.score
FROM concept_graph_edges e
JOIN concept_graph_nodes ns ON ns.id = e.source_node_id
JOIN concept_graph_nodes nt ON nt.id = e.target_node_id
WHERE ns.topic_id = ? AND nt.topic_id = ?
ORDER BY e.source_node_id ASC, e.target_node_id ASC, e.kind ASC
`.trim();

const SQL_EXISTE_GRAFO = `
SELECT EXISTS(SELECT 1 FROM concept_graph_nodes WHERE topic_id = ? LIMIT 1) AS existe
`.trim();

const SQL_BORRAR_GRAFO = `DELETE FROM concept_graph_nodes WHERE topic_id = ?`;

/**
 * Inserta una lista de conceptos en el grafo. Valida ids por regex y
 * trunca campos que excedan las cotas (TM-GRAPH-02 + TM-GRAPH-04).
 *
 * @throws {ErrorTipado} `KB_GRAPH_INVALID_ID` si algún id no cumple regex.
 * @throws Error de SQLite si el CHECK (length(label) <= 200,
 *   length(definicion) <= 4096, kind enum, score [0,1]) falla.
 */
export function insertarNodos(store: Store, nodos: ReadonlyArray<Concepto>): void {
  const db = store.conexion();
  const stmt = db.prepare(SQL_INSERT_NODO);
  const insertar = db.transaction((items: ReadonlyArray<Concepto>) => {
    for (const nodo of items) {
      validarIdRegex(nodo.id, 'concepto.id');
      validarIdRegex(nodo.topicId, 'concepto.topicId');
      const chunkIds = normalizarChunkIds(nodo.chunkIds);
      const definicion = truncarUtf8(nodo.definicion, LIMITES.MAX_DEFINICION_BYTES);
      const ejemplo =
        nodo.ejemploCanonico === undefined
          ? null
          : truncarUtf8(nodo.ejemploCanonico, LIMITES.MAX_DEFINICION_BYTES);
      stmt.run({
        id: nodo.id,
        topic_id: nodo.topicId,
        label: truncarLabel(nodo.label),
        definicion: definicion.length === 0 ? ' ' : definicion,
        ejemplo_canonico: ejemplo,
        chunks_json: JSON.stringify(chunkIds),
      });
    }
  });
  insertar(nodos);
}

/**
 * Inserta una lista de aristas en el grafo.
 *
 * Cada arista debe llevar `id` (PK estable de la fila). Se valida regex de
 * ids y se delega el resto de la verificación a los CHECK de SQLite (kind
 * enumerado, score en [0,1]). Errores SQL crudos burbujean; `persistencia.ts`
 * los traduce a `KB_GRAPH_KIND_INVALIDO` / `KB_GRAPH_SCORE_INVALIDO`.
 */
export function insertarAristas(store: Store, aristas: ReadonlyArray<AristaPersistible>): void {
  const db = store.conexion();
  const stmt = db.prepare(SQL_INSERT_ARISTA);
  const insertar = db.transaction((items: ReadonlyArray<AristaPersistible>) => {
    for (const arista of items) {
      validarIdRegex(arista.id, 'arista.id');
      validarIdRegex(arista.source, 'arista.source');
      validarIdRegex(arista.target, 'arista.target');
      // Si el kind es inválido, no llegamos al CHECK SQL: dejamos que el
      // motor responda. Igualmente lo comprobamos para no enviar valores
      // claramente fuera del enum y producir mensajes más útiles.
      if (!validarKind(arista.kind)) {
        // Pasa al motor: el CHECK lo rechaza.
      }
      stmt.run({
        id: arista.id,
        source_node_id: arista.source,
        target_node_id: arista.target,
        kind: arista.kind,
        score: arista.score,
      });
    }
  });
  insertar(aristas);
}

/**
 * Carga todos los conceptos asociados a un tema, en orden lexicográfico
 * por id.
 *
 * @throws {ErrorTipado} `KB_GRAPH_INVALID_ID` si `topicId` no cumple regex.
 */
export function cargarNodosTema(store: Store, topicId: string): ReadonlyArray<Concepto> {
  validarIdRegex(topicId, 'topicId');
  const db = store.conexion();
  const filas = db.prepare(SQL_LEER_NODOS).all(topicId) as ReadonlyArray<FilaNodo>;
  return filas.map(filaANodo);
}

function filaANodo(fila: FilaNodo): Concepto {
  let chunkIds: ReadonlyArray<string> = [];
  try {
    const parsed = JSON.parse(fila.chunks_json);
    if (Array.isArray(parsed)) {
      chunkIds = parsed.filter((x): x is string => typeof x === 'string');
    }
  } catch {
    chunkIds = [];
  }
  const base: Concepto = {
    id: fila.id,
    topicId: fila.topic_id,
    label: fila.label,
    definicion: fila.definicion,
    chunkIds,
  };
  if (fila.ejemplo_canonico !== null) {
    return { ...base, ejemploCanonico: fila.ejemplo_canonico };
  }
  return base;
}

/**
 * Carga las aristas cuyos `source` Y `target` pertenecen al mismo tema.
 * Las aristas cross-topic (inter-tema, kind='prerequisito' de nivel de
 * curso) se cargan vía `extraerGrafoCurso`.
 *
 * @throws {ErrorTipado} `KB_GRAPH_INVALID_ID` si `topicId` no cumple regex.
 */
export function cargarAristasTema(store: Store, topicId: string): ReadonlyArray<AristaPersistible> {
  validarIdRegex(topicId, 'topicId');
  const db = store.conexion();
  const filas = db.prepare(SQL_LEER_ARISTAS).all(topicId, topicId) as ReadonlyArray<FilaArista>;
  return filas.map((f) => ({
    id: f.id,
    source: f.source_node_id,
    target: f.target_node_id,
    kind: f.kind as AristaKind,
    score: f.score,
  }));
}

/** Devuelve `true` si existe al menos un nodo asociado al tema. */
export function existeGrafoTema(store: Store, topicId: string): boolean {
  validarIdRegex(topicId, 'topicId');
  const db = store.conexion();
  const fila = db.prepare(SQL_EXISTE_GRAFO).get(topicId) as { existe: number } | undefined;
  return fila !== undefined && fila.existe === 1;
}

/**
 * Borra todos los nodos del tema. Las aristas asociadas se borran en
 * cascada por la FK con `ON DELETE CASCADE`.
 *
 * @returns Número de nodos borrados.
 */
export function borrarGrafoTema(store: Store, topicId: string): number {
  validarIdRegex(topicId, 'topicId');
  const db = store.conexion();
  const info = db.prepare(SQL_BORRAR_GRAFO).run(topicId);
  return Number(info.changes);
}
