/**
 * Test del wrapper imperativo `status` (no puro).
 *
 * Cubre el render por stdout del handler de status, sin
 * verificar contenido específico (eso lo cubre statusPuro).
 */
import { describe, expect, it } from 'vitest';
import status from './status.js';

describe('status (imperativo)', () => {
  it('devuelve un número como exit code', async () => {
    const code = await status({ perfil: 'ollama' });
    expect(typeof code).toBe('number');
    expect(Number.isInteger(code)).toBe(true);
  });
});
