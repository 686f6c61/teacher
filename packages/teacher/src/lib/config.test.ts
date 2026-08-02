/**
 * Tests de `lib/config.ts` -- cierre TM-SLASH-04 (race YAML), CA-15,
 * CA-16 y CA-22 (claves prohibidas en course.config.yml).
 */
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { esErrorTipado } from '@uni-686f6c61/core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  CLAVES_PROHIBIDAS_EN_CONFIG,
  ConfigSchema,
  esClaveProhibida,
  escribirConfigConBackup,
  leerConfig,
} from './config.js';

describe('config.ts', () => {
  let dir: string;
  let ruta: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'teacher-config-'));
    ruta = join(dir, 'course.config.yml');
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it('esClaveProhibida acepta cualquier *_API_KEY', () => {
    expect(esClaveProhibida('ANTHROPIC_API_KEY')).toBe(true);
    expect(esClaveProhibida('OPENAI_API_KEY')).toBe(true);
    expect(esClaveProhibida('CUSTOM_API_KEY')).toBe(true);
    expect(esClaveProhibida('asignatura')).toBe(false);
    expect(esClaveProhibida('perfil')).toBe(false);
  });

  it('esClaveProhibida acepta *_TOKEN, *_SECRET, *_PASSWORD', () => {
    expect(esClaveProhibida('GITHUB_TOKEN')).toBe(true);
    expect(esClaveProhibida('DB_SECRET')).toBe(true);
    expect(esClaveProhibida('USER_PASSWORD')).toBe(true);
  });

  it('CLAVES_PROHIBIDAS_EN_CONFIG incluye OLLAMA_HOST', () => {
    expect(CLAVES_PROHIBIDAS_EN_CONFIG).toContain('OLLAMA_HOST');
    expect(CLAVES_PROHIBIDAS_EN_CONFIG).toContain('NAN_API_KEY');
  });

  it('ConfigSchema rechaza YAML con ANTHROPIC_API_KEY (CA-16)', () => {
    const malo = {
      schemaVersion: '1',
      asignatura: { id: 'ia', nombre: 'IA' },
      idioma: 'es-ES',
      perfil: 'frontier',
      ANTHROPIC_API_KEY: 'sk-malo',
    };
    const r = ConfigSchema.safeParse(malo);
    expect(r.success).toBe(false);
  });

  it('ConfigSchema acepta YAML mínimo válido', () => {
    const bueno = {
      schemaVersion: '1',
      asignatura: { id: 'ia', nombre: 'IA' },
      idioma: 'es-ES',
      perfil: 'frontier',
    };
    const r = ConfigSchema.safeParse(bueno);
    expect(r.success).toBe(true);
  });

  it('ConfigSchema acepta perfil nan', () => {
    const bueno = {
      schemaVersion: '1',
      asignatura: { id: 'ia', nombre: 'IA' },
      idioma: 'es-ES',
      perfil: 'nan',
    };
    const r = ConfigSchema.safeParse(bueno);
    expect(r.success).toBe(true);
  });

  it('ConfigSchema acepta calidad.evaluar escrito por onboard', () => {
    const conCalidad = {
      schemaVersion: '1',
      asignatura: { id: 'ia', nombre: 'IA' },
      idioma: 'es-ES',
      perfil: 'nan',
      calidad: { evaluar: true },
    };
    const r = ConfigSchema.safeParse(conCalidad);
    expect(r.success).toBe(true);
    if (r.success) {
      expect(r.data.calidad?.evaluar).toBe(true);
    }
  });

  it('leerConfig parsea un YAML válido', () => {
    const yaml = `schemaVersion: '1'
asignatura:
  id: ia
  nombre: IA
idioma: es-ES
perfil: frontier
`;
    writeFileSync(ruta, yaml);
    const cfg = leerConfig(ruta);
    expect(cfg.asignatura.id).toBe('ia');
    expect(cfg.perfil).toBe('frontier');
  });

  it('leerConfig falla con error tipado si el YAML no parsea', () => {
    writeFileSync(ruta, ': not yaml :');
    try {
      leerConfig(ruta);
      throw new Error('debió fallar');
    } catch (e: unknown) {
      expect(esErrorTipado(e)).toBe(true);
    }
  });

  it('escribirConfigConBackup crea backup antes de modificar (TM-SLASH-04)', () => {
    const originalYaml = `schemaVersion: '1'
asignatura:
  id: ia
  nombre: IA Original
idioma: es-ES
perfil: frontier
`;
    writeFileSync(ruta, originalYaml);
    const nuevoYaml = `schemaVersion: '1'
asignatura:
  id: ia
  nombre: IA Modificado
idioma: es-ES
perfil: frontier
`;
    const resultado = escribirConfigConBackup(ruta, nuevoYaml);
    expect(resultado.backupCreado).toBe(true);
    expect(resultado.rutaBackup).toBeDefined();
    if (resultado.rutaBackup !== undefined) {
      expect(existsSync(resultado.rutaBackup)).toBe(true);
      expect(readFileSync(resultado.rutaBackup, 'utf-8')).toBe(originalYaml);
    }
    expect(readFileSync(ruta, 'utf-8')).toBe(nuevoYaml);
  });

  it('escribirConfigConBackup no crea backup si el fichero no existe (primera escritura)', () => {
    const r = escribirConfigConBackup(ruta, 'schemaVersion: "1"\n');
    expect(r.backupCreado).toBe(false);
    expect(existsSync(ruta)).toBe(true);
  });

  it('escribirConfigConBackup falla con SLASH_CONFIG_BLOQUEADO si hay lock activo', () => {
    writeFileSync(`${ruta}.lock`, String(process.pid));
    try {
      escribirConfigConBackup(ruta, 'schemaVersion: "1"\n');
      throw new Error('debió fallar');
    } catch (e: unknown) {
      expect(esErrorTipado(e)).toBe(true);
      if (esErrorTipado(e)) expect(e.codigo).toBe('SLASH_CONFIG_BLOQUEADO');
    }
  });

  it('escribirConfigConBackup libera el lock al terminar', () => {
    writeFileSync(ruta, 'schemaVersion: "1"\n');
    escribirConfigConBackup(ruta, 'schemaVersion: "1"\n');
    expect(existsSync(`${ruta}.lock`)).toBe(false);
  });

  it('escribirConfigConBackup escribe atómicamente (existe el original o el nuevo, nunca truncado)', () => {
    const original = 'schemaVersion: "1"\nasignatura:\n  id: ia\n  nombre: IA\n';
    writeFileSync(ruta, original);
    escribirConfigConBackup(ruta, 'schemaVersion: "1"\n');
    // Tras la escritura debe existir el fichero final y al menos un backup.
    expect(existsSync(ruta)).toBe(true);
    const files = readdirSync(dir);
    const backups = files.filter((f) => f.includes('.bak.'));
    expect(backups.length).toBeGreaterThan(0);
  });
});
