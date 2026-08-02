/**
 * Tests del motor transaccional aplicarAcciones (HU-40).
 */

import { CODIGOS_ERROR, crearEventBus } from '@uni-686f6c61/core';
import { describe, expect, it } from 'vitest';
import { generarPropuesta } from '../categorize/proposal.js';
import { comoFase2 } from '../events/topics.js';
import { abrirStore, type Store } from '../store/db.js';
import type { DecisionTaxonomia } from './actions.js';
import { aplicarAcciones } from './apply.js';

function montarBase(): {
  store: Store;
  bus: ReturnType<typeof comoFase2>;
} {
  const store = abrirStore({ ruta: ':memory:', dimEmbeddings: 384 });
  const bus = comoFase2(crearEventBus());
  const db = store.conexion();
  db.prepare(
    "INSERT INTO sources (id, ruta, tipo, fingerprint, fecha_ingesta) VALUES ('src-1', '/dev/null', 'pdf-digital', 'f0', strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))",
  ).run();
  for (let i = 0; i < 6; i++) {
    const id = `c${i + 1}`;
    db.prepare(
      "INSERT INTO chunks (id, source_id, chunk_idx, fingerprint, content, content_type, lang, needs_review, metadata_json) VALUES (?, 'src-1', ?, ?, ?, 'text', 'es', 0, '{}')",
    ).run(id, i, `fp-${id}`, `txt-${id}`);
  }
  return { store, bus };
}

async function preparar(): Promise<{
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
          titulo: 'tema uno',
          descripcion: 'fundamentos uno',
          chunkIds: ['c1', 'c2', 'c3'],
          clusterId: 0,
        },
        {
          id: 'tema-02-dos',
          titulo: 'tema dos',
          descripcion: 'fundamentos dos',
          chunkIds: ['c4', 'c5', 'c6'],
          clusterId: 1,
        },
      ],
      prerequisitos: [
        {
          origenTemaId: 'tema-02-dos',
          prerequisitoTemaId: 'tema-01-uno',
          kind: 'hard',
          score: 0.8,
        },
      ],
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

describe('aplicarAcciones - 6 acciones de cluster', () => {
  it('aceptar marca el topic como validated', async () => {
    const { store, bus, taxonomiaId } = await preparar();
    const decisiones: DecisionTaxonomia[] = [{ kind: 'aceptar', topicId: 'tema-01-uno' }];
    await aplicarAcciones({ taxonomiaId, decisiones, store, bus });
    const fila = store
      .conexion()
      .prepare("SELECT status FROM topics WHERE id='tema-01-uno'")
      .get() as { status: string };
    expect(fila.status).toBe('validated');
    store.cerrar();
  });

  it('renombrar cambia el titulo (saneado) y marca validated', async () => {
    const { store, bus, taxonomiaId } = await preparar();
    const decisiones: DecisionTaxonomia[] = [
      { kind: 'renombrar', topicId: 'tema-01-uno', nuevoTitulo: 'Logica Proposicional Basica' },
    ];
    await aplicarAcciones({ taxonomiaId, decisiones, store, bus });
    const fila = store
      .conexion()
      .prepare("SELECT title, status FROM topics WHERE id='tema-01-uno'")
      .get() as { title: string; status: string };
    expect(fila.title).toBe('logica proposicional basica');
    expect(fila.status).toBe('validated');
    store.cerrar();
  });

  it('fusionar_con reasigna chunks y borra origen', async () => {
    const { store, bus, taxonomiaId } = await preparar();
    const decisiones: DecisionTaxonomia[] = [
      { kind: 'fusionar_con', topicIdOrigen: 'tema-01-uno', topicIdDestino: 'tema-02-dos' },
    ];
    await aplicarAcciones({ taxonomiaId, decisiones, store, bus });
    const origen = store.conexion().prepare("SELECT id FROM topics WHERE id='tema-01-uno'").get();
    expect(origen).toBeUndefined();
    const chunksDestino = store
      .conexion()
      .prepare("SELECT COUNT(*) AS n FROM topic_chunks WHERE topic_id='tema-02-dos'")
      .get() as { n: number };
    expect(chunksDestino.n).toBe(6);
    store.cerrar();
  });

  it('dividir_en crea N subtopics, reasigna chunks y borra origen', async () => {
    const { store, bus, taxonomiaId } = await preparar();
    const decisiones: DecisionTaxonomia[] = [
      {
        kind: 'dividir_en',
        topicId: 'tema-01-uno',
        divisiones: [
          { titulo: 'parte uno', chunkIds: ['c1', 'c2'] },
          { titulo: 'parte dos', chunkIds: ['c3'] },
        ],
      },
    ];
    await aplicarAcciones({ taxonomiaId, decisiones, store, bus });
    const origen = store.conexion().prepare("SELECT id FROM topics WHERE id='tema-01-uno'").get();
    expect(origen).toBeUndefined();
    const subs = store
      .conexion()
      .prepare('SELECT title FROM topics WHERE taxonomy_id=? ORDER BY title')
      .all(taxonomiaId) as ReadonlyArray<{ title: string }>;
    const titulos = subs.map((s) => s.title);
    expect(titulos).toContain('parte uno');
    expect(titulos).toContain('parte dos');
    store.cerrar();
  });

  it('descartar mueve chunks a tema-sin-asignar y borra origen', async () => {
    const { store, bus, taxonomiaId } = await preparar();
    const decisiones: DecisionTaxonomia[] = [{ kind: 'descartar', topicId: 'tema-01-uno' }];
    await aplicarAcciones({ taxonomiaId, decisiones, store, bus });
    const sinAsignar = store
      .conexion()
      .prepare("SELECT COUNT(*) AS n FROM topic_chunks WHERE topic_id='tema-sin-asignar'")
      .get() as { n: number };
    expect(sinAsignar.n).toBe(3);
    const origen = store.conexion().prepare("SELECT id FROM topics WHERE id='tema-01-uno'").get();
    expect(origen).toBeUndefined();
    store.cerrar();
  });

  it('reasignar_chunks mueve solo los chunks indicados', async () => {
    const { store, bus, taxonomiaId } = await preparar();
    const decisiones: DecisionTaxonomia[] = [
      {
        kind: 'reasignar_chunks',
        topicIdOrigen: 'tema-01-uno',
        topicIdDestino: 'tema-02-dos',
        chunkIds: ['c1', 'c2'],
      },
    ];
    await aplicarAcciones({ taxonomiaId, decisiones, store, bus });
    const origenChunks = store
      .conexion()
      .prepare("SELECT chunk_id FROM topic_chunks WHERE topic_id='tema-01-uno' ORDER BY chunk_id")
      .all() as ReadonlyArray<{ chunk_id: string }>;
    expect(origenChunks.map((r) => r.chunk_id)).toEqual(['c3']);
    const destinoChunks = store
      .conexion()
      .prepare("SELECT chunk_id FROM topic_chunks WHERE topic_id='tema-02-dos' ORDER BY chunk_id")
      .all() as ReadonlyArray<{ chunk_id: string }>;
    expect(destinoChunks.map((r) => r.chunk_id)).toEqual(['c1', 'c2', 'c4', 'c5', 'c6']);
    store.cerrar();
  });
});

describe('aplicarAcciones - 3 acciones de prerequisito', () => {
  it('confirmar marca el prereq como confirmed', async () => {
    const { store, bus, taxonomiaId } = await preparar();
    const decisiones: DecisionTaxonomia[] = [
      { kind: 'confirmar', topicId: 'tema-02-dos', prereqId: 'tema-01-uno' },
    ];
    await aplicarAcciones({ taxonomiaId, decisiones, store, bus });
    const fila = store
      .conexion()
      .prepare(
        "SELECT status FROM topic_prerequisites WHERE topic_id='tema-02-dos' AND prerequisite_id='tema-01-uno'",
      )
      .get() as { status: string };
    expect(fila.status).toBe('confirmed');
    store.cerrar();
  });

  it('quitar elimina el prereq', async () => {
    const { store, bus, taxonomiaId } = await preparar();
    const decisiones: DecisionTaxonomia[] = [
      { kind: 'quitar', topicId: 'tema-02-dos', prereqId: 'tema-01-uno' },
    ];
    await aplicarAcciones({ taxonomiaId, decisiones, store, bus });
    const fila = store
      .conexion()
      .prepare(
        "SELECT 1 AS x FROM topic_prerequisites WHERE topic_id='tema-02-dos' AND prerequisite_id='tema-01-uno'",
      )
      .get();
    expect(fila).toBeUndefined();
    store.cerrar();
  });

  it('anadir inserta una nueva arista con status=confirmed score=1.0', async () => {
    const { store, bus, taxonomiaId } = await preparar();
    const db = store.conexion();
    db.prepare(
      "INSERT INTO topics (id, title, status, position, created_at, metadata_json, taxonomy_id) VALUES ('tema-03-tres', 'tres', 'proposed', 2, strftime('%Y-%m-%dT%H:%M:%SZ', 'now'), '{}', ?)",
    ).run(taxonomiaId);
    const decisiones: DecisionTaxonomia[] = [
      {
        kind: 'anadir',
        topicId: 'tema-03-tres',
        prereqId: 'tema-01-uno',
        prereqKind: 'soft',
      },
    ];
    await aplicarAcciones({ taxonomiaId, decisiones, store, bus });
    const fila = db
      .prepare(
        "SELECT status, score, kind FROM topic_prerequisites WHERE topic_id='tema-03-tres' AND prerequisite_id='tema-01-uno'",
      )
      .get() as { status: string; score: number; kind: string };
    expect(fila.status).toBe('confirmed');
    expect(fila.score).toBe(1.0);
    expect(fila.kind).toBe('soft');
    store.cerrar();
  });
});

describe('aplicarAcciones - TM2-14 control de pertenencia', () => {
  it('reasignar_chunks con chunkIds ajenos -> ROLLBACK y KB_VALIDATION_ACCION_INVALIDA', async () => {
    const { store, bus, taxonomiaId } = await preparar();
    const decisiones: DecisionTaxonomia[] = [
      {
        kind: 'reasignar_chunks',
        topicIdOrigen: 'tema-01-uno',
        topicIdDestino: 'tema-02-dos',
        chunkIds: ['c4'],
      },
    ];
    await expect(aplicarAcciones({ taxonomiaId, decisiones, store, bus })).rejects.toMatchObject({
      codigo: CODIGOS_ERROR.KB_VALIDATION_ACCION_INVALIDA,
    });
    const origenChunks = store
      .conexion()
      .prepare("SELECT chunk_id FROM topic_chunks WHERE topic_id='tema-01-uno' ORDER BY chunk_id")
      .all() as ReadonlyArray<{ chunk_id: string }>;
    expect(origenChunks.map((r) => r.chunk_id)).toEqual(['c1', 'c2', 'c3']);
    store.cerrar();
  });

  it('dividir_en con chunkIds ajenos -> ROLLBACK', async () => {
    const { store, bus, taxonomiaId } = await preparar();
    const decisiones: DecisionTaxonomia[] = [
      {
        kind: 'dividir_en',
        topicId: 'tema-01-uno',
        divisiones: [
          { titulo: 'parte uno', chunkIds: ['c1'] },
          { titulo: 'parte dos', chunkIds: ['c4'] },
        ],
      },
    ];
    await expect(aplicarAcciones({ taxonomiaId, decisiones, store, bus })).rejects.toMatchObject({
      codigo: CODIGOS_ERROR.KB_VALIDATION_ACCION_INVALIDA,
    });
    const origenSigueExistiendo = store
      .conexion()
      .prepare("SELECT id FROM topics WHERE id='tema-01-uno'")
      .get();
    expect(origenSigueExistiendo).toBeDefined();
    store.cerrar();
  });
});

describe('aplicarAcciones - TM2-13 saneamiento', () => {
  it('renombrar con tag HTML hostil -> persistido sin < > & y RAE-normalizado', async () => {
    const { store, bus, taxonomiaId } = await preparar();
    const decisiones: DecisionTaxonomia[] = [
      {
        kind: 'renombrar',
        topicId: 'tema-01-uno',
        nuevoTitulo: '<script>alert(1)</script>Logica de Predicados',
      },
    ];
    await aplicarAcciones({ taxonomiaId, decisiones, store, bus });
    const fila = store
      .conexion()
      .prepare("SELECT title FROM topics WHERE id='tema-01-uno'")
      .get() as { title: string };
    expect(fila.title).not.toContain('<');
    expect(fila.title).not.toContain('>');
    expect(fila.title.toLowerCase()).toContain('logica');
    expect(fila.title).toBe(fila.title.toLowerCase());
    store.cerrar();
  });
});

describe('aplicarAcciones - emision TOPIC_VALIDATED', () => {
  it('emite TOPIC_VALIDATED por cada tema validado en la sesion', async () => {
    const { store, bus, taxonomiaId } = await preparar();
    const emitidos: Array<{ temaId: string }> = [];
    bus.on('TOPIC_VALIDATED', (p) => {
      emitidos.push({ temaId: p.temaId });
    });
    const decisiones: DecisionTaxonomia[] = [
      { kind: 'aceptar', topicId: 'tema-01-uno' },
      { kind: 'aceptar', topicId: 'tema-02-dos' },
    ];
    await aplicarAcciones({ taxonomiaId, decisiones, store, bus });
    expect(emitidos.length).toBe(2);
    const ids = new Set(emitidos.map((e) => e.temaId));
    expect(ids.has('tema-01-uno')).toBe(true);
    expect(ids.has('tema-02-dos')).toBe(true);
    store.cerrar();
  });

  it('si todos los temas pasan, taxonomia se marca como validated', async () => {
    const { store, bus, taxonomiaId } = await preparar();
    const decisiones: DecisionTaxonomia[] = [
      { kind: 'aceptar', topicId: 'tema-01-uno' },
      { kind: 'aceptar', topicId: 'tema-02-dos' },
    ];
    await aplicarAcciones({ taxonomiaId, decisiones, store, bus });
    const fila = store
      .conexion()
      .prepare('SELECT status FROM taxonomies WHERE id=?')
      .get(taxonomiaId) as { status: string };
    expect(fila.status).toBe('validated');
    store.cerrar();
  });
});

describe('aplicarAcciones - validacion de existencia', () => {
  it('topic inexistente -> KB_TOPIC_NO_ENCONTRADO', async () => {
    const { store, bus, taxonomiaId } = await preparar();
    const decisiones: DecisionTaxonomia[] = [{ kind: 'aceptar', topicId: 'tema-99-inexistente' }];
    await expect(aplicarAcciones({ taxonomiaId, decisiones, store, bus })).rejects.toMatchObject({
      codigo: CODIGOS_ERROR.KB_TOPIC_NO_ENCONTRADO,
    });
    store.cerrar();
  });

  it('taxonomia inexistente -> KB_TAXONOMIA_NO_ENCONTRADA', async () => {
    const { store, bus } = await preparar();
    await expect(
      aplicarAcciones({
        taxonomiaId: 'inexistente',
        decisiones: [{ kind: 'aceptar', topicId: 'tema-01-uno' }],
        store,
        bus,
      }),
    ).rejects.toMatchObject({ codigo: CODIGOS_ERROR.KB_TAXONOMIA_NO_ENCONTRADA });
    store.cerrar();
  });
});
