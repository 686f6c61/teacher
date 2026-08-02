/**
 * Tests de la reanudación de sesión de validación (HU-40, criterio
 * "abandono y reanudación"). El profesor puede cerrar la sesión a mitad y
 * volver más tarde: la reanudación reconstruye los temas pendientes y
 * aplica solo las decisiones nuevas sobre el estado parcial.
 */

import { crearEventBus } from '@uni-686f6c61/core';
import { describe, expect, it } from 'vitest';
import { generarPropuesta } from '../categorize/proposal.js';
import { comoFase2 } from '../events/topics.js';
import { abrirStore, type Store } from '../store/db.js';
import type { DecisionTaxonomia } from './actions.js';
import { aplicarAcciones } from './apply.js';
import { reanudar, temasPendientes } from './reanudacion.js';

function montarBase(): { store: Store; bus: ReturnType<typeof comoFase2> } {
  const store = abrirStore({ ruta: ':memory:', dimEmbeddings: 384 });
  const bus = comoFase2(crearEventBus());
  const db = store.conexion();
  db.prepare(
    "INSERT INTO sources (id, ruta, tipo, fingerprint, fecha_ingesta) VALUES ('src-1', '/dev/null', 'pdf-digital', 'f0', strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))",
  ).run();
  for (let i = 0; i < 15; i++) {
    db.prepare(
      "INSERT INTO chunks (id, source_id, chunk_idx, fingerprint, content, content_type, lang, needs_review, metadata_json) VALUES (?, 'src-1', ?, ?, ?, 'text', 'es', 0, '{}')",
    ).run(`c${i + 1}`, i, `fp${i + 1}`, `txt-${i + 1}`);
  }
  return { store, bus };
}

async function preparar5Temas(): Promise<{
  store: Store;
  bus: ReturnType<typeof comoFase2>;
  taxonomiaId: string;
}> {
  const base = montarBase();
  const r = await generarPropuesta(
    {
      asignaturaId: 'a1',
      cursoId: 'c1',
      generadoEn: '2026-05-11T10:00:00Z',
      temas: [
        {
          id: 'tema-01-uno',
          titulo: 'uno',
          descripcion: 'd1',
          chunkIds: ['c1', 'c2', 'c3'],
          clusterId: 0,
        },
        {
          id: 'tema-02-dos',
          titulo: 'dos',
          descripcion: 'd2',
          chunkIds: ['c4', 'c5', 'c6'],
          clusterId: 1,
        },
        {
          id: 'tema-03-tres',
          titulo: 'tres',
          descripcion: 'd3',
          chunkIds: ['c7', 'c8', 'c9'],
          clusterId: 2,
        },
        {
          id: 'tema-04-cuatro',
          titulo: 'cuatro',
          descripcion: 'd4',
          chunkIds: ['c10', 'c11', 'c12'],
          clusterId: 3,
        },
        {
          id: 'tema-05-cinco',
          titulo: 'cinco',
          descripcion: 'd5',
          chunkIds: ['c13', 'c14', 'c15'],
          clusterId: 4,
        },
      ],
      prerequisitos: [],
      metadata: {
        algoritmo: 'hdbscan-lite',
        seedUsado: 42,
        minClusterSize: 3,
        versionModulo: '1.0.0',
      },
    },
    { store: base.store, bus: base.bus },
  );
  return { store: base.store, bus: base.bus, taxonomiaId: r.taxonomiaId };
}

describe('temasPendientes', () => {
  it('devuelve los 5 temas cuando aún no se ha aplicado ninguna decisión', async () => {
    const { store, taxonomiaId } = await preparar5Temas();
    const pendientes = temasPendientes(taxonomiaId, store);
    expect(pendientes.length).toBe(5);
    store.cerrar();
  });

  it('tras aplicar 3 decisiones, devuelve los 2 temas que faltan', async () => {
    const { store, bus, taxonomiaId } = await preparar5Temas();
    const decisiones: DecisionTaxonomia[] = [
      { kind: 'aceptar', topicId: 'tema-01-uno' },
      { kind: 'aceptar', topicId: 'tema-02-dos' },
      { kind: 'aceptar', topicId: 'tema-03-tres' },
    ];
    await aplicarAcciones({ taxonomiaId, decisiones, store, bus });
    const pendientes = temasPendientes(taxonomiaId, store);
    expect(pendientes.length).toBe(2);
    const ids = new Set(pendientes.map((p) => p.id));
    expect(ids.has('tema-04-cuatro')).toBe(true);
    expect(ids.has('tema-05-cinco')).toBe(true);
    store.cerrar();
  });

  it('cuando se ha completado todo, devuelve lista vacía', async () => {
    const { store, bus, taxonomiaId } = await preparar5Temas();
    const decisiones: DecisionTaxonomia[] = [
      { kind: 'aceptar', topicId: 'tema-01-uno' },
      { kind: 'aceptar', topicId: 'tema-02-dos' },
      { kind: 'aceptar', topicId: 'tema-03-tres' },
      { kind: 'aceptar', topicId: 'tema-04-cuatro' },
      { kind: 'aceptar', topicId: 'tema-05-cinco' },
    ];
    await aplicarAcciones({ taxonomiaId, decisiones, store, bus });
    expect(temasPendientes(taxonomiaId, store)).toEqual([]);
    store.cerrar();
  });
});

describe('reanudar - abandono y reanudación', () => {
  it('escenario completo: 3 de 5 aplicadas, sesión cerrada, reanudación con 2 restantes', async () => {
    const { store, bus, taxonomiaId } = await preparar5Temas();

    // Sesión 1: aplicar 3 de 5.
    const sesion1: DecisionTaxonomia[] = [
      { kind: 'aceptar', topicId: 'tema-01-uno' },
      { kind: 'aceptar', topicId: 'tema-02-dos' },
      { kind: 'aceptar', topicId: 'tema-03-tres' },
    ];
    const emitidosSesion1: Array<string> = [];
    const unsub1 = bus.on('TOPIC_VALIDATED', (p) => {
      emitidosSesion1.push(p.temaId);
    });
    await aplicarAcciones({ taxonomiaId, decisiones: sesion1, store, bus });
    expect(emitidosSesion1.length).toBe(3);
    unsub1();

    // Comprobar pendientes.
    const pendientes = temasPendientes(taxonomiaId, store);
    expect(pendientes.length).toBe(2);

    // Sesión 2 (reanudación): aplicar los 2 restantes.
    const emitidosSesion2: Array<string> = [];
    bus.on('TOPIC_VALIDATED', (p) => {
      emitidosSesion2.push(p.temaId);
    });
    const sesion2: DecisionTaxonomia[] = pendientes.map((p) => ({
      kind: 'aceptar' as const,
      topicId: p.id,
    }));
    const resultado = await reanudar({
      taxonomiaId,
      decisionesNuevas: sesion2,
      store,
      bus,
    });
    // En la sesión 2 sólo se emiten los 2 temas de ESTA sesión (no se duplica
    // TOPIC_VALIDATED para los 3 ya validados en la sesión previa).
    expect(emitidosSesion2.length).toBe(2);
    expect(resultado.taxonomiaValidada).toBe(true);
    expect(resultado.temasValidadosEnSesion).toHaveLength(2);
    store.cerrar();
  });

  it('reanudación con lista vacía no emite nada y no cambia el estado', async () => {
    const { store, bus, taxonomiaId } = await preparar5Temas();
    // Cierre sin aplicar nada -> reanudar con vacío.
    const emitidos: string[] = [];
    bus.on('TOPIC_VALIDATED', (p) => {
      emitidos.push(p.temaId);
    });
    const r = await reanudar({ taxonomiaId, decisionesNuevas: [], store, bus });
    expect(emitidos.length).toBe(0);
    expect(r.taxonomiaValidada).toBe(false);
    store.cerrar();
  });
});
