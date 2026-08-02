/**
 * Tests del parser/emisor YAML del calendario (HU-41.a, HU-41.e).
 *
 * Cubre criterios PRD § 5.1 y mitigaciones TM2.1-01, TM2.1-02, TM2.1-03.
 */

import { CODIGOS_ERROR, ErrorTipado, TAMANO_MAXIMO_CONFIG_BYTES } from '@uni-686f6c61/core';
import { describe, expect, it } from 'vitest';
import { emitirCalendarioYaml, parsearCalendarioYaml } from './yaml.js';

describe('parsearCalendarioYaml — válido', () => {
  it('parsea un calendar.yml con tres sesiones bien formadas', () => {
    const contenido = [
      'sesiones:',
      '  - fecha: 2026-09-15',
      '    kind: teoria',
      '    tema_ids: [tema-01, tema-02]',
      '    duracion_min: 90',
      '    summary: Introducción',
      '  - fecha: 2026-09-16',
      '    kind: laboratorio',
      '    tema_ids: [tema-03]',
      '  - fecha: 2026-09-17',
      '    kind: examen',
      '    tema_ids: []',
    ].join('\n');
    const sesiones = parsearCalendarioYaml(Buffer.from(contenido, 'utf8'));
    expect(sesiones).toHaveLength(3);
    expect(sesiones[0]?.fecha).toBe('2026-09-15');
    expect(sesiones[0]?.kind).toBe('teoria');
    expect(sesiones[0]?.tema_ids).toEqual(['tema-01', 'tema-02']);
    // Saneamiento RAE: pasa a minúsculas y normaliza NFC (TM2.1-01).
    expect(sesiones[0]?.summary).toBe('introducción');
    expect(sesiones[0]?.duracion_min).toBe(90);
    expect(sesiones[2]?.tema_ids).toEqual([]);
  });

  it('genera id sha-256 determinista (16 hex chars) por sesión', () => {
    const contenido = 'sesiones:\n  - fecha: 2026-09-15\n    kind: teoria\n    tema_ids: [tema-01]';
    const s1 = parsearCalendarioYaml(Buffer.from(contenido, 'utf8'));
    const s2 = parsearCalendarioYaml(Buffer.from(contenido, 'utf8'));
    expect(s1[0]?.id).toMatch(/^[a-f0-9]{16}$/);
    expect(s1[0]?.id).toBe(s2[0]?.id);
  });

  it('marca source_format=yaml en metadata', () => {
    const contenido = 'sesiones:\n  - fecha: 2026-09-15\n    kind: teoria\n    tema_ids: []';
    const sesiones = parsearCalendarioYaml(Buffer.from(contenido, 'utf8'));
    expect(sesiones[0]?.metadata.source_format).toBe('yaml');
  });
});

describe('parsearCalendarioYaml — rechazos', () => {
  it('rechaza kind fuera del enum con KB_CALENDAR_YAML_INVALIDO', () => {
    const contenido =
      'sesiones:\n  - fecha: 2026-09-15\n    kind: charla-magistral\n    tema_ids: []';
    expect(() => parsearCalendarioYaml(Buffer.from(contenido, 'utf8'))).toThrow(ErrorTipado);
    try {
      parsearCalendarioYaml(Buffer.from(contenido, 'utf8'));
    } catch (e) {
      expect((e as ErrorTipado).codigo).toBe(CODIGOS_ERROR.KB_CALENDAR_YAML_INVALIDO);
    }
  });

  it('rechaza fecha mal formada', () => {
    const contenido = 'sesiones:\n  - fecha: "2026-13-40"\n    kind: teoria\n    tema_ids: []';
    expect(() => parsearCalendarioYaml(Buffer.from(contenido, 'utf8'))).toThrow(ErrorTipado);
  });

  it('rechaza tema_ids con caracteres prohibidos (TM2.1-03)', () => {
    const contenido =
      'sesiones:\n  - fecha: 2026-09-15\n    kind: teoria\n    tema_ids: ["../etc/passwd"]';
    expect(() => parsearCalendarioYaml(Buffer.from(contenido, 'utf8'))).toThrow(ErrorTipado);
  });

  it('rechaza tema_ids en mayúsculas (regex es lowercase)', () => {
    const contenido =
      'sesiones:\n  - fecha: 2026-09-15\n    kind: teoria\n    tema_ids: ["TEMA-01"]';
    expect(() => parsearCalendarioYaml(Buffer.from(contenido, 'utf8'))).toThrow(ErrorTipado);
  });

  it('rechaza tema_ids excesivamente largos (>128 bytes)', () => {
    const muyLargo = 'a'.repeat(129);
    const contenido = `sesiones:\n  - fecha: 2026-09-15\n    kind: teoria\n    tema_ids: ["${muyLargo}"]`;
    expect(() => parsearCalendarioYaml(Buffer.from(contenido, 'utf8'))).toThrow(ErrorTipado);
  });

  it('rechaza un YAML que no parsea (KB_CALENDAR_YAML_INVALIDO)', () => {
    const contenido = 'sesiones: [::: no es YAML válido';
    expect(() => parsearCalendarioYaml(Buffer.from(contenido, 'utf8'))).toThrow(ErrorTipado);
  });

  it('rechaza tamaño > 1 MiB con KB_CALENDAR_DEMASIADO_GRANDE (TM2.1-02)', () => {
    const buffer = Buffer.alloc(TAMANO_MAXIMO_CONFIG_BYTES + 1, 0x20);
    expect(() => parsearCalendarioYaml(buffer)).toThrow(ErrorTipado);
    try {
      parsearCalendarioYaml(buffer);
    } catch (e) {
      expect((e as ErrorTipado).codigo).toBe(CODIGOS_ERROR.KB_CALENDAR_DEMASIADO_GRANDE);
    }
  });

  it('rechaza clave desconocida (strict)', () => {
    const contenido =
      'sesiones:\n  - fecha: 2026-09-15\n    kind: teoria\n    tema_ids: []\n    inventado: true';
    expect(() => parsearCalendarioYaml(Buffer.from(contenido, 'utf8'))).toThrow(ErrorTipado);
  });
});

describe('parsearCalendarioYaml — sanitización (TM2.1-01)', () => {
  it('strippea HTML/script en summary', () => {
    const contenido =
      'sesiones:\n  - fecha: 2026-09-15\n    kind: teoria\n    tema_ids: []\n    summary: "Clase 1 <script>alert(1)</script>"';
    const sesiones = parsearCalendarioYaml(Buffer.from(contenido, 'utf8'));
    expect(sesiones[0]?.summary).toContain('clase 1');
    expect(sesiones[0]?.summary).not.toContain('<');
    expect(sesiones[0]?.summary).not.toContain('>');
  });
});

describe('emitirCalendarioYaml', () => {
  it('emite YAML que vuelve a parsear con todos los campos (round-trip)', () => {
    const original = parsearCalendarioYaml(
      Buffer.from(
        [
          'sesiones:',
          '  - fecha: 2026-09-15',
          '    kind: teoria',
          '    tema_ids: [tema-01]',
          '    duracion_min: 90',
          '    summary: "Clase 1"',
          '  - fecha: 2026-09-16',
          '    kind: laboratorio',
          '    tema_ids: [tema-02, tema-03]',
        ].join('\n'),
        'utf8',
      ),
    );
    const emitido = emitirCalendarioYaml(original);
    const reparseado = parsearCalendarioYaml(Buffer.from(emitido, 'utf8'));
    expect(reparseado).toHaveLength(original.length);
    expect(reparseado[0]?.fecha).toBe(original[0]?.fecha);
    expect(reparseado[0]?.kind).toBe(original[0]?.kind);
    expect(reparseado[0]?.tema_ids).toEqual(original[0]?.tema_ids);
    expect(reparseado[0]?.summary).toBe(original[0]?.summary);
    expect(reparseado[1]?.tema_ids).toEqual(original[1]?.tema_ids);
  });

  it('emite YAML con cabecera "sesiones:"', () => {
    const yaml = emitirCalendarioYaml([
      {
        id: 'abcd1234abcd1234',
        fecha: '2026-09-15',
        kind: 'teoria',
        tema_ids: [],
        metadata: { source_format: 'yaml' },
      },
    ]);
    expect(yaml).toMatch(/^sesiones:/);
  });
});
