/**
 * @module @uni-686f6c61/teacher/lib/workflows-schema
 *
 * Schema zod para los workflows YAML del catálogo `/teacher:*`.
 * Cierra TM-SLASH-06: el dispatcher solo invoca handlers cuyo `name`
 * está en la whitelist `NOMBRES_COMANDO_VALIDOS`, y el campo `handler`
 * del YAML se usa como **clave de lookup**, nunca como ruta dinámica.
 *
 * Fase 11 F11-K (consolidación): los stubs preexistentes
 * (`teacher:generar-test`, `teacher:rubrica-nueva`,
 * `teacher:evaluar` versión simulada) se eliminan; en su lugar
 * quedan los 3 handlers cableados realmente a los paquetes
 * `teacher-generation`, `teacher-rubrics` y `teacher-correction`.
 * Los nombres adoptan el formato castellano del proyecto:
 * `teacher:generar`, `teacher:rubrica`, `teacher:evaluar`.
 *
 * Este fichero es el punto único de verdad del catálogo público:
 * CLI, Pi y workflows YAML deben coincidir con esta lista.
 */
import { z } from 'zod';

/**
 * Whitelist exacta de los comandos del catálogo. Si un comando no está
 * aquí, no puede ejecutarse aunque exista un YAML o un alias textual.
 * Mantén esta lista alineada con `HANDLERS`, workflows y tests.
 */
export const NOMBRES_COMANDO_VALIDOS = [
  'teacher:ingest',
  'teacher:reindex',
  'teacher:propose-topics',
  'teacher:review-topics',
  'teacher:bind-calendar',
  'teacher:export-calendar',
  'teacher:gaps',
  'teacher:verify-sources',
  'teacher:preparar-tema',
  'teacher:generar-vocabulario',
  'teacher:caso',
  'teacher:introductor-tema',
  'teacher:diapositivas',
  'teacher:ficha-actividad',
  'teacher:preguntas-dinamizar',
  'teacher:simulador',
  'teacher:errores-frecuentes',
  'teacher:ejemplos-contraejemplos',
  'teacher:ticket-salida',
  'teacher:banco-analogias',
  'teacher:matriz-competencias',
  'teacher:generar-practica',
  'teacher:generar-laboratorio',
  'teacher:bibliografia',
  'teacher:verificar-refs',
  'teacher:grafo-conceptual',
  'teacher:grafo-curso',
  'teacher:export-md',
  'teacher:export-latex',
  'teacher:export-pdf',
  'teacher:export-docx',
  'teacher:export-html',
  'teacher:visor-rag',
  'teacher:export-moodle',
  'teacher:export-ics',
  'teacher:config',
  'teacher:cost',
  'teacher:doctor',
  'teacher:calidad',
  'teacher:status',
  'teacher:onboard',
  'teacher:setup',
  'teacher:generar',
  'teacher:rubrica',
  'teacher:evaluar',
  'teacher:foro',
  'teacher:exportar',
] as const;

export type NombreComando = (typeof NOMBRES_COMANDO_VALIDOS)[number];

const NombreComandoSchema = z.enum(NOMBRES_COMANDO_VALIDOS);

const PropiedadInput = z.object({
  type: z.enum(['string', 'boolean', 'number', 'array']),
  description: z.string().optional(),
  minLength: z.number().int().nonnegative().optional(),
  maxLength: z.number().int().positive().max(1_000_000).optional(),
  default: z.unknown().optional(),
});

export const WorkflowSchema = z
  .object({
    schemaVersion: z.literal('1'),
    name: NombreComandoSchema,
    description: z.string().min(1).max(2048),
    usage: z.string().min(1).max(512),
    category: z.enum([
      'ingesta',
      'generacion',
      'bibliografia',
      'grafo',
      'evaluacion',
      'export',
      'plataforma',
    ]),
    mode: z.enum(['read', 'write', 'interactive']),
    confirmation: z.enum(['prompt', 'none']),
    input: z.object({
      type: z.literal('object'),
      required: z.array(z.string()).default([]),
      properties: z.record(z.string(), PropiedadInput).default({}),
    }),
    handler: z.object({
      module: z.literal('@uni-686f6c61/teacher'),
      // Lookup key con formato estricto. NUNCA se usa como ruta a cargar.
      export: z.string().regex(/^handlers\.[a-zA-Z][a-zA-Z0-9_]*$/),
    }),
    exit_codes: z.record(z.string().regex(/^\d+$/), z.string()),
    examples: z.array(z.object({ description: z.string(), command: z.string() })).default([]),
  })
  .strict();

export type Workflow = z.infer<typeof WorkflowSchema>;
