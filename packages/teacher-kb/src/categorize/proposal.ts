/**
 * @module @uni-686f6c61/teacher-kb/categorize/proposal
 *
 * Serialización y persistencia de la propuesta de taxonomía.
 *
 *   - `TaxonomiaPropuestaSchema`: schema zod completo.
 *   - `serializarPropuestaYaml`: produce el YAML.
 *   - `generarPropuesta`: persiste en `topics`, `topic_chunks`,
 *     `topic_prerequisites`, `taxonomies` con `status='proposed'`. Marca
 *     la propuesta previa (si existe) como `superseded` (idempotencia).
 *     Emite `TOPIC_PROPOSED` por cada tema y `TAXONOMY_PROPOSED` una vez.
 *
 */

import { randomUUID } from 'node:crypto';
import { stringify as yamlStringify } from 'yaml';
import { z } from 'zod';
import type { EventBusFase2 } from '../events/topics.js';
import type { Store } from '../store/db.js';

/** Tema propuesto en la taxonomía. */
export const TemaPropuestoSchema = z.object({
  id: z.string().regex(/^tema-\d{2,3}-[a-z0-9-]+$/),
  titulo: z.string().min(1),
  descripcion: z.string(),
  chunkIds: z.array(z.string()).min(1),
  clusterId: z.number().int().nonnegative(),
});

export const PrerequisitoSchema = z.object({
  origenTemaId: z.string(),
  prerequisitoTemaId: z.string(),
  kind: z.enum(['hard', 'soft', 'related']),
  score: z.number().min(0).max(1),
});

export const TaxonomiaPropuestaSchema = z.object({
  asignaturaId: z.string(),
  cursoId: z.string(),
  generadoEn: z.string(),
  temas: z.array(TemaPropuestoSchema).min(1),
  prerequisitos: z.array(PrerequisitoSchema),
  metadata: z.object({
    algoritmo: z.enum(['hdbscan-lite', 'dbscan']),
    seedUsado: z.number().int(),
    minClusterSize: z.number().int().positive(),
    versionModulo: z.string(),
  }),
});

export type TaxonomiaPropuesta = z.infer<typeof TaxonomiaPropuestaSchema>;

export type TaxonomiaValidada = TaxonomiaPropuesta & {
  readonly validadoEn: string;
  readonly statusFinal: 'validated';
};

/**
 * Serializa la propuesta como YAML. Equivalente funcional al fichero
 * `taxonomy.proposal.yml`.
 *
 * @param propuesta - Propuesta validada por `TaxonomiaPropuestaSchema`.
 * @returns String YAML legible por humanos.
 */
export function serializarPropuestaYaml(propuesta: TaxonomiaPropuesta): string {
  return yamlStringify(propuesta, { lineWidth: 0 });
}

export interface DepsPropuesta {
  readonly store: Store;
  readonly bus: EventBusFase2;
}

export interface ResultadoGenerarPropuesta {
  readonly taxonomiaId: string;
}

const SQL_SELECT_PROPOSED = "SELECT id FROM taxonomies WHERE status = 'proposed'";
const SQL_SET_TOPICS_NULL_TAX =
  "UPDATE topics SET taxonomy_id = NULL WHERE taxonomy_id = ? AND status = 'proposed'";
const SQL_SET_TAX_SUPERSEDED = "UPDATE taxonomies SET status = 'superseded' WHERE id = ?";
const SQL_INSERT_TAX = `INSERT INTO taxonomies (id, status, generated_at, content_yaml)
VALUES (?, 'proposed', strftime('%Y-%m-%dT%H:%M:%SZ', 'now'), ?)`;
const SQL_INSERT_TOPIC = `INSERT INTO topics
  (id, title, description, status, position, created_at, metadata_json, taxonomy_id)
VALUES (?, ?, ?, 'proposed', ?, strftime('%Y-%m-%dT%H:%M:%SZ', 'now'), '{}', ?)`;
const SQL_INSERT_TOPIC_CHUNK = `INSERT INTO topic_chunks (topic_id, chunk_id, position)
VALUES (?, ?, ?)`;
const SQL_INSERT_PREREQ = `INSERT INTO topic_prerequisites
  (topic_id, prerequisite_id, kind, status, score)
VALUES (?, ?, ?, 'detected', ?)`;

/**
 * Persiste la propuesta y emite eventos. Marca la propuesta previa como
 * superseded si existía (idempotencia).
 *
 * @param propuesta - Propuesta validable contra `TaxonomiaPropuestaSchema`.
 * @param deps - `store` y `bus` inyectados.
 * @returns El `taxonomiaId` recién creado.
 */
export async function generarPropuesta(
  propuesta: TaxonomiaPropuesta,
  deps: DepsPropuesta,
): Promise<ResultadoGenerarPropuesta> {
  // Validación zod del input.
  const safe = TaxonomiaPropuestaSchema.safeParse(propuesta);
  if (!safe.success) {
    throw new Error(`Propuesta no valida contra TaxonomiaPropuestaSchema: ${safe.error.message}`);
  }
  const validada = safe.data;
  const yamlStr = serializarPropuestaYaml(validada);
  const taxonomiaId = randomUUID();
  const db = deps.store.conexion();

  // Transacción única para todo el proceso.
  db.transaction(() => {
    // Marcar propuesta previa como superseded.
    const previos = db.prepare(SQL_SELECT_PROPOSED).all() as ReadonlyArray<{ id: string }>;
    for (const p of previos) {
      db.prepare(SQL_SET_TOPICS_NULL_TAX).run(p.id);
      db.prepare(SQL_SET_TAX_SUPERSEDED).run(p.id);
    }

    // Insertar nueva taxonomía.
    db.prepare(SQL_INSERT_TAX).run(taxonomiaId, yamlStr);

    // Insertar topics.
    const stmtTopic = db.prepare(SQL_INSERT_TOPIC);
    const stmtTopicChunk = db.prepare(SQL_INSERT_TOPIC_CHUNK);
    let posicion = 0;
    for (const t of validada.temas) {
      stmtTopic.run(t.id, t.titulo, t.descripcion, posicion, taxonomiaId);
      let posChunk = 0;
      for (const cid of t.chunkIds) {
        stmtTopicChunk.run(t.id, cid, posChunk);
        posChunk += 1;
      }
      posicion += 1;
    }

    // Insertar prerrequisitos.
    const stmtPrereq = db.prepare(SQL_INSERT_PREREQ);
    for (const p of validada.prerequisitos) {
      stmtPrereq.run(p.origenTemaId, p.prerequisitoTemaId, p.kind, p.score);
    }
  })();

  // Emitir eventos fuera de la transacción.
  for (const t of validada.temas) {
    await deps.bus.emit('TOPIC_PROPOSED', { temaId: t.id, status: 'proposed' });
  }
  await deps.bus.emit('TAXONOMY_PROPOSED', {
    asignaturaId: validada.asignaturaId,
    nClusters: validada.temas.length,
  });

  return { taxonomiaId };
}
