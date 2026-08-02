import { describe, expect, it } from 'vitest';
import { MAX_EXPRESION_CHARS, PACKAGE_NAME, PACKAGE_VERSION } from './index.js';

describe('@uni-686f6c61/teacher-skins', () => {
  it('expone el nombre del paquete', () => {
    expect(PACKAGE_NAME).toBe('@uni-686f6c61/teacher-skins');
  });

  it('expone la versión del paquete 0.6.0', () => {
    expect(PACKAGE_VERSION).toBe('0.6.0');
  });

  it('reexporta la API de verificación de fórmulas', () => {
    expect(MAX_EXPRESION_CHARS).toBeGreaterThan(0);
  });
});
