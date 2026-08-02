import { ErrorTipado } from '@uni-686f6c61/core';
import { describe, expect, it } from 'vitest';
import { cumpleTierMinimo, tierDe, verificarTierMinimo } from './minimum_tier.js';

describe('minimum_tier', () => {
  it('tierDe lee el catálogo', () => {
    expect(tierDe('claude-opus-4-7')).toBe('frontier');
    expect(tierDe('claude-haiku-4-5')).toBe('cheap');
  });

  it('tierDe asume cheap si el modelo no está en catálogo', () => {
    expect(tierDe('fake-modelo')).toBe('cheap');
  });

  it('cumpleTierMinimo verifica orden cheap < balanced < frontier', () => {
    expect(cumpleTierMinimo('claude-opus-4-7', 'frontier')).toBe(true);
    expect(cumpleTierMinimo('claude-sonnet-4-6', 'frontier')).toBe(false);
    expect(cumpleTierMinimo('claude-sonnet-4-6', 'balanced')).toBe(true);
    expect(cumpleTierMinimo('claude-haiku-4-5', 'balanced')).toBe(false);
  });

  it('verificarTierMinimo lanza LLM_TIER_INSUFICIENTE cuando no se cumple', () => {
    try {
      verificarTierMinimo('claude-haiku-4-5', 'frontier');
      throw new Error('debió fallar');
    } catch (e: unknown) {
      expect(e).toBeInstanceOf(ErrorTipado);
      if (e instanceof ErrorTipado) {
        expect(e.codigo).toBe('LLM_TIER_INSUFICIENTE');
      }
    }
  });

  it('verificarTierMinimo no lanza cuando minimo es undefined', () => {
    expect(() => verificarTierMinimo('claude-haiku-4-5', undefined)).not.toThrow();
  });
});
