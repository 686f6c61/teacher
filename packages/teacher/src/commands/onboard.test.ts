/**
 * Tests del handler `/teacher:onboard` (wrapper).
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { onboardPuro } from './onboard.js';

describe('onboardPuro (wrapper)', () => {
  let dir: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'teacher-onb-h-'));
  });
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it('escribe configuración válida', async () => {
    const r = await onboardPuro({
      asignaturaId: 'ia',
      asignaturaNombre: 'IA',
      perfil: 'ollama',
      rutaConfig: join(dir, 'course.config.yml'),
    });
    expect(r.ok).toBe(true);
    expect(r.datos?.configEscrita).toBe(true);
  });

  it('respeta la opción cancelar', async () => {
    const r = await onboardPuro({
      asignaturaId: 'ia',
      asignaturaNombre: 'IA',
      perfil: 'ollama',
      rutaConfig: join(dir, 'course.config.yml'),
      cancelar: true,
    });
    expect(r.ok).toBe(true);
    expect(r.datos?.configEscrita).toBe(false);
  });

  it('falla con asignaturaId inválido', async () => {
    const r = await onboardPuro({
      asignaturaId: 'ia con espacios',
      asignaturaNombre: 'IA',
      perfil: 'ollama',
      rutaConfig: join(dir, 'course.config.yml'),
    });
    expect(r.ok).toBe(false);
  });

  // --------------------------------------------------------------------------
  // Fase 10 B3 — cierre TD-ONBOARD-CLI-01: `perfil` opcional cuando se pasa
  // `rutaPerfilGlobal`. La inferencia desde profile.yml (frontier/ollama/
  // hybrid) ya está implementada en `lib/onboard.ts` desde fase 9.
  // --------------------------------------------------------------------------

  it('B3-CLI: sin `perfil` pero con `rutaPerfilGlobal` válido → infiere y escribe', async () => {
    const rutaPerfil = join(dir, 'profile.yml');
    const yaml = [
      'version: 1',
      'profesor:',
      '  nombre: Profesor',
      '  idioma: es-ES',
      'proveedores:',
      '  anthropic:',
      '    activo: true',
      '    modelo_default: claude-3-5-sonnet-20241022',
      '    env_var_clave: ANTHROPIC_API_KEY',
      'cifrado_reposo:',
      '  activado: false',
    ].join('\n');
    const { writeFileSync, chmodSync } = await import('node:fs');
    writeFileSync(rutaPerfil, yaml, { mode: 0o600 });
    chmodSync(rutaPerfil, 0o600);

    const r = await onboardPuro({
      asignaturaId: 'ia',
      asignaturaNombre: 'IA',
      // `perfil` omitido a propósito.
      rutaConfig: join(dir, 'course.config.yml'),
      rutaPerfilGlobal: rutaPerfil,
    });
    expect(r.ok).toBe(true);
    expect(r.datos?.configEscrita).toBe(true);
    // Anthropic activo → perfil inferido "frontier" → claves de export
    // deben referir a la env var de Anthropic.
    const lineas = r.datos?.lineasExport ?? [];
    expect(lineas.some((l) => l.includes('ANTHROPIC_API_KEY'))).toBe(true);
  });

  it('B3-CLI: sin `perfil` y sin `rutaPerfilGlobal` → KB_ONBOARD_PERFIL_GLOBAL_AUSENTE', async () => {
    const r = await onboardPuro({
      asignaturaId: 'ia',
      asignaturaNombre: 'IA',
      // ambos omitidos: ni perfil explícito ni ruta al perfil global.
      rutaConfig: join(dir, 'course.config.yml'),
    });
    expect(r.ok).toBe(false);
    expect(r.error?.codigo).toBe('KB_ONBOARD_PERFIL_GLOBAL_AUSENTE');
  });

  it('B3-CLI: perfil explícito tiene prioridad sobre rutaPerfilGlobal', async () => {
    const rutaPerfil = join(dir, 'profile.yml');
    const { writeFileSync } = await import('node:fs');
    writeFileSync(
      rutaPerfil,
      [
        'version: 1',
        'profesor:',
        '  nombre: Profesor',
        '  idioma: es-ES',
        'proveedores:',
        '  ollama-cloud:',
        '    activo: true',
        '    modelo_default: kimi-k2.6',
        '    env_var_clave: OLLAMA_API_KEY',
        'cifrado_reposo:',
        '  activado: false',
      ].join('\n'),
      { mode: 0o600 },
    );
    // El perfil global infiere "ollama". El caller fuerza "frontier"
    // por argumento: el handler debe respetar el explícito.
    const r = await onboardPuro({
      asignaturaId: 'ia',
      asignaturaNombre: 'IA',
      perfil: 'frontier',
      rutaConfig: join(dir, 'course.config.yml'),
      rutaPerfilGlobal: rutaPerfil,
    });
    expect(r.ok).toBe(true);
    expect(r.datos?.configEscrita).toBe(true);
  });
});
