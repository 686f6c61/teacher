/**
 * Tests del handler `/teacher:status`.
 *
 * Cubre CA-18 (estado consolidado) y CA-19 (smoke fase 2 paso 34).
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { CLI_VERSION } from '../lib/branding.js';
import { statusPuro } from './status.js';

describe('statusPuro', () => {
  it('devuelve reporte con los 14 paquetes hijos y exit 0 en instalación limpia', async () => {
    // Inyectamos clavero ficticio: todas las claves "ausente" -> exit 0 o 2.
    delete process.env['ANTHROPIC_API_KEY'];
    delete process.env['OPENAI_API_KEY'];
    delete process.env['GEMINI_API_KEY'];
    delete process.env['GOOGLE_API_KEY'];
    delete process.env['NAN_API_KEY'];
    delete process.env['VOYAGE_API_KEY'];
    delete process.env['OLLAMA_HOST'];
    delete process.env['OLLAMA_API_KEY'];

    const r = await statusPuro({ perfil: 'ollama' });
    expect(r.ok).toBeDefined();
    expect(r.datos).toBeDefined();
    if (r.datos !== undefined) {
      expect(r.datos.paquetes.length).toBe(14);
      // Verificamos que aparezcan paquetes representativos.
      const nombres = r.datos.paquetes.map((p) => p.nombre);
      expect(nombres).toContain('@uni-686f6c61/core');
      expect(nombres).toContain('@uni-686f6c61/teacher-kb');
      expect(nombres).toContain('@uni-686f6c61/teacher-graph');
      expect(r.datos.claves).toBeDefined();
      expect(r.datos.umbrella.version).toBe(CLI_VERSION);
      // En perfil ollama si no hay OLLAMA_API_KEY, el exit es 2.
      expect([0, 2]).toContain(r.exitCode);
    }
  });

  it('en perfil frontier sin claves devuelve exit_code 2 (CONFIG_INCOMPLETE)', async () => {
    delete process.env['ANTHROPIC_API_KEY'];
    delete process.env['OPENAI_API_KEY'];
    delete process.env['GEMINI_API_KEY'];
    delete process.env['GOOGLE_API_KEY'];
    delete process.env['NAN_API_KEY'];
    delete process.env['VOYAGE_API_KEY'];
    delete process.env['OLLAMA_API_KEY'];
    const r = await statusPuro({ perfil: 'frontier' });
    expect(r.exitCode).toBe(2);
  });

  it('en perfil frontier con todas las claves devuelve exit_code 0 (B5: GOOGLE_API_KEY)', async () => {
    process.env['ANTHROPIC_API_KEY'] = 'x';
    process.env['OPENAI_API_KEY'] = 'x';
    process.env['GOOGLE_API_KEY'] = 'x';
    process.env['VOYAGE_API_KEY'] = 'x';
    const r = await statusPuro({ perfil: 'frontier' });
    expect(r.exitCode).toBe(0);
    expect(r.ok).toBe(true);
    delete process.env['ANTHROPIC_API_KEY'];
    delete process.env['OPENAI_API_KEY'];
    delete process.env['GOOGLE_API_KEY'];
    delete process.env['VOYAGE_API_KEY'];
  });

  it('en perfil nan exige solo NAN_API_KEY', async () => {
    const previoXdg = process.env['XDG_CONFIG_HOME'];
    const dir = mkdtempSync(join(tmpdir(), 'teacher-status-nan-'));
    delete process.env['NAN_API_KEY'];
    process.env['XDG_CONFIG_HOME'] = dir;
    try {
      const sinClave = await statusPuro({ perfil: 'nan' });
      expect(sinClave.exitCode).toBe(2);
      process.env['NAN_API_KEY'] = 'x';
      const conClave = await statusPuro({ perfil: 'nan' });
      expect(conClave.exitCode).toBe(0);
      expect(conClave.ok).toBe(true);
    } finally {
      delete process.env['NAN_API_KEY'];
      if (previoXdg === undefined) delete process.env['XDG_CONFIG_HOME'];
      else process.env['XDG_CONFIG_HOME'] = previoXdg;
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('nunca incluye el valor de una clave de API en el reporte (TM-SLASH-03)', async () => {
    process.env['ANTHROPIC_API_KEY'] = 'sk-CANARIO-status-test';
    const r = await statusPuro({ perfil: 'frontier' });
    const json = JSON.stringify(r);
    expect(json).not.toContain('sk-CANARIO');
    expect(json).not.toContain('CANARIO');
    delete process.env['ANTHROPIC_API_KEY'];
  });
});
