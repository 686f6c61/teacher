/**
 * Tests de `lib/onboard.ts` -- máquina de estados del asistente.
 *
 * Cubre CA-20 (flujo), CA-21 (cancelación segura) y CA-22 (no
 * persistencia de claves).
 */
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { construirYamlConfig, ejecutarOnboardScript, generarLineasExport } from './onboard.js';

describe('construirYamlConfig', () => {
  it('emite un YAML válido para el perfil frontier', () => {
    const yaml = construirYamlConfig({
      asignaturaId: 'ia',
      asignaturaNombre: 'IA',
      perfil: 'frontier',
      idioma: 'es-ES',
    });
    expect(yaml).toContain('schemaVersion');
    expect(yaml).toContain('asignatura');
    expect(yaml).toContain('frontier');
  });

  it('NO incluye ninguna clave de API en el YAML (CA-22)', () => {
    const yaml = construirYamlConfig({
      asignaturaId: 'ia',
      asignaturaNombre: 'IA',
      perfil: 'frontier',
      idioma: 'es-ES',
    });
    expect(yaml).not.toContain('ANTHROPIC_API_KEY');
    expect(yaml).not.toContain('OPENAI_API_KEY');
    // B5: ahora la canónica es GOOGLE_API_KEY (no GEMINI_API_KEY).
    expect(yaml).not.toContain('GOOGLE_API_KEY');
    expect(yaml).not.toContain('GEMINI_API_KEY');
    expect(yaml).not.toContain('VOYAGE_API_KEY');
    expect(yaml).not.toContain('OLLAMA_HOST');
  });

  it('rechaza asignaturaId inválido', () => {
    expect(() =>
      construirYamlConfig({
        asignaturaId: 'ia con espacios',
        asignaturaNombre: 'IA',
        perfil: 'frontier',
        idioma: 'es-ES',
      }),
    ).toThrow();
  });

  it('incluye presentación docente solo cuando se informa', () => {
    const yaml = construirYamlConfig({
      asignaturaId: 'historia',
      asignaturaNombre: 'Historia Contemporánea',
      perfil: 'nan',
      idioma: 'es-ES',
      presentacion: {
        institucion: 'Universidad Demo',
        docente: 'Dra. Ada Lovelace',
        materia: 'Historia Contemporánea',
      },
    });
    expect(yaml).toContain('presentacion');
    expect(yaml).toContain('Universidad Demo');
    expect(yaml).toContain('Dra. Ada Lovelace');
    expect(yaml).toContain('Historia Contemporánea');
  });

  it('omite presentación docente si todos los campos están vacíos', () => {
    const yaml = construirYamlConfig({
      asignaturaId: 'historia',
      asignaturaNombre: 'Historia Contemporánea',
      perfil: 'nan',
      idioma: 'es-ES',
      presentacion: { institucion: ' ', docente: '', materia: ' ' },
    });
    expect(yaml).not.toContain('presentacion');
  });
});

describe('generarLineasExport', () => {
  it('genera líneas export para perfil frontier sin incluir valores', () => {
    const lineas = generarLineasExport('frontier', {});
    expect(lineas).toContain('export ANTHROPIC_API_KEY=<tu_clave_aqui>');
    expect(lineas).toContain('export OPENAI_API_KEY=<tu_clave_aqui>');
    // No debe haber valores reales filtrados.
    const todo = lineas.join('\n');
    expect(todo).not.toContain('sk-');
  });

  it('genera solo OLLAMA_API_KEY para perfil ollama', () => {
    const lineas = generarLineasExport('ollama', {});
    const todo = lineas.join('\n');
    expect(todo).toContain('OLLAMA_API_KEY');
    expect(todo).not.toContain('OLLAMA_HOST');
    expect(todo).not.toContain('ANTHROPIC');
  });

  it('genera solo NAN_API_KEY para perfil nan', () => {
    const lineas = generarLineasExport('nan');
    const todo = lineas.join('\n');
    expect(todo).toContain('NAN_API_KEY');
    expect(todo).not.toContain('OLLAMA_API_KEY');
    expect(todo).not.toContain('ANTHROPIC');
  });
});

describe('ejecutarOnboardScript (no interactivo)', () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'teacher-onboard-'));
  });
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it('crea course.config.yml y NO escribe ninguna clave canario en disco (TM-SLASH-03)', () => {
    const CANARIO = 'sk-test-PARANOICO-CANARIO-123';
    // Inyectamos la "clave" como si el usuario la hubiera tecleado.
    process.env['ANTHROPIC_API_KEY'] = CANARIO;
    const ruta = join(dir, 'course.config.yml');
    const r = ejecutarOnboardScript({
      asignaturaId: 'ia',
      asignaturaNombre: 'IA',
      perfil: 'frontier',
      idioma: 'es-ES',
      rutaConfig: ruta,
    });
    expect(r.configEscrita).toBe(true);
    expect(existsSync(ruta)).toBe(true);
    // Inspecciona TODOS los ficheros del directorio buscando el canario.
    const entradas = readdirSync(dir);
    for (const f of entradas) {
      const contenido = readFileSync(join(dir, f), 'utf-8');
      expect(contenido, `${f} contiene la clave canario`).not.toContain(CANARIO);
    }
    delete process.env['ANTHROPIC_API_KEY'];
  });

  it('cancelación previa no deja course.config.yml en disco', () => {
    const ruta = join(dir, 'course.config.yml');
    const r = ejecutarOnboardScript({
      asignaturaId: 'ia',
      asignaturaNombre: 'IA',
      perfil: 'frontier',
      idioma: 'es-ES',
      rutaConfig: ruta,
      cancelar: true,
    });
    expect(r.configEscrita).toBe(false);
    expect(existsSync(ruta)).toBe(false);
  });
});

describe('generarLineasExport con claves ya presentes (C4)', () => {
  it('omite las claves que ya están definidas en el entorno', () => {
    const lineas = generarLineasExport('frontier', {
      ANTHROPIC_API_KEY: 'sk-ya-definida',
    });
    const todo = lineas.join('\n');
    expect(todo).not.toContain('ANTHROPIC_API_KEY');
    expect(todo).toContain('OPENAI_API_KEY');
  });

  it('devuelve lista vacía si todas las claves del perfil ya están', () => {
    const lineas = generarLineasExport('ollama', { OLLAMA_API_KEY: 'x' });
    expect(lineas).toHaveLength(0);
  });
});
