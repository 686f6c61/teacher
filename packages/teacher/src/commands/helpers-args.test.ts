/**
 * Tests de `commands/helpers-args.ts` (C6 paso 1).
 */
import { describe, expect, it } from 'vitest';
import {
  flagActivado,
  leerListaStrings,
  leerNumero,
  leerNumeroEntero,
  leerString,
  quiereGexf,
  quiereHtml,
} from './helpers-args.js';

describe('lectores de argumentos', () => {
  it('leerString recorta y descarta vacíos', () => {
    expect(leerString({ a: '  hola  ' }, 'a')).toBe('hola');
    expect(leerString({ a: '   ' }, 'a')).toBeUndefined();
    expect(leerString({ a: 5 }, 'a')).toBeUndefined();
  });

  it('leerNumero acepta números y strings numéricos', () => {
    expect(leerNumero({ n: 7 }, 'n')).toBe(7);
    expect(leerNumero({ n: '7.5' }, 'n')).toBe(7.5);
    expect(leerNumero({ n: 'x' }, 'n')).toBeUndefined();
  });

  it('leerNumeroEntero exige entero positivo', () => {
    expect(leerNumeroEntero({ n: 3 }, 'n')).toBe(3);
    expect(leerNumeroEntero({ n: 3.5 }, 'n')).toBeUndefined();
    expect(leerNumeroEntero({ n: -1 }, 'n')).toBeUndefined();
  });

  it('leerListaStrings separa por comas y filtra vacíos', () => {
    expect(leerListaStrings({ t: 'Tema 1, Tema 2 ,' }, 't')).toEqual(['Tema 1', 'Tema 2']);
    expect(leerListaStrings({ t: ['a', 5, 'b'] }, 't')).toEqual(['a', 'b']);
  });

  it('flagActivado reconoce las formas habituales del CLI', () => {
    expect(flagActivado(true)).toBe(true);
    expect(flagActivado('1')).toBe(true);
    expect(flagActivado('true')).toBe(true);
    expect(flagActivado('')).toBe(true);
    expect(flagActivado('no')).toBe(false);
  });

  it('quiereHtml y quiereGexf combinan flags y formato', () => {
    expect(quiereHtml({ html: true })).toBe(true);
    expect(quiereHtml({ formato: 'md+html' })).toBe(true);
    expect(quiereHtml({})).toBe(false);
    expect(quiereGexf({ gephi: true })).toBe(true);
    expect(quiereGexf({ formato: 'html+gexf' })).toBe(true);
    expect(quiereGexf({})).toBe(false);
  });
});
