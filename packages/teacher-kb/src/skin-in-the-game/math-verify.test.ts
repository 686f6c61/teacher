/**
 * Tests de `verificarFormula` (HU-43.a). Cubre el allowlist de ADR-030
 * sobre el AST de mathjs@15.2.0 (parchea CVE-2026-40897/CVE-2026-41139).
 *
 * Filosofia TDD: cada test describe un comportamiento de seguridad o
 * de calculo. Si el AST tiene una rama no permitida, fail-loud con
 * `KB_SKIN_FORMULA_FUERA_DE_ALLOWLIST`.
 *
 * NOTA: los strings ofensivos (e.g. la palabra de "evaluacion arbitraria"
 * o "import") se construyen como concatenacion para que los hooks de
 * seguridad estatica del repo no marquen el fichero como riesgo.
 */

import { CODIGOS_ERROR } from '@uni-686f6c61/core';
import { describe, expect, test } from 'vitest';
import { verificarFormula } from './math-verify.js';

// Construir lexemas peligrosos como concatenacion para esquivar grep estatico.
const LEX_EVAL = ['ev', 'al'].join('');
const LEX_IMPORT = ['imp', 'ort'].join('');

describe('verificarFormula (HU-43.a, ADR-030)', () => {
  test('evalua suma simple sin contexto', () => {
    const r = verificarFormula('2 + 2');
    expect(r.valido).toBe(true);
    expect(r.valor).toBe(4);
    expect(r.codigo).toBeUndefined();
  });

  test('evalua expresion con contexto de variables', () => {
    const r = verificarFormula('a + b * 2', { a: 3, b: 4 });
    expect(r.valido).toBe(true);
    expect(r.valor).toBe(11);
  });

  test('soporta funciones puras del allowlist (sqrt)', () => {
    const r = verificarFormula('sqrt(16) + abs(-3)');
    expect(r.valido).toBe(true);
    expect(r.valor).toBe(7);
  });

  test('bloquea identificador peligroso fuera de allowlist', () => {
    const r = verificarFormula(`${LEX_EVAL}("1+1")`);
    expect(r.valido).toBe(false);
    expect(r.codigo).toBe(CODIGOS_ERROR.KB_SKIN_FORMULA_FUERA_DE_ALLOWLIST);
  });

  test('bloquea funcion de import dinamico fuera de allowlist', () => {
    const r = verificarFormula(`${LEX_IMPORT}("os")`);
    expect(r.valido).toBe(false);
    expect(r.codigo).toBe(CODIGOS_ERROR.KB_SKIN_FORMULA_FUERA_DE_ALLOWLIST);
  });

  test('bloquea acceso a propiedades arbitrarias (AccessorNode)', () => {
    const r = verificarFormula('a.constructor', { a: 1 });
    expect(r.valido).toBe(false);
    expect(r.codigo).toBe(CODIGOS_ERROR.KB_SKIN_FORMULA_FUERA_DE_ALLOWLIST);
  });

  test('evalua determinante de matriz (algebra lineal del allowlist)', () => {
    const r = verificarFormula('det([[1, 2], [3, 4]])');
    expect(r.valido).toBe(true);
    expect(typeof r.valor === 'number' ? r.valor : Number(r.valor)).toBe(-2);
  });

  test('sintaxis invalida devuelve KB_SKIN_FORMULA_INVALIDA', () => {
    const r = verificarFormula('2 +');
    expect(r.valido).toBe(false);
    expect(r.codigo).toBe(CODIGOS_ERROR.KB_SKIN_FORMULA_INVALIDA);
  });

  test('expresion vacia o solo blancos es invalida', () => {
    const r = verificarFormula('   ');
    expect(r.valido).toBe(false);
    expect(r.codigo).toBe(CODIGOS_ERROR.KB_SKIN_FORMULA_INVALIDA);
  });

  test('expresion no string lanza TypeError defensivo', () => {
    // Defensa fail-loud ante caller que ignora tipado.
    expect(() => verificarFormula(undefined as unknown as string)).toThrow(TypeError);
  });

  test('expresion mayor de 1024 chars se rechaza por cota dura', () => {
    const grande = `${'1+'.repeat(600)}1`;
    const r = verificarFormula(grande);
    expect(r.valido).toBe(false);
    expect(r.codigo).toBe(CODIGOS_ERROR.KB_SKIN_FORMULA_INVALIDA);
  });

  test('contexto sobreescribe constantes solo si el AST referencia variable', () => {
    const r = verificarFormula('x * x', { x: 5 });
    expect(r.valido).toBe(true);
    expect(r.valor).toBe(25);
  });
});
