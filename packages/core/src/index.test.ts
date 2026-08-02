import { describe, expect, it } from 'vitest';
import {
  CODIGOS_ERROR,
  cargarConfig,
  crearEventBus,
  ErrorTipado,
  EVENTS,
  ejecutarProcesoSinShell,
  fingerprint,
  normalizarRAE,
  PACKAGE_NAME,
  PACKAGE_VERSION,
  ProfesorConfigSchema,
  parsearConfig,
} from './index.js';

describe('@uni-686f6c61/core (barrel público)', () => {
  it('expone el nombre y versión del paquete', () => {
    expect(PACKAGE_NAME).toBe('@uni-686f6c61/core');
    expect(PACKAGE_VERSION).toBe('0.6.0');
  });

  it('expone el catálogo de códigos de error y la clase ErrorTipado', () => {
    expect(CODIGOS_ERROR.CFG_INVALID).toBe('CFG_INVALID');
    const err = new ErrorTipado({ codigo: CODIGOS_ERROR.CFG_INVALID, mensaje: 'x' });
    expect(err.codigo).toBe('CFG_INVALID');
  });

  it('expone EVENTS y crearEventBus', () => {
    expect(EVENTS.MODULE_READY).toBe('MODULE_READY');
    expect(typeof crearEventBus().on).toBe('function');
  });

  it('expone ProfesorConfigSchema, cargarConfig y parsearConfig', () => {
    expect(typeof ProfesorConfigSchema.safeParse).toBe('function');
    expect(typeof cargarConfig).toBe('function');
    expect(typeof parsearConfig).toBe('function');
  });

  it('expone fingerprint y normalizarRAE', () => {
    expect(fingerprint('hola')).toHaveLength(64);
    expect(normalizarRAE('  CAFÉ ')).toBe('café');
  });

  it('expone ejecución de procesos sin shell', async () => {
    await expect(
      ejecutarProcesoSinShell(process.execPath, ['--version'], { stdio: 'pipe' }),
    ).resolves.toBe(0);
  });
});
