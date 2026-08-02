/**
 * Tests de `mermaid.ts`: render Mermaid + escape entidades (TM-GRAPH-01).
 *
 * Cubre los 5 adversariales del threat model §6:
 *   - <script>alert(1)</script>
 *   - "><img onerror=...>
 *   - ] y [ -> sustituido por entidad
 *   - salto de línea físico -> <br/>
 *   - label de 200 chars -> truncado a 80 + elipsis
 *
 * Determinismo: dos llamadas con el mismo grafo devuelven el mismo string.
 */

import { describe, expect, it } from 'vitest';
import { escapeMermaidLabel, renderCurso, renderizarMermaid, renderTema } from './mermaid.js';
import type { AristaConcepto, Concepto, Grafo } from './model.js';

function nodo(id: string, label: string): Concepto {
  return { id, label, definicion: 'def', chunkIds: [], topicId: 't1' };
}

function arista(source: string, target: string, kind: AristaConcepto['kind']): AristaConcepto {
  return { source, target, kind, score: 1 };
}

describe('mermaid.ts -- escapeMermaidLabel (TM-GRAPH-01)', () => {
  it('escapa & primero (no doble-escapado)', () => {
    expect(escapeMermaidLabel('a & b')).toBe('a &amp; b');
    expect(escapeMermaidLabel('&lt;')).toBe('&amp;lt;');
  });

  it('escapa < > " \' a entidades HTML', () => {
    const salida = escapeMermaidLabel('<script>alert(1)</script>');
    expect(salida).not.toContain('<');
    expect(salida).not.toContain('>');
    expect(salida).toContain('&lt;');
    expect(salida).toContain('&gt;');
  });

  it('escapa "><img onerror=...> sin caracteres literales peligrosos', () => {
    const salida = escapeMermaidLabel('"><img onerror=alert(1)>');
    expect(salida).not.toContain('"');
    expect(salida).not.toContain('<');
    expect(salida).not.toContain('>');
    expect(salida).toContain('&quot;');
    expect(salida).toContain('&lt;');
  });

  it('escapa [ ] ( ) { } | ` \\ a entidades', () => {
    const salida = escapeMermaidLabel('f(x) = [1, 2] | {3}');
    expect(salida).not.toMatch(/[[\]()|{}]/);
  });

  it('saltos de línea \\n se transforman en <br/>', () => {
    const salida = escapeMermaidLabel('a\nb');
    expect(salida).toContain('<br/>');
    expect(salida).not.toContain('\n');
  });

  it('controles \\x00-\\x1F (excepto \\n) se eliminan', () => {
    const salida = escapeMermaidLabel('a\x00b\x07c\x1Bd');
    expect(salida).toBe('abcd');
  });

  it('trunca a 80 chars DESPUÉS del escape', () => {
    // 100 caracteres de "a" -> tras escape sigue siendo 100. Trunca a 80.
    const entrada = 'a'.repeat(100);
    const salida = escapeMermaidLabel(entrada);
    expect(salida.length).toBeLessThanOrEqual(80);
    expect(salida.endsWith('...')).toBe(true);
  });

  it('cuando se trunca, no parte una entidad HTML por la mitad', () => {
    // Construir un label donde el corte naive caería sobre '&amp;'.
    const entrada = `${'a'.repeat(76)}&xy`; // 79 chars -> escape & a "&amp;" -> 83 -> trunca
    const salida = escapeMermaidLabel(entrada);
    expect(salida.length).toBeLessThanOrEqual(80);
    // Si terminó con elipsis, no debe haber `&` huérfano sin terminar.
    if (salida.endsWith('...')) {
      // La parte antes de la elipsis no acaba con un `&` ni con `&am` parcial.
      const antes = salida.slice(0, -3);
      expect(antes).not.toMatch(/&[a-zA-Z]*$/);
    }
  });
});

describe('mermaid.ts -- renderTema (flowchart TB)', () => {
  it('grafo vacío produce flowchart TB con sólo el header', () => {
    const out = renderTema({ nodos: [], aristas: [] });
    expect(out).toContain('flowchart TB');
  });

  it('un nodo simple', () => {
    const out = renderTema({ nodos: [nodo('n1', 'Grafo')], aristas: [] });
    expect(out).toContain('flowchart TB');
    expect(out).toContain('n1["Grafo"]');
  });

  it('label hostil con <script> queda sin caracteres literales <', () => {
    const out = renderTema({
      nodos: [nodo('n1', '<script>alert(1)</script>')],
      aristas: [],
    });
    // El header sí contiene "flowchart". Lo que comprobamos es que no haya
    // <script> literal en el cuerpo: el escape produce &lt;script&gt;.
    expect(out).not.toMatch(/<script/);
    expect(out).toContain('&lt;script&gt;');
  });

  it('arista prerequisito renderiza n1 -->|prereq| n2', () => {
    const out = renderTema({
      nodos: [nodo('n1', 'A'), nodo('n2', 'B')],
      aristas: [arista('n1', 'n2', 'prerequisito')],
    });
    expect(out).toContain('n1 -->|prereq| n2');
  });

  it('normaliza IDs con guiones para que Mermaid pueda renderizarlos', () => {
    const out = renderTema({
      nodos: [
        nodo('tema-06-aprendizaje-supervisado', 'Tema 6'),
        nodo('arbol-de-decision', 'Árbol de decisión'),
      ],
      aristas: [arista('tema-06-aprendizaje-supervisado', 'arbol-de-decision', 'relacionado')],
    });
    expect(out).toContain('tema_06_aprendizaje_supervisado["Tema 6"]');
    expect(out).toContain('arbol_de_decision["Árbol de decisión"]');
    expect(out).toContain('tema_06_aprendizaje_supervisado ---|relacionado| arbol_de_decision');
    expect(out).not.toContain('tema-06-aprendizaje-supervisado');
  });

  it('resuelve colisiones al normalizar IDs distintos', () => {
    const out = renderTema({
      nodos: [nodo('a-b', 'A'), nodo('a_b', 'B')],
      aristas: [arista('a-b', 'a_b', 'relacionado')],
    });
    expect(out).toContain('a_b["A"]');
    expect(out).toContain('a_b_2["B"]');
    expect(out).toContain('a_b ---|relacionado| a_b_2');
  });

  it('determinismo: dos invocaciones devuelven el mismo string', () => {
    const grafo: Grafo = {
      nodos: [nodo('b', 'B'), nodo('a', 'A')],
      aristas: [arista('a', 'b', 'relacionado')],
    };
    expect(renderTema(grafo)).toBe(renderTema(grafo));
  });
});

describe('mermaid.ts -- renderCurso (graph LR)', () => {
  it('emite graph LR solo con aristas prerequisito', () => {
    const grafo: Grafo = {
      nodos: [nodo('a', 'A'), nodo('b', 'B')],
      aristas: [arista('a', 'b', 'prerequisito'), arista('a', 'b', 'relacionado')],
    };
    const out = renderCurso(grafo);
    expect(out).toContain('graph LR');
    expect(out).toContain('a -->|prereq| b');
    // No aparece la arista de tipo relacionado en curso.
    expect(out).not.toContain('|relacionado|');
  });
});

describe('mermaid.ts -- renderizarMermaid (alias)', () => {
  it('por defecto usa scope tema (flowchart TB)', () => {
    const out = renderizarMermaid({ nodos: [], aristas: [] });
    expect(out).toContain('flowchart TB');
  });

  it('con scope=curso usa graph LR', () => {
    const out = renderizarMermaid({ nodos: [], aristas: [] }, { scope: 'curso' });
    expect(out).toContain('graph LR');
  });
});
