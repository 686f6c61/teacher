/**
 * @module @uni-686f6c61/core/config/schema
 *
 * Schema Zod del fichero `course.config.yml` del profesor.
 * Una sola fuente de verdad: el schema impone la forma, el loader
 * lee el YAML, ambos colaboran para entregar un `ProfesorConfig` ya
 * validado al resto del sistema.
 *
 * Reglas duras (arquitectura fase 1 §8 + ADR-011 + ADR-009 v1.1):
 * - `.strict()` en el objeto raíz: campos desconocidos son rechazados.
 * - `perfil: 'custom'` exige `modelos` completo, validado en
 *   `.superRefine` con un código `CFG_CUSTOM_SIN_MODELOS`.
 * - `limites.presupuesto_usd_max` defecto 5 USD si se omite (ADR-009).
 * - Las API keys nunca aparecen en el config: solo env vars (ADR-008).
 *
 */

import { z } from 'zod';

export const ProveedorLLMSchema = z.enum([
  'anthropic',
  'openai',
  'google',
  'nan',
  'ollama-cloud',
  'ollama-local',
  'openrouter',
]);

export const ProveedorModeloSchema = z
  .object({
    provider: ProveedorLLMSchema,
    model: z.string().min(1),
  })
  .strict();

export const ModeloOIdSchema = z.union([z.string().min(1), ProveedorModeloSchema]);

export const PerfilModelosSchema = z
  .object({
    embeddings: ModeloOIdSchema,
    reasoning_heavy: ModeloOIdSchema,
    reasoning_default: ModeloOIdSchema,
    creative_cheap: ModeloOIdSchema,
    vision_ocr: ModeloOIdSchema,
    diagram_codegen: ModeloOIdSchema.optional(),
  })
  .strict();

export const PerfilModelosParcialSchema = PerfilModelosSchema.partial();

export const LimitesSchema = z
  .object({
    presupuesto_usd_max: z.number().positive().finite().default(5.0),
  })
  .strict()
  .default({ presupuesto_usd_max: 5.0 });

export const PerfilNombradoSchema = z.enum(['A', 'B', 'C', 'custom']);

export const DimEmbeddingsSchema = z.union([
  z.literal(256),
  z.literal(512),
  z.literal(1024),
  z.literal(2048),
]);

export const ProfesorConfigSchema = z
  .object({
    schema_version: z.string().default('1.0.0'),
    idioma: z.string().default('es-ES'),
    perfil: PerfilNombradoSchema,
    modelos: PerfilModelosSchema.optional(),
    overrides: PerfilModelosParcialSchema.optional(),
    embeddings_dim: DimEmbeddingsSchema.optional(),
    limites: LimitesSchema,
  })
  .strict()
  .superRefine((cfg, ctx) => {
    if (cfg.perfil === 'custom' && cfg.modelos === undefined) {
      ctx.addIssue({
        code: 'custom',
        path: ['modelos'],
        message: 'perfil "custom" requiere el campo "modelos" completo',
        params: { codigo: 'CFG_CUSTOM_SIN_MODELOS' },
      });
    }
  });
