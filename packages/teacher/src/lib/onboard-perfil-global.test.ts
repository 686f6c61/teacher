/**
 * Tests de la integración onboard <-> profile.yml global (fase 9).
 *
 * Cobertura específica del camino "el caller pasa `rutaPerfilGlobal`".
 * Cuando no se pasa, `ejecutarOnboardScript` mantiene su comportamiento
 * anterior bit a bit (verificado por los tests existentes en
 * `onboard.test.ts`).
 */

import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CODIGOS_ERROR, esErrorTipado } from '@uni-686f6c61/core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ejecutarOnboardScript, type OpcionesOnboardScript } from './onboard.js';
import { escribirPerfilAtomico, type PerfilGlobal } from './profile.js';

function crearDirTemporal(): string {
  return mkdtempSync(join(tmpdir(), 'teacher-cli-onboard-perfil-test-'));
}

function perfilConAnthropic(): PerfilGlobal {
  return {
    version: 1,
    profesor: { nombre: 'Profesor', idioma: 'es-ES' },
    proveedores: {
      anthropic: {
        activo: true,
        modelo_default: 'claude-3-5-sonnet-20241022',
        env_var_clave: 'ANTHROPIC_API_KEY',
      },
    },
    cifrado_reposo: { activado: false },
  };
}

function perfilConOllama(): PerfilGlobal {
  return {
    version: 1,
    profesor: { nombre: 'Profesor', idioma: 'es-ES' },
    proveedores: {
      'ollama-cloud': {
        activo: true,
        modelo_default: 'gpt-oss-120b:cloud',
        env_var_clave: 'OLLAMA_API_KEY',
      },
    },
    cifrado_reposo: { activado: false },
  };
}

function perfilConNaN(): PerfilGlobal {
  return {
    version: 1,
    profesor: { nombre: 'Profesor', idioma: 'es-ES' },
    proveedores: {
      nan: {
        activo: true,
        modelo_default: 'qwen3.6',
        env_var_clave: 'NAN_API_KEY',
        base_url: 'https://api.nan.builders/v1',
      },
    },
    cifrado_reposo: { activado: false },
  };
}

function perfilConAnthropicYOllama(): PerfilGlobal {
  return {
    version: 1,
    profesor: { nombre: 'Profesor', idioma: 'es-ES' },
    proveedores: {
      anthropic: {
        activo: true,
        modelo_default: 'claude-3-5-sonnet-20241022',
        env_var_clave: 'ANTHROPIC_API_KEY',
      },
      'ollama-cloud': {
        activo: true,
        modelo_default: 'gpt-oss-120b:cloud',
        env_var_clave: 'OLLAMA_API_KEY',
      },
    },
    cifrado_reposo: { activado: false },
  };
}

function opcionesMinimas(dir: string): OpcionesOnboardScript {
  return {
    asignaturaId: 'ia-101',
    asignaturaNombre: 'Inteligencia Artificial 101',
    idioma: 'es-ES',
    rutaConfig: join(dir, 'course.config.yml'),
    // Camino nuevo: `perfil` deja de ser obligatorio.
  } as OpcionesOnboardScript;
}

describe('onboard integrado con profile.yml global (fase 9)', () => {
  let dir: string;

  beforeEach(() => {
    dir = crearDirTemporal();
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it('T1: sin profile.yml -> KB_ONBOARD_PERFIL_GLOBAL_AUSENTE', () => {
    const opciones = {
      ...opcionesMinimas(dir),
      rutaPerfilGlobal: join(dir, 'no-existe.yml'),
    };
    try {
      ejecutarOnboardScript(opciones);
      throw new Error('debió lanzar');
    } catch (e: unknown) {
      if (!esErrorTipado(e)) {
        throw e;
      }
      expect(e.codigo).toBe(CODIGOS_ERROR.KB_ONBOARD_PERFIL_GLOBAL_AUSENTE);
    }
  });

  it('T2: perfil sin proveedores activos -> KB_ONBOARD_PERFIL_GLOBAL_SIN_PROVEEDORES', () => {
    const rutaPerfilGlobal = join(dir, 'profile.yml');
    const perfil: PerfilGlobal = {
      version: 1,
      profesor: { nombre: 'Profesor', idioma: 'es-ES' },
      proveedores: {
        anthropic: {
          activo: false,
          env_var_clave: 'ANTHROPIC_API_KEY',
        },
      },
      cifrado_reposo: { activado: false },
    };
    escribirPerfilAtomico(rutaPerfilGlobal, perfil);
    const opciones = { ...opcionesMinimas(dir), rutaPerfilGlobal };
    try {
      ejecutarOnboardScript(opciones);
      throw new Error('debió lanzar');
    } catch (e: unknown) {
      if (!esErrorTipado(e)) {
        throw e;
      }
      expect(e.codigo).toBe(CODIGOS_ERROR.KB_ONBOARD_PERFIL_GLOBAL_SIN_PROVEEDORES);
    }
  });

  it('T3: con Anthropic activo y sin --perfil -> infiere frontier', () => {
    const rutaPerfilGlobal = join(dir, 'profile.yml');
    escribirPerfilAtomico(rutaPerfilGlobal, perfilConAnthropic());
    const opciones = { ...opcionesMinimas(dir), rutaPerfilGlobal };
    const r = ejecutarOnboardScript(opciones);
    expect(r.configEscrita).toBe(true);
    const yaml = readFileSync(opciones.rutaConfig, 'utf8');
    expect(yaml).toContain('perfil: frontier');
  });

  it('T4: con sólo Ollama activo y sin --perfil -> infiere ollama', () => {
    const rutaPerfilGlobal = join(dir, 'profile.yml');
    escribirPerfilAtomico(rutaPerfilGlobal, perfilConOllama());
    const opciones = { ...opcionesMinimas(dir), rutaPerfilGlobal };
    const r = ejecutarOnboardScript(opciones);
    expect(r.configEscrita).toBe(true);
    const yaml = readFileSync(opciones.rutaConfig, 'utf8');
    expect(yaml).toContain('perfil: ollama');
  });

  it('con sólo NaN activo y sin --perfil -> infiere nan', () => {
    const rutaPerfilGlobal = join(dir, 'profile.yml');
    escribirPerfilAtomico(rutaPerfilGlobal, perfilConNaN());
    const opciones = { ...opcionesMinimas(dir), rutaPerfilGlobal };
    const r = ejecutarOnboardScript(opciones);
    expect(r.configEscrita).toBe(true);
    const yaml = readFileSync(opciones.rutaConfig, 'utf8');
    expect(yaml).toContain('perfil: nan');
    expect(r.lineasExport).toContain('export NAN_API_KEY=<tu_clave_aqui>');
  });

  it('T5: con Anthropic + Ollama activos y sin --perfil -> infiere hybrid', () => {
    const rutaPerfilGlobal = join(dir, 'profile.yml');
    escribirPerfilAtomico(rutaPerfilGlobal, perfilConAnthropicYOllama());
    const opciones = { ...opcionesMinimas(dir), rutaPerfilGlobal };
    const r = ejecutarOnboardScript(opciones);
    expect(r.configEscrita).toBe(true);
    const yaml = readFileSync(opciones.rutaConfig, 'utf8');
    expect(yaml).toContain('perfil: hybrid');
  });

  it('T6: --perfil ollama explícito + perfil con sólo Anthropic -> respeta override y avisa', () => {
    const rutaPerfilGlobal = join(dir, 'profile.yml');
    escribirPerfilAtomico(rutaPerfilGlobal, perfilConAnthropic());
    const opciones = {
      ...opcionesMinimas(dir),
      perfil: 'ollama' as const,
      rutaPerfilGlobal,
    };
    const r = ejecutarOnboardScript(opciones);
    expect(r.configEscrita).toBe(true);
    const yaml = readFileSync(opciones.rutaConfig, 'utf8');
    expect(yaml).toContain('perfil: ollama');
    // El motor debe haber emitido un aviso explícito de override.
    expect(r.advertencias?.some((a) => /override|sobrescribe|explíc/i.test(a))).toBe(true);
  });

  it('T7: perfil con pdfs.raiz definido -> course.config lleva pdfs.path y se crea directorio 0700', () => {
    const rutaPerfilGlobal = join(dir, 'profile.yml');
    const raizPdfs = join(dir, 'mis-pdfs');
    mkdirSync(raizPdfs, { recursive: true, mode: 0o700 });
    const perfil: PerfilGlobal = {
      ...perfilConAnthropic(),
      pdfs: { raiz: raizPdfs },
    };
    escribirPerfilAtomico(rutaPerfilGlobal, perfil);
    const opciones = { ...opcionesMinimas(dir), rutaPerfilGlobal };
    const r = ejecutarOnboardScript(opciones);
    expect(r.configEscrita).toBe(true);
    const carpetaAsignatura = join(raizPdfs, 'ia-101');
    expect(existsSync(carpetaAsignatura)).toBe(true);
    expect(statSync(carpetaAsignatura).mode & 0o777).toBe(0o700);
    const yaml = readFileSync(opciones.rutaConfig, 'utf8');
    expect(yaml).toContain('pdfs:');
    expect(yaml).toContain(carpetaAsignatura);
  });

  it('T8: pdfs.path explícito gana sobre raíz global', () => {
    const rutaPerfilGlobal = join(dir, 'profile.yml');
    const raizPdfs = join(dir, 'mis-pdfs');
    const override = join(dir, 'pdfs-override');
    mkdirSync(raizPdfs, { recursive: true, mode: 0o700 });
    mkdirSync(override, { recursive: true, mode: 0o700 });
    const perfil: PerfilGlobal = { ...perfilConAnthropic(), pdfs: { raiz: raizPdfs } };
    escribirPerfilAtomico(rutaPerfilGlobal, perfil);
    const opciones = {
      ...opcionesMinimas(dir),
      rutaPerfilGlobal,
      pdfsPathOverride: override,
    };
    const r = ejecutarOnboardScript(opciones);
    expect(r.configEscrita).toBe(true);
    const yaml = readFileSync(opciones.rutaConfig, 'utf8');
    expect(yaml).toContain(override);
    expect(yaml).not.toContain(join(raizPdfs, 'ia-101'));
  });

  it('T9: sin pdfs configurado -> advertencia, asignatura creada igual', () => {
    const rutaPerfilGlobal = join(dir, 'profile.yml');
    escribirPerfilAtomico(rutaPerfilGlobal, perfilConAnthropic());
    const opciones = { ...opcionesMinimas(dir), rutaPerfilGlobal };
    const r = ejecutarOnboardScript(opciones);
    expect(r.configEscrita).toBe(true);
    expect(r.advertencias?.some((a) => /pdfs|carpeta/i.test(a))).toBe(true);
    const yaml = readFileSync(opciones.rutaConfig, 'utf8');
    expect(yaml).not.toContain('pdfs:');
  });

  it('T10: credentials.env con permisos 0644 -> advertencia pero onboard continúa', () => {
    const rutaPerfilGlobal = join(dir, 'profile.yml');
    escribirPerfilAtomico(rutaPerfilGlobal, perfilConAnthropic());
    // Creamos credentials.env "malo" en el mismo dir que el perfil.
    const rutaCreds = join(dir, 'credentials.env');
    const { writeFileSync } = require('node:fs') as typeof import('node:fs');
    writeFileSync(rutaCreds, 'ANTHROPIC_API_KEY=sk-x\n', { mode: 0o600 });
    chmodSync(rutaCreds, 0o644);
    const opciones = { ...opcionesMinimas(dir), rutaPerfilGlobal };
    const r = ejecutarOnboardScript(opciones);
    expect(r.configEscrita).toBe(true);
    expect(r.advertencias?.some((a) => /permiso|0644|credentials/i.test(a))).toBe(true);
  });

  it('T11: pdfs.raiz apunta a carpeta inexistente -> KB_ONBOARD_RUTA_PDFS_RAIZ_NO_ACCESIBLE', () => {
    const rutaPerfilGlobal = join(dir, 'profile.yml');
    const perfil: PerfilGlobal = {
      ...perfilConAnthropic(),
      pdfs: { raiz: join(dir, 'no-existe-en-absoluto') },
    };
    escribirPerfilAtomico(rutaPerfilGlobal, perfil);
    const opciones = { ...opcionesMinimas(dir), rutaPerfilGlobal };
    try {
      ejecutarOnboardScript(opciones);
      throw new Error('debió lanzar');
    } catch (e: unknown) {
      if (!esErrorTipado(e)) {
        throw e;
      }
      expect(e.codigo).toBe(CODIGOS_ERROR.KB_ONBOARD_RUTA_PDFS_RAIZ_NO_ACCESIBLE);
    }
  });
});
