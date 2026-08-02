import { describe, expect, it } from 'vitest';
import { construirManifiesto } from './registro.js';

describe('construirManifiesto', () => {
  it('crea un manifiesto con todos los campos requeridos', () => {
    const m = construirManifiesto('voyage-4-large', 1024, 'text');
    expect(m.modelo).toBe('voyage-4-large');
    expect(m.dim).toBe(1024);
    expect(m.familia).toBe('text');
    expect(m.generadoEn).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/);
  });

  it('respeta generadoEn explícito si se pasa', () => {
    const m = construirManifiesto('bge-m3', 1024, 'code', '2026-05-11T12:00:00.000Z');
    expect(m.generadoEn).toBe('2026-05-11T12:00:00.000Z');
  });
});
