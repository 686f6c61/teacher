import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import {
  abrirStore,
  insertarChunk,
  insertarEmbedding,
  insertarSource,
} from '@uni-686f6c61/teacher-kb';
import { describe, expect, it } from 'vitest';
import { visorRagReal } from './dominio-export.js';

const PNG_1X1 = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/p9sAAAAASUVORK5CYII=',
  'base64',
);

describe('visorRagReal', () => {
  it('crea un HTML local con chunks, referencias y figuras del índice RAG', async () => {
    const cwd = realpathSync(mkdtempSync(join(tmpdir(), 'teacher-visor-rag-')));
    try {
      const asignaturaId = 'curso-demo';
      const rutaStore = join(cwd, 'data', 'asignaturas', asignaturaId, 'store.db');
      mkdirSync(dirname(rutaStore), { recursive: true });
      const store = abrirStore({ ruta: rutaStore, dimEmbeddings: 384 });
      try {
        insertarSource(store, {
          id: 'src-1',
          ruta: '/temario/Tema_1.pdf',
          tipo: 'pdf-digital',
          fingerprint: 'fp-src-1',
          titulo: 'Tema 1. Prueba docente',
          fechaIngesta: '2026-06-13T00:00:00Z',
          status: 'indexed',
          metadata: {},
        });
        insertarChunk(store, {
          id: 'chunk-1',
          sourceId: 'src-1',
          chunkIdx: 0,
          fingerprint: 'fp-chunk-1',
          content:
            'La búsqueda heurística prioriza nodos prometedores usando una función de evaluación.',
          contentType: 'text',
          lang: 'es',
          page: 3,
          modelEmbedding: 'mock-embedding',
          dim: 384,
          embeddedAt: '2026-06-13T00:00:00Z',
          needsReview: false,
          metadata: { paragraphStart: 2, paragraphEnd: 2 },
          asignaturaId,
        });
        insertarEmbedding(
          store,
          'chunk-1',
          Array.from({ length: 384 }, (_, i) => (i === 0 ? 1 : 0)),
        );
        insertarChunk(store, {
          id: 'chunk-img-src-1-demo',
          sourceId: 'src-1',
          chunkIdx: 1,
          fingerprint: 'fp-chunk-fig',
          content:
            'Figura detectada en PDF/Tema: Tema_1.pdf, p. 4. Zona visual: x=10, y=20, w=120, h=80. Descripción visual: Interpretación docente: frontera de búsqueda con nodos abiertos y cerrados.',
          contentType: 'figure_caption',
          lang: 'es',
          page: 4,
          modelEmbedding: 'mock-embedding',
          dim: 384,
          embeddedAt: '2026-06-13T00:00:00Z',
          needsReview: false,
          metadata: { pageBlockIndex: 1, pageBlockCount: 3 },
          asignaturaId,
        });
        const rutaImagen = join(cwd, 'data', 'asignaturas', asignaturaId, 'imagenes', 'fig.png');
        mkdirSync(dirname(rutaImagen), { recursive: true });
        writeFileSync(rutaImagen, PNG_1X1);
        const vecImagen = new Float32Array([1, 0, 0, 0]);
        store
          .conexion()
          .prepare(
            `INSERT INTO imagenes (
              id, source_id, asignatura_id, page,
              bbox_x, bbox_y, bbox_w, bbox_h,
              descripcion_chunk_id, embedding_modelo, embedding_vec,
              blob_ref, mime, hash, error, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          )
          .run(
            'img-1',
            'src-1',
            asignaturaId,
            4,
            10,
            20,
            120,
            80,
            'chunk-img-src-1-demo',
            'mock-image-embedding',
            Buffer.from(vecImagen.buffer),
            'fig.png',
            'image/png',
            'fig',
            null,
            '2026-06-13T00:00:00Z',
          );
      } finally {
        store.cerrar();
      }

      const resultado = await visorRagReal({
        asignaturaId,
        outputDir: 'out/visor-rag',
        baseDir: cwd,
      });

      expect(resultado.ok).toBe(true);
      const rutaHtml = join(cwd, 'out', 'visor-rag', 'index.html');
      expect(existsSync(rutaHtml)).toBe(true);
      expect(existsSync(join(cwd, 'out', 'visor-rag', 'assets', 'imagenes', 'fig.png'))).toBe(true);
      const html = readFileSync(rutaHtml, 'utf8');
      expect(html).toContain('Visor RAG del temario');
      expect(html).toContain('PDF/Tema: Tema 1. Prueba docente, p. 3, párr. 2');
      expect(html).toContain('Interpretación docente: frontera de búsqueda');
      expect(html).toContain('./assets/imagenes/fig.png');
      expect(html).toContain('Linaje RAG y embedding');
      expect(html).toContain('Explicación del embedding y del linaje RAG');
      expect(html).toContain('Un <strong>embedding</strong> es el vector numérico');
      expect(html).toContain('<summary>Linaje</summary>');
      expect(html).toContain('Contenido usado para el embedding');
      expect(html).toContain('id="contenido-embedding" hidden');
      expect(html).toContain('mostrarContenidoEmbedding(c.figura)');
      expect(html).not.toContain('renderContenidoEmbeddingFigura(figura)');
      expect(html).toContain('if (c.figura)');
      expect(html).not.toContain('Figura detectada en PDF/Tema');
      expect(html).not.toContain('Zona visual:');
      expect(html).not.toContain('Figura asociada:');
      expect(html).toContain('"viaRag":"imagen"');
      expect(html).toContain('"descripcionChunkId":"chunk-img-src-1-demo"');
      expect(html).toContain('"preview":[1,0,0,0]');
      expect(html).toContain('"figura":{"id":"img-1"');
      expect(html).toContain('"indiceEtiqueta":"figura contextualizada"');
      expect(html).toContain('Solo figuras');
      expect(html).toContain('Sin embedding');
      expect(html).toContain('Ejecuta teacher reindex');
      expect(html).not.toContain(cwd);
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });
});
