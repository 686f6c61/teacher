/**
 * @module @uni-686f6c61/teacher-kb/calendar/yaml
 *
 * Parser y emisor del formato nativo `calendar.yml` (HU-41.a, HU-41.e).
 *
 * Diseño:
 *   - Schema Zod cerrado con `.strict()` (TM2.1-01) rechaza claves
 *     desconocidas.
 *   - `tema_ids` validados con regex `^[a-z0-9][a-z0-9-]{0,127}$`
 *     (TM2.1-03) y máximo 128 bytes.
 *   - Tamaño máximo del fichero acotado a 1 MiB con la misma
 *     constante `TAMANO_MAXIMO_CONFIG_BYTES` del core (TM2.1-02).
 *   - `summary` saneado con `sanearTextoLibre` (TM2.1-01).
 *   - `id` derivado determinísticamente con SHA-256 sobre
 *     `fecha + '\x1f' + kind + '\x1f' + tema_ids ordenados`.
 *
 * No invoca red ni filesystem; el caller decide cómo cargar el buffer
 * (ADR-013).
 *
 */

import { createHash } from 'node:crypto';
import { CODIGOS_ERROR, ErrorTipado, TAMANO_MAXIMO_CONFIG_BYTES } from '@uni-686f6c61/core';
import { parse as parseYaml, stringify as stringifyYaml } from 'yaml';
import { z } from 'zod';
import { sanearTextoLibre } from '../util/saneamiento.js';
import { KIND_SESION_VALIDOS, type SesionCalendario } from './tipos.js';

/** Regex de validación de `tema_id` (TM2.1-03). */
const REGEX_TEMA_ID = /^[a-z0-9][a-z0-9-]{0,127}$/;

const REGEX_FECHA_DATE = /^\d{4}-\d{2}-\d{2}$/;
const REGEX_FECHA_DATETIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?(Z|[+-]\d{2}:?\d{2})?$/;

/**
 * Valida que la cadena ISO 8601 representa una fecha real (no
 * `2026-13-40`). Combina regex de forma con `Date.parse`.
 */
function esFechaIsoValida(s: string): boolean {
  if (!REGEX_FECHA_DATE.test(s) && !REGEX_FECHA_DATETIME.test(s)) return false;
  // Para full-day, anclar al mediodía UTC evita off-by-one de zonas.
  const intento = REGEX_FECHA_DATE.test(s) ? `${s}T12:00:00Z` : s;
  const t = Date.parse(intento);
  return Number.isFinite(t);
}

const SchemaTemaId = z
  .string()
  .min(1)
  .max(128)
  .regex(REGEX_TEMA_ID, { message: 'tema_id debe coincidir con ^[a-z0-9][a-z0-9-]{0,127}$' });

const SchemaFecha = z.string().refine(esFechaIsoValida, {
  message:
    'fecha debe ser ISO 8601 yyyy-mm-dd o yyyy-mm-ddThh:mm[:ss][Z|±hh:mm] y representar una fecha real',
});

const SchemaSesionYaml = z
  .object({
    fecha: SchemaFecha,
    kind: z.enum(KIND_SESION_VALIDOS as ReadonlyArray<string> as [string, ...string[]]),
    tema_ids: z.array(SchemaTemaId).max(32).default([]),
    duracion_min: z
      .number()
      .int()
      .positive()
      .max(8 * 60)
      .optional(),
    summary: z.string().max(512).optional(),
  })
  .strict();

const SchemaCalendarioYaml = z
  .object({
    sesiones: z.array(SchemaSesionYaml).min(0).max(2000),
  })
  .strict();

export type CalendarYaml = z.infer<typeof SchemaCalendarioYaml>;

/**
 * Calcula el id determinista de una sesión.
 * Separador `\x1f` (Unit Separator ASCII 31) evita colisiones por
 * concatenación ambigua.
 */
function calcularIdSesion(args: {
  fecha: string;
  kind: SesionCalendario['kind'];
  tema_ids: ReadonlyArray<string>;
}): string {
  const temas = [...args.tema_ids].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)).join(',');
  const material = `${args.fecha}\x1f${args.kind}\x1f${temas}`;
  return createHash('sha256').update(material).digest('hex').slice(0, 16);
}

/**
 * Parsea un buffer `calendar.yml` y devuelve las sesiones canónicas.
 *
 * Pasos:
 *   1. Comprueba tamaño ≤ 1 MiB → KB_CALENDAR_DEMASIADO_GRANDE.
 *   2. Decodifica UTF-8 → parsea YAML → KB_CALENDAR_YAML_INVALIDO en fallo.
 *   3. Valida con Zod strict.
 *   4. Sanea `summary`, calcula `id`, asigna `source_format='yaml'`.
 *
 * @throws ErrorTipado con códigos KB_CALENDAR_DEMASIADO_GRANDE o
 *   KB_CALENDAR_YAML_INVALIDO.
 */
export function parsearCalendarioYaml(buffer: Buffer): ReadonlyArray<SesionCalendario> {
  if (buffer.length > TAMANO_MAXIMO_CONFIG_BYTES) {
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.KB_CALENDAR_DEMASIADO_GRANDE,
      mensaje: `calendar.yml excede tamaño máximo (${buffer.length} > ${TAMANO_MAXIMO_CONFIG_BYTES} bytes).`,
      metadatos: { tamanoBytes: buffer.length, limiteBytes: TAMANO_MAXIMO_CONFIG_BYTES },
    });
  }

  let crudo: unknown;
  try {
    crudo = parseYaml(buffer.toString('utf8'));
  } catch (causa) {
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.KB_CALENDAR_YAML_INVALIDO,
      mensaje: 'calendar.yml no es YAML válido.',
      metadatos: { razon: 'parse-yaml' },
      causa,
    });
  }

  const safe = SchemaCalendarioYaml.safeParse(crudo);
  if (!safe.success) {
    // Solo exponemos `path` y `code` de Zod; nunca el valor bruto
    // (TM2.1-05: minimización de datos en logs).
    const issues = safe.error.issues.map((i) => ({
      path: i.path.join('.'),
      code: i.code,
      message: i.message,
    }));
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.KB_CALENDAR_YAML_INVALIDO,
      mensaje: 'calendar.yml falla validación de schema.',
      metadatos: { issues },
    });
  }

  return safe.data.sesiones.map((s) => {
    const summary = s.summary !== undefined ? sanearTextoLibre(s.summary, 200) : undefined;
    const id = calcularIdSesion({
      fecha: s.fecha,
      kind: s.kind as SesionCalendario['kind'],
      tema_ids: s.tema_ids,
    });
    return {
      id,
      fecha: s.fecha,
      kind: s.kind as SesionCalendario['kind'],
      tema_ids: s.tema_ids,
      ...(summary !== undefined ? { summary } : {}),
      ...(s.duracion_min !== undefined ? { duracion_min: s.duracion_min } : {}),
      metadata: { source_format: 'yaml' as const },
    };
  });
}

/**
 * Emite un `calendar.yml` canónico a partir de una lista de sesiones.
 * No persiste — devuelve la cadena lista para escribir a disco.
 *
 * Pierde campos no incluidos en el formato YAML (e.g. `source_uid` del
 * iCal): el formato YAML es la fuente versionable, lo justo y necesario
 * para que `parsear(emitir(X)) === X` sobre los campos del schema.
 */
export function emitirCalendarioYaml(sesiones: ReadonlyArray<SesionCalendario>): string {
  const lista = sesiones.map((s) => {
    const out: Record<string, unknown> = {
      fecha: s.fecha,
      kind: s.kind,
      tema_ids: [...s.tema_ids],
    };
    if (s.duracion_min !== undefined) out['duracion_min'] = s.duracion_min;
    if (s.summary !== undefined) out['summary'] = s.summary;
    return out;
  });
  return stringifyYaml({ sesiones: lista });
}
