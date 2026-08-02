/**
 * Tests de `lib/env.ts` -- cierre TM-SLASH-03 (API key leak).
 *
 * Reglas duras:
 *  - El módulo NO expone getter del valor de la clave.
 *  - Solo expone `obtenerEstadoClave(nombre)` y `tieneClavesParaPerfil()`.
 *  - El estado es 'OK' | 'ausente' (sin enmascarado).
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  CLAVES_API_CONOCIDAS,
  obtenerEstadoClave,
  resumenClaves,
  tieneClavesParaPerfil,
} from './env.js';

describe('env.ts', () => {
  let snapshot: NodeJS.ProcessEnv;

  beforeEach(() => {
    snapshot = { ...process.env };
  });

  afterEach(() => {
    process.env = snapshot;
  });

  it('NO exporta getter del valor de la clave (API pública mínima)', async () => {
    const mod = await import('./env.js');
    // Cualquier export que devuelva un string que parezca clave es brecha.
    const exportados = Object.keys(mod).sort();
    expect(exportados).toEqual(
      [
        'CLAVES_API_CONOCIDAS',
        'obtenerEstadoClave',
        'resumenClaves',
        'tieneClavesParaPerfil',
      ].sort(),
    );
  });

  it('obtenerEstadoClave devuelve "OK" si la env var está definida y no vacía', () => {
    process.env.ANTHROPIC_API_KEY = 'sk-prueba-123';
    expect(obtenerEstadoClave('ANTHROPIC_API_KEY')).toBe('OK');
  });

  it('obtenerEstadoClave devuelve "ausente" si la env var no está definida', () => {
    delete process.env.ANTHROPIC_API_KEY;
    expect(obtenerEstadoClave('ANTHROPIC_API_KEY')).toBe('ausente');
  });

  it('obtenerEstadoClave devuelve "ausente" si la env var está vacía', () => {
    process.env.ANTHROPIC_API_KEY = '';
    expect(obtenerEstadoClave('ANTHROPIC_API_KEY')).toBe('ausente');
  });

  it('obtenerEstadoClave NUNCA devuelve el valor, ni enmascarado', () => {
    process.env.ANTHROPIC_API_KEY = 'sk-test-PARANOICO-CANARIO-123';
    const estado = obtenerEstadoClave('ANTHROPIC_API_KEY');
    expect(estado).not.toContain('sk-');
    expect(estado).not.toContain('PARANOICO');
    expect(estado).not.toContain('***');
  });

  it('tieneClavesParaPerfil("frontier") exige Anthropic + OpenAI + Google (B5: GOOGLE_API_KEY)', () => {
    process.env.ANTHROPIC_API_KEY = 'x';
    process.env.OPENAI_API_KEY = 'x';
    process.env.GOOGLE_API_KEY = 'x';
    process.env.VOYAGE_API_KEY = 'x';
    expect(tieneClavesParaPerfil('frontier')).toBe(true);
    delete process.env.ANTHROPIC_API_KEY;
    expect(tieneClavesParaPerfil('frontier')).toBe(false);
  });

  it('tieneClavesParaPerfil("ollama") exige solo OLLAMA_API_KEY', () => {
    delete process.env.ANTHROPIC_API_KEY;
    delete process.env.OPENAI_API_KEY;
    process.env.OLLAMA_API_KEY = 'ollama-prueba';
    expect(tieneClavesParaPerfil('ollama')).toBe(true);
  });

  it('tieneClavesParaPerfil("nan") exige solo NAN_API_KEY', () => {
    delete process.env.ANTHROPIC_API_KEY;
    delete process.env.OLLAMA_API_KEY;
    delete process.env.NAN_API_KEY;
    expect(tieneClavesParaPerfil('nan')).toBe(false);
    process.env.NAN_API_KEY = 'nan-prueba';
    expect(tieneClavesParaPerfil('nan')).toBe(true);
  });

  it('tieneClavesParaPerfil("hybrid") exige Anthropic + Voyage', () => {
    delete process.env.ANTHROPIC_API_KEY;
    delete process.env.VOYAGE_API_KEY;
    expect(tieneClavesParaPerfil('hybrid')).toBe(false);
    process.env.ANTHROPIC_API_KEY = 'x';
    process.env.VOYAGE_API_KEY = 'x';
    expect(tieneClavesParaPerfil('hybrid')).toBe(true);
  });

  it('resumenClaves devuelve la lista de estados sin valores', () => {
    process.env.ANTHROPIC_API_KEY = 'sk-canario';
    delete process.env.OPENAI_API_KEY;
    const resumen = resumenClaves();
    expect(resumen.ANTHROPIC_API_KEY).toBe('OK');
    expect(resumen.OPENAI_API_KEY).toBe('ausente');
    // No debe haber ningún valor en el resumen
    const json = JSON.stringify(resumen);
    expect(json).not.toContain('sk-canario');
  });

  it('CLAVES_API_CONOCIDAS incluye las variables canónicas (B5: GOOGLE_API_KEY no GEMINI_API_KEY)', () => {
    expect(CLAVES_API_CONOCIDAS).toContain('ANTHROPIC_API_KEY');
    expect(CLAVES_API_CONOCIDAS).toContain('OPENAI_API_KEY');
    expect(CLAVES_API_CONOCIDAS).toContain('GOOGLE_API_KEY');
    expect(CLAVES_API_CONOCIDAS).toContain('NAN_API_KEY');
    expect(CLAVES_API_CONOCIDAS).toContain('VOYAGE_API_KEY');
    expect(CLAVES_API_CONOCIDAS).toContain('OLLAMA_API_KEY');
    expect(CLAVES_API_CONOCIDAS as ReadonlyArray<string>).not.toContain('OLLAMA_HOST');
    // GEMINI_API_KEY ya NO está en la lista canónica (cierre TD-CRED-01).
    expect(CLAVES_API_CONOCIDAS as ReadonlyArray<string>).not.toContain('GEMINI_API_KEY');
  });
});
