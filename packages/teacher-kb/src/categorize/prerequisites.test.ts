/**
 * Tests de detectarPrerequisitos: TF-IDF overlap + retrieval cruzado +
 * rotura de ciclos. Determinista, sin LLM, sin aleatoriedad.
 */

import { describe, expect, it } from 'vitest';
import { detectarPrerequisitos } from './prerequisites.js';

describe('detectarPrerequisitos', () => {
  it('produce un array vacio si no hay temas', () => {
    const r = detectarPrerequisitos({ temas: [] });
    expect(r).toEqual([]);
  });

  it('produce un array vacio con un solo tema', () => {
    const r = detectarPrerequisitos({
      temas: [{ id: 't1', textosChunks: ['logica proposicional'] }],
    });
    expect(r).toEqual([]);
  });

  it('es determinista: dos llamadas con el mismo input producen el mismo output', () => {
    const temas = [
      { id: 't1', textosChunks: ['logica proposicional fundamentos premisa conclusion regla'] },
      { id: 't2', textosChunks: ['logica de predicados fundamentos premisa cuantificador'] },
      { id: 't3', textosChunks: ['teoria de conjuntos definicion union interseccion'] },
    ];
    const r1 = detectarPrerequisitos({ temas, umbral: 0.0 });
    const r2 = detectarPrerequisitos({ temas, umbral: 0.0 });
    expect(r1).toEqual(r2);
  });

  it('detecta una arista cuando los temas comparten terminos clave (overlap alto)', () => {
    const temas = [
      {
        id: 'tA',
        textosChunks: [
          'logica proposicional premisa conclusion regla axioma deduccion',
          'logica proposicional premisa conclusion regla axioma deduccion',
        ],
      },
      {
        id: 'tB',
        textosChunks: [
          'logica proposicional premisa conclusion regla axioma demostracion teorema',
          'logica proposicional premisa conclusion regla axioma demostracion teorema',
        ],
      },
    ];
    const r = detectarPrerequisitos({ temas, umbral: 0.1 });
    expect(r.length).toBeGreaterThanOrEqual(1);
    const arista = r[0];
    expect(arista).toBeDefined();
    expect(arista?.score).toBeGreaterThan(0);
    expect(['hard', 'soft', 'related']).toContain(arista?.kind);
  });

  it('descarta aristas por debajo del umbral', () => {
    const temas = [
      { id: 't1', textosChunks: ['alfa beta gamma delta epsilon zeta eta'] },
      { id: 't2', textosChunks: ['mu nu xi omicron pi rho sigma'] },
      { id: 't3', textosChunks: ['rojo amarillo verde naranja morado azul gris'] },
    ];
    const r = detectarPrerequisitos({ temas, umbral: 0.5 });
    expect(r).toEqual([]);
  });

  it('produce al menos un caso positivo y un caso negativo (PRD)', () => {
    const temas = [
      { id: 'tA', textosChunks: ['matrices vectores algebra lineal sistemas ecuaciones'] },
      { id: 'tB', textosChunks: ['matrices vectores algebra lineal subespacios transformaciones'] },
      { id: 'tC', textosChunks: ['biologia molecular celula adn proteinas mitocondria'] },
    ];
    const r = detectarPrerequisitos({ temas, umbral: 0.1 });
    const ab = r.find(
      (a) =>
        (a.origenTemaId === 'tA' && a.prerequisitoTemaId === 'tB') ||
        (a.origenTemaId === 'tB' && a.prerequisitoTemaId === 'tA'),
    );
    expect(ab).toBeDefined();
    const conC = r.find((a) => a.origenTemaId === 'tC' || a.prerequisitoTemaId === 'tC');
    expect(conC).toBeUndefined();
  });

  it('rompe ciclos eliminando la arista de menor score', () => {
    const temas = [
      { id: 'tA', textosChunks: ['alpha beta gamma delta epsilon zeta '.repeat(3)] },
      { id: 'tB', textosChunks: ['beta gamma delta epsilon zeta eta '.repeat(3)] },
      { id: 'tC', textosChunks: ['gamma delta epsilon zeta eta theta '.repeat(3)] },
    ];
    const r = detectarPrerequisitos({ temas, umbral: 0.0 });
    const adyacencia = new Map<string, Set<string>>();
    for (const a of r) {
      if (!adyacencia.has(a.origenTemaId)) adyacencia.set(a.origenTemaId, new Set());
      adyacencia.get(a.origenTemaId)?.add(a.prerequisitoTemaId);
    }
    function tieneCiclo(): boolean {
      const visitando = new Set<string>();
      const visitado = new Set<string>();
      function dfs(n: string): boolean {
        if (visitando.has(n)) return true;
        if (visitado.has(n)) return false;
        visitando.add(n);
        const vecinos = adyacencia.get(n);
        if (vecinos !== undefined) {
          for (const v of vecinos) if (dfs(v)) return true;
        }
        visitando.delete(n);
        visitado.add(n);
        return false;
      }
      for (const n of adyacencia.keys()) if (dfs(n)) return true;
      return false;
    }
    expect(tieneCiclo()).toBe(false);
  });

  it('score esta en [0, 1]', () => {
    const temas = [
      { id: 'a', textosChunks: ['alpha beta gamma'] },
      { id: 'b', textosChunks: ['beta gamma delta'] },
    ];
    const r = detectarPrerequisitos({ temas, umbral: 0 });
    for (const a of r) {
      expect(a.score).toBeGreaterThanOrEqual(0);
      expect(a.score).toBeLessThanOrEqual(1);
    }
  });
});
