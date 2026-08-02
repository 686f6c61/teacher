/**
 * Tests de `extract/prioridad.ts`: resolución de conflictos por
 * especificidad (prereq > ejemplo_de > aplicacion_de > relacionado > contrasta_con).
 */

import { describe, expect, it } from 'vitest';
import type { AristaConcepto } from '../model.js';
import { ORDEN_ESPECIFICIDAD, resolverConflictos } from './prioridad.js';

function ar(source: string, target: string, kind: AristaConcepto['kind']): AristaConcepto {
  return { source, target, kind, score: 1 };
}

describe('extract/prioridad.ts -- ORDEN_ESPECIFICIDAD', () => {
  it('mantiene el orden documentado', () => {
    expect(ORDEN_ESPECIFICIDAD).toEqual([
      'prerequisito',
      'ejemplo_de',
      'aplicacion_de',
      'relacionado',
      'contrasta_con',
    ]);
  });
});

describe('extract/prioridad.ts -- resolverConflictos', () => {
  it('cuando no hay conflictos devuelve todas las aristas', () => {
    const aristas = [ar('a', 'b', 'prerequisito'), ar('c', 'd', 'relacionado')];
    expect(resolverConflictos(aristas)).toEqual(aristas);
  });

  it('entre prereq y relacionado para el mismo par gana prereq', () => {
    const aristas = [ar('a', 'b', 'relacionado'), ar('a', 'b', 'prerequisito')];
    const out = resolverConflictos(aristas);
    expect(out.length).toBe(1);
    expect(out[0].kind).toBe('prerequisito');
  });

  it('entre ejemplo_de y aplicacion_de gana ejemplo_de', () => {
    const aristas = [ar('a', 'b', 'aplicacion_de'), ar('a', 'b', 'ejemplo_de')];
    expect(resolverConflictos(aristas)[0].kind).toBe('ejemplo_de');
  });

  it('orden estable de pares (source, target) en la salida', () => {
    const aristas = [
      ar('b', 'c', 'relacionado'),
      ar('a', 'b', 'relacionado'),
      ar('a', 'c', 'relacionado'),
    ];
    const out = resolverConflictos(aristas);
    expect(out.map((a) => `${a.source}->${a.target}`)).toEqual(['a->b', 'a->c', 'b->c']);
  });
});
