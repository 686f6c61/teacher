/**
 * Tests de `verificarTabla` (HU-43.c). Parser de tablas Markdown +
 * verificacion numerica con `verificarFormula` (ADR-030) y deteccion
 * heuristica de relaciones implicitas.
 */

import { CODIGOS_ERROR } from '@uni-686f6c61/core';
import { describe, expect, test } from 'vitest';
import { verificarTabla } from './table-verify.js';

describe('verificarTabla (HU-43.c)', () => {
  test('tabla C=A+B con valores correctos devuelve ok=true sin errores', () => {
    const md = ['| A | B | C |', '|---|---|---|', '| 1 | 2 | 3 |', '| 5 | 7 | 12 |'].join('\n');
    const r = verificarTabla(md, [{ columna: 'C', formula: 'A + B' }]);
    expect(r.ok).toBe(true);
    expect(r.errores).toHaveLength(0);
    expect(r.needsReview).toBeFalsy();
  });

  test('fila con error reporta el indice y la diferencia', () => {
    const md = ['| A | B | C |', '|---|---|---|', '| 1 | 2 | 3 |', '| 4 | 5 | 99 |'].join('\n');
    const r = verificarTabla(md, [{ columna: 'C', formula: 'A + B' }]);
    expect(r.ok).toBe(false);
    expect(r.errores).toHaveLength(1);
    expect(r.errores[0]?.fila).toBe(1);
    expect(r.errores[0]?.columna).toBe('C');
    expect(r.errores[0]?.esperado).toBe(9);
    expect(r.errores[0]?.actual).toBe(99);
  });

  test('detecta relacion implicita [A+B] en la cabecera', () => {
    const md = [
      '| A | B | C [A+B] |',
      '|---|---|---------|',
      '| 1 | 2 | 3 |',
      '| 5 | 7 | 12 |',
    ].join('\n');
    const r = verificarTabla(md);
    expect(r.ok).toBe(true);
    expect(r.errores).toHaveLength(0);
  });

  test('sin reglas ni cabecera explicita marca needs_review', () => {
    const md = ['| col1 | col2 | col3 |', '|------|------|------|', '| 1    | 2    | 3    |'].join(
      '\n',
    );
    const r = verificarTabla(md);
    expect(r.ok).toBe(true);
    expect(r.needsReview).toBe(true);
  });

  test('tabla sin separador es invalida y devuelve error tipado', () => {
    const md = ['| A | B |', '| 1 | 2 |'].join('\n');
    const r = verificarTabla(md);
    expect(r.ok).toBe(false);
    expect(r.codigo).toBe(CODIGOS_ERROR.KB_SKIN_TABLA_INVALIDA);
  });

  test('tabla totalmente vacia es invalida', () => {
    const r = verificarTabla('');
    expect(r.ok).toBe(false);
    expect(r.codigo).toBe(CODIGOS_ERROR.KB_SKIN_TABLA_INVALIDA);
  });

  test('detecta relacion implicita por nombre de columna "total"', () => {
    const md = ['| precio | iva | total |', '|--------|-----|-------|', '| 100 | 21 | 121 |'].join(
      '\n',
    );
    const r = verificarTabla(md);
    expect(r.ok).toBe(true);
  });

  test('tolerancia numerica 1e-9 acepta 0.1 + 0.2 ≈ 0.3', () => {
    const md = ['| a | b | c |', '|---|---|---|', '| 0.1 | 0.2 | 0.3 |'].join('\n');
    const r = verificarTabla(md, [{ columna: 'c', formula: 'a + b' }]);
    expect(r.ok).toBe(true);
    expect(r.errores).toHaveLength(0);
  });

  test('celda no numerica en columna usada por la formula se ignora silenciosamente', () => {
    const md = ['| a | b | c |', '|---|---|---|', '| 1 | 2 | 3 |', '| x | 2 | 2 |'].join('\n');
    const r = verificarTabla(md, [{ columna: 'c', formula: 'a + b' }]);
    // La fila con 'x' no se evalua; solo cuenta la primera fila correcta.
    expect(r.ok).toBe(true);
  });
});
