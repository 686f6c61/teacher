/**
 * @module @uni-686f6c61/teacher-kb/validate/apply
 *
 * Motor transaccional que aplica una lista tipada de decisiones del
 * profesor sobre la taxonomía propuesta (HU-40).
 *
 *   - `BEGIN IMMEDIATE` para lock de escritura exclusivo desde el inicio
 *     (evita contención con otras conexiones).
 *   - Verificación de pertenencia para `reasignar_chunks` y `dividir_en`
 *     (TM2-14): si los `chunkIds` no son del topic origen, ROLLBACK.
 *   - Saneamiento (`sanearTextoLibre`, TM2-13) de todos los campos libres
 *     del profesor antes de persistir.
 *   - Si una acción falla, la transacción entera se revierte y se lanza
 *     `KB_VALIDATION_ACCION_INVALIDA` con el índice de la acción.
 *   - Si todos los topics quedan validated tras aplicar las decisiones,
 *     `taxonomies.status` pasa a `validated` y se emite
 *     `TAXONOMY_VALIDATED`. Se emite `TOPIC_VALIDATED` por cada tema
 *     individual validado en la sesión.
 *
 */

import { CODIGOS_ERROR, ErrorTipado } from '@uni-686f6c61/core';
import type { EventBusFase2 } from '../events/topics.js';
import type { Store } from '../store/db.js';
import { sanearTextoLibre } from '../util/saneamiento.js';
import type { DecisionTaxonomia } from './actions.js';

export interface OpcionesAplicarAcciones {
  readonly taxonomiaId: string;
  readonly decisiones: ReadonlyArray<DecisionTaxonomia>;
  readonly store: Store;
  readonly bus: EventBusFase2;
  /**
   * Identificador de la asignatura propietaria de la taxonomía. Se usa en el
   * evento `TAXONOMY_VALIDATED` para que los consumidores aguas abajo
   * correlacionen. Si se omite, se intenta extraer del YAML serializado en
   * `taxonomies.content_yaml`; si tampoco está, se emite la cadena vacía
   * con un aviso por consola (configuración incompleta).
   */
  readonly asignaturaId?: string;
}

export interface ResultadoAplicarAcciones {
  /**
   * Identificadores de los topics modificados con éxito en ESTA invocación
   * que han terminado en `status='validated'`. NO incluye los topics
   * validados en sesiones previas (reanudación), evitando duplicación de
   * `TOPIC_VALIDATED` (HU-40 §5.2 PRD).
   */
  readonly temasValidados: ReadonlyArray<string>;
  /** True si la taxonomía completa pasó a `validated`. */
  readonly taxonomiaValidada: boolean;
}

const SLUG_REGEX = /[^a-z0-9-]/g;

function slugify(texto: string): string {
  return texto
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/\s+/g, '-')
    .replace(SLUG_REGEX, '')
    .replace(/-+/g, '-')
    .replace(/^-+|-+$/g, '');
}

interface FilaContador {
  readonly n: number;
}

/**
 * Aplica una lista tipada de decisiones del profesor sobre la taxonomía.
 *
 * @param opciones - taxonomiaId, decisiones, store, bus.
 * @returns Lista de temas validados y flag de validación total.
 * @throws ErrorTipado con códigos:
 *   - KB_TAXONOMIA_NO_ENCONTRADA
 *   - KB_TOPIC_NO_ENCONTRADO
 *   - KB_VALIDATION_ACCION_INVALIDA
 */
export async function aplicarAcciones(
  opciones: OpcionesAplicarAcciones,
): Promise<ResultadoAplicarAcciones> {
  const db = opciones.store.conexion();

  // Pre-check de existencia de la taxonomía fuera de la transacción.
  const tax = db
    .prepare('SELECT id, content_yaml FROM taxonomies WHERE id=?')
    .get(opciones.taxonomiaId) as { id: string; content_yaml: string } | undefined;
  if (tax === undefined) {
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.KB_TAXONOMIA_NO_ENCONTRADA,
      mensaje: `Taxonomía no encontrada: ${opciones.taxonomiaId}`,
      metadatos: { taxonomiaId: opciones.taxonomiaId },
    });
  }

  // Set acumulador de topics tocados con éxito en ESTA invocación. Acciones
  // como `descartar`, `fusionar_con` (origen) y `dividir_en` (origen) borran
  // un topic, por lo que también registramos los topics destino o nuevos.
  const topicsModificadosEnSesion = new Set<string>();

  // better-sqlite3 transaction con BEGIN IMMEDIATE para lock exclusivo.
  const transaccion = db.transaction(() => {
    for (let i = 0; i < opciones.decisiones.length; i++) {
      const d = opciones.decisiones[i];
      if (d === undefined) continue;
      try {
        const tocados = aplicarUna(db, opciones.taxonomiaId, d, i);
        for (const tid of tocados) topicsModificadosEnSesion.add(tid);
      } catch (causa) {
        if (
          causa instanceof ErrorTipado &&
          (causa.codigo === CODIGOS_ERROR.KB_TOPIC_NO_ENCONTRADO ||
            causa.codigo === CODIGOS_ERROR.KB_VALIDATION_ACCION_INVALIDA)
        ) {
          throw causa;
        }
        throw new ErrorTipado({
          codigo: CODIGOS_ERROR.KB_VALIDATION_ACCION_INVALIDA,
          mensaje: `Acción ${i} (${d.kind}) falló: ${(causa as Error).message}`,
          metadatos: { indice: i, kind: d.kind },
          ...(causa instanceof Error ? { causa } : {}),
        });
      }
    }

    // Tras aplicar todas las decisiones, comprobar pendientes.
    const pendientes = db
      .prepare("SELECT COUNT(*) AS n FROM topics WHERE taxonomy_id=? AND status='proposed'")
      .get(opciones.taxonomiaId) as FilaContador;

    if (pendientes.n === 0) {
      db.prepare(
        "UPDATE taxonomies SET status='validated', validated_at=strftime('%Y-%m-%dT%H:%M:%SZ', 'now') WHERE id=?",
      ).run(opciones.taxonomiaId);
    }
  });

  // `.immediate()` ejecuta con BEGIN IMMEDIATE en lugar de BEGIN DEFERRED.
  transaccion.immediate();

  // Tras COMMIT, filtrar los topics modificados en ESTA sesión que han
  // terminado en `validated`. Esto evita emitir TOPIC_VALIDATED duplicado
  // en escenarios de reanudación (H-03).
  const validadosDeSesion: string[] = [];
  if (topicsModificadosEnSesion.size > 0) {
    const placeholders = Array.from(topicsModificadosEnSesion)
      .map(() => '?')
      .join(',');
    const filas = db
      .prepare(
        `SELECT id FROM topics WHERE taxonomy_id=? AND status='validated' AND id IN (${placeholders}) ORDER BY position`,
      )
      .all(opciones.taxonomiaId, ...Array.from(topicsModificadosEnSesion)) as ReadonlyArray<{
      id: string;
    }>;
    for (const f of filas) validadosDeSesion.push(f.id);
  }
  for (const tid of validadosDeSesion) {
    await opciones.bus.emit('TOPIC_VALIDATED', { temaId: tid, status: 'validated' });
  }
  const taxFinal = db
    .prepare('SELECT status FROM taxonomies WHERE id=?')
    .get(opciones.taxonomiaId) as { status: string };
  if (taxFinal.status === 'validated') {
    const asignaturaIdResuelta = resolverAsignaturaId(opciones.asignaturaId, tax.content_yaml);
    // Para TAXONOMY_VALIDATED el contador es del total de temas validados de
    // la taxonomía, no sólo los de esta sesión (semántica del evento global).
    const totalValidados = db
      .prepare("SELECT COUNT(*) AS n FROM topics WHERE taxonomy_id=? AND status='validated'")
      .get(opciones.taxonomiaId) as FilaContador;
    await opciones.bus.emit('TAXONOMY_VALIDATED', {
      asignaturaId: asignaturaIdResuelta,
      nTemas: totalValidados.n,
    });
  }

  return {
    temasValidados: validadosDeSesion,
    taxonomiaValidada: taxFinal.status === 'validated',
  };
}

const REGEX_ASIGNATURA_YAML = /^asignaturaId:\s*(.+)$/m;

/**
 * Resuelve el `asignaturaId` priorizando el parámetro explícito; si no, lo
 * extrae del YAML serializado en `taxonomies.content_yaml`. Como último
 * recurso devuelve cadena vacía con aviso por consola (configuración
 * incompleta).
 *
 * @param explicito - Valor proporcionado por el llamador (puede ser undefined).
 * @param contentYaml - YAML serializado de la taxonomía.
 * @returns El asignaturaId resuelto.
 */
function resolverAsignaturaId(explicito: string | undefined, contentYaml: string): string {
  if (explicito !== undefined && explicito.length > 0) return explicito;
  const match = REGEX_ASIGNATURA_YAML.exec(contentYaml);
  if (match !== null) {
    const valor = (match[1] ?? '').trim().replace(/^['"]|['"]$/g, '');
    if (valor.length > 0) return valor;
  }
  // Configuración incompleta: aviso explícito en lugar del antiguo hardcoded.
  console.warn(
    'aplicarAcciones: asignaturaId no proporcionado y no se pudo extraer del content_yaml. ' +
      'Se emite TAXONOMY_VALIDATED con asignaturaId vacío.',
  );
  return '';
}

function asegurarTopicExiste(
  db: ReturnType<Store['conexion']>,
  topicId: string,
  taxonomiaId: string,
): void {
  const fila = db
    .prepare('SELECT id FROM topics WHERE id=? AND taxonomy_id=?')
    .get(topicId, taxonomiaId) as { id: string } | undefined;
  if (fila === undefined) {
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.KB_TOPIC_NO_ENCONTRADO,
      mensaje: `Topic ${topicId} no existe en taxonomía ${taxonomiaId}`,
      metadatos: { topicId, taxonomiaId },
    });
  }
}

/**
 * Aplica una decisión y devuelve la lista de topicIds que han quedado en
 * estado `validated` por efecto de esta acción y deben emitir
 * `TOPIC_VALIDATED`. Los topics borrados (origen de fusionar/descartar/dividir)
 * no se incluyen porque ya no existen en la BD.
 *
 * @param db - Conexión SQLite (within transaction).
 * @param taxonomiaId - Identificador de la taxonomía.
 * @param d - Decisión tipada.
 * @param indice - Índice dentro de la lista para metadatos de error.
 * @returns Array de topicIds que han quedado validados por esta acción.
 */
function aplicarUna(
  db: ReturnType<Store['conexion']>,
  taxonomiaId: string,
  d: DecisionTaxonomia,
  indice: number,
): ReadonlyArray<string> {
  switch (d.kind) {
    case 'aceptar': {
      asegurarTopicExiste(db, d.topicId, taxonomiaId);
      db.prepare(
        "UPDATE topics SET status='validated', validated_at=strftime('%Y-%m-%dT%H:%M:%SZ', 'now') WHERE id=?",
      ).run(d.topicId);
      return [d.topicId];
    }
    case 'renombrar': {
      asegurarTopicExiste(db, d.topicId, taxonomiaId);
      const tituloSaneado = sanearTextoLibre(d.nuevoTitulo, 200);
      db.prepare(
        "UPDATE topics SET title=?, status='validated', validated_at=strftime('%Y-%m-%dT%H:%M:%SZ', 'now') WHERE id=?",
      ).run(tituloSaneado, d.topicId);
      return [d.topicId];
    }
    case 'fusionar_con': {
      asegurarTopicExiste(db, d.topicIdOrigen, taxonomiaId);
      asegurarTopicExiste(db, d.topicIdDestino, taxonomiaId);
      db.prepare(
        `INSERT OR IGNORE INTO topic_chunks (topic_id, chunk_id, position)
         SELECT ?, chunk_id,
                (SELECT COALESCE(MAX(position), -1) FROM topic_chunks WHERE topic_id = ?)
                + ROW_NUMBER() OVER (ORDER BY position ASC)
         FROM topic_chunks WHERE topic_id = ?`,
      ).run(d.topicIdDestino, d.topicIdDestino, d.topicIdOrigen);
      db.prepare('DELETE FROM topic_chunks WHERE topic_id=?').run(d.topicIdOrigen);
      db.prepare(
        `INSERT OR IGNORE INTO topic_prerequisites (topic_id, prerequisite_id, kind, status, score)
         SELECT ?, prerequisite_id, kind, status, score
         FROM topic_prerequisites WHERE topic_id = ?`,
      ).run(d.topicIdDestino, d.topicIdOrigen);
      db.prepare(
        `INSERT OR IGNORE INTO topic_prerequisites (topic_id, prerequisite_id, kind, status, score)
         SELECT topic_id, ?, kind, status, score
         FROM topic_prerequisites WHERE prerequisite_id = ?`,
      ).run(d.topicIdDestino, d.topicIdOrigen);
      db.prepare('DELETE FROM topics WHERE id=?').run(d.topicIdOrigen);
      db.prepare(
        "UPDATE topics SET status='validated', validated_at=strftime('%Y-%m-%dT%H:%M:%SZ', 'now') WHERE id=?",
      ).run(d.topicIdDestino);
      return [d.topicIdDestino];
    }
    case 'dividir_en': {
      asegurarTopicExiste(db, d.topicId, taxonomiaId);
      const todosLosChunks = d.divisiones.flatMap((div) => div.chunkIds);
      const placeholders = todosLosChunks.map(() => '?').join(',');
      const cuenta = db
        .prepare(
          `SELECT COUNT(*) AS n FROM topic_chunks WHERE topic_id=? AND chunk_id IN (${placeholders})`,
        )
        .get(d.topicId, ...todosLosChunks) as FilaContador;
      if (cuenta.n !== todosLosChunks.length) {
        throw new ErrorTipado({
          codigo: CODIGOS_ERROR.KB_VALIDATION_ACCION_INVALIDA,
          mensaje: `Acción ${indice} (dividir_en): chunkIds no pertenecen al topic origen ${d.topicId}`,
          metadatos: {
            indice,
            kind: d.kind,
            motivo: 'chunkIds-no-pertenecen-a-cluster-origen',
          },
        });
      }
      const posNuevo = db
        .prepare('SELECT COALESCE(MAX(position),-1)+1 AS p FROM topics WHERE taxonomy_id=?')
        .get(taxonomiaId) as { p: number };
      let pos = posNuevo.p;
      const nuevosIds: string[] = [];
      for (const div of d.divisiones) {
        const titulo = sanearTextoLibre(div.titulo, 200);
        const slug = slugify(titulo) || `sub${pos}`;
        const nuevoId = `tema-${String(pos).padStart(2, '0')}-${slug}`;
        db.prepare(
          "INSERT INTO topics (id, title, description, status, position, created_at, metadata_json, taxonomy_id) VALUES (?, ?, '', 'validated', ?, strftime('%Y-%m-%dT%H:%M:%SZ', 'now'), '{}', ?)",
        ).run(nuevoId, titulo, pos, taxonomiaId);
        let posChunk = 0;
        for (const cid of div.chunkIds) {
          db.prepare(
            'INSERT INTO topic_chunks (topic_id, chunk_id, position) VALUES (?, ?, ?)',
          ).run(nuevoId, cid, posChunk);
          posChunk += 1;
        }
        nuevosIds.push(nuevoId);
        pos += 1;
      }
      db.prepare('DELETE FROM topic_chunks WHERE topic_id=?').run(d.topicId);
      db.prepare('DELETE FROM topic_prerequisites WHERE topic_id=? OR prerequisite_id=?').run(
        d.topicId,
        d.topicId,
      );
      db.prepare('DELETE FROM topics WHERE id=?').run(d.topicId);
      return nuevosIds;
    }
    case 'descartar': {
      asegurarTopicExiste(db, d.topicId, taxonomiaId);
      db.prepare(
        "INSERT OR IGNORE INTO topics (id, title, description, status, position, created_at, metadata_json) VALUES ('tema-sin-asignar', 'sin asignar', 'Chunks descartados sin tema valido', 'validated', 999999, strftime('%Y-%m-%dT%H:%M:%SZ', 'now'), '{}')",
      ).run();
      db.prepare(
        `INSERT OR IGNORE INTO topic_chunks (topic_id, chunk_id, position)
         SELECT 'tema-sin-asignar', chunk_id,
                (SELECT COALESCE(MAX(position),-1) FROM topic_chunks WHERE topic_id='tema-sin-asignar')
                + ROW_NUMBER() OVER (ORDER BY position ASC)
         FROM topic_chunks WHERE topic_id=?`,
      ).run(d.topicId);
      db.prepare('DELETE FROM topics WHERE id=?').run(d.topicId);
      return ['tema-sin-asignar'];
    }
    case 'reasignar_chunks': {
      asegurarTopicExiste(db, d.topicIdOrigen, taxonomiaId);
      asegurarTopicExiste(db, d.topicIdDestino, taxonomiaId);
      const placeholders = d.chunkIds.map(() => '?').join(',');
      const cuenta = db
        .prepare(
          `SELECT COUNT(*) AS n FROM topic_chunks WHERE topic_id=? AND chunk_id IN (${placeholders})`,
        )
        .get(d.topicIdOrigen, ...d.chunkIds) as FilaContador;
      if (cuenta.n !== d.chunkIds.length) {
        throw new ErrorTipado({
          codigo: CODIGOS_ERROR.KB_VALIDATION_ACCION_INVALIDA,
          mensaje: `Acción ${indice} (reasignar_chunks): chunkIds no pertenecen al topic origen ${d.topicIdOrigen}`,
          metadatos: {
            indice,
            kind: d.kind,
            motivo: 'chunkIds-no-pertenecen-a-cluster-origen',
          },
        });
      }
      const stmtInsert = db.prepare(
        `INSERT OR IGNORE INTO topic_chunks (topic_id, chunk_id, position)
         VALUES (?, ?,
                 (SELECT COALESCE(MAX(position),-1)+1 FROM topic_chunks WHERE topic_id=?))`,
      );
      const stmtDelete = db.prepare('DELETE FROM topic_chunks WHERE topic_id=? AND chunk_id=?');
      for (const cid of d.chunkIds) {
        stmtInsert.run(d.topicIdDestino, cid, d.topicIdDestino);
        stmtDelete.run(d.topicIdOrigen, cid);
      }
      // reasignar_chunks no cambia el status de los topics; sólo mueve chunks.
      return [];
    }
    case 'confirmar': {
      const r = db
        .prepare(
          "UPDATE topic_prerequisites SET status='confirmed' WHERE topic_id=? AND prerequisite_id=?",
        )
        .run(d.topicId, d.prereqId);
      if (r.changes === 0) {
        throw new ErrorTipado({
          codigo: CODIGOS_ERROR.KB_VALIDATION_ACCION_INVALIDA,
          mensaje: `Prereq inexistente: ${d.topicId} <- ${d.prereqId}`,
          metadatos: { indice, kind: d.kind },
        });
      }
      return [];
    }
    case 'quitar': {
      db.prepare('DELETE FROM topic_prerequisites WHERE topic_id=? AND prerequisite_id=?').run(
        d.topicId,
        d.prereqId,
      );
      return [];
    }
    case 'anadir': {
      asegurarTopicExiste(db, d.topicId, taxonomiaId);
      asegurarTopicExiste(db, d.prereqId, taxonomiaId);
      db.prepare(
        `INSERT INTO topic_prerequisites (topic_id, prerequisite_id, kind, status, score)
         VALUES (?, ?, ?, 'confirmed', 1.0)
         ON CONFLICT (topic_id, prerequisite_id) DO UPDATE
         SET status='confirmed', kind=excluded.kind, score=1.0`,
      ).run(d.topicId, d.prereqId, d.prereqKind);
      return [];
    }
    default: {
      const _exhaustive: never = d;
      throw new Error(`Acción desconocida: ${JSON.stringify(_exhaustive)}`);
    }
  }
}
