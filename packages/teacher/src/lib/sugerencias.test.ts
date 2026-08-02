/**
 * Tests de `lib/sugerencias.ts` — "¿quisiste decir...?" (C2).
 */
import { describe, expect, it } from 'vitest';
import { sugerirParecido } from './sugerencias.js';

const CATALOGO = [
  'preparar-tema',
  'generar-vocabulario',
  'generar-laboratorio',
  'ingest',
  'status',
  'setup',
];

describe('sugerirParecido', () => {
  it('sugiere el comando a un carácter de distancia', () => {
    expect(sugerirParecido('preparar-temas', CATALOGO)).toBe('preparar-tema');
  });

  it('sugiere ante un error de tecleo interno', () => {
    expect(sugerirParecido('stauts', CATALOGO)).toBe('status');
  });

  it('no sugiere nada si la entrada no se parece a ningún comando', () => {
    expect(sugerirParecido('zzzzzzzz', CATALOGO)).toBeUndefined();
  });

  it('no sugiere para entradas vacías', () => {
    expect(sugerirParecido('', CATALOGO)).toBeUndefined();
  });

  it('prefiere la coincidencia más cercana', () => {
    expect(sugerirParecido('generar-vocabularios', CATALOGO)).toBe('generar-vocabulario');
  });
});
