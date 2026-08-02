/**
 * Tests del orquestador de prompts: recoge decisiones del profesor tema
 * por tema usando el UiPort (mock en tests, inquirer en runtime real).
 */

import { describe, expect, it } from 'vitest';
import { recogerDecisionesInteractivas } from './prompts.js';
import { crearUiMock } from './ui.js';

describe('recogerDecisionesInteractivas', () => {
  it('devuelve una decision por tema en modo aceptar', async () => {
    const ui = crearUiMock(['aceptar', 'aceptar']);
    const decisiones = await recogerDecisionesInteractivas({
      ui,
      temas: [
        {
          id: 'tema-01',
          titulo: 't1',
          descripcion: 'd1',
          chunksRepresentativos: [],
          prerequisitos: [],
        },
        {
          id: 'tema-02',
          titulo: 't2',
          descripcion: 'd2',
          chunksRepresentativos: [],
          prerequisitos: [],
        },
      ],
    });
    expect(decisiones.length).toBe(2);
    expect(decisiones[0]?.kind).toBe('aceptar');
    expect(decisiones[1]?.kind).toBe('aceptar');
  });

  it('renombrar pide el nuevo titulo via input', async () => {
    const ui = crearUiMock(['renombrar', 'logica de predicados']);
    const decisiones = await recogerDecisionesInteractivas({
      ui,
      temas: [
        {
          id: 'tema-01',
          titulo: 't1',
          descripcion: 'd1',
          chunksRepresentativos: [],
          prerequisitos: [],
        },
      ],
    });
    expect(decisiones.length).toBe(1);
    expect(decisiones[0]).toEqual({
      kind: 'renombrar',
      topicId: 'tema-01',
      nuevoTitulo: 'logica de predicados',
    });
  });

  it('descartar es directo', async () => {
    const ui = crearUiMock(['descartar']);
    const decisiones = await recogerDecisionesInteractivas({
      ui,
      temas: [
        {
          id: 'tema-01',
          titulo: 't1',
          descripcion: 'd1',
          chunksRepresentativos: [],
          prerequisitos: [],
        },
      ],
    });
    expect(decisiones[0]).toEqual({ kind: 'descartar', topicId: 'tema-01' });
  });

  it('fusionar_con pide el clusterId destino con select sobre los otros temas', async () => {
    // ui mock: [accion(tema-01)='fusionar_con', topicIdDestino='tema-02',
    //          accion(tema-02)='aceptar']
    const ui = crearUiMock(['fusionar_con', 'tema-02', 'aceptar']);
    const decisiones = await recogerDecisionesInteractivas({
      ui,
      temas: [
        {
          id: 'tema-01',
          titulo: 't1',
          descripcion: 'd1',
          chunksRepresentativos: [],
          prerequisitos: [],
        },
        {
          id: 'tema-02',
          titulo: 't2',
          descripcion: 'd2',
          chunksRepresentativos: [],
          prerequisitos: [],
        },
      ],
    });
    expect(decisiones).toHaveLength(2);
    expect(decisiones[0]).toEqual({
      kind: 'fusionar_con',
      topicIdOrigen: 'tema-01',
      topicIdDestino: 'tema-02',
    });
    expect(decisiones[1]).toEqual({ kind: 'aceptar', topicId: 'tema-02' });
  });

  it('dividir_en pide N divisiones (titulo + chunkIds) con prompts iterativos', async () => {
    // Mock: [accion='dividir_en', n=2, titulo1='parte uno', chunkIds1='c1,c2',
    //        titulo2='parte dos', chunkIds2='c3']
    const ui = crearUiMock(['dividir_en', 2, 'parte uno', 'c1,c2', 'parte dos', 'c3']);
    const decisiones = await recogerDecisionesInteractivas({
      ui,
      temas: [
        {
          id: 'tema-01',
          titulo: 't1',
          descripcion: 'd1',
          chunksRepresentativos: ['c1', 'c2', 'c3'],
          prerequisitos: [],
        },
      ],
    });
    expect(decisiones[0]).toEqual({
      kind: 'dividir_en',
      topicId: 'tema-01',
      divisiones: [
        { titulo: 'parte uno', chunkIds: ['c1', 'c2'] },
        { titulo: 'parte dos', chunkIds: ['c3'] },
      ],
    });
  });

  it('reasignar_chunks pide checkbox de chunks + select de clusterId destino', async () => {
    // Mock: [accion(tema-01)='reasignar_chunks', chunkIds=['c1','c2'], topicIdDestino='tema-02',
    //        accion(tema-02)='aceptar']
    const ui = crearUiMock(['reasignar_chunks', ['c1', 'c2'], 'tema-02', 'aceptar']);
    const decisiones = await recogerDecisionesInteractivas({
      ui,
      temas: [
        {
          id: 'tema-01',
          titulo: 't1',
          descripcion: 'd1',
          chunksRepresentativos: ['c1', 'c2', 'c3'],
          prerequisitos: [],
        },
        {
          id: 'tema-02',
          titulo: 't2',
          descripcion: 'd2',
          chunksRepresentativos: [],
          prerequisitos: [],
        },
      ],
    });
    expect(decisiones).toHaveLength(2);
    expect(decisiones[0]).toEqual({
      kind: 'reasignar_chunks',
      topicIdOrigen: 'tema-01',
      topicIdDestino: 'tema-02',
      chunkIds: ['c1', 'c2'],
    });
    expect(decisiones[1]).toEqual({ kind: 'aceptar', topicId: 'tema-02' });
  });

  it('soporta las 6 acciones de cluster (PRD §5.2)', async () => {
    // Verificación de cobertura: el menú principal ofrece las 6 opciones.
    // Para no depender del orden interno, usamos el discriminador kind.
    const acciones: Array<unknown> = [
      'aceptar',
      'renombrar',
      'titulo nuevo',
      'fusionar_con',
      'tema-02',
      'dividir_en',
      2,
      'a',
      'c1',
      'b',
      'c2',
      'descartar',
      'reasignar_chunks',
      ['c1'],
      'tema-02',
    ];
    const ui = crearUiMock(acciones);
    const temas = [
      {
        id: 'tema-01',
        titulo: 't1',
        descripcion: 'd1',
        chunksRepresentativos: ['c1', 'c2'],
        prerequisitos: [],
      },
      {
        id: 'tema-02',
        titulo: 't2',
        descripcion: 'd2',
        chunksRepresentativos: [],
        prerequisitos: [],
      },
      {
        id: 'tema-03',
        titulo: 't3',
        descripcion: 'd3',
        chunksRepresentativos: [],
        prerequisitos: [],
      },
      {
        id: 'tema-04',
        titulo: 't4',
        descripcion: 'd4',
        chunksRepresentativos: ['c1', 'c2'],
        prerequisitos: [],
      },
      {
        id: 'tema-05',
        titulo: 't5',
        descripcion: 'd5',
        chunksRepresentativos: [],
        prerequisitos: [],
      },
      {
        id: 'tema-06',
        titulo: 't6',
        descripcion: 'd6',
        chunksRepresentativos: ['c1'],
        prerequisitos: [],
      },
    ];
    const decisiones = await recogerDecisionesInteractivas({ ui, temas });
    const kinds = decisiones.map((d) => d.kind);
    expect(kinds).toEqual([
      'aceptar',
      'renombrar',
      'fusionar_con',
      'dividir_en',
      'descartar',
      'reasignar_chunks',
    ]);
  });
});
