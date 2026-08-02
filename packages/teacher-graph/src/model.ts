/**
 * @module @uni-686f6c61/teacher-graph/model
 *
 * Modelo de dominio del grafo conceptual: tipos puros, constantes de cota
 * (8 exigencias del threat model TM-GRAPH-01..04) y validadores de
 * invariantes.
 *
 * Sin I/O. Sin dependencias salvo `@uni-686f6c61/core` para `ErrorTipado`.
 *
 */

import { CODIGOS_ERROR, ErrorTipado } from '@uni-686f6c61/core';

/**
 * Tipos de arista del grafo conceptual. Cinco valores cerrados (ADR-039).
 *
 *   - `prerequisito`: source debe conocerse antes que target.
 *   - `ejemplo_de`:   source es un ejemplo concreto de target.
 *   - `aplicacion_de`: source es una aplicación de target a un dominio.
 *   - `relacionado`:  source y target comparten terminología (TF-IDF).
 *   - `contrasta_con`: source y target son contrastados explícitamente.
 */
export type AristaKind =
  | 'prerequisito'
  | 'ejemplo_de'
  | 'aplicacion_de'
  | 'relacionado'
  | 'contrasta_con';

/** Lista cerrada de kinds. Alineada con el CHECK de la migración 008. */
export const ARISTA_KINDS_VALIDOS: ReadonlyArray<AristaKind> = [
  'prerequisito',
  'ejemplo_de',
  'aplicacion_de',
  'relacionado',
  'contrasta_con',
] as const;

/**
 * Constantes de cota dura. Cierran las 4 exigencias bloqueantes del threat
 * model `threat-model-graph.md §5`:
 *
 *   - TM-GRAPH-01: `MAX_LABEL_CHARS` aplicado tras escape.
 *   - TM-GRAPH-02: `REGEX_ID` valida `topic_id` y `node_id` antes de la BD.
 *   - TM-GRAPH-03: `MAX_NODOS`, `MAX_ARISTAS`, `MAX_PROFUNDIDAD_DFS`.
 *   - TM-GRAPH-04: `MAX_DEFINICION_BYTES`, `MAX_LABEL_CHARS`, `MAX_CHUNKIDS`.
 */
export const LIMITES = {
  /** Máximo nodos por grafo (TM-GRAPH-03). */
  MAX_NODOS: 1000,
  /** Máximo aristas por grafo (TM-GRAPH-03). */
  MAX_ARISTAS: 10000,
  /** Máximo bytes UTF-8 del campo `definicion` (TM-GRAPH-04). */
  MAX_DEFINICION_BYTES: 4096,
  /** Máximo caracteres del campo `label` tras escape (TM-GRAPH-01, TM-GRAPH-04). */
  MAX_LABEL_CHARS: 80,
  /** Máximo entradas de `chunkIds` por nodo (TM-GRAPH-04). */
  MAX_CHUNKIDS: 256,
  /** Máximo profundidad de DFS en `detectarCiclos` (TM-GRAPH-03). */
  MAX_PROFUNDIDAD_DFS: 256,
  /**
   * Regex de validación de ids (`topic_id`, `node_id`). Defensa contra SQLi
   * y caracteres de control antes de tocar la BD (TM-GRAPH-02).
   *
   * Acepta: letras ASCII, dígitos, `.`, `_`, `-`. Longitud 1..128.
   */
  REGEX_ID: /^[A-Za-z0-9._-]{1,128}$/,
} as const;

/**
 * Nodo del grafo conceptual. Inmutable. Representa un concepto extraído de
 * los chunks de un tema.
 *
 * Invariantes (verificadas por `validarConcepto`):
 *   - `id` y `topicId` cumplen `LIMITES.REGEX_ID`.
 *   - `label` no vacío.
 *   - `chunkIds` array (puede ser vacío).
 */
export interface Concepto {
  readonly id: string;
  readonly label: string;
  readonly definicion: string;
  readonly ejemploCanonico?: string;
  readonly chunkIds: ReadonlyArray<string>;
  readonly topicId: string;
}

/**
 * Arista dirigida y tipada del grafo conceptual. Inmutable.
 *
 * Invariantes (verificadas por `validarArista`):
 *   - `source` y `target` cumplen `LIMITES.REGEX_ID`.
 *   - `source !== target` (no se permiten self-loops; criterio
 *     adversarial: ciclo de longitud 1).
 *   - `kind` en `ARISTA_KINDS_VALIDOS`.
 *   - `score` finito en `[0, 1]`.
 */
export interface AristaConcepto {
  readonly source: string;
  readonly target: string;
  readonly kind: AristaKind;
  readonly score: number;
}

/** Grafo conceptual completo (nodos + aristas). Inmutable. */
export interface Grafo {
  readonly nodos: ReadonlyArray<Concepto>;
  readonly aristas: ReadonlyArray<AristaConcepto>;
}

/**
 * Ciclo detectado en el grafo. `nodos` se devuelve en orden cíclico con
 * `nodos[0]` como punto canónico (rotación lexicográfica mínima). `aristas`
 * contiene exactamente las aristas que componen el ciclo, en el orden de
 * recorrido.
 */
export interface Ciclo {
  readonly nodos: ReadonlyArray<string>;
  readonly aristas: ReadonlyArray<AristaConcepto>;
}

// ---------------------------------------------------------------------------
// Validadores
// ---------------------------------------------------------------------------

function lanzar(codigo: keyof typeof CODIGOS_ERROR, mensaje: string): never {
  throw new ErrorTipado({ codigo: CODIGOS_ERROR[codigo], mensaje });
}

/**
 * Valida la regex de id (TM-GRAPH-02). Lanza `KB_GRAPH_INVALID_ID` si no
 * cumple. No mutila la cadena: el caller decide si truncar o rechazar.
 */
export function validarIdRegex(id: string, contexto: string): void {
  if (typeof id !== 'string' || !LIMITES.REGEX_ID.test(id)) {
    lanzar(
      'KB_GRAPH_INVALID_ID',
      `id invalido (${contexto}): debe cumplir ${LIMITES.REGEX_ID.source}`,
    );
  }
}

/** Comprueba si un valor es un `Concepto` estructuralmente válido. */
export function esConcepto(valor: unknown): valor is Concepto {
  if (valor === null || typeof valor !== 'object') return false;
  const c = valor as Record<string, unknown>;
  return (
    typeof c['id'] === 'string' &&
    typeof c['label'] === 'string' &&
    typeof c['definicion'] === 'string' &&
    typeof c['topicId'] === 'string' &&
    Array.isArray(c['chunkIds'])
  );
}

/** Comprueba si un valor es una `AristaConcepto` estructuralmente válida. */
export function esArista(valor: unknown): valor is AristaConcepto {
  if (valor === null || typeof valor !== 'object') return false;
  const a = valor as Record<string, unknown>;
  return (
    typeof a['source'] === 'string' &&
    typeof a['target'] === 'string' &&
    typeof a['kind'] === 'string' &&
    (ARISTA_KINDS_VALIDOS as ReadonlyArray<string>).includes(a['kind']) &&
    typeof a['score'] === 'number'
  );
}

/**
 * Valida invariantes de un `Concepto`. Lanza `ErrorTipado` con el código
 * apropiado si alguno falla.
 */
export function validarConcepto(concepto: Concepto): void {
  validarIdRegex(concepto.id, 'concepto.id');
  validarIdRegex(concepto.topicId, 'concepto.topicId');
  if (concepto.label.length === 0) {
    lanzar('KB_GRAPH_FIELD_TRUNCATED', 'label no puede estar vacío');
  }
}

/**
 * Valida invariantes de una `AristaConcepto`. Lanza `ErrorTipado` con el
 * código apropiado si alguno falla.
 *
 * Códigos posibles: `KB_GRAPH_INVALID_ID`, `KB_GRAPH_KIND_INVALIDO`,
 * `KB_GRAPH_SCORE_INVALIDO`, `KB_GRAPH_CICLO_DETECTADO` (self-loop).
 */
export function validarArista(arista: AristaConcepto): void {
  validarIdRegex(arista.source, 'arista.source');
  validarIdRegex(arista.target, 'arista.target');
  if (arista.source === arista.target) {
    lanzar(
      'KB_GRAPH_CICLO_DETECTADO',
      `self-loop detectado: source y target son el mismo nodo (${arista.source})`,
    );
  }
  if (!(ARISTA_KINDS_VALIDOS as ReadonlyArray<string>).includes(arista.kind)) {
    lanzar(
      'KB_GRAPH_KIND_INVALIDO',
      `kind invalido: ${String(arista.kind)} no esta en ${ARISTA_KINDS_VALIDOS.join(',')}`,
    );
  }
  if (!Number.isFinite(arista.score) || arista.score < 0 || arista.score > 1) {
    lanzar('KB_GRAPH_SCORE_INVALIDO', `score fuera de [0,1] o no finito: ${String(arista.score)}`);
  }
}

/**
 * Valida invariantes del grafo completo:
 *
 *   - Cota dura de nodos (`MAX_NODOS`) y aristas (`MAX_ARISTAS`).
 *   - Cada nodo cumple `validarConcepto`.
 *   - Cada arista cumple `validarArista` y referencia nodos existentes.
 */
export function validarGrafo(grafo: Grafo): void {
  if (grafo.nodos.length > LIMITES.MAX_NODOS) {
    lanzar(
      'KB_GRAPH_LIMIT_EXCEEDED',
      `nodos (${grafo.nodos.length}) excede el limite ${LIMITES.MAX_NODOS}`,
    );
  }
  if (grafo.aristas.length > LIMITES.MAX_ARISTAS) {
    lanzar(
      'KB_GRAPH_LIMIT_EXCEEDED',
      `aristas (${grafo.aristas.length}) excede el limite ${LIMITES.MAX_ARISTAS}`,
    );
  }
  const ids = new Set<string>();
  for (const nodo of grafo.nodos) {
    validarConcepto(nodo);
    ids.add(nodo.id);
  }
  for (const arista of grafo.aristas) {
    validarArista(arista);
    if (!ids.has(arista.source) || !ids.has(arista.target)) {
      lanzar(
        'KB_GRAPH_INVALID_ID',
        `arista referencia nodo inexistente: ${arista.source} -> ${arista.target}`,
      );
    }
  }
}
