/**
 * Tests del tagged union de las 9 acciones (HU-40).
 */

import { describe, expect, it } from 'vitest';
import {
  AccionClusterSchema,
  AccionPrerequisitoSchema,
  DecisionTaxonomiaSchema,
} from './actions.js';

describe('AccionClusterSchema', () => {
  it('acepta aceptar', () => {
    const r = AccionClusterSchema.safeParse({ kind: 'aceptar', topicId: 'tema-01-x' });
    expect(r.success).toBe(true);
  });

  it('acepta renombrar con nuevoTitulo', () => {
    const r = AccionClusterSchema.safeParse({
      kind: 'renombrar',
      topicId: 'tema-01-x',
      nuevoTitulo: 'logica de predicados',
    });
    expect(r.success).toBe(true);
  });

  it('rechaza renombrar sin nuevoTitulo', () => {
    const r = AccionClusterSchema.safeParse({ kind: 'renombrar', topicId: 'tema-01-x' });
    expect(r.success).toBe(false);
  });

  it('acepta fusionar_con', () => {
    const r = AccionClusterSchema.safeParse({
      kind: 'fusionar_con',
      topicIdOrigen: 'tema-01-x',
      topicIdDestino: 'tema-02-y',
    });
    expect(r.success).toBe(true);
  });

  it('acepta dividir_en con >=2 subClusters', () => {
    const r = AccionClusterSchema.safeParse({
      kind: 'dividir_en',
      topicId: 'tema-01-x',
      divisiones: [
        { titulo: 'parte uno', chunkIds: ['c1'] },
        { titulo: 'parte dos', chunkIds: ['c2'] },
      ],
    });
    expect(r.success).toBe(true);
  });

  it('rechaza dividir_en con 1 sola division', () => {
    const r = AccionClusterSchema.safeParse({
      kind: 'dividir_en',
      topicId: 'tema-01-x',
      divisiones: [{ titulo: 'parte', chunkIds: ['c1'] }],
    });
    expect(r.success).toBe(false);
  });

  it('acepta descartar', () => {
    const r = AccionClusterSchema.safeParse({ kind: 'descartar', topicId: 'tema-01-x' });
    expect(r.success).toBe(true);
  });

  it('acepta reasignar_chunks', () => {
    const r = AccionClusterSchema.safeParse({
      kind: 'reasignar_chunks',
      topicIdOrigen: 'tema-01-x',
      topicIdDestino: 'tema-02-y',
      chunkIds: ['c1'],
    });
    expect(r.success).toBe(true);
  });
});

describe('AccionPrerequisitoSchema', () => {
  it('acepta confirmar', () => {
    const r = AccionPrerequisitoSchema.safeParse({
      kind: 'confirmar',
      topicId: 'tema-01',
      prereqId: 'tema-02',
    });
    expect(r.success).toBe(true);
  });

  it('acepta quitar', () => {
    const r = AccionPrerequisitoSchema.safeParse({
      kind: 'quitar',
      topicId: 'tema-01',
      prereqId: 'tema-02',
    });
    expect(r.success).toBe(true);
  });

  it('acepta añadir con kind', () => {
    const r = AccionPrerequisitoSchema.safeParse({
      kind: 'anadir',
      topicId: 'tema-01',
      prereqId: 'tema-02',
      prereqKind: 'hard',
    });
    expect(r.success).toBe(true);
  });

  it('rechaza añadir con kind invalido', () => {
    const r = AccionPrerequisitoSchema.safeParse({
      kind: 'anadir',
      topicId: 'tema-01',
      prereqId: 'tema-02',
      prereqKind: 'mortal',
    });
    expect(r.success).toBe(false);
  });
});

describe('DecisionTaxonomiaSchema', () => {
  it('acepta cualquier accion de cluster o prerequisito', () => {
    const r1 = DecisionTaxonomiaSchema.safeParse({ kind: 'aceptar', topicId: 'tema-01' });
    expect(r1.success).toBe(true);
    const r2 = DecisionTaxonomiaSchema.safeParse({
      kind: 'quitar',
      topicId: 'tema-01',
      prereqId: 'tema-02',
    });
    expect(r2.success).toBe(true);
  });
});
