import { describe, expect, it } from 'vitest';
import { PACKAGE_NAME, PACKAGE_VERSION } from './index.js';

describe('@uni-686f6c61/teacher-bibliography', () => {
  it('expone el nombre del paquete', () => {
    expect(PACKAGE_NAME).toBe('@uni-686f6c61/teacher-bibliography');
  });

  it('expone la versión 0.6.0', () => {
    expect(PACKAGE_VERSION).toBe('0.6.0');
  });
});
