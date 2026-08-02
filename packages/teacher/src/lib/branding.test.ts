import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  ASCII_OWNER,
  CLI_TAGLINE_CORTA,
  CLI_VERSION,
  formatearMarcaCli,
  GITHUB_OWNER,
  GITHUB_REPO,
} from './branding.js';

describe('branding CLI', () => {
  it('muestra usuario, versión y propósito', () => {
    const marca = formatearMarcaCli();
    expect(marca).toBe(ASCII_OWNER);
    expect(marca).toContain(`v${CLI_VERSION}`);
    expect(marca).toContain(CLI_TAGLINE_CORTA);
    expect(marca).toContain(`${GITHUB_OWNER} / ${GITHUB_REPO}`);
    expect(marca).not.toContain('   666');
  });

  it('mantiene la versión sincronizada con CHANGELOG.md', () => {
    const changelog = readFileSync(new URL('../../../../CHANGELOG.md', import.meta.url), 'utf8');
    expect(changelog).toContain(`## ${CLI_VERSION} -`);
  });
});
