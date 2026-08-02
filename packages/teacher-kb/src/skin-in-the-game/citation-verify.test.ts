/**
 * Tests de `verificarCitas` (HU-43.d). Parser regex de referencias
 * internas + lookup contra un store con interfaces `topics`/`chunks`.
 */

import { describe, expect, test } from 'vitest';
import { type StoreCitas, verificarCitas } from './citation-verify.js';

function crearStoreFalso(topicsExistentes: ReadonlyArray<string>): StoreCitas {
  return {
    topics: {
      existe(id: string): boolean {
        return topicsExistentes.includes(id);
      },
    },
    chunks: {
      buscarPorSeccion(_path: string): ReadonlyArray<{ readonly id: string }> {
        return [];
      },
    },
  };
}

describe('verificarCitas (HU-43.d)', () => {
  test('cita tema resuelta no aparece en no-resueltas', () => {
    const store = crearStoreFalso(['tema-01', 'tema-02']);
    const r = verificarCitas('Como ya vimos (ver tema-01), la teoria se aplica.', store);
    expect(r.ok).toBe(true);
    expect(r.citasNoResueltas).toHaveLength(0);
  });

  test('tema inexistente queda como cita no resuelta', () => {
    const store = crearStoreFalso(['tema-01']);
    const r = verificarCitas('Esto se explica en (ver tema-99).', store);
    expect(r.ok).toBe(false);
    expect(r.citasNoResueltas).toHaveLength(1);
    expect(r.citasNoResueltas[0]?.tipo).toBe('tema');
    expect(r.citasNoResueltas[0]?.ref).toBe('tema-99');
  });

  test('texto sin citas devuelve ok=true y arrays vacios', () => {
    const store = crearStoreFalso([]);
    const r = verificarCitas('Texto plano sin referencias internas.', store);
    expect(r.ok).toBe(true);
    expect(r.citasNoResueltas).toHaveLength(0);
    expect(r.citasAmbiguas).toHaveLength(0);
  });

  test('menciones a figuras del PDF no convierten una cita textual en fallo', () => {
    const store = crearStoreFalso([]);
    const r = verificarCitas('Fragmento literal: "Figura 6. Ejemplo real de nodos."', store);
    expect(r.ok).toBe(true);
    expect(r.citasNoResueltas).toHaveLength(0);
  });

  test('ignora IDs de tema dentro de bloques Mermaid o codigo', () => {
    const store = crearStoreFalso([]);
    const r = verificarCitas(
      [
        '```mermaid',
        'flowchart TB',
        '  tema-99-nodo["Nodo interno del grafo"]',
        '```',
        'El diagrama anterior solo usa identificadores tecnicos.',
      ].join('\n'),
      store,
    );
    expect(r.ok).toBe(true);
    expect(r.citasNoResueltas).toHaveLength(0);
  });

  test('no interpreta slugs de entrega como citas a tema', () => {
    const store = crearStoreFalso([]);
    const r = verificarCitas('Entrega alumno-demo-lab-tema-06 evaluada con rubrica.', store);
    expect(r.ok).toBe(true);
    expect(r.citasNoResueltas).toHaveLength(0);
  });

  test('reconoce formato [tema-XX] entre corchetes', () => {
    const store = crearStoreFalso(['tema-03']);
    const r = verificarCitas('Ver [tema-03] para mas detalles.', store);
    expect(r.ok).toBe(true);
  });

  test('reconoce formato (cf. tema-XX)', () => {
    const store = crearStoreFalso(['tema-05']);
    const r = verificarCitas('Cf. tema-05 ofrece una vision general.', store);
    expect(r.ok).toBe(true);
  });

  test('referencia a seccion 3.2 sin chunks devuelve cita no resuelta', () => {
    const store: StoreCitas = {
      topics: { existe: () => false },
      chunks: { buscarPorSeccion: () => [] },
    };
    const r = verificarCitas('Vease seccion 3.2 para los axiomas.', store);
    expect(r.ok).toBe(false);
    expect(r.citasNoResueltas.some((c) => c.tipo === 'seccion' && c.ref === '3.2')).toBe(true);
  });

  test('referencia a seccion con chunks la marca como resuelta', () => {
    const store: StoreCitas = {
      topics: { existe: () => false },
      chunks: { buscarPorSeccion: (path) => (path === '3.2' ? [{ id: 'c-1' }] : []) },
    };
    const r = verificarCitas('Vease seccion 3.2 para los axiomas.', store);
    expect(r.ok).toBe(true);
  });

  test('multiples citas en un texto se reportan independientemente', () => {
    const store = crearStoreFalso(['tema-01']);
    const r = verificarCitas('Ver tema-01 y tambien tema-99 y tema-77.', store);
    expect(r.citasNoResueltas).toHaveLength(2);
    expect(r.citasNoResueltas.map((c) => c.ref).sort()).toEqual(['tema-77', 'tema-99']);
  });

  test('texto vacio devuelve ok=true', () => {
    const store = crearStoreFalso([]);
    const r = verificarCitas('', store);
    expect(r.ok).toBe(true);
  });

  test('rechaza texto no string con TypeError', () => {
    const store = crearStoreFalso([]);
    expect(() => verificarCitas(undefined as unknown as string, store)).toThrow(TypeError);
  });
});
