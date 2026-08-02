/**
 * Tests de `lib/completions.ts` — autocompletado de shell (C3).
 */
import { describe, expect, it } from 'vitest';
import { generarCompletions } from './completions.js';

describe('generarCompletions', () => {
  it('genera un script bash con todos los comandos del catálogo', () => {
    const script = generarCompletions('bash', ['preparar-tema', 'ingest', 'status']);
    expect(script).toContain('complete');
    expect(script).toContain('preparar-tema');
    expect(script).toContain('ingest');
    expect(script).toContain('teacher');
  });

  it('genera un script zsh con compdef', () => {
    const script = generarCompletions('zsh', ['preparar-tema', 'status']);
    expect(script).toContain('#compdef teacher');
    expect(script).toContain('preparar-tema');
  });

  it('rechaza shells no soportadas', () => {
    expect(() => generarCompletions('fish' as never, ['x'])).toThrow(/bash|zsh/u);
  });
});
