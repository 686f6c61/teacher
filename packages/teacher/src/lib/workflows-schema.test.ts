/**
 * Tests de `lib/workflows-schema.ts` -- schema zod para workflows YAML.
 */
import { describe, expect, it } from 'vitest';
import { NOMBRES_COMANDO_VALIDOS, WorkflowSchema } from './workflows-schema.js';

const workflowBase = {
  schemaVersion: '1' as const,
  name: 'teacher:ingest',
  description: 'Ingesta un fichero o URL.',
  usage: '/teacher:ingest <ruta|url>',
  category: 'ingesta',
  mode: 'write',
  confirmation: 'prompt',
  input: {
    type: 'object',
    required: ['origen'],
    properties: {
      origen: { type: 'string', maxLength: 4096 },
    },
  },
  handler: {
    module: '@uni-686f6c61/teacher',
    export: 'handlers.ingest',
  },
  exit_codes: { '0': 'ok', '1': 'error' },
  examples: [],
};

describe('WorkflowSchema', () => {
  it('acepta un workflow válido mínimo', () => {
    const r = WorkflowSchema.safeParse(workflowBase);
    expect(r.success).toBe(true);
  });

  it('rechaza nombre fuera del enum (TM-SLASH-06)', () => {
    const malo = { ...workflowBase, name: 'teacher:malicioso' };
    const r = WorkflowSchema.safeParse(malo);
    expect(r.success).toBe(false);
  });

  it('rechaza nombre con caracteres raros', () => {
    const malo = { ...workflowBase, name: 'TEACHER:INGEST' };
    const r = WorkflowSchema.safeParse(malo);
    expect(r.success).toBe(false);
  });

  it('rechaza handler.export con path traversal', () => {
    const malo = {
      ...workflowBase,
      handler: { module: '@uni-686f6c61/teacher', export: '../../etc/passwd' },
    };
    const r = WorkflowSchema.safeParse(malo);
    expect(r.success).toBe(false);
  });

  it('rechaza handler.module diferente del paquete umbrella', () => {
    const malo = {
      ...workflowBase,
      handler: { module: '@malicioso/x', export: 'handlers.ingest' },
    };
    const r = WorkflowSchema.safeParse(malo);
    expect(r.success).toBe(false);
  });

  it('rechaza category fuera del enum', () => {
    const malo = { ...workflowBase, category: 'malicioso' };
    const r = WorkflowSchema.safeParse(malo);
    expect(r.success).toBe(false);
  });

  it('NOMBRES_COMANDO_VALIDOS contiene los 47 comandos del catálogo', () => {
    expect(NOMBRES_COMANDO_VALIDOS.length).toBe(47);
    expect(NOMBRES_COMANDO_VALIDOS).toContain('teacher:ingest');
    expect(NOMBRES_COMANDO_VALIDOS).toContain('teacher:status');
    expect(NOMBRES_COMANDO_VALIDOS).toContain('teacher:onboard');
    expect(NOMBRES_COMANDO_VALIDOS).toContain('teacher:setup');
    expect(NOMBRES_COMANDO_VALIDOS).toContain('teacher:generar');
    expect(NOMBRES_COMANDO_VALIDOS).toContain('teacher:caso');
    expect(NOMBRES_COMANDO_VALIDOS).toContain('teacher:introductor-tema');
    expect(NOMBRES_COMANDO_VALIDOS).toContain('teacher:diapositivas');
    expect(NOMBRES_COMANDO_VALIDOS).toContain('teacher:ficha-actividad');
    expect(NOMBRES_COMANDO_VALIDOS).toContain('teacher:preguntas-dinamizar');
    expect(NOMBRES_COMANDO_VALIDOS).toContain('teacher:simulador');
    expect(NOMBRES_COMANDO_VALIDOS).toContain('teacher:errores-frecuentes');
    expect(NOMBRES_COMANDO_VALIDOS).toContain('teacher:ejemplos-contraejemplos');
    expect(NOMBRES_COMANDO_VALIDOS).toContain('teacher:ticket-salida');
    expect(NOMBRES_COMANDO_VALIDOS).toContain('teacher:banco-analogias');
    expect(NOMBRES_COMANDO_VALIDOS).toContain('teacher:matriz-competencias');
    expect(NOMBRES_COMANDO_VALIDOS).toContain('teacher:rubrica');
    expect(NOMBRES_COMANDO_VALIDOS).toContain('teacher:evaluar');
    expect(NOMBRES_COMANDO_VALIDOS).toContain('teacher:foro');
    expect(NOMBRES_COMANDO_VALIDOS).toContain('teacher:exportar');
    expect(NOMBRES_COMANDO_VALIDOS).toContain('teacher:export-html');
    expect(NOMBRES_COMANDO_VALIDOS).toContain('teacher:visor-rag');
  });

  it('los stubs eliminados en F11-K NO aparecen en la whitelist', () => {
    expect(NOMBRES_COMANDO_VALIDOS).not.toContain('teacher:generar-test');
    expect(NOMBRES_COMANDO_VALIDOS).not.toContain('teacher:rubrica-nueva');
    // Los nombres EN (F11-CLI provisional) tampoco: ahora son castellano.
    expect(NOMBRES_COMANDO_VALIDOS).not.toContain('teacher:generate');
    expect(NOMBRES_COMANDO_VALIDOS).not.toContain('teacher:rubric');
    expect(NOMBRES_COMANDO_VALIDOS).not.toContain('teacher:correct');
  });
});
