import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { EmbeddingsRouter } from '@uni-686f6c61/teacher-embeddings-router';
import {
  abrirStore,
  buscarImagenesPorSource,
  listarChunksAsignatura,
} from '@uni-686f6c61/teacher-kb';
import { crearDriverVisionMock } from '@uni-686f6c61/teacher-llm-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { construirPdfConImagenes } from '../../../teacher-kb/src/fixtures/pdf-con-imagenes.js';
import { construirPdfMinimo } from '../../../teacher-kb/src/fixtures/pdf-minimo.js';
import { ingestarTemarioLocal } from './ingest-real.js';

function crearEmbeddingsRouterMock(): EmbeddingsRouter {
  return {
    async embeddear(args) {
      return {
        vectores: args.textos.map((texto, indice) =>
          Array.from({ length: 384 }, (_, j) => (j === 0 ? texto.length + indice : 0)),
        ),
        modelo: 'mock-text-384',
        dim: 384,
        generadoEn: '2026-05-21T00:00:00.000Z',
        familia: args.familia,
        proveedor: 'paraphrase-multilingual-MiniLM-L12-v2',
      };
    },
    async cambiarBackend() {},
    backendActual() {
      return 'paraphrase-multilingual-MiniLM-L12-v2';
    },
  };
}

describe('ingestarTemarioLocal', () => {
  let dir: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'teacher-ingest-real-'));
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it('crea store.db con chunks de PDFs de una carpeta', async () => {
    const origen = join(dir, 'temario');
    const pdfPath = join(origen, 'Tema_1_Busqueda.pdf');
    mkdirSync(origen, { recursive: true });
    writeFileSync(
      pdfPath,
      construirPdfMinimo([
        ['Tema 1. Busqueda heuristica', 'A estrella usa una funcion f igual a g mas h.'],
        ['La heuristica admisible no sobreestima el coste real hasta la meta.'],
      ]),
    );

    const r = await ingestarTemarioLocal({
      origen,
      asignaturaId: 'IA-UNIPRO',
      cwd: dir,
      rutaPerfil: join(dir, 'profile-inexistente.yml'),
    });

    expect(r.archivosProcesados).toBe(1);
    expect(r.chunksInsertados).toBeGreaterThan(0);
    expect(r.storePath).toBe(join(dir, 'data', 'asignaturas', 'IA-UNIPRO', 'store.db'));

    const store = abrirStore({ ruta: r.storePath, dimEmbeddings: 384 });
    try {
      const chunks = await listarChunksAsignatura(store.conexion(), 'IA-UNIPRO', {
        maxChunks: 20,
      });
      expect(chunks.length).toBeGreaterThan(0);
      expect(chunks.map((c) => c.texto).join('\n')).toContain('Busqueda heuristica');
      const sourceMeta = store
        .conexion()
        .prepare('SELECT metadata_json FROM sources LIMIT 1')
        .get() as { metadata_json: string };
      expect(JSON.parse(sourceMeta.metadata_json)).toHaveProperty('parser');
      const chunkMeta = store
        .conexion()
        .prepare('SELECT metadata_json FROM chunks LIMIT 1')
        .get() as { metadata_json: string };
      expect(JSON.parse(chunkMeta.metadata_json)).toHaveProperty('parserBackend');
    } finally {
      store.cerrar();
    }
  });

  it('ingiere formatos textuales estructurados sin tratarlos como codigo', async () => {
    const origen = join(dir, 'temario');
    mkdirSync(origen, { recursive: true });
    writeFileSync(
      join(origen, 'tema.html'),
      '<h1>Tema 1</h1><p>Aprendizaje por refuerzo aplicado a semaforos.</p><script>PWNED</script>',
    );
    writeFileSync(
      join(origen, 'datos.json'),
      JSON.stringify({ tema: 'busqueda', concepto: 'heuristica admisible' }),
    );
    writeFileSync(join(origen, 'tabla.csv'), 'caso,resultado\nspam,clasificacion\n');

    const r = await ingestarTemarioLocal({
      origen,
      asignaturaId: 'IA-FORMATOS',
      cwd: dir,
      rutaPerfil: join(dir, 'profile-inexistente.yml'),
    });

    expect(r.archivosProcesados).toBe(3);
    expect(r.chunksInsertados).toBeGreaterThanOrEqual(3);

    const store = abrirStore({ ruta: r.storePath, dimEmbeddings: 384 });
    try {
      const chunks = await listarChunksAsignatura(store.conexion(), 'IA-FORMATOS', {
        maxChunks: 20,
      });
      const texto = chunks.map((c) => c.texto).join('\n');
      expect(texto).toContain('Aprendizaje por refuerzo');
      expect(texto).toContain('heuristica admisible');
      expect(texto).toContain('spam,clasificacion');
      expect(texto).not.toContain('PWNED');
      const fuentes = store
        .conexion()
        .prepare('SELECT COUNT(*) AS n FROM sources WHERE tipo = ?')
        .get('text') as { n: number };
      expect(fuentes.n).toBe(3);
    } finally {
      store.cerrar();
    }
  });

  it('omite carpetas ocultas y de herramientas al recorrer el temario', async () => {
    const origen = join(dir, 'temario-mixto');
    mkdirSync(join(origen, '.claude'), { recursive: true });
    mkdirSync(join(origen, 'node_modules', 'pkg'), { recursive: true });
    // Markdown real del temario (evita depender de raster PDF en este caso).
    writeFileSync(
      join(origen, 'Tema_1.md'),
      '# Tema 1\n\nContenido real del temario docente sobre búsqueda heurística.\n',
    );
    writeFileSync(join(origen, '.claude', 'settings.json'), '{"permiso":"no-es-temario"}');
    writeFileSync(join(origen, '.claude', 'alfred.py'), 'print("basura")\n');
    writeFileSync(join(origen, 'node_modules', 'pkg', 'index.js'), 'module.exports = 1\n');
    writeFileSync(join(origen, '.DS_Store'), 'basura-macos');

    const r = await ingestarTemarioLocal({
      origen,
      asignaturaId: 'IA-LIMPIO',
      cwd: dir,
      rutaPerfil: join(dir, 'profile-inexistente.yml'),
    });

    expect(r.errores).toEqual([]);
    expect(r.archivosProcesados).toBe(1);
    const store = abrirStore({ ruta: r.storePath, dimEmbeddings: 384 });
    try {
      const rutas = store.conexion().prepare('SELECT ruta FROM sources').all() as ReadonlyArray<{
        ruta: string;
      }>;
      expect(rutas).toHaveLength(1);
      expect(rutas[0]?.ruta).toContain('Tema_1.md');
      expect(rutas.some((fila) => fila.ruta.includes('.claude'))).toBe(false);
      expect(rutas.some((fila) => fila.ruta.includes('node_modules'))).toBe(false);
      expect(rutas.some((fila) => fila.ruta.includes('.DS_Store'))).toBe(false);
    } finally {
      store.cerrar();
    }
  });

  it('inventa figuras de PDFs aunque no haya driver de vision configurado', async () => {
    const origen = join(dir, 'temario-visual');
    mkdirSync(origen, { recursive: true });
    writeFileSync(
      join(origen, 'tema-visual.pdf'),
      construirPdfConImagenes([
        {
          imagenes: [
            {
              width: 1,
              height: 1,
              rgb: [255, 0, 0],
              cm: [120, 0, 0, 80, 40, 500],
            },
          ],
        },
      ]),
    );

    const r = await ingestarTemarioLocal({
      origen,
      asignaturaId: 'IA-VISUAL',
      cwd: dir,
      rutaPerfil: join(dir, 'profile-inexistente.yml'),
    });

    expect(r.archivosProcesados).toBe(1);
    expect(r.imagenesDetectadas).toBe(1);
    expect(r.imagenesDescritas).toBe(0);
    expect(r.imagenesNoIndexables).toBe(0);

    const store = abrirStore({ ruta: r.storePath, dimEmbeddings: 384 });
    try {
      const source = store.conexion().prepare('SELECT id FROM sources LIMIT 1').get() as
        | { id: string }
        | undefined;
      expect(source?.id).toBeDefined();
      const imagenes = buscarImagenesPorSource(store, source?.id ?? 'no-source');
      expect(imagenes).toHaveLength(1);
      expect(imagenes[0]?.page).toBe(1);
      expect(imagenes[0]?.descripcionChunkId).toBeUndefined();
    } finally {
      store.cerrar();
    }
  });

  it('convierte figuras de PDF en chunks figure_caption cuando hay driver de vision', async () => {
    const origen = join(dir, 'temario-caption');
    mkdirSync(origen, { recursive: true });
    writeFileSync(
      join(origen, 'tema-caption.pdf'),
      construirPdfConImagenes([
        {
          lineasTexto: ['Tema 5. Juegos y busqueda adversaria'],
          imagenes: [
            {
              width: 1,
              height: 1,
              rgb: [0, 0, 255],
              cm: [90, 0, 0, 90, 20, 450],
            },
          ],
        },
      ]),
    );

    const r = await ingestarTemarioLocal({
      origen,
      asignaturaId: 'IA-CAPTION',
      cwd: dir,
      driverVision: crearDriverVisionMock(),
      modeloVision: 'modelo-vision-test',
      embeddingsRouter: crearEmbeddingsRouterMock(),
    });

    expect(r.imagenesDetectadas).toBe(1);
    expect(r.imagenesDescritas).toBe(1);
    expect(r.imagenesNoIndexables).toBe(0);
    expect(r.figurasVectorizadas).toBe(1);
    expect(r.chunksInsertados).toBeGreaterThanOrEqual(1);

    const store = abrirStore({ ruta: r.storePath, dimEmbeddings: 384 });
    try {
      const chunks = await listarChunksAsignatura(store.conexion(), 'IA-CAPTION', {
        maxChunks: 20,
      });
      const texto = chunks.map((c) => c.texto).join('\n');
      expect(texto).toContain('Figura detectada en PDF/Tema');
      expect(texto).toContain('Descripción visual:');
      const meta = store
        .conexion()
        .prepare(
          "SELECT COUNT(*) AS n FROM chunks WHERE content_type = 'figure_caption' AND model_embedding = 'mock-text-384' AND dim = 384",
        )
        .get() as { n: number };
      expect(meta.n).toBe(1);
      const vecs = store.conexion().prepare('SELECT COUNT(*) AS n FROM chunks_vec').get() as {
        n: number;
      };
      expect(vecs.n).toBe(1);
    } finally {
      store.cerrar();
    }
  });

  it('deduplica captions repetidas antes de vectorizar figuras', async () => {
    const origen = join(dir, 'temario-caption-repetida');
    mkdirSync(origen, { recursive: true });
    writeFileSync(
      join(origen, 'tema-caption-repetida.pdf'),
      construirPdfConImagenes([
        {
          lineasTexto: ['Tema 6. Aprendizaje supervisado'],
          imagenes: [
            {
              width: 1,
              height: 1,
              rgb: [0, 0, 255],
              cm: [90, 0, 0, 90, 20, 450],
            },
          ],
        },
        {
          lineasTexto: ['Misma figura repetida en otra pagina'],
          imagenes: [
            {
              width: 1,
              height: 1,
              rgb: [0, 0, 255],
              cm: [90, 0, 0, 90, 20, 450],
            },
          ],
        },
      ]),
    );

    const r = await ingestarTemarioLocal({
      origen,
      asignaturaId: 'IA-CAPTION-REPETIDA',
      cwd: dir,
      driverVision: crearDriverVisionMock(),
      modeloVision: 'modelo-vision-test',
      embeddingsRouter: crearEmbeddingsRouterMock(),
    });

    expect(r.imagenesDetectadas).toBe(1);
    expect(r.imagenesDescritas).toBe(1);
    expect(r.imagenesNoIndexables).toBe(0);
    expect(r.figurasVectorizadas).toBe(1);

    const store = abrirStore({ ruta: r.storePath, dimEmbeddings: 384 });
    try {
      const captions = store
        .conexion()
        .prepare("SELECT COUNT(*) AS n FROM chunks WHERE content_type = 'figure_caption'")
        .get() as { n: number };
      expect(captions.n).toBe(1);
      const vecs = store.conexion().prepare('SELECT COUNT(*) AS n FROM chunks_vec').get() as {
        n: number;
      };
      expect(vecs.n).toBe(1);
    } finally {
      store.cerrar();
    }
  });
});

describe('progreso por archivo (B8)', () => {
  let dir: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'teacher-ingest-progreso-'));
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it('anuncia cada archivo con su posición n/total durante la ingesta', async () => {
    const origen = join(dir, 'temario');
    mkdirSync(origen, { recursive: true });
    writeFileSync(join(origen, 'a-tema1.md'), '# Tema 1\n\nContenido uno con texto suficiente.');
    writeFileSync(join(origen, 'b-tema2.md'), '# Tema 2\n\nContenido dos con texto suficiente.');
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      await ingestarTemarioLocal({ origen, asignaturaId: 'prog-101', cwd: dir });
      const lineas = errSpy.mock.calls.map((c) => c.join(' '));
      expect(lineas.some((l) => l.includes('archivo 1/2') && l.includes('a-tema1.md'))).toBe(true);
      expect(lineas.some((l) => l.includes('archivo 2/2') && l.includes('b-tema2.md'))).toBe(true);
    } finally {
      errSpy.mockRestore();
    }
  });
});
