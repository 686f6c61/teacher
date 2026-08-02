/**
 * @module @uni-686f6c61/teacher-kb/calendar/ical
 *
 * Parser (lectura) y emisor (escritura) de iCalendar `.ics` para
 * HU-41.b y HU-41.d.
 *
 * Diseño:
 *   - Lectura con `node-ical@0.26.1` (`parseICS` síncrono).
 *   - Escritura con `ical-generator@10.2.0`.
 *   - Tamaño máximo del fichero acotado a 1 MiB (TM2.1-02), reutilizando
 *     la constante `TAMANO_MAXIMO_CONFIG_BYTES` del core.
 *   - Tope adicional de 10 000 VEVENT procesados (TM2.1-02 defensa en
 *     profundidad ante RRULE expandido).
 *   - Rechazo explícito de `RRULE FREQ=SECONDLY|MINUTELY` (TM2.1-02).
 *   - Sanitización de SUMMARY y DESCRIPTION con `sanearTextoLibre`
 *     (TM2.1-01).
 *   - Filtrado de `ATTENDEE`, `ORGANIZER`, `URL`, `LOCATION` (RGPD,
 *     TM2.1-05).
 *   - Inferencia de `kind` desde SUMMARY; override por etiqueta
 *     `kind:` en DESCRIPTION.
 *   - Extracción de `tema_ids` con dos sintaxis: `tema_ids: [a, b]`
 *     o tokens `#tema-XX`.
 *
 * Sin red. node-ical también soporta `fromURL`, pero NO se invoca:
 * la entrada llega siempre como buffer ya cargado por el caller
 * (política HTTP ADR-013: cero red en parsers).
 *
 */

import { createHash } from 'node:crypto';
import { CODIGOS_ERROR, ErrorTipado, TAMANO_MAXIMO_CONFIG_BYTES } from '@uni-686f6c61/core';
import icalGenerator from 'ical-generator';
// Patrón CJS-interop estable (originalmente TD-NODE-ICAL-INTEROP-01,
// reclasificado en fase 10 B5 como NOTA TÉCNICA, no deuda).
//
// `node-ical@0.26.1` (versión más reciente en npm a fecha de v0.16.0)
// publica como CJS puro: el `package.json` upstream NO declara
// `"type": "module"` ni `"exports"`. El detector estático de named
// exports del runtime Node + tsx 4.21.0 no cosecha `sync` desde
// `module.exports.sync = ...` shorthand. La solución: `default` import
// y acceso por propiedad. Los `type` imports son seguros (no afectan
// al runtime).
//
// Revisar SI Y SOLO SI node-ical publica una versión >=0.27 con ESM
// nativo (`"type": "module"` en package.json). Verificado el
// 2026-05-13: latest = 0.26.1, sigue CJS puro. Sin acción pendiente.
import type { CalendarComponent, VEvent } from 'node-ical';
import nodeIcal from 'node-ical';

const nodeIcalSync = nodeIcal.sync;

import { sanearTextoLibre } from '../util/saneamiento.js';
import { KIND_SESION_VALIDOS, type KindSesion, type SesionCalendario } from './tipos.js';

/** Máximo de VEVENT procesados. Defensa frente a RRULE expandido. */
export const MAX_VEVENT_PROCESADOS = 10000;

/** Zona horaria por defecto cuando el `.ics` no la declara (Andorra). */
export const TZID_DEFECTO = 'Europe/Andorra';

/** Regex de validación de `tema_id`. */
const REGEX_TEMA_ID = /^[a-z0-9][a-z0-9-]{0,63}$/;

/** Patrones de inferencia de `kind` desde SUMMARY (orden importa). */
const PATRONES_KIND: ReadonlyArray<readonly [RegExp, KindSesion]> = [
  [/\b(examen|test|prueba)\b/iu, 'examen'],
  [/\b(lab(?:oratorio)?|pr[áa]ctica)/iu, 'laboratorio'],
  [/\b(tutor[íi]a|tutor)\b/iu, 'tutoria'],
  [/\b(teor[íi]a|clase|lecci[óo]n)\b/iu, 'teoria'],
];

/**
 * Infiere el `kind` de la sesión a partir del SUMMARY del VEVENT.
 * Orden de prioridad: examen > laboratorio > tutoria > teoria.
 * Si ningún patrón coincide, devuelve `teoria` por defecto.
 */
export function inferirKindDesdeSummary(summary: string): KindSesion {
  for (const [regex, kind] of PATRONES_KIND) {
    if (regex.test(summary)) return kind;
  }
  return 'teoria';
}

/**
 * Extrae `tema_ids` desde una DESCRIPTION. Dos sintaxis aceptadas:
 *   1. yaml-like: `tema_ids: [a, b]` (preferida).
 *   2. tokens: `#tema-XX` (fallback). Solo si la primera no encontró nada.
 *
 * Devuelve los `tema_ids` validados contra `REGEX_TEMA_ID`. Si alguno
 * no pasa la regex, lanza `KB_CALENDAR_ICAL_INVALIDO`.
 */
function extraerTemaIdsDeDescripcion(descripcion: string): ReadonlyArray<string> {
  const matchLista = /tema_ids\s*:\s*\[([^\]]*)\]/i.exec(descripcion);
  let candidatos: ReadonlyArray<string>;
  if (matchLista !== null) {
    const lista = (matchLista[1] ?? '')
      .split(',')
      .map((s) => s.trim().replace(/^["']|["']$/g, ''))
      .filter((s) => s.length > 0);
    candidatos = lista;
  } else {
    const tokens: string[] = [];
    const re = /#(tema-[a-z0-9-]+)/g;
    let m: RegExpExecArray | null = re.exec(descripcion);
    while (m !== null) {
      tokens.push(m[1] ?? '');
      m = re.exec(descripcion);
    }
    candidatos = tokens;
  }
  for (const t of candidatos) {
    if (!REGEX_TEMA_ID.test(t)) {
      throw new ErrorTipado({
        codigo: CODIGOS_ERROR.KB_CALENDAR_ICAL_INVALIDO,
        mensaje: 'tema_id inválido extraído de DESCRIPTION.',
        metadatos: { razon: 'tema_id-regex' },
      });
    }
  }
  return candidatos;
}

/**
 * Extrae un override de `kind` si la DESCRIPTION contiene una línea
 * `kind: <valor>` con un valor del enum.
 */
function extraerKindOverride(descripcion: string): KindSesion | undefined {
  const m = /^\s*kind\s*:\s*([a-z]+)\s*$/im.exec(descripcion);
  if (m === null) return undefined;
  const valor = (m[1] ?? '').toLowerCase();
  if ((KIND_SESION_VALIDOS as ReadonlyArray<string>).includes(valor)) {
    return valor as KindSesion;
  }
  return undefined;
}

/** SHA-256 truncado a 16 hex chars sobre la tupla canónica. */
function calcularIdSesion(args: {
  fecha: string;
  kind: KindSesion;
  tema_ids: ReadonlyArray<string>;
}): string {
  const temas = [...args.tema_ids].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)).join(',');
  return createHash('sha256')
    .update(`${args.fecha}\x1f${args.kind}\x1f${temas}`)
    .digest('hex')
    .slice(0, 16);
}

/** True si una DateWithTimeZone de node-ical es "date-only" (full-day). */
function esFullDay(d: Date & { dateOnly?: true }): boolean {
  return d.dateOnly === true;
}

/** Formatea una fecha date-only como `yyyy-mm-dd` en UTC. */
function fechaFullDayIso(d: Date): string {
  const yyyy = d.getUTCFullYear().toString().padStart(4, '0');
  const mm = (d.getUTCMonth() + 1).toString().padStart(2, '0');
  const dd = d.getUTCDate().toString().padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

function obtenerCadena(valor: unknown): string {
  if (typeof valor === 'string') return valor;
  if (valor !== null && typeof valor === 'object' && 'val' in (valor as object)) {
    const v = (valor as { val: unknown }).val;
    if (typeof v === 'string') return v;
  }
  return '';
}

function obtenerFreqRrule(evento: VEvent): string | undefined {
  if (evento.rrule === undefined) return undefined;
  const opts = (evento.rrule as { options?: { freq?: unknown } }).options;
  if (opts !== undefined && typeof opts.freq === 'string') {
    return opts.freq.toUpperCase();
  }
  // node-ical entrega freq como número en algunas versiones; usamos el
  // string original del RRULE como fallback.
  const str = (evento.rrule as { toString?: () => string }).toString?.() ?? '';
  const m = /FREQ=([A-Z]+)/i.exec(str);
  return m === null ? undefined : (m[1] ?? '').toUpperCase();
}

/**
 * Importa un buffer `.ics` y devuelve las sesiones canónicas.
 *
 * @throws ErrorTipado(KB_CALENDAR_DEMASIADO_GRANDE) si tamaño > 1 MiB.
 * @throws ErrorTipado(KB_CALENDAR_ICAL_INVALIDO) si node-ical falla o
 *   un VEVENT tiene RRULE patológico, tema_id inválido o estructura
 *   inesperada.
 */
export function importarIcal(buffer: Buffer): ReadonlyArray<SesionCalendario> {
  if (buffer.length > TAMANO_MAXIMO_CONFIG_BYTES) {
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.KB_CALENDAR_DEMASIADO_GRANDE,
      mensaje: `.ics excede tamaño máximo (${buffer.length} > ${TAMANO_MAXIMO_CONFIG_BYTES} bytes).`,
      metadatos: { tamanoBytes: buffer.length, limiteBytes: TAMANO_MAXIMO_CONFIG_BYTES },
    });
  }

  const texto = buffer.toString('utf8');
  if (!texto.includes('BEGIN:VCALENDAR')) {
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.KB_CALENDAR_ICAL_INVALIDO,
      mensaje: 'Cabecera BEGIN:VCALENDAR ausente.',
      metadatos: { razon: 'sin-cabecera' },
    });
  }

  let respuesta: Record<string, CalendarComponent | undefined>;
  try {
    respuesta = nodeIcalSync.parseICS(texto) as Record<string, CalendarComponent | undefined>;
  } catch (causa) {
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.KB_CALENDAR_ICAL_INVALIDO,
      mensaje: 'node-ical no pudo parsear el .ics.',
      metadatos: { razon: 'parse-ical' },
      causa,
    });
  }

  const vevents: VEvent[] = [];
  for (const componente of Object.values(respuesta)) {
    if (componente !== undefined && componente.type === 'VEVENT') {
      vevents.push(componente);
    }
  }

  if (vevents.length > MAX_VEVENT_PROCESADOS) {
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.KB_CALENDAR_DEMASIADO_GRANDE,
      mensaje: `.ics contiene demasiados VEVENT (${vevents.length} > ${MAX_VEVENT_PROCESADOS}).`,
      metadatos: { numEventos: vevents.length, limite: MAX_VEVENT_PROCESADOS },
    });
  }

  const sesiones: SesionCalendario[] = [];
  for (const evt of vevents) {
    const freq = obtenerFreqRrule(evt);
    if (freq === 'SECONDLY' || freq === 'MINUTELY') {
      throw new ErrorTipado({
        codigo: CODIGOS_ERROR.KB_CALENDAR_ICAL_INVALIDO,
        mensaje: `RRULE FREQ=${freq} prohibido por defensa DoS.`,
        metadatos: { razon: 'rrule-prohibido', freq },
      });
    }

    const dtstart = evt.start;
    if (dtstart === undefined) {
      throw new ErrorTipado({
        codigo: CODIGOS_ERROR.KB_CALENDAR_ICAL_INVALIDO,
        mensaje: 'VEVENT sin DTSTART.',
        metadatos: { razon: 'sin-dtstart' },
      });
    }

    const fecha = esFullDay(dtstart) ? fechaFullDayIso(dtstart) : dtstart.toISOString();
    const tzid = dtstart.tz ?? TZID_DEFECTO;

    const summaryBruto = obtenerCadena(evt.summary);
    const descripcionBruta = obtenerCadena(evt.description);

    const tema_ids = extraerTemaIdsDeDescripcion(descripcionBruta);
    const kindOverride = extraerKindOverride(descripcionBruta);
    const kind: KindSesion = kindOverride ?? inferirKindDesdeSummary(summaryBruto);

    const summary = summaryBruto.length > 0 ? sanearTextoLibre(summaryBruto, 200) : undefined;

    let duracion_min: number | undefined;
    if (evt.end !== undefined) {
      const diff = evt.end.getTime() - dtstart.getTime();
      if (Number.isFinite(diff) && diff > 0) {
        duracion_min = Math.min(8 * 60, Math.ceil(diff / 60000));
      }
    }

    const sourceUid = typeof evt.uid === 'string' && evt.uid.length > 0 ? evt.uid : undefined;
    const idCalculado = calcularIdSesion({ fecha, kind, tema_ids });
    const id =
      sourceUid !== undefined && /^[\w.@:-]{1,128}$/.test(sourceUid) ? sourceUid : idCalculado;

    sesiones.push({
      id,
      fecha,
      kind,
      tema_ids,
      ...(summary !== undefined ? { summary } : {}),
      ...(duracion_min !== undefined ? { duracion_min } : {}),
      metadata: {
        source_format: 'ical' as const,
        tzid,
        ...(sourceUid !== undefined ? { source_uid: sourceUid } : {}),
      },
    });
  }

  return sesiones;
}

/**
 * Emite un `.ics` desde sesiones canónicas. La `DESCRIPTION` incluye
 * `kind: <kind>` explícito y `tema_ids: [...]` para que el ida-y-vuelta
 * preserve ambos campos sin depender de heurísticas.
 *
 * El `tzid` de cada sesión se respeta si está presente; en su ausencia
 * se usa `Europe/Andorra`.
 */
export function exportarIcal(sesiones: ReadonlyArray<SesionCalendario>): string {
  const cal = icalGenerator({ name: 'teacher-kb', prodId: '//teacher-cli//teacher-kb//ES' });
  for (const s of sesiones) {
    const description = [`kind: ${s.kind}`, `tema_ids: [${s.tema_ids.join(', ')}]`].join('\n');
    const inicio = new Date(s.fecha);
    const finPorDuracion =
      s.duracion_min !== undefined
        ? new Date(inicio.getTime() + s.duracion_min * 60000)
        : new Date(inicio.getTime() + 60 * 60000);
    // Emisión en UTC: el modelo canónico ya persiste fechas en UTC ISO 8601
    // (terminadas en `Z`). Conservamos `tzid` original solo en metadata
    // para auditoría; el DTSTART del .ics emitido va siempre en UTC para
    // garantizar el ida-y-vuelta sin sorpresas con DST.
    cal.createEvent({
      id: s.id,
      start: inicio,
      end: finPorDuracion,
      summary: s.summary ?? `Sesión ${s.kind}`,
      description,
    });
  }
  return cal.toString();
}
