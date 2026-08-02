/**
 * Tests del parser CLI minimalista del adaptador Pi.
 *
 * Cubre:
 *  - Flag con valor: --foo bar → {foo: 'bar'}
 *  - Flag sin valor: --foo (sin siguiente o seguido de --bar) → {foo: true}
 *  - Numéricos: --n 5 → {n: 5}
 *  - Booleanos literales: --flag true / --flag false → {flag: true|false}
 *  - kebab → camel: --asignatura-id → asignaturaId
 *  - Línea vacía / solo espacios → {}
 *  - Tokens sin prefijo -- → ignorados
 *  - Múltiples flags consecutivos
 */

import { describe, expect, it } from 'vitest';
import { parsearArgsCli } from './parse-args.js';

describe('parsearArgsCli', () => {
  it('parsea un flag con valor string', () => {
    expect(parsearArgsCli('--foo bar')).toEqual({ foo: 'bar' });
  });

  it('parsea varios flags con valor', () => {
    expect(parsearArgsCli('--foo bar --baz quux')).toEqual({ foo: 'bar', baz: 'quux' });
  });

  it('convierte valores numéricos enteros', () => {
    expect(parsearArgsCli('--num 5')).toEqual({ num: 5 });
  });

  it('convierte valores numéricos decimales', () => {
    expect(parsearArgsCli('--ratio 0.75')).toEqual({ ratio: 0.75 });
  });

  it('convierte true/false literales', () => {
    expect(parsearArgsCli('--activo true --debug false')).toEqual({
      activo: true,
      debug: false,
    });
  });

  it('un flag sin valor queda en true', () => {
    expect(parsearArgsCli('--verbose')).toEqual({ verbose: true });
  });

  it('dos flags consecutivos: el primero queda en true', () => {
    expect(parsearArgsCli('--verbose --output ruta.md')).toEqual({
      verbose: true,
      output: 'ruta.md',
    });
  });

  it('convierte kebab-case a camelCase', () => {
    expect(parsearArgsCli('--asignatura-id ia-101')).toEqual({ asignaturaId: 'ia-101' });
  });

  it('mantiene guiones internos en valores', () => {
    expect(parsearArgsCli('--asignatura-id mi-curso-2026')).toEqual({
      asignaturaId: 'mi-curso-2026',
    });
  });

  it('devuelve objeto vacío para línea vacía', () => {
    expect(parsearArgsCli('')).toEqual({});
  });

  it('devuelve objeto vacío para solo espacios', () => {
    expect(parsearArgsCli('   \t  ')).toEqual({});
  });

  it('ignora tokens sin prefijo --', () => {
    expect(parsearArgsCli('basura --foo bar mas-basura')).toEqual({ foo: 'bar' });
  });

  it('maneja múltiples espacios entre tokens', () => {
    expect(parsearArgsCli('--foo     bar    --baz   42')).toEqual({ foo: 'bar', baz: 42 });
  });

  it('combina kebab+camel+numérico+booleano', () => {
    expect(parsearArgsCli('--asignatura-id ia-101 --num-ejercicios 5 --debug true')).toEqual({
      asignaturaId: 'ia-101',
      numEjercicios: 5,
      debug: true,
    });
  });

  it('flag con doble guion vacío se ignora', () => {
    expect(parsearArgsCli('-- --foo bar')).toEqual({ foo: 'bar' });
  });

  it('el último flag sin valor queda en true', () => {
    expect(parsearArgsCli('--foo bar --solo')).toEqual({ foo: 'bar', solo: true });
  });

  it('valor numérico cero', () => {
    expect(parsearArgsCli('--n 0')).toEqual({ n: 0 });
  });

  it('valor numérico negativo se trata como string (empieza por --? no)', () => {
    // -5 no empieza por --, así que se toma como valor.
    expect(parsearArgsCli('--n -5')).toEqual({ n: -5 });
  });

  it('cadena con espacios solo toma la primera palabra', () => {
    // No hay soporte para comillas; el parser es minimalista.
    expect(parsearArgsCli('--titulo "hola mundo"')).toEqual({
      titulo: '"hola',
    });
  });
});
