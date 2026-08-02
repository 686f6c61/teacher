import { ErrorTipado } from '@uni-686f6c61/core';
import { describe, expect, it } from 'vitest';
import { verificarHostOllama, verificarHostOllamaCloud } from './ollama-host-policy.js';

describe('verificarHostOllama (ADR-008 v1.1)', () => {
  it('acepta host indefinido como local', () => {
    const r = verificarHostOllama(undefined, undefined);
    expect(r.esLocal).toBe(true);
    expect(r.hostname).toBe('localhost');
  });

  it('acepta localhost', () => {
    const r = verificarHostOllama('http://localhost:11434', undefined);
    expect(r.esLocal).toBe(true);
    expect(r.hostname).toBe('localhost');
  });

  it('acepta 127.0.0.1, ::1 y 0.0.0.0', () => {
    for (const h of ['http://127.0.0.1:11434', 'http://[::1]:11434', 'http://0.0.0.0:11434']) {
      const r = verificarHostOllama(h, undefined);
      expect(r.esLocal).toBe(true);
    }
  });

  it('rechaza host remoto sin UNI_ALLOW_REMOTE_OLLAMA=1', () => {
    const casos = [
      'http://8.8.8.8:11434',
      'http://10.0.0.5:11434',
      'http://169.254.169.254/latest/meta-data/',
      'http://metadata.google.internal/',
      'https://ollama.example.com:443',
    ];
    for (const host of casos) {
      try {
        verificarHostOllama(host, undefined);
        throw new Error(`debió rechazar: ${host}`);
      } catch (e: unknown) {
        expect(e).toBeInstanceOf(ErrorTipado);
        if (e instanceof ErrorTipado) {
          expect(e.codigo).toBe('OLLAMA_HOST_NOT_ALLOWED');
          // El mensaje no debe contener path/query/credentials, solo hostname.
          expect(e.message).not.toContain('latest/meta-data');
          expect(e.message).not.toContain('?');
        }
      }
    }
  });

  it('acepta host remoto con UNI_ALLOW_REMOTE_OLLAMA=1', () => {
    const r = verificarHostOllama('https://ollama.example.com', '1');
    expect(r.esLocal).toBe(false);
    expect(r.hostname).toBe('ollama.example.com');
  });

  it('lanza OLLAMA_HOST_INVALID para URL no parseable', () => {
    try {
      verificarHostOllama('no-es-una-url', undefined);
      throw new Error('debió rechazar');
    } catch (e: unknown) {
      expect(e).toBeInstanceOf(ErrorTipado);
      if (e instanceof ErrorTipado) {
        expect(e.codigo).toBe('OLLAMA_HOST_INVALID');
      }
    }
  });

  it('hostname se compara case-insensitive', () => {
    const r = verificarHostOllama('http://LocalHost:11434', undefined);
    expect(r.esLocal).toBe(true);
  });
});

describe('verificarHostOllamaCloud (fase 9, wizard /teacher:setup)', () => {
  it('acepta https://ollama.com sin host explícito', () => {
    const r = verificarHostOllamaCloud(undefined);
    expect(r.hostname).toBe('ollama.com');
    expect(r.esLocal).toBe(false);
  });

  it('acepta https://ollama.com', () => {
    const r = verificarHostOllamaCloud('https://ollama.com');
    expect(r.hostname).toBe('ollama.com');
  });

  it('rechaza http:// (fuerza https)', () => {
    try {
      verificarHostOllamaCloud('http://ollama.com');
      throw new Error('debió rechazar');
    } catch (e: unknown) {
      expect(e).toBeInstanceOf(ErrorTipado);
      if (e instanceof ErrorTipado) {
        expect(e.codigo).toBe('OLLAMA_HOST_NOT_ALLOWED');
      }
    }
  });

  it('rechaza 127.0.0.1 (la regla hard del wizard)', () => {
    try {
      verificarHostOllamaCloud('https://127.0.0.1');
      throw new Error('debió rechazar');
    } catch (e: unknown) {
      expect(e).toBeInstanceOf(ErrorTipado);
      if (e instanceof ErrorTipado) {
        expect(e.codigo).toBe('OLLAMA_HOST_NOT_ALLOWED');
      }
    }
  });

  it('rechaza localhost (la regla hard del wizard)', () => {
    try {
      verificarHostOllamaCloud('https://localhost');
      throw new Error('debió rechazar');
    } catch (e: unknown) {
      expect(e).toBeInstanceOf(ErrorTipado);
      if (e instanceof ErrorTipado) {
        expect(e.codigo).toBe('OLLAMA_HOST_NOT_ALLOWED');
      }
    }
  });

  it('rechaza ::1', () => {
    try {
      verificarHostOllamaCloud('https://[::1]');
      throw new Error('debió rechazar');
    } catch (e: unknown) {
      expect(e).toBeInstanceOf(ErrorTipado);
      if (e instanceof ErrorTipado) {
        expect(e.codigo).toBe('OLLAMA_HOST_NOT_ALLOWED');
      }
    }
  });

  it('rechaza un dominio aparentemente similar (ollama.attacker.com)', () => {
    try {
      verificarHostOllamaCloud('https://ollama.attacker.com');
      throw new Error('debió rechazar');
    } catch (e: unknown) {
      expect(e).toBeInstanceOf(ErrorTipado);
      if (e instanceof ErrorTipado) {
        expect(e.codigo).toBe('OLLAMA_HOST_NOT_ALLOWED');
      }
    }
  });

  it('rechaza URL malformada', () => {
    try {
      verificarHostOllamaCloud('no es url');
      throw new Error('debió rechazar');
    } catch (e: unknown) {
      expect(e).toBeInstanceOf(ErrorTipado);
      if (e instanceof ErrorTipado) {
        expect(e.codigo).toBe('OLLAMA_HOST_INVALID');
      }
    }
  });
});
