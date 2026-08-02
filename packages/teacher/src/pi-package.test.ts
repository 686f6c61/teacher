import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

function leerJson<T>(url: URL): T {
  return JSON.parse(readFileSync(url, 'utf8')) as T;
}

describe('pi package manifest', () => {
  const packageJson = leerJson<{
    readonly keywords?: readonly string[];
    readonly pi?: { readonly extensions?: readonly string[]; readonly image?: string };
    readonly files?: readonly string[];
    readonly exports?: Record<string, unknown>;
    readonly publishConfig?: { readonly access?: string };
    readonly dependencies?: Record<string, string>;
    readonly devDependencies?: Record<string, string>;
    readonly peerDependencies?: Record<string, string>;
  }>(new URL('../package.json', import.meta.url));

  it('declara los metadatos mínimos que Pi espera para descubrir el paquete', () => {
    expect(packageJson.keywords).toContain('pi-package');
    expect(packageJson.pi?.extensions).toEqual(['./pi-extension/index.js']);
    expect(packageJson.files).toContain('pi-extension');
    expect(packageJson.publishConfig?.access).toBe('public');
  });

  it('exporta el entrypoint Pi y mantiene dependencias runtime en dependencies', () => {
    expect(packageJson.exports?.['./pi-extension']).toBe('./pi-extension/index.js');
    expect(packageJson.exports?.['./pi-extension/index.js']).toBe('./pi-extension/index.js');
    expect(packageJson.dependencies?.['@uni-686f6c61/teacher-kb']).toBeDefined();
    expect(packageJson.devDependencies?.['@uni-686f6c61/teacher-kb']).toBeUndefined();
  });

  it('no declara peer dependencies de Pi si el entrypoint no importa paquetes core de Pi', () => {
    const extensionSource = readFileSync(
      new URL('../pi-extension/index.js', import.meta.url),
      'utf8',
    );
    expect(extensionSource).not.toMatch(/from\s+['"]@earendil-works\/pi-coding-agent['"]/u);
    expect(extensionSource).not.toMatch(/from\s+['"]@earendil-works\/pi-agent-core['"]/u);
    expect(packageJson.peerDependencies?.['@earendil-works/pi-coding-agent']).toBeUndefined();
  });

  it('usa imports empaquetados y no rutas absolutas de desarrollo', () => {
    const extensionPath = fileURLToPath(new URL('../pi-extension/index.js', import.meta.url));
    const extensionSource = readFileSync(extensionPath, 'utf8');

    expect(extensionSource).toContain('../dist/commands/index.js');
    expect(extensionSource).not.toContain('__PROJECT_ROOT__');
    expect(extensionSource).not.toContain('~/.pi/agent/extensions');
  });
});
