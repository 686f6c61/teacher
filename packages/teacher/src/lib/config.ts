/**
 * @module @uni-686f6c61/teacher/lib/config
 *
 * Lectura y escritura de `course.config.yml` con:
 *  - Esquema zod estricto (CA-15).
 *  - Lista negra de claves prohibidas (CA-16): nunca claves de API
 *    en el fichero.
 *  - Backup automático antes de cualquier escritura (TM-SLASH-04).
 *  - Lock simple con sentinel `course.config.yml.lock`.
 *  - Escritura atómica (write a `.tmp` + `rename`).
 */
import {
  closeSync,
  copyFileSync,
  existsSync,
  fsyncSync,
  openSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { dirname } from 'node:path';
import { ErrorTipado } from '@uni-686f6c61/core';
import * as YAML from 'yaml';
import { z } from 'zod';
import { normalizarIdiomaSalida } from './idioma-salida.js';

/**
 * Claves cuya presencia en `course.config.yml` se rechaza.
 *
 * Fase 10 B5: incluimos AMBOS nombres de la clave Google
 * (`GOOGLE_API_KEY` canónico + `GEMINI_API_KEY` fallback). Aunque el
 * sistema solo usa `GOOGLE_API_KEY` en producción, defendemos contra
 * ambas formas para que un profesor que confunda los nombres
 * tampoco filtre nada en course.config.yml.
 */
export const CLAVES_PROHIBIDAS_EN_CONFIG = [
  'ANTHROPIC_API_KEY',
  'OPENAI_API_KEY',
  'GOOGLE_API_KEY',
  'GEMINI_API_KEY',
  'NAN_API_KEY',
  'VOYAGE_API_KEY',
  'OLLAMA_HOST',
] as const;

const PATRONES_PROHIBIDOS: readonly RegExp[] = [
  /_API_KEY$/i,
  /_TOKEN$/i,
  /_SECRET$/i,
  /_PASSWORD$/i,
];

/** Devuelve `true` si la clave no debe persistirse en course.config.yml. */
export function esClaveProhibida(clave: string): boolean {
  if ((CLAVES_PROHIBIDAS_EN_CONFIG as readonly string[]).includes(clave)) return true;
  return PATRONES_PROHIBIDOS.some((re) => re.test(clave));
}

/**
 * Esquema mínimo de course.config.yml. Estricto: rechaza claves
 * desconocidas. El refinement bloquea cualquier *_API_KEY / *_TOKEN /
 * *_SECRET / *_PASSWORD que se cuele.
 */
export const ConfigSchema = z
  .object({
    schemaVersion: z.literal('1'),
    asignatura: z.object({
      id: z
        .string()
        .min(1)
        .max(64)
        .regex(/^[a-zA-Z0-9_-]+$/),
      nombre: z.string().min(1).max(256),
    }),
    presentacion: z
      .object({
        institucion: z.string().max(256).optional(),
        docente: z.string().max(256).optional(),
        materia: z.string().max(256).optional(),
      })
      .strict()
      .optional(),
    idioma: z.enum(['es-ES']).default('es-ES'),
    idiomaSalida: z
      .preprocess((valor) => normalizarIdiomaSalida(valor) ?? valor, z.enum(['es', 'en']))
      .default('es'),
    perfil: z.enum(['frontier', 'nan', 'ollama', 'hybrid']),
    /**
     * Evaluación de calidad por rúbrica al generar materiales.
     * Lo escribe `teacher onboard` por defecto; debe permanecer en el
     * esquema estricto o `teacher config` rechaza cualquier curso recién
     * creado.
     */
    calidad: z
      .object({
        evaluar: z.boolean(),
      })
      .strict()
      .optional(),
    limites: z
      .object({
        presupuesto_usd_max: z.number().nonnegative().max(10000).optional(),
      })
      .strict()
      .optional(),
    embeddings: z
      .object({
        backend: z
          .enum(['voyage', 'snowflake-ollama', 'bge-m3-ollama', 'transformers-local'])
          .optional(),
      })
      .strict()
      .optional(),
    pdfs: z
      .object({
        path: z.string().min(1).max(4096),
      })
      .strict()
      .optional(),
  })
  .strict()
  .superRefine((obj, ctx) => {
    for (const clave of Object.keys(obj)) {
      if (esClaveProhibida(clave)) {
        ctx.addIssue({
          code: 'custom',
          path: [clave],
          message: 'Las claves de API no se guardan en course.config.yml.',
        });
      }
    }
  });

export type ConfigCurso = z.infer<typeof ConfigSchema>;

/** Lee y valida `course.config.yml`. */
export function leerConfig(ruta: string): ConfigCurso {
  if (!existsSync(ruta)) {
    throw new ErrorTipado({
      codigo: 'CFG_INVALID',
      mensaje: 'No se ha encontrado course.config.yml en la ruta indicada.',
      metadatos: { ruta },
    });
  }
  let contenido: string;
  try {
    contenido = readFileSync(ruta, 'utf-8');
  } catch (causa) {
    throw new ErrorTipado({
      codigo: 'CFG_INVALID',
      mensaje: 'No se ha podido leer course.config.yml.',
      causa,
    });
  }
  if (contenido.length > 1024 * 1024) {
    throw new ErrorTipado({
      codigo: 'CONFIG_TOO_LARGE',
      mensaje: 'course.config.yml supera 1 MiB.',
    });
  }
  let datos: unknown;
  try {
    datos = YAML.parse(contenido);
  } catch (causa) {
    throw new ErrorTipado({
      codigo: 'CFG_INVALID',
      mensaje: 'course.config.yml no es YAML válido.',
      causa,
    });
  }
  const parsed = ConfigSchema.safeParse(datos);
  if (!parsed.success) {
    const detalle = parsed.error.issues
      .slice(0, 5)
      .map((issue) => {
        const ruta = issue.path.length > 0 ? issue.path.map(String).join('.') : '(raíz)';
        return `${ruta}: ${issue.message}`;
      })
      .join('; ');
    throw new ErrorTipado({
      codigo: 'CFG_INVALID',
      mensaje: `course.config.yml no supera la validación de esquema: ${detalle}`,
      metadatos: { issues: parsed.error.issues },
    });
  }
  return parsed.data;
}

export interface ResultadoEscritura {
  readonly backupCreado: boolean;
  readonly rutaBackup?: string;
}

function timestampParaBackup(): string {
  const ahora = new Date();
  return ahora.toISOString().replace(/[:.]/g, '-');
}

/**
 * Escribe atómicamente `contenido` en `ruta`. Si `ruta` ya existe,
 * crea antes una copia de seguridad en `ruta.bak.<timestamp>`.
 *
 * Implementación:
 *  - Adquiere lock con `openSync(.lock, 'wx')` (O_CREAT | O_EXCL).
 *  - Copia la versión actual a `<ruta>.bak.<timestamp>`.
 *  - Escribe el nuevo contenido en `<ruta>.tmp-<pid>`, fsync.
 *  - Renombra atómicamente `<ruta>.tmp-<pid>` -> `<ruta>`.
 *  - Libera el lock en finally.
 */
export function escribirConfigConBackup(ruta: string, contenido: string): ResultadoEscritura {
  const rutaLock = `${ruta}.lock`;
  let fdLock: number | null = null;
  try {
    fdLock = openSync(rutaLock, 'wx');
  } catch (causa) {
    throw new ErrorTipado({
      codigo: 'SLASH_CONFIG_BLOQUEADO',
      mensaje: 'Otro proceso está editando course.config.yml.',
      causa,
      metadatos: { ruta },
    });
  }

  let backupCreado = false;
  let rutaBackup: string | undefined;
  const rutaTmp = `${ruta}.tmp-${String(process.pid)}-${String(Date.now())}`;
  try {
    if (existsSync(ruta)) {
      rutaBackup = `${ruta}.bak.${timestampParaBackup()}`;
      copyFileSync(ruta, rutaBackup);
      backupCreado = true;
    } else {
      // Garantizar que el directorio padre existe.
      const padre = dirname(ruta);
      if (!existsSync(padre)) {
        throw new ErrorTipado({
          codigo: 'CFG_INVALID',
          mensaje: 'El directorio destino no existe.',
          metadatos: { ruta },
        });
      }
    }

    const fdTmp = openSync(rutaTmp, 'w', 0o600);
    try {
      writeFileSync(fdTmp, contenido, { encoding: 'utf-8' });
      fsyncSync(fdTmp);
    } finally {
      closeSync(fdTmp);
    }
    renameSync(rutaTmp, ruta);
    if (backupCreado && rutaBackup !== undefined) {
      return { backupCreado: true, rutaBackup };
    }
    return { backupCreado: false };
  } finally {
    if (fdLock !== null) closeSync(fdLock);
    try {
      rmSync(rutaLock, { force: true });
    } catch {
      // best-effort: si no se puede borrar, otro proceso lo gestionará.
    }
    if (existsSync(rutaTmp)) {
      try {
        rmSync(rutaTmp, { force: true });
      } catch {
        // ignorar
      }
    }
  }
}
