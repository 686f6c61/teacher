/**
 * Tests de `reordenadoEstructural` (HU-39, criterio "reordenadoEstructural()").
 *
 * Regla del 60%: si ≥60% de los chunks de un cluster comparten el mismo prefix
 * de `section_path`, los chunks dispersos en otros clusters que también
 * comparten ese prefix se reasignan a este cluster.
 *
 * Determinista, una sola pasada, sin LLM.
 */

import { describe, expect, it } from 'vitest';
import {
  type ChunkConPath,
  type ClusterReordenable,
  reordenadoEstructural,
} from './reordenado-estructural.js';

describe('reordenadoEstructural - regla del 60%', () => {
  it('caso vacío: devuelve clusters vacíos sin tocar nada', () => {
    const out = reordenadoEstructural([], []);
    expect(out).toEqual([]);
  });

  it('caso 100% mismo prefix: no cambia nada (ya es homogéneo)', () => {
    const chunks: ChunkConPath[] = [
      { chunkId: 'c1', sectionPath: '1/1.1' },
      { chunkId: 'c2', sectionPath: '1/1.1' },
      { chunkId: 'c3', sectionPath: '1/1.1' },
    ];
    const clusters: ClusterReordenable[] = [{ clusterId: 0, chunkIds: ['c1', 'c2', 'c3'] }];
    const out = reordenadoEstructural(clusters, chunks);
    expect(out).toEqual(clusters);
  });

  it('caso <60% mismo prefix en TODOS los clusters: no reordena nada', () => {
    // Cluster 0: 5 chunks, 2 con prefix "1" -> 40% < 60% -> no propietario.
    // Cluster 1: 5 chunks, 2 con prefix "2" -> 40% < 60% -> no propietario.
    // Ningún cluster reclama prefix -> no se mueve nada.
    const chunks: ChunkConPath[] = [
      { chunkId: 'c1', sectionPath: '1/1.1' },
      { chunkId: 'c2', sectionPath: '2/2.1' },
      { chunkId: 'c3', sectionPath: '3/3.1' },
      { chunkId: 'c4', sectionPath: '4/4.1' },
      { chunkId: 'c5', sectionPath: '1/1.2' },
      { chunkId: 'c6', sectionPath: '2/2.2' },
      { chunkId: 'c7', sectionPath: '3/3.2' },
      { chunkId: 'c8', sectionPath: '5/5.1' },
      { chunkId: 'c9', sectionPath: '6/6.1' },
      { chunkId: 'c10', sectionPath: '7/7.1' },
    ];
    const clusters: ClusterReordenable[] = [
      { clusterId: 0, chunkIds: ['c1', 'c2', 'c3', 'c4', 'c5'] },
      { clusterId: 1, chunkIds: ['c6', 'c7', 'c8', 'c9', 'c10'] },
    ];
    const out = reordenadoEstructural(clusters, chunks);
    // Estructura inalterada.
    expect(out).toEqual(clusters);
  });

  it('caso 60% exacto: reordena chunks dispersos al cluster dominante', () => {
    // Cluster 0: 5 chunks, 3 con prefix '1' (60%). Cluster 1 contiene 'c6' con prefix '1'.
    const chunks: ChunkConPath[] = [
      { chunkId: 'c1', sectionPath: '1/1.1' },
      { chunkId: 'c2', sectionPath: '1/1.2' },
      { chunkId: 'c3', sectionPath: '1/1.3' },
      { chunkId: 'c4', sectionPath: '2/2.1' },
      { chunkId: 'c5', sectionPath: '3/3.1' },
      { chunkId: 'c6', sectionPath: '1/1.4' },
      { chunkId: 'c7', sectionPath: '2/2.2' },
    ];
    const clusters: ClusterReordenable[] = [
      { clusterId: 0, chunkIds: ['c1', 'c2', 'c3', 'c4', 'c5'] },
      { clusterId: 1, chunkIds: ['c6', 'c7'] },
    ];
    const out = reordenadoEstructural(clusters, chunks);
    // c6 (prefix '1') debe migrar a cluster 0.
    const cluster0 = out.find((c) => c.clusterId === 0);
    const cluster1 = out.find((c) => c.clusterId === 1);
    expect(cluster0?.chunkIds).toContain('c6');
    expect(cluster1?.chunkIds).not.toContain('c6');
    // c7 (prefix '2') no migra.
    expect(cluster1?.chunkIds).toContain('c7');
  });

  it('umbral configurable: por defecto 0.6; bajándolo el cluster pasa a ser propietario', () => {
    // Construcción específica:
    //  - Cluster 0: 5 chunks, 2 con prefix '1' -> 40% (no llega al 60%).
    //  - Cluster 1: 5 chunks, 1 disperso con prefix '1' y 4 con prefix '9' -> 80% prefix '9'.
    //
    // Con defecto 0.6:
    //   - Cluster 1 reclama '9' (80% >= 60%). Cluster 0 no reclama nada (40% < 60%).
    //   - El único chunk en cluster 0 con prefix '9' migra a cluster 1.
    //   - Ningún chunk con prefix '1' migra (nadie reclama '1').
    //
    // Con umbral 0.4:
    //   - Cluster 0 reclama '1' (40% >= 40%). Cluster 1 reclama '9'.
    //   - El chunk dispersado en cluster 1 con prefix '1' migra a cluster 0.
    const chunks: ChunkConPath[] = [
      { chunkId: 'c1', sectionPath: '1/a' },
      { chunkId: 'c2', sectionPath: '1/b' },
      { chunkId: 'c3', sectionPath: '2/a' },
      { chunkId: 'c4', sectionPath: '3/a' },
      { chunkId: 'c5', sectionPath: '9/x' }, // disperso en cluster 0 con prefix '9'
      { chunkId: 'c6', sectionPath: '9/a' },
      { chunkId: 'c7', sectionPath: '9/b' },
      { chunkId: 'c8', sectionPath: '9/c' },
      { chunkId: 'c9', sectionPath: '9/d' },
      { chunkId: 'c10', sectionPath: '1/c' }, // disperso en cluster 1 con prefix '1'
    ];
    const clusters: ClusterReordenable[] = [
      { clusterId: 0, chunkIds: ['c1', 'c2', 'c3', 'c4', 'c5'] },
      { clusterId: 1, chunkIds: ['c6', 'c7', 'c8', 'c9', 'c10'] },
    ];
    const conDefecto = reordenadoEstructural(clusters, chunks);
    // c5 (prefix '9') migra al cluster 1; c10 (prefix '1') no migra
    // porque cluster 0 no reclama '1' con umbral 0.6.
    expect(conDefecto.find((c) => c.clusterId === 1)?.chunkIds).toContain('c5');
    expect(conDefecto.find((c) => c.clusterId === 1)?.chunkIds).toContain('c10');
    expect(conDefecto.find((c) => c.clusterId === 0)?.chunkIds).not.toContain('c10');

    // Con umbral 0.4: ambos clusters reclaman su prefix; c10 migra a cluster 0.
    const conUmbralBajo = reordenadoEstructural(clusters, chunks, { umbral: 0.4 });
    expect(conUmbralBajo.find((c) => c.clusterId === 0)?.chunkIds).toContain('c10');
    expect(conUmbralBajo.find((c) => c.clusterId === 1)?.chunkIds).toContain('c5');
    expect(conUmbralBajo.find((c) => c.clusterId === 1)?.chunkIds).not.toContain('c10');
  });

  it('chunks sin section_path: ignorados; no se cuentan ni se reasignan', () => {
    const chunks: ChunkConPath[] = [
      { chunkId: 'c1', sectionPath: '1/1.1' },
      { chunkId: 'c2', sectionPath: '1/1.2' },
      { chunkId: 'c3', sectionPath: '1/1.3' },
      { chunkId: 'c4', sectionPath: undefined },
      { chunkId: 'c5', sectionPath: undefined },
    ];
    const clusters: ClusterReordenable[] = [
      { clusterId: 0, chunkIds: ['c1', 'c2', 'c3'] },
      { clusterId: 1, chunkIds: ['c4', 'c5'] },
    ];
    const out = reordenadoEstructural(clusters, chunks);
    // c4 y c5 sin section_path no migran aunque cluster 0 sea 100% prefix '1'.
    expect(out.find((c) => c.clusterId === 1)?.chunkIds).toEqual(['c4', 'c5']);
  });

  it('preserva el orden de los chunks dentro de cada cluster (estabilidad)', () => {
    const chunks: ChunkConPath[] = [
      { chunkId: 'c1', sectionPath: '1/a' },
      { chunkId: 'c2', sectionPath: '1/b' },
      { chunkId: 'c3', sectionPath: '1/c' },
      { chunkId: 'c4', sectionPath: '2/a' },
      { chunkId: 'c5', sectionPath: '1/d' }, // disperso que migra
    ];
    const clusters: ClusterReordenable[] = [
      { clusterId: 0, chunkIds: ['c1', 'c2', 'c3'] },
      { clusterId: 1, chunkIds: ['c4', 'c5'] },
    ];
    const out = reordenadoEstructural(clusters, chunks);
    const cluster0 = out.find((c) => c.clusterId === 0);
    // c5 va al final del cluster 0 (orden estable: primero los originales).
    expect(cluster0?.chunkIds).toEqual(['c1', 'c2', 'c3', 'c5']);
  });

  it('un solo cluster: nunca migra nada (no hay a dónde)', () => {
    const chunks: ChunkConPath[] = [
      { chunkId: 'c1', sectionPath: '1' },
      { chunkId: 'c2', sectionPath: '1' },
    ];
    const clusters: ClusterReordenable[] = [{ clusterId: 0, chunkIds: ['c1', 'c2'] }];
    const out = reordenadoEstructural(clusters, chunks);
    expect(out).toEqual(clusters);
  });

  it('cluster vacío no provoca división por cero', () => {
    const chunks: ChunkConPath[] = [
      { chunkId: 'c1', sectionPath: '1/1.1' },
      { chunkId: 'c2', sectionPath: '1/1.1' },
    ];
    const clusters: ClusterReordenable[] = [
      { clusterId: 0, chunkIds: ['c1', 'c2'] },
      { clusterId: 1, chunkIds: [] },
    ];
    expect(() => reordenadoEstructural(clusters, chunks)).not.toThrow();
  });
});
