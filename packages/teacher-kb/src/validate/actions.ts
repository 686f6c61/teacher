/**
 * @module @uni-686f6c61/teacher-kb/validate/actions
 *
 * Tagged union completa de las 9 acciones de validación humana (HU-40).
 *
 * 6 acciones de cluster:
 *   - aceptar(topicId)
 *   - renombrar(topicId, nuevoTitulo)
 *   - fusionar_con(topicIdOrigen, topicIdDestino)
 *   - dividir_en(topicId, divisiones[])
 *   - descartar(topicId)
 *   - reasignar_chunks(topicIdOrigen, topicIdDestino, chunkIds[])
 *
 * 3 acciones de prerrequisito:
 *   - confirmar(topicId, prereqId)
 *   - quitar(topicId, prereqId)
 *   - anadir(topicId, prereqId, prereqKind)
 *
 * Nota: se usa `anadir` sin tilde en el discriminador (`kind`) para
 * mantener compatibilidad con tooling. El usuario ve "añadir" en la UI.
 *
 */

import { z } from 'zod';

// ============================================================================
// 6 acciones de cluster
// ============================================================================

export const AccionAceptarSchema = z.object({
  kind: z.literal('aceptar'),
  topicId: z.string().min(1),
});

export const AccionRenombrarSchema = z.object({
  kind: z.literal('renombrar'),
  topicId: z.string().min(1),
  nuevoTitulo: z.string().min(1).max(200),
});

export const AccionFusionarConSchema = z.object({
  kind: z.literal('fusionar_con'),
  topicIdOrigen: z.string().min(1),
  topicIdDestino: z.string().min(1),
});

export const AccionDividirEnSchema = z.object({
  kind: z.literal('dividir_en'),
  topicId: z.string().min(1),
  divisiones: z
    .array(
      z.object({
        titulo: z.string().min(1).max(200),
        chunkIds: z.array(z.string()).min(1),
      }),
    )
    .min(2),
});

export const AccionDescartarSchema = z.object({
  kind: z.literal('descartar'),
  topicId: z.string().min(1),
});

export const AccionReasignarChunksSchema = z.object({
  kind: z.literal('reasignar_chunks'),
  topicIdOrigen: z.string().min(1),
  topicIdDestino: z.string().min(1),
  chunkIds: z.array(z.string()).min(1),
});

export const AccionClusterSchema = z.discriminatedUnion('kind', [
  AccionAceptarSchema,
  AccionRenombrarSchema,
  AccionFusionarConSchema,
  AccionDividirEnSchema,
  AccionDescartarSchema,
  AccionReasignarChunksSchema,
]);

export type AccionCluster = z.infer<typeof AccionClusterSchema>;

// ============================================================================
// 3 acciones de prerrequisito
// ============================================================================

export const AccionConfirmarPrereqSchema = z.object({
  kind: z.literal('confirmar'),
  topicId: z.string().min(1),
  prereqId: z.string().min(1),
});

export const AccionQuitarPrereqSchema = z.object({
  kind: z.literal('quitar'),
  topicId: z.string().min(1),
  prereqId: z.string().min(1),
});

export const AccionAnadirPrereqSchema = z.object({
  kind: z.literal('anadir'),
  topicId: z.string().min(1),
  prereqId: z.string().min(1),
  prereqKind: z.enum(['hard', 'soft', 'related']),
});

export const AccionPrerequisitoSchema = z.discriminatedUnion('kind', [
  AccionConfirmarPrereqSchema,
  AccionQuitarPrereqSchema,
  AccionAnadirPrereqSchema,
]);

export type AccionPrerequisito = z.infer<typeof AccionPrerequisitoSchema>;

// ============================================================================
// Union total
// ============================================================================

export const DecisionTaxonomiaSchema = z.union([AccionClusterSchema, AccionPrerequisitoSchema]);
export type DecisionTaxonomia = z.infer<typeof DecisionTaxonomiaSchema>;
