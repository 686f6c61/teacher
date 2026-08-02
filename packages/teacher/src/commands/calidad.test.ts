/**
 * Tests del comando de auditoría de artefactos.
 */
import { describe, expect, it } from 'vitest';
import { inferirTipoArtefacto } from './calidad.js';

describe('inferirTipoArtefacto', () => {
  it('reconoce artefactos dentro de carpetas numeradas', () => {
    expect(inferirTipoArtefacto('/tmp/out/17-bibliografia/bibliografia-tema-10.md')).toBe(
      'bibliografia',
    );
    expect(inferirTipoArtefacto('/tmp/out/15-ejercicios/01-tests-opcion-unica.md')).toBe(
      'test-opcion-unica',
    );
    expect(inferirTipoArtefacto('/tmp/out/14-laboratorio/05-laboratorio.md')).toBe('laboratorio');
  });

  it('reconoce Moodle XML y evita índices o auditorías como artefactos de contenido', () => {
    expect(inferirTipoArtefacto('/tmp/out/moodle/moodle-tema-10.xml')).toBe('banco-moodle');
    expect(inferirTipoArtefacto('/tmp/out/index.md')).toBeUndefined();
    expect(inferirTipoArtefacto('/tmp/out/00-auditoria-ok-ko.md')).toBeUndefined();
  });
});
