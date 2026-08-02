import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  compararVersiones,
  comprobarActualizacion,
  hashSha256Instalador,
  normalizarVersion,
  urlInstaladorParaTag,
  validarScriptInstalador,
  validarTagRelease,
} from './update.js';

let tmp: string | undefined;

afterEach(() => {
  if (tmp !== undefined) {
    rmSync(tmp, { recursive: true, force: true });
    tmp = undefined;
  }
});

function cachePath(): string {
  tmp = mkdtempSync(join(tmpdir(), 'teacher-update-test-'));
  return join(tmp, 'update-check.json');
}

function fetchRelease(tag: string): typeof globalThis.fetch {
  return (async () =>
    new Response(JSON.stringify({ tag_name: tag, html_url: `https://example.test/${tag}` }), {
      status: 200,
    })) as typeof globalThis.fetch;
}

describe('update', () => {
  it('normaliza tags semver', () => {
    expect(normalizarVersion('v0.2.1')).toBe('0.2.1');
    expect(normalizarVersion('0.2.1')).toBe('0.2.1');
    expect(normalizarVersion('v0.2')).toBeUndefined();
  });

  it('compara versiones semver', () => {
    expect(compararVersiones('0.2.0', '0.2.1')).toBe(-1);
    expect(compararVersiones('0.4.0', '0.2.9')).toBe(1);
    expect(compararVersiones('v0.2.1', '0.2.1')).toBe(0);
  });

  it('detecta una release nueva', async () => {
    const estado = await comprobarActualizacion({
      versionActual: '0.2.0',
      fetch: fetchRelease('v0.2.1'),
      cachePath: cachePath(),
    });
    expect(estado.ok).toBe(true);
    if (estado.ok) {
      expect(estado.disponible).toBe(true);
      expect(estado.tagName).toBe('v0.2.1');
      expect(estado.ultimaVersion).toBe('0.2.1');
    }
  });

  it('no marca actualización si ya está en la última release', async () => {
    const estado = await comprobarActualizacion({
      versionActual: '0.2.1',
      fetch: fetchRelease('v0.2.1'),
      cachePath: cachePath(),
    });
    expect(estado.ok).toBe(true);
    if (estado.ok) expect(estado.disponible).toBe(false);
  });

  it('valida tags de release semver para auto-actualización', () => {
    expect(validarTagRelease('v0.6.0')).toBe('v0.6.0');
    expect(validarTagRelease('0.6.0')).toBe('0.6.0');
    expect(() => validarTagRelease('main')).toThrow(/no válido/i);
    expect(() => validarTagRelease('v0.6.0;rm -rf /')).toThrow(/no válido/i);
  });

  it('valida la forma del script instalador', () => {
    const ok = [
      '#!/usr/bin/env bash',
      '# install-from-github.sh',
      'REPO_URL="https://github.com/686f6c61/teacher.git"',
      'echo teacher-cli',
    ].join('\n');
    expect(() => validarScriptInstalador(ok)).not.toThrow();
    expect(() => validarScriptInstalador('echo evil')).toThrow(/shebang/i);
    expect(() => validarScriptInstalador('#!/bin/bash\necho hola')).toThrow(/formato/i);
  });

  it('ancla el instalador al tag de la release (no a main)', () => {
    expect(urlInstaladorParaTag('v0.6.0')).toContain('/v0.6.0/install-from-github.sh');
    expect(urlInstaladorParaTag('v0.6.0')).not.toContain('/main/');
    expect(() => urlInstaladorParaTag('main')).toThrow(/no válido/i);
  });

  it('calcula SHA-256 estable del instalador', () => {
    const script = [
      '#!/usr/bin/env bash',
      '# install-from-github.sh',
      'REPO_URL="https://github.com/686f6c61/teacher.git"',
      'echo teacher-cli',
    ].join('\n');
    const h1 = hashSha256Instalador(script);
    const h2 = hashSha256Instalador(script);
    expect(h1).toMatch(/^[a-f0-9]{64}$/u);
    expect(h1).toBe(h2);
    expect(hashSha256Instalador(`${script}\n`)).not.toBe(h1);
  });
});
