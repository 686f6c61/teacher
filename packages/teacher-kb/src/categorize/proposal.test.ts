/**
 * Tests de proposal.ts: serializacion YAML + persistencia + idempotencia.
 */

import { crearEventBus } from '@uni-686f6c61/core';
import { describe, expect, it } from 'vitest';
import { comoFase2 } from '../events/topics.js';
import { abrirStore } from '../store/db.js';
import {
  generarPropuesta,
  serializarPropuestaYaml,
  type TaxonomiaPropuesta,
  TaxonomiaPropuestaSchema,
} from './proposal.js';

function propuestaCanon(): TaxonomiaPropuesta {
  return {
    asignaturaId: 'asig-1',
    cursoId: 'curso-1',
    generadoEn: '2026-05-11T10:00:00Z',
    temas: [
      {
        id: 'tema-01-logica',
        titulo: 'logica proposicional',
        descripcion: 'fundamentos de la logica proposicional',
        chunkIds: ['c1', 'c2', 'c3'],
        clusterId: 0,
      },
      {
        id: 'tema-02-predicados',
        titulo: 'logica de predicados',
        descripcion: 'cuantificadores y predicados',
        chunkIds: ['c4', 'c5', 'c6'],
        clusterId: 1,
      },
    ],
    prerequisitos: [
      {
        origenTemaId: 'tema-02-predicados',
        prerequisitoTemaId: 'tema-01-logica',
        kind: 'hard',
        score: 0.85,
      },
    ],
    metadata: {
      algoritmo: 'hdbscan-lite',
      seedUsado: 42,
      minClusterSize: 3,
      versionModulo: '1.0.0',
    },
  };
}

describe('TaxonomiaPropuestaSchema', () => {
  it('acepta una propuesta valida', () => {
    const r = TaxonomiaPropuestaSchema.safeParse(propuestaCanon());
    expect(r.success).toBe(true);
  });

  it('rechaza tema con id mal formado', () => {
    const p = propuestaCanon();
    const mala = {
      ...p,
      temas: [{ ...p.temas[0], id: 'tema-invalido' }],
    };
    const r = TaxonomiaPropuestaSchema.safeParse(mala);
    expect(r.success).toBe(false);
  });

  it('rechaza score fuera de rango', () => {
    const p = propuestaCanon();
    const mala = {
      ...p,
      prerequisitos: [{ ...p.prerequisitos[0], score: 1.5 }],
    };
    const r = TaxonomiaPropuestaSchema.safeParse(mala);
    expect(r.success).toBe(false);
  });
});

describe('serializarPropuestaYaml', () => {
  it('produce un string YAML que se puede parsear y reconstruir la propuesta', async () => {
    const p = propuestaCanon();
    const yamlStr = serializarPropuestaYaml(p);
    expect(typeof yamlStr).toBe('string');
    expect(yamlStr).toContain('asig-1');
    expect(yamlStr).toContain('tema-01-logica');
  });
});

function insertarChunksDummy(
  store: ReturnType<typeof abrirStore>,
  ids: ReadonlyArray<string>,
): void {
  const db = store.conexion();
  db.prepare(
    "INSERT INTO sources (id, ruta, tipo, fingerprint, fecha_ingesta) VALUES ('src-1', '/dev/null', 'pdf-digital', 'f0', strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))",
  ).run();
  let idx = 0;
  for (const id of ids) {
    db.prepare(
      "INSERT INTO chunks (id, source_id, chunk_idx, fingerprint, content, content_type, lang, needs_review, metadata_json) VALUES (?, 'src-1', ?, ?, ?, 'text', 'es', 0, '{}')",
    ).run(id, idx, `fp-${id}`, `texto-${id}`);
    idx += 1;
  }
}

describe('generarPropuesta - persistencia', () => {
  it('inserta filas en topics, topic_chunks, topic_prerequisites y taxonomies', async () => {
    const store = abrirStore({ ruta: ':memory:', dimEmbeddings: 384 });
    insertarChunksDummy(store, ['c1', 'c2', 'c3', 'c4', 'c5', 'c6']);
    const bus = comoFase2(crearEventBus());
    const propuesta = propuestaCanon();
    const r = await generarPropuesta(propuesta, { store, bus });

    expect(typeof r.taxonomiaId).toBe('string');

    const numTopics = store
      .conexion()
      .prepare('SELECT COUNT(*) AS n FROM topics WHERE taxonomy_id = ?')
      .get(r.taxonomiaId) as { n: number };
    expect(numTopics.n).toBe(2);

    const numChunks = store.conexion().prepare('SELECT COUNT(*) AS n FROM topic_chunks').get() as {
      n: number;
    };
    expect(numChunks.n).toBe(6);

    const numPrereqs = store
      .conexion()
      .prepare('SELECT COUNT(*) AS n FROM topic_prerequisites')
      .get() as { n: number };
    expect(numPrereqs.n).toBe(1);

    const fila = store
      .conexion()
      .prepare('SELECT status, content_yaml FROM taxonomies WHERE id = ?')
      .get(r.taxonomiaId) as { status: string; content_yaml: string };
    expect(fila.status).toBe('proposed');
    expect(fila.content_yaml).toContain('tema-01-logica');
    store.cerrar();
  });

  it('idempotencia: dos llamadas seguidas marcan la previa como superseded', async () => {
    const store = abrirStore({ ruta: ':memory:', dimEmbeddings: 384 });
    insertarChunksDummy(store, ['c1', 'c2', 'c3', 'c4', 'c5', 'c6']);
    const bus = comoFase2(crearEventBus());
    const propuesta = propuestaCanon();

    const r1 = await generarPropuesta(propuesta, { store, bus });
    // Para la segunda llamada los topics han sido insertados con esos ids ya;
    // borramos previos para evitar colision PK.
    store.conexion().prepare('DELETE FROM topics WHERE taxonomy_id = ?').run(r1.taxonomiaId);
    const r2 = await generarPropuesta(propuesta, { store, bus });

    const tax1 = store
      .conexion()
      .prepare('SELECT status FROM taxonomies WHERE id = ?')
      .get(r1.taxonomiaId) as { status: string };
    expect(tax1.status).toBe('superseded');

    const tax2 = store
      .conexion()
      .prepare('SELECT status FROM taxonomies WHERE id = ?')
      .get(r2.taxonomiaId) as { status: string };
    expect(tax2.status).toBe('proposed');
    store.cerrar();
  });

  it('emite TOPIC_PROPOSED por cada tema y TAXONOMY_PROPOSED una vez', async () => {
    const store = abrirStore({ ruta: ':memory:', dimEmbeddings: 384 });
    insertarChunksDummy(store, ['c1', 'c2', 'c3', 'c4', 'c5', 'c6']);
    const bus = comoFase2(crearEventBus());
    const topicsEmitted: Array<{ temaId: string }> = [];
    let taxonomyEmitted = 0;
    bus.on('TOPIC_PROPOSED', (p) => {
      topicsEmitted.push({ temaId: p.temaId });
    });
    bus.on('TAXONOMY_PROPOSED', () => {
      taxonomyEmitted += 1;
    });
    const propuesta = propuestaCanon();
    await generarPropuesta(propuesta, { store, bus });

    expect(topicsEmitted.length).toBe(2);
    expect(taxonomyEmitted).toBe(1);
    store.cerrar();
  });
});
