/**
 * @module @uni-686f6c61/teacher-bibliography/matching/similarity.test
 *
 * Tests TDD para Levenshtein y matching OpenAlex (D-5 del architecture).
 * Cubre casos frontera y casos adversariales (títulos truncados).
 */

import { describe, expect, it } from 'vitest';
import { apellidoDe, coincide, levenshtein, normalizarTitulo } from './similarity.js';

describe('levenshtein', () => {
  it('devuelve 0 para cadenas idénticas', () => {
    expect(levenshtein('abc', 'abc')).toBe(0);
  });

  it('devuelve la longitud cuando una de las cadenas está vacía', () => {
    expect(levenshtein('', 'abc')).toBe(3);
    expect(levenshtein('abc', '')).toBe(3);
  });

  it('cuenta sustituciones simples', () => {
    expect(levenshtein('kitten', 'sitting')).toBe(3);
  });

  it('cuenta inserciones y borrados', () => {
    expect(levenshtein('cat', 'cats')).toBe(1);
    expect(levenshtein('cats', 'cat')).toBe(1);
  });

  it('es simétrico', () => {
    const a = 'algoritmos cuánticos';
    const b = 'algoritmos quanticos';
    expect(levenshtein(a, b)).toBe(levenshtein(b, a));
  });
});

describe('normalizarTitulo', () => {
  it('pasa a minúsculas y elimina diacríticos', () => {
    expect(normalizarTitulo('Algoritmos Cuánticos')).toBe('algoritmos cuanticos');
  });

  it('elimina signos de puntuación y dobles espacios', () => {
    expect(normalizarTitulo('  Hola, ¿qué tal?  ')).toBe('hola que tal');
  });

  it('respeta números', () => {
    expect(normalizarTitulo('GPT-4 paper')).toBe('gpt 4 paper');
  });
});

describe('apellidoDe', () => {
  it('extrae los apellidos del formato "Apellido1 Apellido2, Nombre" (architecture D-5)', () => {
    expect(apellidoDe('García López, María')).toBe('garcia lopez');
  });

  it('extrae el último token cuando no hay coma', () => {
    expect(apellidoDe('María García')).toBe('garcia');
  });

  it('quita diacríticos y normaliza a minúsculas', () => {
    expect(apellidoDe('Ñu')).toBe('nu');
  });

  it('devuelve cadena vacía para entrada vacía', () => {
    expect(apellidoDe('')).toBe('');
  });
});

describe('coincide (OpenAlex matching, D-5)', () => {
  it('coincide cuando levenshtein ≤ 3 y hay un apellido común', () => {
    const ok = coincide(
      { titulo: 'Attention Is All You Need', autores: ['Vaswani'] },
      {
        tipo: 'article',
        titulo: 'Attention is All You Need',
        autores: [{ apellido: 'Vaswani', iniciales: 'A.' }],
        anio: 2017,
      },
    );
    expect(ok).toBe(true);
  });

  it('no coincide si el título dista más de 3', () => {
    const ok = coincide(
      { titulo: 'Attention', autores: ['Vaswani'] },
      {
        tipo: 'article',
        titulo: 'Attention Is All You Need',
        autores: [{ apellido: 'Vaswani', iniciales: 'A.' }],
        anio: 2017,
      },
    );
    expect(ok).toBe(false);
  });

  it('no coincide si ningún apellido es común', () => {
    const ok = coincide(
      { titulo: 'BERT', autores: ['Devlin'] },
      {
        tipo: 'article',
        titulo: 'BERT',
        autores: [{ apellido: 'Vaswani', iniciales: 'A.' }],
        anio: 2018,
      },
    );
    expect(ok).toBe(false);
  });

  it('coincide aunque haya ediciones tipográficas pequeñas (≤ 3)', () => {
    const ok = coincide(
      { titulo: 'Atention is all you need', autores: ['Vaswani'] },
      {
        tipo: 'article',
        titulo: 'Attention is all you need',
        autores: [{ apellido: 'Vaswani', iniciales: 'A.' }],
        anio: 2017,
      },
    );
    expect(ok).toBe(true);
  });
});
