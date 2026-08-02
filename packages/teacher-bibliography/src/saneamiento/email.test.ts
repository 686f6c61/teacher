/**
 * @module @uni-686f6c61/teacher-bibliography/saneamiento/email.test
 *
 * Tests para validarEmailPolitePool. Cubre TM-BIB-05 (email opt-in) y
 * TM-BIB-11 (CRLF injection). El email NUNCA se loguea, sólo se valida
 * y se devuelve para construir el User-Agent.
 */

import { describe, expect, it } from 'vitest';
import { validarEmailPolitePool } from './email.js';

describe('validarEmailPolitePool', () => {
  it('acepta email simple bien formado', () => {
    expect(validarEmailPolitePool('contact@uni-686f6c61.dev')).toBe('contact@uni-686f6c61.dev');
  });

  it('acepta email con subdominios y caracteres permitidos', () => {
    expect(validarEmailPolitePool('rafael.benitez+bib@sparring.dev')).toBe(
      'rafael.benitez+bib@sparring.dev',
    );
  });

  it('rechaza CRLF injection devolviendo undefined (TM-BIB-11)', () => {
    expect(validarEmailPolitePool('a@b.com\r\nX-Inject: foo')).toBeUndefined();
  });

  it('rechaza CR solo', () => {
    expect(validarEmailPolitePool('a@b.com\rX')).toBeUndefined();
  });

  it('rechaza LF solo', () => {
    expect(validarEmailPolitePool('a@b.com\nX')).toBeUndefined();
  });

  it('rechaza caracteres de control', () => {
    expect(validarEmailPolitePool('a@b.com\x00')).toBeUndefined();
  });

  it('rechaza emails sin @', () => {
    expect(validarEmailPolitePool('no-arroba')).toBeUndefined();
  });

  it('rechaza emails con espacios', () => {
    expect(validarEmailPolitePool('a b@c.com')).toBeUndefined();
  });

  it('rechaza cadena vacía y undefined', () => {
    expect(validarEmailPolitePool('')).toBeUndefined();
    expect(validarEmailPolitePool(undefined)).toBeUndefined();
  });
});
