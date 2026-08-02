/**
 * Tests de integración de las fachadas de calendario en `api.ts`:
 *   - importarCalendario (YAML + iCal, validación de ruta).
 *   - exportarCalendario (round-trip).
 *   - aplicarBindingCalendario + detectarHuecosCurso (escenario PRD).
 */

import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CODIGOS_ERROR, ErrorTipado } from '@uni-686f6c61/core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  aplicarBindingCalendario,
  detectarHuecosCurso,
  exportarCalendario,
  importarCalendario,
} from './api.js';
import { abrirStore, type Store } from './store/db.js';
import { insertarTopic } from './store/topics.js';

function crearStore(): Store {
  return abrirStore({ ruta: ':memory:', dimEmbeddings: 4 });
}

function tema(id: string) {
  return {
    id,
    title: id,
    status: 'validated' as const,
    position: 0,
    createdAt: '2026-01-01T00:00:00Z',
    metadata: {},
  };
}

describe('api.importarCalendario (HU-41)', () => {
  let base: string;
  beforeEach(() => {
    base = mkdtempSync(join(tmpdir(), 'api-cal-'));
  });
  afterEach(() => {
    rmSync(base, { recursive: true, force: true });
  });

  it('importa un calendar.yml válido y persiste sesiones', () => {
    const store = crearStore();
    try {
      const ruta = join(base, 'calendar.yml');
      const yaml = [
        'sesiones:',
        '  - fecha: 2026-09-15',
        '    kind: teoria',
        '    tema_ids: [tema-01]',
        '  - fecha: 2026-09-16',
        '    kind: laboratorio',
        '    tema_ids: [tema-02]',
      ].join('\n');
      writeFileSync(ruta, yaml, 'utf8');
      const r = importarCalendario({
        rutaArchivo: ruta,
        asignaturaId: 'asg-1',
        basePermitida: base,
        deps: { store },
      });
      expect(r.total).toBe(2);
      expect(r.nuevas).toBe(2);
      expect(r.actualizadas).toBe(0);
    } finally {
      store.cerrar();
    }
  });

  it('autodetecta formato YAML por extensión .yml', () => {
    const store = crearStore();
    try {
      const ruta = join(base, 'mi-calendar.yml');
      writeFileSync(ruta, 'sesiones: []', 'utf8');
      const r = importarCalendario({
        rutaArchivo: ruta,
        asignaturaId: 'asg-1',
        basePermitida: base,
        deps: { store },
      });
      expect(r.total).toBe(0);
    } finally {
      store.cerrar();
    }
  });

  it('autodetecta formato iCal por extensión .ics', () => {
    const store = crearStore();
    try {
      const ruta = join(base, 'g.ics');
      const ics = [
        'BEGIN:VCALENDAR',
        'VERSION:2.0',
        'PRODID:-//test//ES',
        'BEGIN:VEVENT',
        'UID:test-1',
        'DTSTAMP:20260901T120000Z',
        'DTSTART:20260915T080000Z',
        'SUMMARY:Clase 1',
        'DESCRIPTION:tema_ids: [tema-01]',
        'END:VEVENT',
        'END:VCALENDAR',
      ].join('\r\n');
      writeFileSync(ruta, ics, 'utf8');
      const r = importarCalendario({
        rutaArchivo: ruta,
        asignaturaId: 'asg-1',
        basePermitida: base,
        deps: { store },
      });
      expect(r.total).toBe(1);
      expect(r.sesiones[0]?.metadata.source_format).toBe('ical');
    } finally {
      store.cerrar();
    }
  });

  it('rechaza ruta fuera de basePermitida (TM2.1-03)', () => {
    const store = crearStore();
    try {
      expect(() =>
        importarCalendario({
          rutaArchivo: '/etc/passwd',
          asignaturaId: 'asg-1',
          basePermitida: base,
          deps: { store },
        }),
      ).toThrow(ErrorTipado);
    } finally {
      store.cerrar();
    }
  });

  it('rechaza extensión desconocida con KB_CALENDAR_FORMATO_INVALIDO', () => {
    const store = crearStore();
    try {
      const ruta = join(base, 'extra.txt');
      writeFileSync(ruta, 'no es calendario', 'utf8');
      expect(() =>
        importarCalendario({
          rutaArchivo: ruta,
          asignaturaId: 'asg-1',
          basePermitida: base,
          deps: { store },
        }),
      ).toThrow(ErrorTipado);
      try {
        importarCalendario({
          rutaArchivo: ruta,
          asignaturaId: 'asg-1',
          basePermitida: base,
          deps: { store },
        });
      } catch (e) {
        expect((e as ErrorTipado).codigo).toBe(CODIGOS_ERROR.KB_CALENDAR_FORMATO_INVALIDO);
      }
    } finally {
      store.cerrar();
    }
  });

  it('importar dos veces el mismo .ics es idempotente (upsert)', () => {
    const store = crearStore();
    try {
      const ruta = join(base, 'g.ics');
      const ics = [
        'BEGIN:VCALENDAR',
        'VERSION:2.0',
        'PRODID:-//test//ES',
        'BEGIN:VEVENT',
        'UID:reusable@uid',
        'DTSTAMP:20260901T120000Z',
        'DTSTART:20260915T080000Z',
        'SUMMARY:Clase',
        'END:VEVENT',
        'END:VCALENDAR',
      ].join('\r\n');
      writeFileSync(ruta, ics, 'utf8');
      const r1 = importarCalendario({
        rutaArchivo: ruta,
        asignaturaId: 'asg-1',
        basePermitida: base,
        deps: { store },
      });
      const r2 = importarCalendario({
        rutaArchivo: ruta,
        asignaturaId: 'asg-1',
        basePermitida: base,
        deps: { store },
      });
      expect(r1.nuevas).toBe(1);
      expect(r2.nuevas).toBe(0);
      expect(r2.actualizadas).toBe(1);
    } finally {
      store.cerrar();
    }
  });
});

describe('api.exportarCalendario (HU-41.d/e)', () => {
  it('emite YAML con cabecera "sesiones:" tras importar un .ics', () => {
    const base = mkdtempSync(join(tmpdir(), 'export-cal-'));
    const store = crearStore();
    try {
      const ruta = join(base, 'in.ics');
      const ics = [
        'BEGIN:VCALENDAR',
        'VERSION:2.0',
        'PRODID:-//test//ES',
        'BEGIN:VEVENT',
        'UID:e1',
        'DTSTAMP:20260901T120000Z',
        'DTSTART:20260915T080000Z',
        'SUMMARY:Lab 1',
        'END:VEVENT',
        'END:VCALENDAR',
      ].join('\r\n');
      writeFileSync(ruta, ics, 'utf8');
      importarCalendario({
        rutaArchivo: ruta,
        asignaturaId: 'asg-1',
        basePermitida: base,
        deps: { store },
      });
      const yaml = exportarCalendario({
        asignaturaId: 'asg-1',
        formato: 'yaml',
        deps: { store },
      });
      expect(yaml).toMatch(/^sesiones:/);
      expect(yaml).toContain('laboratorio');
    } finally {
      store.cerrar();
      rmSync(base, { recursive: true, force: true });
    }
  });

  it('emite .ics válido con BEGIN/END VCALENDAR', () => {
    const store = crearStore();
    try {
      const base = mkdtempSync(join(tmpdir(), 'export-ics-'));
      const ruta = join(base, 'in.yml');
      writeFileSync(
        ruta,
        ['sesiones:', '  - fecha: 2026-09-15', '    kind: teoria', '    tema_ids: []'].join('\n'),
        'utf8',
      );
      importarCalendario({
        rutaArchivo: ruta,
        asignaturaId: 'asg-1',
        basePermitida: base,
        deps: { store },
      });
      const ics = exportarCalendario({
        asignaturaId: 'asg-1',
        formato: 'ical',
        deps: { store },
      });
      expect(ics).toContain('BEGIN:VCALENDAR');
      expect(ics).toContain('END:VCALENDAR');
      rmSync(base, { recursive: true, force: true });
    } finally {
      store.cerrar();
    }
  });
});

describe('api.aplicarBindingCalendario + detectarHuecosCurso (HU-41.c + HU-42)', () => {
  it('escenario completo: import + binding + detección de huecos', () => {
    const base = mkdtempSync(join(tmpdir(), 'flow-cal-'));
    const store = crearStore();
    try {
      // Topics base.
      insertarTopic(store, tema('tema-01'));
      insertarTopic(store, tema('tema-02'));
      insertarTopic(store, tema('tema-03'));

      // Importar calendar.yml con 4 sesiones.
      const ruta = join(base, 'plan.yml');
      writeFileSync(
        ruta,
        [
          'sesiones:',
          '  - fecha: 2026-09-15',
          '    kind: teoria',
          '    tema_ids: [tema-01]',
          '  - fecha: 2026-09-16',
          '    kind: teoria',
          '    tema_ids: [tema-01]',
          '  - fecha: 2026-09-17',
          '    kind: laboratorio',
          '    tema_ids: [tema-02]',
          '  - fecha: 2026-09-18',
          '    kind: laboratorio',
          '    tema_ids: []',
        ].join('\n'),
        'utf8',
      );
      const imp = importarCalendario({
        rutaArchivo: ruta,
        asignaturaId: 'asg-1',
        basePermitida: base,
        deps: { store },
      });
      expect(imp.total).toBe(4);

      // Binding.
      const r = aplicarBindingCalendario({
        sesiones: imp.sesiones,
        deps: { store },
      });
      expect(r.bindingsInsertados).toBe(3);
      expect(r.sesionesAfectadas).toBe(4);

      // Detección de huecos.
      const huecos = detectarHuecosCurso({
        asignaturaId: 'asg-1',
        deps: { store },
      });
      expect(huecos.sesionesSinTema).toHaveLength(1); // la del 18 sin tema_ids
      expect(huecos.temasSinSesion).toEqual(['tema-03']);
    } finally {
      store.cerrar();
      rmSync(base, { recursive: true, force: true });
    }
  });
});
