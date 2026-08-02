import { describe, expect, it } from 'vitest';
import {
  KIND_SESION_VALIDOS,
  PACKAGE_NAME,
  PACKAGE_VERSION,
  UMBRALES_HUECOS_DEFECTO,
} from './index.js';

describe('@uni-686f6c61/teacher-calendar', () => {
  it('expone el nombre del paquete', () => {
    expect(PACKAGE_NAME).toBe('@uni-686f6c61/teacher-calendar');
  });

  it('expone la versión del paquete 0.6.0', () => {
    expect(PACKAGE_VERSION).toBe('0.6.0');
  });

  it('reexporta constantes de dominio de calendario', () => {
    expect(KIND_SESION_VALIDOS.length).toBeGreaterThan(0);
    expect(UMBRALES_HUECOS_DEFECTO).toBeTypeOf('object');
  });
});
