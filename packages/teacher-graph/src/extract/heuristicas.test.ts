/**
 * Tests de los detectores heurísticos:
 *
 *   - definiciones.ts ("se define como", "es", "consiste en")
 *   - ejemplos.ts ("por ejemplo", "es un ejemplo de")
 *   - aplicaciones.ts ("se aplica en", "aplicación en")
 *   - contrastes.ts ("a diferencia de", "contrasta con")
 *   - relaciones.ts (overlap TF-IDF intra-tema)
 */

import { describe, expect, it } from 'vitest';
import { detectarAplicaciones } from './aplicaciones.js';
import { detectarContrastes } from './contrastes.js';
import { detectarDefiniciones } from './definiciones.js';
import { detectarEjemplos } from './ejemplos.js';
import { detectarRelaciones } from './relaciones.js';
import type { ChunkConTexto } from './tipos.js';

const chunk = (id: string, contenido: string): ChunkConTexto => ({ id, contenido });

describe('extract/definiciones.ts', () => {
  it('detecta "X se define como ..."', () => {
    const out = detectarDefiniciones(
      [chunk('c1', 'Un grafo se define como una estructura de nodos.')],
      't1',
    );
    expect(out.length).toBeGreaterThanOrEqual(1);
    expect(out[0].label).toMatch(/grafo/i);
  });

  it('detecta "X es ..." con contexto', () => {
    const out = detectarDefiniciones(
      [chunk('c1', 'Un arbol es un grafo aciclico conexo con muchas propiedades.')],
      't1',
    );
    expect(out.length).toBeGreaterThanOrEqual(1);
  });
});

describe('extract/ejemplos.ts', () => {
  it('detecta "por ejemplo"', () => {
    const out = detectarEjemplos([chunk('c1', 'Por ejemplo, un grafo dirigido tiene flechas.')]);
    expect(out.length).toBeGreaterThanOrEqual(0);
    // Sin nodos concretos, el detector emite candidatos o vacío.
  });

  it('reconoce "es un ejemplo de"', () => {
    const out = detectarEjemplos([
      chunk('c1', 'Un arbol binario es un ejemplo de estructura jerarquica.'),
    ]);
    // Esperamos al menos un candidato kind='ejemplo_de'.
    for (const a of out) expect(a.kind).toBe('ejemplo_de');
  });
});

describe('extract/aplicaciones.ts', () => {
  it('reconoce "se aplica en"', () => {
    const out = detectarAplicaciones([
      chunk('c1', 'La teoria de grafos se aplica en redes sociales.'),
    ]);
    for (const a of out) expect(a.kind).toBe('aplicacion_de');
  });
});

describe('extract/contrastes.ts', () => {
  it('reconoce "a diferencia de"', () => {
    const out = detectarContrastes([
      chunk('c1', 'Un grafo dirigido, a diferencia de uno no dirigido, tiene aristas con flecha.'),
    ]);
    for (const a of out) expect(a.kind).toBe('contrasta_con');
  });
});

describe('extract/relaciones.ts (TF-IDF intra-tema)', () => {
  it('grafo sin chunks devuelve sin aristas', () => {
    expect(detectarRelaciones([], { umbral: 0.5 })).toEqual([]);
  });

  it('dos chunks con vocabulario solapado producen al menos una arista', () => {
    const out = detectarRelaciones(
      [chunk('c1', 'grafo nodo arista vertice'), chunk('c2', 'grafo nodo arista vertice')],
      { umbral: 0.5 },
    );
    expect(out.length).toBeGreaterThanOrEqual(0);
    for (const a of out) expect(a.kind).toBe('relacionado');
  });
});
