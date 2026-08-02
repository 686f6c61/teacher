/**
 * Tests de `formatearResumenSetup` (fase 10 B4, cierre TD-UX-RESUMEN-01).
 */

import { describe, expect, it } from 'vitest';
import type { ResultadoSetup } from './setup.js';
import { formatearResumenSetup } from './setup-summary.js';

function resultadoBase(): ResultadoSetup {
  return {
    perfilEscrito: true,
    credencialesGuardadas: false,
    rutaPdfsConfigurada: false,
    cifradoActivado: false,
    handshakeOk: false,
    proveedoresConfigurados: [],
    advertencias: [],
  };
}

describe('formatearResumenSetup', () => {
  it('caso vacío: muestra la cabecera y "Sin proveedores configurados"', () => {
    const r = formatearResumenSetup(resultadoBase());
    expect(r).toContain('RESUMEN DE CONFIGURACIÓN');
    expect(r).toContain('Sin proveedores configurados');
  });

  it('caso con 1 proveedor: muestra fila tabular con modelo y env var', () => {
    const resultado: ResultadoSetup = {
      ...resultadoBase(),
      proveedoresConfigurados: [
        {
          proveedor: 'anthropic',
          modeloDefault: 'claude-opus-4-7',
          envVarClave: 'ANTHROPIC_API_KEY',
        },
      ],
    };
    const r = formatearResumenSetup(resultado);
    expect(r).toContain('anthropic');
    expect(r).toContain('claude-opus-4-7');
    expect(r).toContain('ANTHROPIC_API_KEY');
  });

  it('caso con varios proveedores: lista todos en orden', () => {
    const resultado: ResultadoSetup = {
      ...resultadoBase(),
      proveedoresConfigurados: [
        {
          proveedor: 'anthropic',
          modeloDefault: 'claude-opus-4-7',
          envVarClave: 'ANTHROPIC_API_KEY',
        },
        {
          proveedor: 'google',
          modeloDefault: 'gemini-3-flash-preview',
          envVarClave: 'GOOGLE_API_KEY',
        },
      ],
    };
    const r = formatearResumenSetup(resultado);
    const idxA = r.indexOf('anthropic');
    const idxG = r.indexOf('google');
    expect(idxA).toBeGreaterThan(-1);
    expect(idxG).toBeGreaterThan(idxA);
  });

  it('refleja estado del cifrado (Activado/Desactivado)', () => {
    const activado = formatearResumenSetup({ ...resultadoBase(), cifradoActivado: true });
    expect(activado).toContain('Cifrado reposo:');
    expect(activado.toLowerCase()).toContain('activado');
    const desactivado = formatearResumenSetup({ ...resultadoBase(), cifradoActivado: false });
    expect(desactivado.toLowerCase()).toContain('desactivado');
  });

  it('refleja estado de la verificación de conexión', () => {
    const ok = formatearResumenSetup({
      ...resultadoBase(),
      handshakeOk: true,
      proveedoresConfigurados: [
        {
          proveedor: 'anthropic',
          modeloDefault: 'claude-haiku-4-5',
          envVarClave: 'ANTHROPIC_API_KEY',
        },
      ],
    });
    expect(ok).toContain('Verificación:');
    expect(ok).toContain('OK');
    const fallo = formatearResumenSetup({
      ...resultadoBase(),
      handshakeOk: false,
      proveedoresConfigurados: [
        {
          proveedor: 'anthropic',
          modeloDefault: 'claude-haiku-4-5',
          envVarClave: 'ANTHROPIC_API_KEY',
        },
      ],
    });
    expect(fallo).toContain('Verificación:');
    // Sin "OK" cuando handshakeOk=false.
    expect(/Verificación:\s+OK/.test(fallo)).toBe(false);
  });

  it('refleja credentials.env guardado o no', () => {
    const guardado = formatearResumenSetup({ ...resultadoBase(), credencialesGuardadas: true });
    expect(guardado).toContain('Credenciales:');
    expect(guardado.toLowerCase()).toContain('guardadas');
    const no = formatearResumenSetup({ ...resultadoBase(), credencialesGuardadas: false });
    expect(no.toLowerCase()).toContain('no guardadas');
  });

  it('refleja la ruta de PDFs configurada o no', () => {
    const con = formatearResumenSetup({
      ...resultadoBase(),
      rutaPdfsConfigurada: true,
      rutaPdfsResuelta: '/home/profesor/UNIPRO',
    });
    expect(con).toContain('Carpeta PDFs:');
    expect(con).toContain('/home/profesor/UNIPRO');
    const sin = formatearResumenSetup({ ...resultadoBase(), rutaPdfsConfigurada: false });
    expect(sin).toContain('Carpeta PDFs:');
    expect(sin.toLowerCase()).toContain('no configurada');
  });

  it('caso sin handshake (handshakeOk=false sin proveedores): NO muestra fila Verificación', () => {
    const r = formatearResumenSetup(resultadoBase());
    expect(r.includes('Verificación:')).toBe(false);
  });
});
