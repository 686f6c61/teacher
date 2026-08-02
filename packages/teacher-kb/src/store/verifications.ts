/**
 * @module @uni-686f6c61/teacher-kb/store/verifications
 *
 * Repositorio CRUD de `verifications` (HU-43). Tabla declarada en
 * migracion 001 (`migrations.ts` linea 222). Cada invocacion del
 * verificador produce una fila inmutable; `marcarObsoleta` no borra,
 * solo anota `evidence_json.obsoleta=true` para preservar auditoria.
 */

import type { Store } from './db.js';

export type VerifTargetKind = 'chunk' | 'artifact' | 'source';
export type VerifKind =
  | 'math'
  | 'code'
  | 'tabla'
  | 'cita_interna'
  | 'ocr_quality'
  | 'prompt_inject';
export type VerifStatus = 'ok' | 'fallo' | 'needs_review';

const TARGET_KINDS_VALIDOS: ReadonlyArray<VerifTargetKind> = ['chunk', 'artifact', 'source'];
const KINDS_VALIDOS: ReadonlyArray<VerifKind> = [
  'math',
  'code',
  'tabla',
  'cita_interna',
  'ocr_quality',
  'prompt_inject',
];
const STATUSES_VALIDOS: ReadonlyArray<VerifStatus> = ['ok', 'fallo', 'needs_review'];

export interface RegistroVerificacion {
  readonly id: string;
  readonly targetKind: VerifTargetKind;
  readonly targetId: string;
  readonly kind: VerifKind;
  readonly status: VerifStatus;
  readonly evidence: Readonly<Record<string, unknown>>;
  readonly createdAt: string;
}

interface FilaSql {
  readonly id: string;
  readonly target_kind: string;
  readonly target_id: string;
  readonly kind: string;
  readonly status: string;
  readonly evidence_json: string;
  readonly created_at: string;
}

function aRegistro(fila: FilaSql): RegistroVerificacion {
  let evidence: Record<string, unknown> = {};
  try {
    const parsed = JSON.parse(fila.evidence_json) as unknown;
    if (parsed !== null && typeof parsed === 'object') {
      evidence = parsed as Record<string, unknown>;
    }
  } catch {
    evidence = { _raw: fila.evidence_json };
  }
  return {
    id: fila.id,
    targetKind: fila.target_kind as VerifTargetKind,
    targetId: fila.target_id,
    kind: fila.kind as VerifKind,
    status: fila.status as VerifStatus,
    evidence,
    createdAt: fila.created_at,
  };
}

function validarRegistro(reg: RegistroVerificacion): void {
  if (typeof reg.id !== 'string' || reg.id.length === 0) {
    throw new TypeError('RegistroVerificacion.id debe ser cadena no vacia');
  }
  if (!TARGET_KINDS_VALIDOS.includes(reg.targetKind)) {
    throw new TypeError(`targetKind fuera del catalogo: ${reg.targetKind}`);
  }
  if (!KINDS_VALIDOS.includes(reg.kind)) {
    throw new TypeError(`kind fuera del catalogo: ${reg.kind}`);
  }
  if (!STATUSES_VALIDOS.includes(reg.status)) {
    throw new TypeError(`status fuera del catalogo: ${reg.status}`);
  }
}

/**
 * Inserta una verificacion. Idempotente sobre `id` (ON CONFLICT REPLACE)
 * porque la auditoria se hace por inmutabilidad logica: una fila
 * insertada con el mismo id sobreescribe la anterior pero conserva la
 * trazabilidad en `evidence_json.previa` si el caller la incluye.
 */
export function insertarVerificacion(store: Store, reg: RegistroVerificacion): void {
  validarRegistro(reg);
  const db = store.conexion();
  db.prepare(
    `INSERT OR REPLACE INTO verifications
       (id, target_kind, target_id, kind, status, evidence_json, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    reg.id,
    reg.targetKind,
    reg.targetId,
    reg.kind,
    reg.status,
    JSON.stringify(reg.evidence ?? {}),
    reg.createdAt,
  );
}

/** Lee una verificacion por su id. Devuelve `undefined` si no existe. */
export function leerVerificacion(store: Store, id: string): RegistroVerificacion | undefined {
  const fila = store
    .conexion()
    .prepare(
      `SELECT id, target_kind, target_id, kind, status, evidence_json, created_at
         FROM verifications WHERE id = ?`,
    )
    .get(id) as FilaSql | undefined;
  return fila === undefined ? undefined : aRegistro(fila);
}

/** Lista todas las verificaciones cuyo `target_id` coincide, mas reciente primero. */
export function listarPorArtefacto(
  store: Store,
  targetId: string,
): ReadonlyArray<RegistroVerificacion> {
  const filas = store
    .conexion()
    .prepare(
      `SELECT id, target_kind, target_id, kind, status, evidence_json, created_at
         FROM verifications WHERE target_id = ?
         ORDER BY created_at DESC`,
    )
    .all(targetId) as ReadonlyArray<FilaSql>;
  return filas.map(aRegistro);
}

/**
 * Lista verificaciones con `status` en {fallo, needs_review}, opcionalmente
 * filtradas por `kind`. Usa el indice parcial `ix_verifications_status`.
 */
export function listarFallidas(
  store: Store,
  kind?: VerifKind,
): ReadonlyArray<RegistroVerificacion> {
  const db = store.conexion();
  const baseSql =
    "SELECT id, target_kind, target_id, kind, status, evidence_json, created_at \
       FROM verifications WHERE status IN ('fallo','needs_review')";
  const filas = (
    kind === undefined
      ? db.prepare(`${baseSql} ORDER BY created_at DESC`).all()
      : db.prepare(`${baseSql} AND kind = ? ORDER BY created_at DESC`).all(kind)
  ) as ReadonlyArray<FilaSql>;
  return filas.map(aRegistro);
}

/**
 * Marca una verificacion como obsoleta sin borrarla (auditoria).
 * Conserva el resto de campos; solo `evidence_json` se enriquece con
 * `{ obsoleta: true, obsoletaEn }`.
 */
export function marcarObsoleta(store: Store, id: string, fechaIso: string): void {
  const previa = leerVerificacion(store, id);
  if (previa === undefined) return;
  const nuevaEvidencia: Record<string, unknown> = {
    ...previa.evidence,
    obsoleta: true,
    obsoletaEn: fechaIso,
  };
  store
    .conexion()
    .prepare('UPDATE verifications SET evidence_json = ? WHERE id = ?')
    .run(JSON.stringify(nuevaEvidencia), id);
}
