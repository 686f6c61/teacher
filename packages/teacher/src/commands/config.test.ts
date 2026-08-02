/**
 * Tests del handler `/teacher:config`.
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { configPuro } from './config.js';

describe('configPuro', () => {
  let dir: string;
  let ruta: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'teacher-cfg-h-'));
    ruta = join(dir, 'course.config.yml');
    writeFileSync(
      ruta,
      `schemaVersion: '1'
asignatura:
  id: ia
  nombre: IA
idioma: es-ES
perfil: frontier
`,
    );
  });
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it('rechaza clave prohibida ANTHROPIC_API_KEY (CA-16)', async () => {
    const r = await configPuro({ clave: 'ANTHROPIC_API_KEY', valor: 'sk-x', rutaConfig: ruta });
    expect(r.ok).toBe(false);
    expect(r.error?.codigo).toBe('CFG_INVALID');
  });

  it('rechaza clave desconocida del esquema', async () => {
    const r = await configPuro({ clave: 'claveInventada', valor: 'x', rutaConfig: ruta });
    expect(r.ok).toBe(false);
  });

  it('rechaza patrón *_TOKEN (CA-16 extensión)', async () => {
    const r = await configPuro({ clave: 'GITHUB_TOKEN', valor: 'x', rutaConfig: ruta });
    expect(r.ok).toBe(false);
    expect(r.error?.codigo).toBe('CFG_INVALID');
  });

  it('permite definir la institución docente como presentación opcional', async () => {
    const r = await configPuro({
      clave: 'institucion',
      valor: 'Universidad Demo',
      rutaConfig: ruta,
    });
    expect(r.ok).toBe(true);
    const yaml = readFileSync(ruta, 'utf8');
    expect(yaml).toContain('presentacion');
    expect(yaml).toContain('institucion: Universidad Demo');
  });

  it('permite cambiar el perfil cuando el YAML trae calidad.evaluar (onboard)', async () => {
    writeFileSync(
      ruta,
      `schemaVersion: '1'
asignatura:
  id: ia
  nombre: IA
idioma: es-ES
perfil: hybrid
calidad:
  evaluar: true
`,
    );
    const r = await configPuro({ clave: 'perfil', valor: 'nan', rutaConfig: ruta });
    expect(r.ok).toBe(true);
    const yaml = readFileSync(ruta, 'utf8');
    expect(yaml).toContain('perfil: nan');
    expect(yaml).toContain('evaluar: true');
  });
});
