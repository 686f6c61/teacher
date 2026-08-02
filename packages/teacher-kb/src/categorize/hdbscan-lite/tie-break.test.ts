/**
 * Tests de la política única de desempate de HDBSCAN-lite.
 * Garantiza determinismo bit a bit entre MST y extracción.
 */

import { describe, expect, it } from 'vitest';
import { compararCandidatos, EPS_TIE } from './tie-break.js';

describe('compararCandidatos - politica unica de desempate', () => {
  it('si las distancias difieren mas de EPS_TIE, gana la menor', () => {
    const a = { distancia: 1.0, idxMin: 5, idxMax: 6 };
    const b = { distancia: 2.0, idxMin: 0, idxMax: 1 };
    expect(compararCandidatos(a, b)).toBe(-1);
    expect(compararCandidatos(b, a)).toBe(1);
  });

  it('si distancias dentro de EPS_TIE, gana el de menor idxMin', () => {
    const a = { distancia: 1.0, idxMin: 5, idxMax: 7 };
    const b = { distancia: 1.0 + EPS_TIE / 2, idxMin: 3, idxMax: 6 };
    expect(compararCandidatos(a, b)).toBe(1);
    expect(compararCandidatos(b, a)).toBe(-1);
  });

  it('si idxMin empata, gana el de menor idxMax', () => {
    const a = { distancia: 1.0, idxMin: 3, idxMax: 8 };
    const b = { distancia: 1.0, idxMin: 3, idxMax: 5 };
    expect(compararCandidatos(a, b)).toBe(1);
    expect(compararCandidatos(b, a)).toBe(-1);
  });

  it('si todo empata, devuelve 0', () => {
    const a = { distancia: 1.0, idxMin: 3, idxMax: 5 };
    const b = { distancia: 1.0, idxMin: 3, idxMax: 5 };
    expect(compararCandidatos(a, b)).toBe(0);
  });

  it('EPS_TIE es 1e-12 (politica fija)', () => {
    expect(EPS_TIE).toBe(1e-12);
  });

  it('ordenacion estable: array.sort produce resultado consistente', () => {
    const candidatos = [
      { distancia: 2.0, idxMin: 1, idxMax: 5 },
      { distancia: 1.0, idxMin: 3, idxMax: 7 },
      { distancia: 1.0, idxMin: 0, idxMax: 4 },
      { distancia: 1.0, idxMin: 0, idxMax: 2 },
    ];
    const ordenados = [...candidatos].sort(compararCandidatos);
    expect(ordenados[0]?.idxMax).toBe(2);
    expect(ordenados[1]?.idxMax).toBe(4);
    expect(ordenados[2]?.idxMin).toBe(3);
    expect(ordenados[3]?.distancia).toBe(2.0);
  });
});
