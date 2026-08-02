/**
 * Tests del helper `crearDriverLlmDesdePerfil` y del cargador
 * productivo `cargadorChunksDesdeStore` (fase 11 F11-CLI + F11-K).
 *
 * Cubre:
 *   - Lectura del `profile.yml` global y construcción de un
 *     `DriverLLM` a partir del primer proveedor con `activo: true`.
 *   - Cargador productivo de chunks: BD presente devuelve los
 *     chunks de la asignatura; BD ausente devuelve `[]` (el handler
 *     propaga `GEN_CHUNKS_VACIOS`).
 *
 * Los tests NO contactan con ningún proveedor LLM real.
 */

import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { esErrorTipado } from '@uni-686f6c61/core';
import { abrirStore, insertarChunk, insertarSource } from '@uni-686f6c61/teacher-kb';
import { describe, expect, it } from 'vitest';
import { cargadorChunksDesdeStore, crearDriverLlmDesdePerfil } from './llm-runtime.js';

function escribirPerfil(rutaPerfil: string, yaml: string): void {
  mkdirSync(rutaPerfil.replace(/profile\.yml$/, ''), { recursive: true });
  writeFileSync(rutaPerfil, yaml, { mode: 0o600 });
}

describe('crearDriverLlmDesdePerfil — happy', () => {
  it('elige el primer proveedor activo y devuelve driver + modelo', () => {
    const dir = mkdtempSync(join(tmpdir(), 'llm-runtime-'));
    const rutaPerfil = join(dir, 'profile.yml');
    escribirPerfil(
      rutaPerfil,
      [
        'version: 1',
        'profesor:',
        '  nombre: Test',
        '  idioma: es-ES',
        'proveedores:',
        '  anthropic:',
        '    activo: true',
        '    env_var_clave: ANTHROPIC_API_KEY',
        '    modelo_default: claude-opus-4-7',
        'cifrado_reposo:',
        '  activado: false',
        '',
      ].join('\n'),
    );

    const r = crearDriverLlmDesdePerfil({ rutaPerfil });
    expect(r.driver.proveedor).toBe('anthropic');
    expect(r.modelo).toBe('claude-opus-4-7');
  });

  it('si el proveedor activo no declara modelo_default, devuelve un modelo placeholder estable', () => {
    const dir = mkdtempSync(join(tmpdir(), 'llm-runtime-'));
    const rutaPerfil = join(dir, 'profile.yml');
    escribirPerfil(
      rutaPerfil,
      [
        'version: 1',
        'profesor:',
        '  nombre: Test',
        '  idioma: es-ES',
        'proveedores:',
        '  anthropic:',
        '    activo: true',
        '    env_var_clave: ANTHROPIC_API_KEY',
        'cifrado_reposo:',
        '  activado: false',
        '',
      ].join('\n'),
    );

    const r = crearDriverLlmDesdePerfil({ rutaPerfil });
    expect(r.driver.proveedor).toBe('anthropic');
    expect(r.modelo.length).toBeGreaterThan(0);
  });

  it('carga credentials.env adyacente al perfil antes de devolver el driver', () => {
    const previo = process.env['ANTHROPIC_API_KEY'];
    delete process.env['ANTHROPIC_API_KEY'];
    try {
      const dir = mkdtempSync(join(tmpdir(), 'llm-runtime-'));
      const rutaPerfil = join(dir, 'profile.yml');
      escribirPerfil(
        rutaPerfil,
        [
          'version: 1',
          'profesor:',
          '  nombre: Test',
          '  idioma: es-ES',
          'proveedores:',
          '  anthropic:',
          '    activo: true',
          '    env_var_clave: ANTHROPIC_API_KEY',
          '    modelo_default: claude-opus-4-7',
          'cifrado_reposo:',
          '  activado: false',
          '',
        ].join('\n'),
      );
      writeFileSync(join(dir, 'credentials.env'), 'ANTHROPIC_API_KEY=cargada-desde-fichero\n', {
        mode: 0o600,
      });

      const r = crearDriverLlmDesdePerfil({ rutaPerfil });

      expect(r.driver.proveedor).toBe('anthropic');
      expect(process.env['ANTHROPIC_API_KEY']).toBe('cargada-desde-fichero');
    } finally {
      if (previo === undefined) delete process.env['ANTHROPIC_API_KEY'];
      else process.env['ANTHROPIC_API_KEY'] = previo;
    }
  });

  it('elige NaN y conserva qwen3.6 como modelo por defecto del servidor personalizado', () => {
    const previo = process.env['NAN_API_KEY'];
    delete process.env['NAN_API_KEY'];
    try {
      const dir = mkdtempSync(join(tmpdir(), 'llm-runtime-'));
      const rutaPerfil = join(dir, 'profile.yml');
      escribirPerfil(
        rutaPerfil,
        [
          'version: 1',
          'profesor:',
          '  nombre: Test',
          '  idioma: es-ES',
          'proveedores:',
          '  nan:',
          '    activo: true',
          '    env_var_clave: NAN_API_KEY',
          '    modelo_default: qwen3.6',
          '    base_url: https://api.nan.builders/v1',
          'cifrado_reposo:',
          '  activado: false',
          '',
        ].join('\n'),
      );
      writeFileSync(join(dir, 'credentials.env'), 'NAN_API_KEY=cargada-desde-fichero\n', {
        mode: 0o600,
      });

      const r = crearDriverLlmDesdePerfil({ rutaPerfil });

      expect(r.driver.proveedor).toBe('nan');
      expect(r.modelo).toBe('qwen3.6');
      expect(process.env['NAN_API_KEY']).toBe('cargada-desde-fichero');
    } finally {
      if (previo === undefined) delete process.env['NAN_API_KEY'];
      else process.env['NAN_API_KEY'] = previo;
    }
  });
});

describe('crearDriverLlmDesdePerfil — errores', () => {
  it('perfil ausente → KB_ONBOARD_PERFIL_GLOBAL_AUSENTE', () => {
    const dir = mkdtempSync(join(tmpdir(), 'llm-runtime-'));
    const rutaPerfil = join(dir, 'profile.yml');
    try {
      crearDriverLlmDesdePerfil({ rutaPerfil });
      throw new Error('debió fallar');
    } catch (e: unknown) {
      if (!esErrorTipado(e)) throw e;
      expect(e.codigo).toBe('KB_ONBOARD_PERFIL_GLOBAL_AUSENTE');
    }
  });

  it('perfil sin proveedores activos → KB_ONBOARD_PERFIL_GLOBAL_SIN_PROVEEDORES', () => {
    const dir = mkdtempSync(join(tmpdir(), 'llm-runtime-'));
    const rutaPerfil = join(dir, 'profile.yml');
    escribirPerfil(
      rutaPerfil,
      [
        'version: 1',
        'profesor:',
        '  nombre: Test',
        '  idioma: es-ES',
        'proveedores: {}',
        'cifrado_reposo:',
        '  activado: false',
        '',
      ].join('\n'),
    );
    try {
      crearDriverLlmDesdePerfil({ rutaPerfil });
      throw new Error('debió fallar');
    } catch (e: unknown) {
      if (!esErrorTipado(e)) throw e;
      expect(e.codigo).toBe('KB_ONBOARD_PERFIL_GLOBAL_SIN_PROVEEDORES');
    }
  });
});

// =====================================================================
// cargadorChunksDesdeStore — smoke del adaptador productivo (F11-K)
// =====================================================================

function escribirChunkSintetico(rutaBase: string, asignaturaId: string, n = 3): void {
  const dirAsig = join(rutaBase, asignaturaId);
  mkdirSync(dirAsig, { recursive: true });
  const ruta = join(dirAsig, 'store.db');
  const store = abrirStore({ ruta, dimEmbeddings: 384 });
  insertarSource(store, {
    id: 'src-smk',
    ruta: '/tmp/src-smk.pdf',
    tipo: 'pdf-digital',
    fingerprint: 'e'.repeat(64),
    fechaIngesta: '2026-05-13T10:00:00.000Z',
    status: 'indexed',
    metadata: {},
  });
  for (let i = 0; i < n; i++) {
    insertarChunk(store, {
      id: `c-${String(i).padStart(2, '0')}-${'x'.repeat(58)}`,
      sourceId: 'src-smk',
      chunkIdx: i,
      fingerprint: `${String(i).padStart(2, '0')}${'y'.repeat(62)}`,
      content: `Chunk sintético ${String(i + 1)} para el adaptador productivo.`,
      contentType: 'text',
      lang: 'es',
      needsReview: false,
      metadata: {},
      asignaturaId,
    });
  }
  store.cerrar();
}

describe('cargadorChunksDesdeStore — smoke adaptador productivo', () => {
  it('asignatura con 3 chunks ingeridos: el cargador devuelve los 3', async () => {
    const rutaBase = mkdtempSync(join(tmpdir(), 'cargador-chunks-'));
    escribirChunkSintetico(rutaBase, 'ia-101', 3);

    const cargador = cargadorChunksDesdeStore({ rutaBaseAsignaturas: rutaBase });
    const chunks = await cargador('ia-101');
    expect(chunks).toHaveLength(3);
    expect(chunks[0]?.texto).toContain('Chunk sintético 1');
  });

  it('asignatura inexistente (sin store.db): devuelve [] (no lanza)', async () => {
    const rutaBase = mkdtempSync(join(tmpdir(), 'cargador-chunks-'));
    const cargador = cargadorChunksDesdeStore({ rutaBaseAsignaturas: rutaBase });
    const chunks = await cargador('no-existe');
    expect(chunks).toEqual([]);
  });

  it('maxChunks acota el resultado', async () => {
    const rutaBase = mkdtempSync(join(tmpdir(), 'cargador-chunks-'));
    escribirChunkSintetico(rutaBase, 'ia-101', 10);
    const cargador = cargadorChunksDesdeStore({
      rutaBaseAsignaturas: rutaBase,
      maxChunks: 4,
    });
    const chunks = await cargador('ia-101');
    expect(chunks).toHaveLength(4);
  });
});
