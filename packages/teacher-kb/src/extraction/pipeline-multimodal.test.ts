/**
 * Tests del pipeline de ingesta multimodal (fase 10 bloque A6).
 *
 * Cubre los 8 escenarios del plan:
 *   1. PDF con 1 texto + 1 imagen.
 *   2. PDF con varias imágenes por página.
 *   3. PDF sin imágenes (no regresión).
 *   4. PDF solo con imágenes.
 *   5. LLM multimodal falla → fila con error.
 *   6. Reingestión: mismo hash no duplica.
 *   7. Embedding falla → indexado solo textual.
 *   8. Selección de backend (Voyage vs CLIP) verificable por spy.
 *
 * Sin red ni FS real fuera del directorio temporal.
 */

import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CODIGOS_ERROR, ErrorTipado } from '@uni-686f6c61/core';
import { crearDriverVisionMock, type DriverLLMVision } from '@uni-686f6c61/teacher-llm-router';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { construirPdfConImagenes, type PaginaFixture } from '../fixtures/pdf-con-imagenes.js';
import { abrirStore, type Store } from '../store/db.js';
import { buscarImagenesPorSource } from '../store/imagenes.js';
import {
  type BackendEmbeddingMultimodal,
  type OpcionesPipelineMultimodal,
  procesarImagenesDePdf,
} from './pipeline-multimodal.js';

const RGB_2X2 = [255, 0, 0, 0, 255, 0, 0, 0, 255, 255, 255, 255];
const RGB_1X1 = [0, 0, 0];

function backendCLIPMock(): BackendEmbeddingMultimodal & { invocaciones: number } {
  const estado = { invocaciones: 0 };
  return {
    get invocaciones() {
      return estado.invocaciones;
    },
    id: 'clip-vit-base-patch32',
    async embedirImagen(_blob) {
      estado.invocaciones++;
      // Vector 512-dim determinista
      const v = new Array(512).fill(0).map((_, i) => Math.sin(i) * 0.1);
      return v;
    },
  };
}

function backendVoyageMock(): BackendEmbeddingMultimodal & { invocaciones: number } {
  const estado = { invocaciones: 0 };
  return {
    get invocaciones() {
      return estado.invocaciones;
    },
    id: 'voyage-multimodal-3.5',
    async embedirImagen(_blob) {
      estado.invocaciones++;
      const v = new Array(1024).fill(0).map((_, i) => Math.cos(i) * 0.1);
      return v;
    },
  };
}

function backendFalla(): BackendEmbeddingMultimodal {
  return {
    id: 'clip-vit-base-patch32',
    async embedirImagen(_blob) {
      throw new ErrorTipado({
        codigo: CODIGOS_ERROR.EMB_PROVEEDOR_FALLO,
        mensaje: 'mock: embedding deliberadamente roto',
      });
    },
  };
}

function driverVisionTexto(texto: string): DriverLLMVision {
  return {
    proveedor: 'openai',
    async chatConImagen(args) {
      return {
        texto,
        tokensEntrada: args.texto.length,
        tokensSalida: texto.length,
        modeloUsado: args.modelo,
        proveedor: 'openai',
      };
    },
  };
}

function pdfUnaImagen(): Uint8Array {
  const paginas: PaginaFixture[] = [
    {
      imagenes: [{ width: 2, height: 2, rgb: RGB_2X2, cm: [100, 0, 0, 100, 50, 600] }],
    },
  ];
  return construirPdfConImagenes(paginas);
}

function pdfDosImagenesUnaPagina(): Uint8Array {
  const paginas: PaginaFixture[] = [
    {
      imagenes: [
        { width: 2, height: 2, rgb: RGB_2X2, cm: [50, 0, 0, 50, 0, 700] },
        { width: 1, height: 1, rgb: RGB_1X1, cm: [30, 0, 0, 30, 100, 100] },
      ],
    },
  ];
  return construirPdfConImagenes(paginas);
}

function pdfDosPaginasUnaImgCada(): Uint8Array {
  return construirPdfConImagenes([
    { imagenes: [{ width: 2, height: 2, rgb: RGB_2X2, cm: [30, 0, 0, 30, 0, 0] }] },
    { imagenes: [{ width: 1, height: 1, rgb: RGB_1X1, cm: [40, 0, 0, 40, 0, 0] }] },
  ]);
}

function pdfSinImagenes(): Uint8Array {
  return construirPdfConImagenes([{ imagenes: [] }, { imagenes: [] }]);
}

function crearSource(store: Store, id: string): void {
  store
    .conexion()
    .prepare(
      `INSERT INTO sources (id, ruta, tipo, fingerprint, fecha_ingesta, status)
       VALUES (?, ?, 'pdf-digital', ?, '2026-05-12T00:00:00Z', 'indexed')`,
    )
    .run(id, `/${id}.pdf`, `fp-${id}`);
}

interface Contexto {
  readonly store: Store;
  readonly dir: string;
  readonly driverVision: DriverLLMVision;
}

function abrirCtx(): Contexto {
  const dir = mkdtempSync(join(tmpdir(), 'teacher-cli-pipeline-mm-'));
  return {
    store: abrirStore({ ruta: ':memory:', dimEmbeddings: 384 }),
    dir,
    driverVision: crearDriverVisionMock(),
  };
}

function opcionesBase(
  ctx: Contexto,
  overrides: Partial<OpcionesPipelineMultimodal> = {},
): OpcionesPipelineMultimodal {
  return {
    store: ctx.store,
    driverVision: ctx.driverVision,
    backendEmbedding: backendCLIPMock(),
    modeloVision: 'claude-opus-4-5',
    blobStoreDir: ctx.dir,
    asignaturaId: 'algebra',
    sourceId: 'src-1',
    paginasTexto: [{ numero: 1, texto: 'Tema 3: algoritmo A*. Diagrama adjunto.' }],
    ...overrides,
  };
}

describe('procesarImagenesDePdf — fase 10 bloque A6', () => {
  let ctx: Contexto;
  beforeEach(() => {
    ctx = abrirCtx();
    crearSource(ctx.store, 'src-1');
  });
  afterEach(() => {
    ctx.store.cerrar();
    rmSync(ctx.dir, { recursive: true, force: true });
  });

  it('T1: PDF con 1 texto + 1 imagen → 1 fila en imagenes con descripcion_chunk_id vinculado', async () => {
    const r = await procesarImagenesDePdf(pdfUnaImagen(), opcionesBase(ctx));
    expect(r.imagenesProcesadas).toBe(1);
    expect(r.errores).toHaveLength(0);
    const filas = buscarImagenesPorSource(ctx.store, 'src-1');
    expect(filas).toHaveLength(1);
    expect(filas[0]?.descripcionChunkId).toBeDefined();
    expect(filas[0]?.embeddingModelo).toBe('clip-vit-base-patch32');
    expect(filas[0]?.embeddingVec).toBeDefined();
    // Verifica que el blob se escribió a disco.
    const ruta = filas[0]?.blobRef;
    expect(ruta).toBeDefined();
    if (ruta !== undefined) {
      const abs = join(ctx.dir, ruta);
      expect(statSync(abs).size).toBeGreaterThan(0);
    }
  });

  it('T2: varias imágenes en la misma página → cada una con su chunk de descripción', async () => {
    const r = await procesarImagenesDePdf(pdfDosImagenesUnaPagina(), opcionesBase(ctx));
    expect(r.imagenesProcesadas).toBe(2);
    const filas = buscarImagenesPorSource(ctx.store, 'src-1');
    expect(filas).toHaveLength(2);
    // Las descripciones pueden coincidir si las plantillas mock colisionan;
    // lo importante es que cada imagen tenga su propio chunk_id distinto.
    const chunkIds = filas.map((f) => f.descripcionChunkId);
    expect(new Set(chunkIds).size).toBe(filas.length);
  });

  it('T3: PDF sin imágenes → comportamiento sin regresión (0 filas, 0 errores)', async () => {
    const r = await procesarImagenesDePdf(pdfSinImagenes(), opcionesBase(ctx));
    expect(r.imagenesProcesadas).toBe(0);
    expect(r.errores).toHaveLength(0);
    expect(buscarImagenesPorSource(ctx.store, 'src-1')).toHaveLength(0);
    expect(readdirSync(ctx.dir)).toHaveLength(0);
  });

  it('T4: PDF solo con imágenes (sin texto de página) → chunks "página visual"', async () => {
    // El parámetro paginasTexto vacío fuerza al pipeline a usar el chunk
    // "página visual" como fallback.
    const r = await procesarImagenesDePdf(pdfUnaImagen(), opcionesBase(ctx, { paginasTexto: [] }));
    expect(r.imagenesProcesadas).toBe(1);
    const filas = buscarImagenesPorSource(ctx.store, 'src-1');
    expect(filas[0]?.descripcionChunkId).toBeDefined();
    // El chunk creado debe existir en la tabla chunks.
    const fila = ctx.store
      .conexion()
      .prepare('SELECT content_type FROM chunks WHERE id=?')
      .get(filas[0]?.descripcionChunkId) as { content_type: string } | undefined;
    expect(fila?.content_type).toBe('figure_caption');
  });

  it('T5: LLM multimodal falla → fila imagenes con error registrado, ingest sigue', async () => {
    const driverFalla = crearDriverVisionMock({ forzarError: 'timeout' });
    const r = await procesarImagenesDePdf(
      pdfDosImagenesUnaPagina(),
      opcionesBase(ctx, { driverVision: driverFalla }),
    );
    expect(r.imagenesProcesadas).toBe(2);
    expect(r.errores).toHaveLength(2);
    const filas = buscarImagenesPorSource(ctx.store, 'src-1');
    expect(filas[0]?.descripcionChunkId).toBeUndefined();
    expect(filas[0]?.error).toContain('LLM_PROVEEDOR_FALLO');
    expect(filas[0]?.embeddingVec).toBeDefined(); // embedding multimodal sí intenta
  });

  it('registra detalle seguro del fallo de visión sin filtrar credenciales', async () => {
    const driverFalla: DriverLLMVision = {
      proveedor: 'openai',
      async chatConImagen() {
        throw new ErrorTipado({
          codigo: CODIGOS_ERROR.LLM_PROVEEDOR_FALLO,
          mensaje: 'upstream 429 Bearer sk-secretisimo123456 api_key=otra-clave',
          metadatos: { httpStatus: 429, proveedor: 'nan', modelo: 'qwen3.6' },
        });
      },
    };

    const r = await procesarImagenesDePdf(
      pdfUnaImagen(),
      opcionesBase(ctx, {
        driverVision: driverFalla,
        intentosDescripcion: 1,
        timeoutDescripcionMs: 1_000,
      }),
    );

    expect(r.errores[0]?.codigo).toBe('LLM_PROVEEDOR_FALLO');
    expect(r.errores[0]?.detalle).toContain('httpStatus=429');
    expect(r.errores[0]?.detalle).toContain('proveedor=nan');
    const filas = buscarImagenesPorSource(ctx.store, 'src-1');
    expect(filas[0]?.error).toContain('LLM_PROVEEDOR_FALLO: upstream 429');
    expect(filas[0]?.error).toContain('httpStatus=429');
    expect(filas[0]?.error).not.toContain('sk-secretisimo123456');
    expect(filas[0]?.error).not.toContain('otra-clave');
  });

  it('reintenta fallos recuperables de visión y conserva la figura si un intento posterior funciona', async () => {
    let llamadas = 0;
    const driverIntermitente: DriverLLMVision = {
      proveedor: 'openai',
      async chatConImagen(args) {
        llamadas++;
        expect(args.señalAbort).toBeDefined();
        if (llamadas < 3) {
          throw new ErrorTipado({
            codigo: CODIGOS_ERROR.LLM_PROVEEDOR_FALLO,
            mensaje: 'fallo transitorio simulado',
          });
        }
        return {
          texto:
            'Interpretación docente: figura útil. Descripción visual: esquema del tema. Limitaciones: prueba.',
          tokensEntrada: 10,
          tokensSalida: 10,
          modeloUsado: args.modelo,
          proveedor: 'openai',
        };
      },
    };

    const r = await procesarImagenesDePdf(
      pdfUnaImagen(),
      opcionesBase(ctx, {
        driverVision: driverIntermitente,
        intentosDescripcion: 3,
        retardoReintentoMs: 0,
        timeoutDescripcionMs: 1_000,
      }),
    );

    expect(llamadas).toBe(3);
    expect(r.errores).toHaveLength(0);
    expect(r.chunksDescripcion).toHaveLength(1);
    const filas = buscarImagenesPorSource(ctx.store, 'src-1');
    expect(filas[0]?.descripcionChunkId).toBeDefined();
  });

  it('corta con timeout duro si el driver de visión se queda colgado', async () => {
    let abortado = false;
    const driverColgado: DriverLLMVision = {
      proveedor: 'openai',
      async chatConImagen(args) {
        args.señalAbort?.addEventListener('abort', () => {
          abortado = true;
        });
        return await new Promise<never>(() => {});
      },
    };

    const r = await procesarImagenesDePdf(
      pdfUnaImagen(),
      opcionesBase(ctx, {
        driverVision: driverColgado,
        intentosDescripcion: 1,
        timeoutDescripcionMs: 5,
      }),
    );

    expect(abortado).toBe(true);
    expect(r.errores[0]?.codigo).toBe('VISION_DESCRIPCION_TIMEOUT');
    const filas = buscarImagenesPorSource(ctx.store, 'src-1');
    expect(filas[0]?.descripcionChunkId).toBeUndefined();
    expect(filas[0]?.error).toContain('VISION_DESCRIPCION_TIMEOUT');
  });

  it('T6: reingestión del mismo PDF → idempotencia confirmada (mismo hash NO duplica)', async () => {
    const pdf = pdfDosPaginasUnaImgCada();
    const r1 = await procesarImagenesDePdf(pdf, opcionesBase(ctx));
    expect(r1.imagenesProcesadas).toBe(2);
    expect(r1.idempotenciaHits).toBe(0);
    const filasIniciales = buscarImagenesPorSource(ctx.store, 'src-1');
    expect(filasIniciales).toHaveLength(2);

    const r2 = await procesarImagenesDePdf(pdf, opcionesBase(ctx));
    expect(r2.idempotenciaHits).toBe(2);
    // No se han duplicado:
    const filasFinales = buscarImagenesPorSource(ctx.store, 'src-1');
    expect(filasFinales).toHaveLength(2);
  });

  it('deduplica imágenes repetidas por hash antes de llamar a visión y embeddings', async () => {
    const pdf = construirPdfConImagenes([
      { imagenes: [{ width: 2, height: 2, rgb: RGB_2X2, cm: [30, 0, 0, 30, 0, 0] }] },
      { imagenes: [{ width: 2, height: 2, rgb: RGB_2X2, cm: [40, 0, 0, 40, 0, 0] }] },
    ]);
    const backend = backendCLIPMock();
    const r = await procesarImagenesDePdf(pdf, opcionesBase(ctx, { backendEmbedding: backend }));

    expect(r.imagenesProcesadas).toBe(1);
    expect(r.chunksDescripcion).toHaveLength(1);
    expect(backend.invocaciones).toBe(1);
    expect(buscarImagenesPorSource(ctx.store, 'src-1')).toHaveLength(1);
  });

  it('descarta microimágenes de fórmulas antes de llamar a visión', async () => {
    const backend = backendCLIPMock();
    const r = await procesarImagenesDePdf(
      construirPdfConImagenes([
        { imagenes: [{ width: 1, height: 1, rgb: RGB_1X1, cm: [10, 0, 0, 10, 100, 100] }] },
      ]),
      opcionesBase(ctx, { backendEmbedding: backend }),
    );

    expect(r.imagenesProcesadas).toBe(0);
    expect(r.chunksDescripcion).toHaveLength(0);
    expect(r.imagenesNoIndexables).toBe(0);
    expect(r.errores).toHaveLength(0);
    expect(backend.invocaciones).toBe(0);
    expect(buscarImagenesPorSource(ctx.store, 'src-1')).toHaveLength(0);
  });

  it('T7: embedding multimodal falla pero descripción OK → indexado solo textual', async () => {
    const r = await procesarImagenesDePdf(
      pdfUnaImagen(),
      opcionesBase(ctx, { backendEmbedding: backendFalla() }),
    );
    expect(r.imagenesProcesadas).toBe(1);
    expect(r.errores).toHaveLength(1);
    const filas = buscarImagenesPorSource(ctx.store, 'src-1');
    expect(filas[0]?.descripcionChunkId).toBeDefined(); // descripción OK
    expect(filas[0]?.embeddingVec).toBeUndefined();
    expect(filas[0]?.error).toContain('EMB_PROVEEDOR_FALLO');
  });

  it('T8: el backend de embedding inyectado es el que se invoca (CLIP vs Voyage)', async () => {
    const clip = backendCLIPMock();
    await procesarImagenesDePdf(pdfUnaImagen(), opcionesBase(ctx, { backendEmbedding: clip }));
    expect(clip.invocaciones).toBe(1);

    // Segunda llamada con Voyage sobre otro source:
    crearSource(ctx.store, 'src-2');
    const voyage = backendVoyageMock();
    await procesarImagenesDePdf(
      pdfUnaImagen(),
      opcionesBase(ctx, { sourceId: 'src-2', backendEmbedding: voyage }),
    );
    expect(voyage.invocaciones).toBe(1);
  });

  it('no indexa capturas de reproductor de vídeo aunque el modelo las describa visualmente', async () => {
    const backend = backendCLIPMock();
    const r = await procesarImagenesDePdf(
      pdfUnaImagen(),
      opcionesBase(ctx, {
        backendEmbedding: backend,
        driverVision: driverVisionTexto(
          'La imagen muestra una interfaz de reproducción de vídeo con botón de reproducción, barra de progreso y controles. No se aprecia contenido académico del tema.',
        ),
      }),
    );

    expect(r.imagenesProcesadas).toBe(1);
    expect(r.chunksDescripcion).toHaveLength(0);
    expect(r.imagenesNoIndexables).toBe(1);
    expect(r.errores).toHaveLength(0);
    expect(backend.invocaciones).toBe(0);

    const filas = buscarImagenesPorSource(ctx.store, 'src-1');
    expect(filas).toHaveLength(1);
    expect(filas[0]?.descripcionChunkId).toBeUndefined();
    expect(filas[0]?.embeddingVec).toBeUndefined();
    expect(filas[0]?.error).toContain('FIGURA_NO_INDEXABLE');
  });

  it('no indexa letras o símbolos aislados extraídos como pequeñas figuras del PDF', async () => {
    const backend = backendCLIPMock();
    const r = await procesarImagenesDePdf(
      pdfUnaImagen(),
      opcionesBase(ctx, {
        backendEmbedding: backend,
        driverVision: driverVisionTexto(
          'Interpretación docente: la imagen muestra la letra S en cursiva como glifo aislado. Descripción visual: carácter tipográfico sin diagrama ni datos. Limitaciones: no aporta contenido académico por sí mismo.',
        ),
      }),
    );

    expect(r.imagenesProcesadas).toBe(1);
    expect(r.chunksDescripcion).toHaveLength(0);
    expect(r.imagenesNoIndexables).toBe(1);
    expect(r.errores).toHaveLength(0);
    expect(backend.invocaciones).toBe(0);
  });

  it('indexa capturas de software docente aunque el modelo añada NO_INDEXAR contradictorio al final', async () => {
    const backend = backendCLIPMock();
    const textoVision = [
      'Interpretación docente: La imagen muestra Weka Explorer en la pestaña Classify con el conjunto de datos Iris cargado.',
      'Ilustra cómo se selecciona un atributo nominal class como variable objetivo para clasificación y cómo se visualiza su distribución mediante un histograma.',
      'Descripción visual: panel de atributos, tabla de valores setosa, versicolor y virginica, y gráfico de barras con 50 instancias por clase.',
      'Limitaciones: no se especifica todavía el algoritmo ni la división train/test.',
      'NO_INDEXAR: La imagen no aporta contenido académico indexable porque carece de métricas finales.',
    ].join(' ');

    const r = await procesarImagenesDePdf(
      pdfUnaImagen(),
      opcionesBase(ctx, {
        backendEmbedding: backend,
        driverVision: driverVisionTexto(textoVision),
      }),
    );

    expect(r.imagenesProcesadas).toBe(1);
    expect(r.chunksDescripcion).toHaveLength(1);
    expect(r.imagenesNoIndexables).toBe(0);
    expect(r.errores).toHaveLength(0);
    expect(backend.invocaciones).toBe(1);
    expect(r.chunksDescripcion[0]?.content).toContain('Weka Explorer');
    expect(r.chunksDescripcion[0]?.content).toContain('Iris');
    expect(r.chunksDescripcion[0]?.content).not.toContain('NO_INDEXAR');

    const filas = buscarImagenesPorSource(ctx.store, 'src-1');
    expect(filas[0]?.descripcionChunkId).toBeDefined();
    expect(filas[0]?.embeddingVec).toBeDefined();
    expect(filas[0]?.error).toBeUndefined();
  });

  it('conserva una descripción contextualizada para figuras docentes indexables', async () => {
    const textoVision =
      'Interpretación docente: la figura ilustra sobreajuste en aprendizaje supervisado al contrastar ajuste complejo y tendencia general. Descripción visual: aparecen puntos de datos y dos curvas con distinto grado de suavidad. Limitaciones: los ejes no están etiquetados, así que no deben inventarse valores numéricos.';
    const r = await procesarImagenesDePdf(
      pdfUnaImagen(),
      opcionesBase(ctx, { driverVision: driverVisionTexto(textoVision) }),
    );

    expect(r.imagenesProcesadas).toBe(1);
    expect(r.errores).toHaveLength(0);
    expect(r.chunksDescripcion).toHaveLength(1);
    expect(r.chunksDescripcion[0]?.content).toContain('Interpretación docente');
    expect(r.chunksDescripcion[0]?.content).toContain('sobreajuste');
    expect(r.chunksDescripcion[0]?.content).toContain('PDF/Tema');
  });

  it('tolera imágenes filtradas por bbox inválido antes del pipeline', async () => {
    // Construimos un PDF con cm patológico que produce bbox w o h <= 0
    // (no se puede construir de forma natural con `cm` válido; usamos
    // matriz colapsada con escala 0).
    const pdf = construirPdfConImagenes([
      {
        imagenes: [{ width: 2, height: 2, rgb: RGB_2X2, cm: [0, 0, 0, 0, 50, 600] }],
      },
    ]);
    const r = await procesarImagenesDePdf(pdf, opcionesBase(ctx));
    expect(r.imagenesProcesadas).toBe(0);
    expect(r.bboxInvalidoDescartados).toBe(0);
    expect(buscarImagenesPorSource(ctx.store, 'src-1')).toHaveLength(0);
  });

  it('escribe los blobs en blobStoreDir/{hash}.{ext} y genera blob_ref relativo', async () => {
    const r = await procesarImagenesDePdf(pdfUnaImagen(), opcionesBase(ctx));
    expect(r.imagenesProcesadas).toBe(1);
    const filas = buscarImagenesPorSource(ctx.store, 'src-1');
    const blobRef = filas[0]?.blobRef ?? '';
    expect(blobRef.endsWith('.png')).toBe(true);
    const contenido = readFileSync(join(ctx.dir, blobRef));
    expect(contenido[0]).toBe(0x89); // firma PNG
    expect(contenido[1]).toBe(0x50);
  });
});

describe('paralelización de descripciones (F2.4)', () => {
  it('describe varias figuras en paralelo con límite de concurrencia', async () => {
    const ctx = abrirCtx();
    let enVuelo = 0;
    let maxEnVuelo = 0;
    const driverLento: DriverLLMVision = {
      proveedor: 'openai',
      async chatConImagen(args) {
        enVuelo++;
        maxEnVuelo = Math.max(maxEnVuelo, enVuelo);
        await new Promise((r) => setTimeout(r, 40));
        enVuelo--;
        return {
          texto: 'Descripción visual: diagrama docente del tema.',
          tokensEntrada: 10,
          tokensSalida: 10,
          modeloUsado: args.modelo,
          proveedor: 'openai',
        };
      },
    };
    try {
      crearSource(ctx.store, 'src-1');
      const pdf = construirPdfConImagenes([
        {
          imagenes: [
            { width: 2, height: 2, rgb: RGB_2X2, cm: [50, 0, 0, 50, 0, 700] },
            { width: 1, height: 1, rgb: RGB_1X1, cm: [30, 0, 0, 30, 100, 100] },
          ],
        },
        {
          imagenes: [
            { width: 2, height: 2, rgb: RGB_2X2, cm: [40, 0, 0, 40, 10, 10] },
            { width: 1, height: 1, rgb: RGB_1X1, cm: [20, 0, 0, 20, 200, 200] },
          ],
        },
      ]);
      const r = await procesarImagenesDePdf(pdf, opcionesBase(ctx, { driverVision: driverLento }));
      expect(r.chunksDescripcion.length).toBeGreaterThanOrEqual(2);
      expect(maxEnVuelo).toBeGreaterThan(1);
      expect(maxEnVuelo).toBeLessThanOrEqual(4);
    } finally {
      ctx.store.cerrar();
      rmSync(ctx.dir, { recursive: true, force: true });
    }
  });
});
