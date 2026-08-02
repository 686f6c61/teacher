import { ErrorTipado } from '@uni-686f6c61/core';
import { describe, expect, it } from 'vitest';
import { verificarHostOllama } from './ollama-host-policy.js';

describe('verificarHostOllama (embeddings, ADR-008 v1.1)', () => {
  it('acepta hosts locales', () => {
    for (const h of [
      'http://localhost:11434',
      'http://127.0.0.1:11434',
      'http://[::1]:11434',
      'http://0.0.0.0:11434',
    ]) {
      expect(verificarHostOllama(h, undefined).esLocal).toBe(true);
    }
  });

  it('rechaza hosts remotos sin opt-in', () => {
    expect(() => verificarHostOllama('http://10.0.0.1', undefined)).toThrowError(ErrorTipado);
    expect(() => verificarHostOllama('http://metadata.google.internal/', undefined)).toThrowError(
      ErrorTipado,
    );
  });

  it('acepta hosts remotos con opt-in=1', () => {
    const r = verificarHostOllama('https://x.example.com', '1');
    expect(r.esLocal).toBe(false);
    expect(r.hostname).toBe('x.example.com');
  });

  it('lanza OLLAMA_HOST_INVALID si la URL no parsea', () => {
    try {
      verificarHostOllama('no-es-url', undefined);
      throw new Error('debió fallar');
    } catch (e: unknown) {
      expect(e).toBeInstanceOf(ErrorTipado);
      if (e instanceof ErrorTipado) {
        expect(e.codigo).toBe('OLLAMA_HOST_INVALID');
      }
    }
  });
});
