/**
 * @file Tests T-CORE-05 y T-CORE-06: validarId.
 *
 * Formato canónico de identificador del PRD HU-18:
 *   <prefijo>-<numero>-<slug-rae>
 * - prefijo: minúsculas, alfanumérico (sin tildes ni signos).
 * - numero: secuencia de dígitos, mínimo 1.
 * - slug: minúsculas, dígitos y guiones; permite letras con tilde,
 *   eñe y diéresis (RAE).
 */

import { describe, expect, it } from 'vitest';
import { ErrorTipado } from '../errors/errores.js';
import { validarId } from './ids.js';

describe('validarId — formato <prefijo>-<numero>-<slug>', () => {
  it('acepta un id válido con slug ASCII', () => {
    expect(() => validarId('tema-001-introduccion', 'tema')).not.toThrow();
  });

  it('acepta tildes y eñes en el slug (RAE)', () => {
    expect(() => validarId('tema-002-introducción-año', 'tema')).not.toThrow();
  });

  it('acepta varios segmentos en el slug separados por guiones', () => {
    expect(() => validarId('pdf-101-fisica-clasica-mecanica', 'pdf')).not.toThrow();
  });

  it('rechaza si el prefijo no coincide con el esperado', () => {
    expect(() => validarId('pdf-101-mecanica', 'tema')).toThrowError(ErrorTipado);
  });

  it('rechaza ids sin número', () => {
    expect(() => validarId('tema--introduccion', 'tema')).toThrowError(ErrorTipado);
  });

  it('rechaza ids sin slug', () => {
    expect(() => validarId('tema-001', 'tema')).toThrowError(ErrorTipado);
    expect(() => validarId('tema-001-', 'tema')).toThrowError(ErrorTipado);
  });

  it('rechaza espacios en el id', () => {
    expect(() => validarId('tema-001-intro duccion', 'tema')).toThrowError(ErrorTipado);
  });

  it('rechaza mayúsculas en el slug', () => {
    expect(() => validarId('tema-001-Introduccion', 'tema')).toThrowError(ErrorTipado);
  });

  it('rechaza emojis y caracteres no soportados', () => {
    expect(() => validarId('tema-001-intro🎓', 'tema')).toThrowError(ErrorTipado);
  });

  it('el ErrorTipado lleva código ID_INVALIDO y el id en metadatos', () => {
    try {
      validarId('mal id', 'tema');
      throw new Error('debió fallar');
    } catch (e: unknown) {
      expect(e).toBeInstanceOf(ErrorTipado);
      if (e instanceof ErrorTipado) {
        expect(e.codigo).toBe('ID_INVALIDO');
        expect(e.metadatos['id']).toBe('mal id');
        expect(e.metadatos['prefijo']).toBe('tema');
      }
    }
  });
});
