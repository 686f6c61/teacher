import { describe, expect, it } from 'vitest';
import {
  CATALOGO_MODELOS,
  ContadorPresupuestoSesion,
  crearDriver,
  crearDriverMock,
  crearRouter,
  FECHA_VERIFICACION_PRECIOS,
  PACKAGE_NAME,
  PACKAGE_VERSION,
  PERFILES,
  verificarHostOllama,
} from './index.js';

describe('@uni-686f6c61/teacher-llm-router (barrel público)', () => {
  it('expone el nombre y versión del paquete', () => {
    expect(PACKAGE_NAME).toBe('@uni-686f6c61/teacher-llm-router');
    expect(PACKAGE_VERSION).toBe('0.6.0');
  });

  it('expone la factory de drivers y el mock', () => {
    expect(typeof crearDriver).toBe('function');
    expect(typeof crearDriverMock).toBe('function');
  });

  it('expone el router y el contador de presupuesto', () => {
    expect(typeof crearRouter).toBe('function');
    expect(typeof ContadorPresupuestoSesion).toBe('function');
  });

  it('expone PERFILES y CATALOGO_MODELOS', () => {
    expect(PERFILES.A).toBeDefined();
    expect(CATALOGO_MODELOS.length).toBeGreaterThan(0);
  });

  it('expone FECHA_VERIFICACION_PRECIOS anclada', () => {
    expect(FECHA_VERIFICACION_PRECIOS).toBe('2026-05-11');
  });

  it('expone verificarHostOllama', () => {
    expect(typeof verificarHostOllama).toBe('function');
  });
});
