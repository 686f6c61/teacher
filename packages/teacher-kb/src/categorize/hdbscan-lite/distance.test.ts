/**
 * Tests de distancia coseno y cache de pares ordenados.
 */

import { describe, expect, it } from 'vitest';
import { CacheDistancias, distanciaCoseno } from './distance.js';

describe('distanciaCoseno', () => {
  it('dos vectores identicos tienen distancia 0', () => {
    const a = [1, 0, 0];
    const b = [1, 0, 0];
    expect(distanciaCoseno(a, b)).toBeCloseTo(0, 10);
  });

  it('dos vectores ortogonales tienen distancia 1', () => {
    const a = [1, 0, 0];
    const b = [0, 1, 0];
    expect(distanciaCoseno(a, b)).toBeCloseTo(1, 10);
  });

  it('dos vectores opuestos tienen distancia 2', () => {
    const a = [1, 0, 0];
    const b = [-1, 0, 0];
    expect(distanciaCoseno(a, b)).toBeCloseTo(2, 10);
  });

  it('lanza si las dimensiones no coinciden', () => {
    expect(() => distanciaCoseno([1, 2], [1, 2, 3])).toThrow();
  });

  it('vector cero produce distancia 1 (convencion definida)', () => {
    const a = [0, 0, 0];
    const b = [1, 0, 0];
    expect(distanciaCoseno(a, b)).toBe(1);
  });

  it('es simetrica: d(a,b) === d(b,a)', () => {
    const a = [0.3, 0.4, 0.5, 0.7];
    const b = [0.2, 0.9, 0.1, 0.6];
    const d1 = distanciaCoseno(a, b);
    const d2 = distanciaCoseno(b, a);
    expect(d1).toBe(d2);
  });
});

describe('CacheDistancias', () => {
  it('almacena y recupera por par ordenado (i,j) con i<j', () => {
    const cache = new CacheDistancias(5);
    cache.set(2, 3, 0.5);
    expect(cache.get(2, 3)).toBe(0.5);
    expect(cache.get(3, 2)).toBe(0.5);
  });

  it('devuelve undefined si no esta cacheado', () => {
    const cache = new CacheDistancias(5);
    expect(cache.get(1, 2)).toBeUndefined();
  });

  it('rechaza pares con i===j', () => {
    const cache = new CacheDistancias(5);
    expect(() => cache.set(2, 2, 0.5)).toThrow();
    expect(() => cache.get(2, 2)).toThrow();
  });

  it('rechaza indices fuera de rango', () => {
    const cache = new CacheDistancias(5);
    expect(() => cache.set(-1, 2, 0.5)).toThrow();
    expect(() => cache.set(0, 5, 0.5)).toThrow();
  });
});
