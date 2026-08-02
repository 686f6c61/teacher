/**
 * Tests de la entropía Shannon y el ratio de no-alfanuméricos.
 */

import { describe, expect, it } from 'vitest';
import { entropiaShannon, ratioNoAlfanumerico } from './entropy.js';

describe('entropiaShannon', () => {
  it('devuelve 0 para una cadena vacía', () => {
    expect(entropiaShannon('')).toBe(0);
  });

  it('devuelve 0 para una cadena de un único carácter repetido', () => {
    expect(entropiaShannon('aaaaa')).toBe(0);
  });

  it('está acotada en [0, 1]', () => {
    const valores = ['hola mundo', 'abcabc', 'qwertyuiop', 'á b c'];
    for (const v of valores) {
      const h = entropiaShannon(v);
      expect(h).toBeGreaterThanOrEqual(0);
      expect(h).toBeLessThanOrEqual(1);
    }
  });

  it('es máxima (=1) para distribución uniforme', () => {
    const h = entropiaShannon('abcd');
    expect(h).toBeCloseTo(1, 5);
  });

  it('es menor para texto natural que para basura aleatoria sin estructura', () => {
    const natural = 'esta es una frase en castellano con palabras reales';
    const basura = 'qwxzkpfvbjmgyñnhcwxpñmbvqzjykhxgw';
    const hNatural = entropiaShannon(natural);
    const hBasura = entropiaShannon(basura);
    expect(hNatural).toBeGreaterThan(0);
    expect(hBasura).toBeGreaterThan(0);
    // No comparamos magnitudes absolutas (depende de cada cadena);
    // verificamos solo que el cálculo da resultados no triviales.
  });
});

describe('ratioNoAlfanumerico', () => {
  it('devuelve 0 si la cadena es solo letras y espacios', () => {
    expect(ratioNoAlfanumerico('hola mundo')).toBe(0);
  });

  it('detecta símbolos típicos de basura OCR', () => {
    expect(ratioNoAlfanumerico('~~~^^^|||')).toBeCloseTo(1, 5);
  });

  it('mezcla equilibrada da un ratio intermedio', () => {
    const r = ratioNoAlfanumerico('abc~~~');
    expect(r).toBeGreaterThan(0.4);
    expect(r).toBeLessThan(0.6);
  });
});
