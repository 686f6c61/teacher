/**
 * Tests del parser/emisor iCal (HU-41.b, HU-41.d).
 *
 * Cubre criterios PRD § 5.2/§ 5.4 y mitigaciones TM2.1-01..05.
 */

import { CODIGOS_ERROR, ErrorTipado, TAMANO_MAXIMO_CONFIG_BYTES } from '@uni-686f6c61/core';
import { describe, expect, it } from 'vitest';
import { exportarIcal, importarIcal, inferirKindDesdeSummary } from './ical.js';

function ics(...vevents: ReadonlyArray<string>): Buffer {
  const cuerpo = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//test//ES',
    ...vevents,
    'END:VCALENDAR',
  ].join('\r\n');
  return Buffer.from(cuerpo, 'utf8');
}

function vevent(opts: {
  uid?: string;
  summary?: string;
  description?: string;
  dtstart?: string;
  dtend?: string;
  rrule?: string;
  extras?: ReadonlyArray<string>;
}) {
  const lines = ['BEGIN:VEVENT'];
  lines.push(`UID:${opts.uid ?? 'uid-test@example'}`);
  lines.push('DTSTAMP:20260901T120000Z');
  if (opts.dtstart !== undefined) lines.push(`DTSTART:${opts.dtstart}`);
  if (opts.dtend !== undefined) lines.push(`DTEND:${opts.dtend}`);
  if (opts.summary !== undefined) lines.push(`SUMMARY:${opts.summary}`);
  if (opts.description !== undefined)
    lines.push(`DESCRIPTION:${opts.description.replace(/\n/g, '\\n')}`);
  if (opts.rrule !== undefined) lines.push(`RRULE:${opts.rrule}`);
  for (const e of opts.extras ?? []) lines.push(e);
  lines.push('END:VEVENT');
  return lines.join('\r\n');
}

describe('inferirKindDesdeSummary', () => {
  it('detecta laboratorio en "Laboratorio 3"', () => {
    expect(inferirKindDesdeSummary('Laboratorio 3')).toBe('laboratorio');
  });
  it('detecta laboratorio en "Prácticas con Python"', () => {
    expect(inferirKindDesdeSummary('Prácticas con Python')).toBe('laboratorio');
  });
  it('detecta examen en "Examen parcial"', () => {
    expect(inferirKindDesdeSummary('Examen parcial')).toBe('examen');
  });
  it('"Práctica de examen" → examen (prioridad)', () => {
    expect(inferirKindDesdeSummary('Práctica de examen')).toBe('examen');
  });
  it('detecta tutoria en "Tutoría grupo A"', () => {
    expect(inferirKindDesdeSummary('Tutoría grupo A')).toBe('tutoria');
  });
  it('defecto teoria si nada coincide', () => {
    expect(inferirKindDesdeSummary('Sesión de repaso')).toBe('teoria');
  });
});

describe('importarIcal — válido', () => {
  it('parsea un VEVENT con SUMMARY="Laboratorio 3" y tema_ids en DESCRIPTION', () => {
    const buf = ics(
      vevent({
        uid: 'sess-1@google',
        dtstart: '20260915T080000Z',
        summary: 'Laboratorio 3',
        description: 'tema_ids: [tema-05]',
      }),
    );
    const sesiones = importarIcal(buf);
    expect(sesiones).toHaveLength(1);
    expect(sesiones[0]?.kind).toBe('laboratorio');
    expect(sesiones[0]?.tema_ids).toEqual(['tema-05']);
    expect(sesiones[0]?.metadata.source_uid).toBe('sess-1@google');
  });

  it('extrae tema_ids con tokens "#tema-XX"', () => {
    const buf = ics(
      vevent({
        dtstart: '20260915T080000Z',
        summary: 'Clase 5',
        description: 'Hoy toca lo del #tema-03 y también #tema-07',
      }),
    );
    const sesiones = importarIcal(buf);
    expect(sesiones[0]?.tema_ids).toEqual(['tema-03', 'tema-07']);
  });

  it('marca source_format=ical', () => {
    const buf = ics(vevent({ dtstart: '20260915T080000Z', summary: 'Clase 1' }));
    const sesiones = importarIcal(buf);
    expect(sesiones[0]?.metadata.source_format).toBe('ical');
  });

  it('calcula duracion_min desde DTSTART/DTEND', () => {
    const buf = ics(
      vevent({
        dtstart: '20260915T080000Z',
        dtend: '20260915T093000Z',
        summary: 'Clase',
      }),
    );
    const sesiones = importarIcal(buf);
    expect(sesiones[0]?.duracion_min).toBe(90);
  });
});

describe('importarIcal — rechazos (TM2.1-02)', () => {
  it('rechaza fichero > 1 MiB con KB_CALENDAR_DEMASIADO_GRANDE', () => {
    const buf = Buffer.alloc(TAMANO_MAXIMO_CONFIG_BYTES + 1, 0x20);
    expect(() => importarIcal(buf)).toThrow(ErrorTipado);
    try {
      importarIcal(buf);
    } catch (e) {
      expect((e as ErrorTipado).codigo).toBe(CODIGOS_ERROR.KB_CALENDAR_DEMASIADO_GRANDE);
    }
  });

  it('rechaza .ics sin BEGIN:VCALENDAR', () => {
    const buf = Buffer.from('definitivamente no es ics', 'utf8');
    expect(() => importarIcal(buf)).toThrow(ErrorTipado);
    try {
      importarIcal(buf);
    } catch (e) {
      expect((e as ErrorTipado).codigo).toBe(CODIGOS_ERROR.KB_CALENDAR_ICAL_INVALIDO);
    }
  });

  it('rechaza RRULE con FREQ=SECONDLY', () => {
    const buf = ics(
      vevent({
        dtstart: '20260915T080000Z',
        summary: 'Hostil',
        rrule: 'FREQ=SECONDLY;COUNT=1000',
      }),
    );
    expect(() => importarIcal(buf)).toThrow(ErrorTipado);
  });

  it('rechaza RRULE con FREQ=MINUTELY', () => {
    const buf = ics(
      vevent({
        dtstart: '20260915T080000Z',
        summary: 'Hostil',
        rrule: 'FREQ=MINUTELY;COUNT=1000',
      }),
    );
    expect(() => importarIcal(buf)).toThrow(ErrorTipado);
  });

  it('rechaza tema_ids con caracteres prohibidos', () => {
    const buf = ics(
      vevent({
        dtstart: '20260915T080000Z',
        summary: 'X',
        description: 'tema_ids: ["../etc/passwd"]',
      }),
    );
    expect(() => importarIcal(buf)).toThrow(ErrorTipado);
  });
});

describe('importarIcal — privacidad RGPD (TM2.1-05)', () => {
  it('filtra ATTENDEE y ORGANIZER del modelo persistido', () => {
    const buf = ics(
      vevent({
        dtstart: '20260915T080000Z',
        summary: 'Clase',
        extras: [
          'ATTENDEE:mailto:alumno@uni.es',
          'ORGANIZER:mailto:profe@uni.es',
          'URL:https://example.com/p',
        ],
      }),
    );
    const sesiones = importarIcal(buf);
    const serializado = JSON.stringify(sesiones);
    expect(serializado).not.toContain('alumno@uni.es');
    expect(serializado).not.toContain('profe@uni.es');
    expect(serializado).not.toContain('example.com');
  });
});

describe('importarIcal — sanitización (TM2.1-01)', () => {
  it('saneamiento de SUMMARY con HTML', () => {
    const buf = ics(
      vevent({
        dtstart: '20260915T080000Z',
        summary: 'Clase 1 <script>alert(1)</script>',
      }),
    );
    const sesiones = importarIcal(buf);
    expect(sesiones[0]?.summary).not.toContain('<');
    expect(sesiones[0]?.summary).not.toContain('>');
  });
});

describe('exportarIcal', () => {
  it('emite un .ics parseable que vuelve a importar con mismos campos', () => {
    const buf = ics(
      vevent({
        uid: 'sess-roundtrip@local',
        dtstart: '20260915T080000Z',
        summary: 'Clase 1',
        description: 'tema_ids: [tema-01, tema-02]',
      }),
    );
    const original = importarIcal(buf);
    const exportado = exportarIcal(original);
    expect(exportado).toContain('BEGIN:VCALENDAR');
    expect(exportado).toContain('END:VCALENDAR');
    const reparseado = importarIcal(Buffer.from(exportado, 'utf8'));
    expect(reparseado[0]?.fecha).toBe(original[0]?.fecha);
    expect(reparseado[0]?.kind).toBe(original[0]?.kind);
    expect(reparseado[0]?.tema_ids).toEqual(original[0]?.tema_ids);
  });
});
