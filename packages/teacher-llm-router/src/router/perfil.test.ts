import { ErrorTipado, type ProfesorConfig } from '@uni-686f6c61/core';
import { describe, expect, it } from 'vitest';
import { aProveedorModelo, PERFILES, resolverModelo, resolverPerfil } from './perfil.js';

function cfg(overrides: Partial<ProfesorConfig>): ProfesorConfig {
  return {
    schema_version: '1.0.0',
    idioma: 'es-ES',
    perfil: 'A',
    limites: { presupuesto_usd_max: 5 },
    ...overrides,
  } as ProfesorConfig;
}

describe('PERFILES (A/B/C del design 5.3)', () => {
  it('perfil A apunta a Anthropic + Voyage', () => {
    expect(PERFILES.A.reasoning_heavy).toBe('claude-opus-4-7');
    expect(PERFILES.A.embeddings).toBe('voyage-4-large');
  });

  it('perfil B usa Ollama Cloud para todo', () => {
    expect(PERFILES.B.reasoning_heavy).toBe('deepseek-v4-pro:cloud');
    expect(PERFILES.B.embeddings).toBe('snowflake-arctic-embed2:cloud');
  });

  it('perfil C es híbrido (Claude + Ollama)', () => {
    expect(PERFILES.C.reasoning_heavy).toBe('claude-opus-4-7');
    expect(PERFILES.C.reasoning_default).toBe('deepseek-v4-pro:cloud');
  });
});

describe('resolverPerfil', () => {
  it('devuelve perfil A literal sin overrides', () => {
    const p = resolverPerfil(cfg({ perfil: 'A' }));
    expect(p.reasoning_heavy).toBe('claude-opus-4-7');
  });

  it('aplica overrides sobre el perfil base', () => {
    const p = resolverPerfil(
      cfg({
        perfil: 'A',
        overrides: { reasoning_heavy: 'gpt-5.5' },
      }),
    );
    expect(p.reasoning_heavy).toBe('gpt-5.5');
    expect(p.reasoning_default).toBe('claude-sonnet-4-6');
  });

  it('lanza si perfil custom sin modelos', () => {
    expect(() => resolverPerfil(cfg({ perfil: 'custom' }))).toThrowError(ErrorTipado);
  });

  it('usa el perfil custom con modelos completos', () => {
    const p = resolverPerfil(
      cfg({
        perfil: 'custom',
        modelos: {
          embeddings: 'voyage-4-large',
          reasoning_heavy: 'gpt-5.5',
          reasoning_default: 'claude-sonnet-4-6',
          creative_cheap: 'claude-haiku-4-5',
          vision_ocr: 'gemini-3.1-pro',
        },
      }),
    );
    expect(p.reasoning_heavy).toBe('gpt-5.5');
  });
});

describe('aProveedorModelo', () => {
  it('infiere proveedor para modelos del catálogo', () => {
    expect(aProveedorModelo('claude-opus-4-7')).toEqual({
      provider: 'anthropic',
      model: 'claude-opus-4-7',
    });
    expect(aProveedorModelo('gpt-5.5').provider).toBe('openai');
    expect(aProveedorModelo('gemini-3.1-pro').provider).toBe('google');
  });

  it('infiere ollama-cloud por sufijo :cloud', () => {
    expect(aProveedorModelo('foo-bar:cloud').provider).toBe('ollama-cloud');
  });

  it('respeta ProveedorModelo si llega completo', () => {
    expect(aProveedorModelo({ provider: 'google', model: 'x' })).toEqual({
      provider: 'google',
      model: 'x',
    });
  });

  it('asume openrouter para modelos desconocidos sin pista', () => {
    expect(aProveedorModelo('zzz-modelo-fake').provider).toBe('openrouter');
  });
});

describe('resolverModelo', () => {
  it('resuelve la tarea contra el perfil', () => {
    const r = resolverModelo(PERFILES.A, 'reasoning_heavy');
    expect(r.model).toBe('claude-opus-4-7');
  });

  it('lanza si la tarea no está declarada', () => {
    // Perfil A no declara diagram_codegen.
    expect(() => resolverModelo(PERFILES.A, 'diagram_codegen')).toThrowError(ErrorTipado);
  });
});
