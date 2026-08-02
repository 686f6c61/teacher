/**
 * @module @uni-686f6c61/teacher/lib/ingest-real
 *
 * Ingesta local productiva para el modo consola. Recorre una carpeta o
 * fichero, parsea documentos soportados, chunkifica texto y escribe el
 * `store.db` que consumen los generadores.
 */
import { Buffer } from 'node:buffer';
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, extname, join, resolve } from 'node:path';
import { CODIGOS_ERROR, ErrorTipado } from '@uni-686f6c61/core';
import type { EmbeddingsRouter } from '@uni-686f6c61/teacher-embeddings-router';
import {
  abrirStore,
  buscarChunksPorFingerprint,
  buscarSourcePorFingerprint,
  chunkearTexto,
  dispatchIngesta,
  extraerImagenesPdf,
  fingerprintBinario,
  fingerprintTextoNormalizado,
  htmlToTextSeguro,
  indexarLote,
  insertarChunk,
  insertarSource,
  OPCIONES_EXTRACCION_FIGURAS_DOCENTES,
  procesarImagenesDePdf,
  type RegistroChunk,
  type ResultadoIngesta,
  type Store,
  upsertImagen,
} from '@uni-686f6c61/teacher-kb';
import type { DriverLLMVision } from '@uni-686f6c61/teacher-llm-router';
import { crearDriverVisionDesdePerfil, type ResultadoDriverVision } from './llm-runtime.js';
import { obtenerRutaPerfil } from './profile.js';

const DIM_EMBEDDINGS_DEFECTO = 384;
const TAMANO_CHUNK_DEFECTO = 1800;
const OVERLAP_CHUNK_DEFECTO = 200;
const MAX_ARCHIVOS_DEFECTO = 500;

export const CONFIG_INGESTA_LOCAL = {
  dimEmbeddings: DIM_EMBEDDINGS_DEFECTO,
  tamanoChunk: TAMANO_CHUNK_DEFECTO,
  overlapChunk: OVERLAP_CHUNK_DEFECTO,
  maxArchivos: MAX_ARCHIVOS_DEFECTO,
} as const;

/**
 * Carpetas que no forman parte del temario. Se alinean con el explorador
 * interactivo (`CARPETAS_IGNORADAS_TEMARIO`) y se suman los directorios
 * ocultos (cualquier nombre que empiece por `.`), para no indexar
 * basura de herramientas (`.claude`, `.git`, `.DS_Store`, etc.).
 */
const DIRS_IGNORADOS = new Set([
  '.git',
  'node_modules',
  'dist',
  'build',
  'coverage',
  'release',
  'out',
  'data',
  'tmp',
  'temp',
  '.tsc-cache',
]);

function debeIgnorarEntradaDirectorio(nombre: string): boolean {
  if (nombre.startsWith('.')) return true;
  return DIRS_IGNORADOS.has(nombre);
}

export interface ArgsIngestarTemarioLocal {
  readonly origen: string;
  readonly asignaturaId: string;
  readonly cwd?: string;
  readonly multimodal?: ModoIngestaMultimodal;
  readonly rutaPerfil?: string;
  readonly driverVision?: DriverLLMVision;
  readonly modeloVision?: string;
  readonly embeddingsRouter?: EmbeddingsRouter;
}

export type ModoIngestaMultimodal = 'auto' | 'off' | 'required';

export interface ErrorIngestaArchivo {
  readonly ruta: string;
  readonly motivo: string;
}

export interface ResultadoIngestarTemarioLocal {
  readonly asignaturaId: string;
  readonly storePath: string;
  readonly archivosEncontrados: number;
  readonly archivosProcesados: number;
  readonly archivosOmitidos: number;
  readonly fuentesSaltadas: number;
  readonly chunksInsertados: number;
  readonly imagenesDetectadas: number;
  readonly imagenesDescritas: number;
  readonly imagenesNoIndexables: number;
  readonly figurasVectorizadas: number;
  readonly erroresMultimodal: number;
  readonly errores: readonly ErrorIngestaArchivo[];
}

interface ArchivoSoportado {
  readonly ruta: string;
  readonly mime: string;
  readonly modo: 'orquestador' | 'texto' | 'url';
  readonly formatoTexto?: FormatoTextoLocal;
}

type FormatoTextoLocal = 'plain' | 'html' | 'json' | 'jsonl';

interface ResultadoProcesarArchivo {
  readonly procesado: boolean;
  readonly saltado: boolean;
  readonly chunksInsertados: number;
  readonly imagenesDetectadas: number;
  readonly imagenesDescritas: number;
  readonly imagenesNoIndexables: number;
  readonly figurasVectorizadas: number;
  readonly erroresMultimodal: number;
  readonly sourceId?: string;
}

interface CajaTextoIngesta {
  readonly texto: string;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

interface UnidadChunking {
  readonly pagina: number;
  readonly texto: string;
  readonly parser?: string;
  readonly anchura?: number;
  readonly altura?: number;
  readonly cajasTexto?: ReadonlyArray<CajaTextoIngesta>;
}

interface BBox {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

interface LocalizacionChunk {
  readonly charStart?: number;
  readonly charEnd?: number;
  readonly textItemStart?: number;
  readonly textItemEnd?: number;
  readonly bbox?: BBox;
  readonly precision: 'text_item_range' | 'page_text_bbox' | 'none';
}

interface ContextoMultimodal {
  readonly modo: ModoIngestaMultimodal;
  readonly imagenesDir: string;
  readonly vision?: ResultadoDriverVision;
  readonly embeddingsRouter?: EmbeddingsRouter;
}

export async function ingestarTemarioLocal(
  args: ArgsIngestarTemarioLocal,
): Promise<ResultadoIngestarTemarioLocal> {
  const cwd = args.cwd ?? process.cwd();
  const origenEntrada = args.origen.trim();
  const origen = esUrlHttp(origenEntrada) ? origenEntrada : resolve(expandirHome(origenEntrada));
  const storePath = resolve(cwd, 'data', 'asignaturas', args.asignaturaId, 'store.db');
  const imagenesDir = resolve(cwd, 'data', 'asignaturas', args.asignaturaId, 'imagenes');
  const archivos = listarArchivosSoportados(origen, MAX_ARCHIVOS_DEFECTO);
  const argsMultimodal: {
    modo: ModoIngestaMultimodal;
    imagenesDir: string;
    rutaPerfil?: string;
    driverVision?: DriverLLMVision;
    modeloVision?: string;
    embeddingsRouter?: EmbeddingsRouter;
  } = {
    modo: args.multimodal ?? 'auto',
    imagenesDir,
  };
  if (args.rutaPerfil !== undefined) argsMultimodal.rutaPerfil = args.rutaPerfil;
  if (args.driverVision !== undefined) argsMultimodal.driverVision = args.driverVision;
  if (args.modeloVision !== undefined) argsMultimodal.modeloVision = args.modeloVision;
  if (args.embeddingsRouter !== undefined) argsMultimodal.embeddingsRouter = args.embeddingsRouter;
  const multimodal = resolverContextoMultimodal(argsMultimodal);
  mkdirSync(dirname(storePath), { recursive: true, mode: 0o755 });
  const store = abrirStore({ ruta: storePath, dimEmbeddings: DIM_EMBEDDINGS_DEFECTO });
  const errores: ErrorIngestaArchivo[] = [];
  let archivosProcesados = 0;
  let fuentesSaltadas = 0;
  let chunksInsertados = 0;
  let imagenesDetectadas = 0;
  let imagenesDescritas = 0;
  let imagenesNoIndexables = 0;
  let figurasVectorizadas = 0;
  let erroresMultimodal = 0;

  try {
    let indiceArchivo = 0;
    for (const archivo of archivos.soportados) {
      indiceArchivo++;
      // Progreso por archivo: con temarios de varios PDFs la ingesta puede
      // tardar minutos; sin esto el usuario solo veía "sigue trabajando"
      // sin saber cuánto quedaba (auditoría 2026-06, MF-4).
      console.error(
        `[progreso] ingesta: archivo ${String(indiceArchivo)}/${String(archivos.soportados.length)}: ${basename(archivo.ruta)}`,
      );
      try {
        const r = await procesarArchivo(store, archivo, args.asignaturaId, multimodal);
        if (r.procesado) archivosProcesados++;
        if (r.saltado) fuentesSaltadas++;
        chunksInsertados += r.chunksInsertados;
        imagenesDetectadas += r.imagenesDetectadas;
        imagenesDescritas += r.imagenesDescritas;
        imagenesNoIndexables += r.imagenesNoIndexables;
        figurasVectorizadas += r.figurasVectorizadas;
        erroresMultimodal += r.erroresMultimodal;
      } catch (e: unknown) {
        errores.push({
          ruta: archivo.ruta,
          motivo: e instanceof Error ? e.message : String(e),
        });
      }
    }
  } finally {
    store.cerrar();
  }

  return {
    asignaturaId: args.asignaturaId,
    storePath,
    archivosEncontrados: archivos.totalEncontrados,
    archivosProcesados,
    archivosOmitidos: archivos.omitidos,
    fuentesSaltadas,
    chunksInsertados,
    imagenesDetectadas,
    imagenesDescritas,
    imagenesNoIndexables,
    figurasVectorizadas,
    erroresMultimodal,
    errores,
  };
}

function listarArchivosSoportados(
  origen: string,
  maxArchivos: number,
): {
  readonly soportados: readonly ArchivoSoportado[];
  readonly totalEncontrados: number;
  readonly omitidos: number;
} {
  if (esUrlHttp(origen)) {
    const detectado = detectarArchivoSoportado(origen);
    if (detectado === undefined) {
      throw new Error(`URL no soportada: ${origen}`);
    }
    return { soportados: [detectado], totalEncontrados: 1, omitidos: 0 };
  }
  if (!existsSync(origen)) {
    throw new Error(`No existe la ruta: ${origen}`);
  }
  const stat = statSync(origen);
  const rutas = stat.isDirectory() ? recorrerDirectorio(origen, maxArchivos) : [origen];
  const soportados: ArchivoSoportado[] = [];
  let omitidos = 0;
  for (const ruta of rutas) {
    const detectado = detectarArchivoSoportado(ruta);
    if (detectado === undefined) {
      omitidos++;
      continue;
    }
    soportados.push(detectado);
  }
  if (soportados.length === 0) {
    throw new Error(
      'No he encontrado documentos soportados en esa ruta. Soportados: PDF, PPTX, IPYNB, Markdown/TXT, HTML, JSON/JSONL, CSV/TSV, YAML, subtítulos y código.',
    );
  }
  return { soportados, totalEncontrados: rutas.length, omitidos };
}

function recorrerDirectorio(dir: string, maxArchivos: number): readonly string[] {
  const out: string[] = [];
  const pila = [dir];
  while (pila.length > 0) {
    const actual = pila.pop();
    if (actual === undefined) continue;
    const entradas = readdirSync(actual, { withFileTypes: true }).sort((a, b) =>
      a.name.localeCompare(b.name),
    );
    for (const entrada of entradas) {
      const ruta = join(actual, entrada.name);
      if (entrada.isDirectory()) {
        if (!debeIgnorarEntradaDirectorio(entrada.name)) pila.push(ruta);
        continue;
      }
      if (!entrada.isFile()) continue;
      // Ficheros sueltos ocultos (p. ej. .DS_Store) no son temario.
      if (entrada.name.startsWith('.')) continue;
      out.push(ruta);
      if (out.length >= maxArchivos) return out;
    }
  }
  return out;
}

function detectarArchivoSoportado(ruta: string): ArchivoSoportado | undefined {
  if (esUrlHttp(ruta)) return { ruta, mime: 'text/html', modo: 'url' };
  const ext = extname(ruta).toLowerCase();
  switch (ext) {
    case '.pdf':
      return { ruta, mime: 'application/pdf', modo: 'orquestador' };
    case '.pptx':
      return {
        ruta,
        mime: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
        modo: 'orquestador',
      };
    case '.ipynb':
      return { ruta, mime: 'application/x-ipynb+json', modo: 'orquestador' };
    case '.md':
    case '.markdown':
    case '.txt':
    case '.csv':
    case '.tsv':
    case '.yaml':
    case '.yml':
    case '.srt':
    case '.vtt':
    case '.tex':
      return { ruta, mime: 'text/plain', modo: 'texto', formatoTexto: 'plain' };
    case '.html':
    case '.htm':
      return { ruta, mime: 'text/html', modo: 'texto', formatoTexto: 'html' };
    case '.json':
      return { ruta, mime: 'application/json', modo: 'texto', formatoTexto: 'json' };
    case '.jsonl':
    case '.ndjson':
      return { ruta, mime: 'application/x-ndjson', modo: 'texto', formatoTexto: 'jsonl' };
    case '.ts':
    case '.tsx':
      return { ruta, mime: 'text/x-typescript', modo: 'orquestador' };
    case '.js':
    case '.jsx':
    case '.mjs':
    case '.cjs':
      return { ruta, mime: 'text/x-javascript', modo: 'orquestador' };
    case '.py':
      return { ruta, mime: 'text/x-python', modo: 'orquestador' };
    case '.rs':
      return { ruta, mime: 'text/x-rust', modo: 'orquestador' };
    case '.go':
      return { ruta, mime: 'text/x-go', modo: 'orquestador' };
    default:
      return undefined;
  }
}

async function procesarArchivo(
  store: Store,
  archivo: ArchivoSoportado,
  asignaturaId: string,
  multimodal: ContextoMultimodal,
): Promise<ResultadoProcesarArchivo> {
  if (archivo.modo === 'url') {
    return procesarUrl(store, archivo, asignaturaId);
  }
  // S-M02: cota de tamaño antes de cargar el fichero completo en memoria.
  const MAX_BYTES_INGESTA = 100 * 1024 * 1024; // 100 MiB
  const meta = statSync(archivo.ruta);
  if (meta.size > MAX_BYTES_INGESTA) {
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.INGEST_FICHERO_DEMASIADO_GRANDE,
      mensaje: `El fichero supera el máximo de ingesta (${String(MAX_BYTES_INGESTA)} bytes).`,
      metadatos: { ruta: archivo.ruta, bytes: meta.size, maxBytes: MAX_BYTES_INGESTA },
    });
  }
  const datos = readFileSync(archivo.ruta);
  const sourceFingerprint = fingerprintBinario(datos);
  if (buscarSourcePorFingerprint(store, sourceFingerprint) !== undefined) {
    return {
      procesado: false,
      saltado: true,
      chunksInsertados: 0,
      imagenesDetectadas: 0,
      imagenesDescritas: 0,
      imagenesNoIndexables: 0,
      figurasVectorizadas: 0,
      erroresMultimodal: 0,
    };
  }
  let errorExtraccionTexto: unknown;
  let resultado: ResultadoIngesta;
  try {
    resultado =
      archivo.modo === 'texto'
        ? resultadoTextoPlano(archivo, datos)
        : await dispatchIngesta({ mime: archivo.mime, ruta: archivo.ruta, datos });
  } catch (e) {
    if (archivo.mime !== 'application/pdf' || multimodal.modo === 'off') throw e;
    errorExtraccionTexto = e;
    resultado = {
      tipo: 'pdf-scanned',
      texto: '',
      paginas: [],
      necesitaRevision: true,
    };
  }
  const persistido = persistirResultado({
    store,
    archivo,
    asignaturaId,
    resultado,
    sourceFingerprint,
    bytes: datos.byteLength,
    permitirSinChunks: archivo.mime === 'application/pdf',
  });
  if (archivo.mime !== 'application/pdf' || multimodal.modo === 'off') return persistido;
  const visual = await enriquecerFigurasPdf({
    store,
    archivo,
    asignaturaId,
    datos,
    resultado,
    sourceId: persistido.sourceId ?? `src_${sourceFingerprint.slice(0, 16)}`,
    multimodal,
  });
  const enriquecido = {
    ...persistido,
    chunksInsertados: persistido.chunksInsertados + visual.chunksDescripcionCreados,
    imagenesDetectadas: visual.imagenesDetectadas,
    imagenesDescritas: visual.imagenesDescritas,
    imagenesNoIndexables: visual.imagenesNoIndexables,
    figurasVectorizadas: visual.figurasVectorizadas,
    erroresMultimodal: visual.erroresMultimodal + (errorExtraccionTexto === undefined ? 0 : 1),
  };
  if (
    errorExtraccionTexto !== undefined &&
    enriquecido.imagenesDetectadas === 0 &&
    enriquecido.chunksInsertados === 0
  ) {
    throw errorExtraccionTexto;
  }
  return enriquecido;
}

interface ArgsPersistirResultado {
  readonly store: Store;
  readonly archivo: ArchivoSoportado;
  readonly asignaturaId: string;
  readonly resultado: ResultadoIngesta;
  readonly sourceFingerprint: string;
  readonly bytes: number;
  readonly permitirSinChunks?: boolean;
}

function persistirResultado(args: ArgsPersistirResultado): ResultadoProcesarArchivo {
  const { store, archivo, asignaturaId, resultado, sourceFingerprint, bytes } = args;
  const unidades = unidadesChunking(resultado);
  const chunksPreparados = unidades.flatMap((unidad) => {
    const chunksPagina = chunkearTexto(unidad.texto, {
      tamanoObjetivo: TAMANO_CHUNK_DEFECTO,
      overlap: OVERLAP_CHUNK_DEFECTO,
    });
    let cursorPagina = 0;
    return chunksPagina.map((chunk, indicePagina) => {
      const localizacion = localizarChunkEnPagina(unidad, chunk.content, cursorPagina);
      if (localizacion.charEnd !== undefined) cursorPagina = localizacion.charEnd;
      return {
        pagina: unidad.pagina,
        bloquePagina: indicePagina + 1,
        bloquesPagina: chunksPagina.length,
        unidad,
        localizacion,
        chunk,
      };
    });
  });
  if (chunksPreparados.length === 0) {
    if (args.permitirSinChunks !== true) {
      throw new Error('El documento no contiene texto suficiente para crear chunks.');
    }
  }

  const sourceId = `src_${sourceFingerprint.slice(0, 16)}`;
  const ahora = new Date().toISOString();
  let insertados = 0;
  store.conexion().transaction(() => {
    insertarSource(store, {
      id: sourceId,
      ruta: archivo.ruta,
      tipo: resultado.tipo,
      fingerprint: sourceFingerprint,
      idioma: 'es',
      titulo: basename(archivo.ruta),
      fechaIngesta: ahora,
      status: 'indexed',
      metadata: {
        mime: archivo.mime,
        bytes,
        asignaturaId,
        necesitaRevision: resultado.necesitaRevision ?? false,
        ...(resultado.parser !== undefined ? { parser: resultado.parser } : {}),
        ...(resultado.avisos !== undefined && resultado.avisos.length > 0
          ? { avisosParser: resultado.avisos }
          : {}),
      },
    });
    let idx = 0;
    for (const preparado of chunksPreparados) {
      const content = preparado.chunk.content.trim();
      if (content.length === 0) continue;
      const fingerprint = fingerprintTextoNormalizado(
        `${sourceFingerprint}:${String(preparado.pagina)}:${String(idx)}:${content}`,
      );
      if (buscarChunksPorFingerprint(store, fingerprint).length > 0) {
        idx++;
        continue;
      }
      insertarChunk(store, {
        id: `${sourceId}:c${String(idx + 1).padStart(5, '0')}`,
        sourceId,
        chunkIdx: idx,
        fingerprint,
        content,
        contentType: preparado.chunk.contentType,
        lang: 'es',
        page: preparado.pagina,
        sectionPath: preparado.chunk.sectionPath,
        needsReview: resultado.necesitaRevision ?? false,
        metadata: {
          sourcePath: archivo.ruta,
          sourceTitle: basename(archivo.ruta),
          page: preparado.pagina,
          pageBlockIndex: preparado.bloquePagina,
          pageBlockCount: preparado.bloquesPagina,
          paragraphStart: preparado.bloquePagina,
          paragraphEnd: preparado.bloquePagina,
          parserMime: archivo.mime,
          ...metadatosParserPagina(preparado.unidad, preparado.localizacion),
          chunking: {
            unit: 'characters',
            target: TAMANO_CHUNK_DEFECTO,
            overlap: OVERLAP_CHUNK_DEFECTO,
            scope: 'page',
          },
        },
        asignaturaId,
      });
      insertados++;
      idx++;
    }
  })();

  return {
    procesado: true,
    saltado: false,
    chunksInsertados: insertados,
    imagenesDetectadas: 0,
    imagenesDescritas: 0,
    imagenesNoIndexables: 0,
    figurasVectorizadas: 0,
    erroresMultimodal: 0,
    sourceId,
  };
}

async function procesarUrl(
  store: Store,
  archivo: ArchivoSoportado,
  asignaturaId: string,
): Promise<ResultadoProcesarArchivo> {
  const sourceFingerprint = fingerprintTextoNormalizado(`url:${archivo.ruta}`);
  if (buscarSourcePorFingerprint(store, sourceFingerprint) !== undefined) {
    return {
      procesado: false,
      saltado: true,
      chunksInsertados: 0,
      imagenesDetectadas: 0,
      imagenesDescritas: 0,
      imagenesNoIndexables: 0,
      figurasVectorizadas: 0,
      erroresMultimodal: 0,
    };
  }
  const resultado = await dispatchIngesta({ url: archivo.ruta, asignaturaId });
  return persistirResultado({
    store,
    archivo,
    asignaturaId,
    resultado,
    sourceFingerprint,
    bytes: 0,
  });
}

interface ArgsEnriquecerFigurasPdf {
  readonly store: Store;
  readonly archivo: ArchivoSoportado;
  readonly asignaturaId: string;
  readonly datos: Uint8Array;
  readonly resultado: ResultadoIngesta;
  readonly sourceId: string;
  readonly multimodal: ContextoMultimodal;
}

interface ResultadoFigurasPdf {
  readonly imagenesDetectadas: number;
  readonly imagenesDescritas: number;
  readonly imagenesNoIndexables: number;
  readonly chunksDescripcionCreados: number;
  readonly figurasVectorizadas: number;
  readonly erroresMultimodal: number;
}

async function enriquecerFigurasPdf(args: ArgsEnriquecerFigurasPdf): Promise<ResultadoFigurasPdf> {
  if (args.multimodal.vision !== undefined) {
    try {
      const r = await procesarImagenesDePdf(args.datos, {
        store: args.store,
        driverVision: args.multimodal.vision.driver,
        modeloVision: args.multimodal.vision.modelo,
        blobStoreDir: args.multimodal.imagenesDir,
        asignaturaId: args.asignaturaId,
        sourceId: args.sourceId,
        paginasTexto: args.resultado.paginas,
        sourcePath: args.archivo.ruta,
        sourceTitle: basename(args.archivo.ruta),
      });
      const erroresDescripcion = r.errores.filter((e) => e.etapa === 'descripcion').length;
      const vectorizacion = await vectorizarCaptionsFigura(args, r.chunksDescripcion);
      return {
        imagenesDetectadas: r.imagenesProcesadas,
        imagenesDescritas: Math.max(
          0,
          r.imagenesProcesadas - erroresDescripcion - r.imagenesNoIndexables,
        ),
        imagenesNoIndexables: r.imagenesNoIndexables,
        chunksDescripcionCreados: r.chunksDescripcion.length,
        figurasVectorizadas: vectorizacion.indexados,
        erroresMultimodal: r.errores.length + vectorizacion.errores,
      };
    } catch (e) {
      if (args.multimodal.modo === 'required') throw e;
      return inventariarFigurasPdf(args);
    }
  }
  return inventariarFigurasPdf(args);
}

async function inventariarFigurasPdf(args: ArgsEnriquecerFigurasPdf): Promise<ResultadoFigurasPdf> {
  try {
    const imagenes = await extraerImagenesPdf(args.datos, OPCIONES_EXTRACCION_FIGURAS_DOCENTES);
    if (imagenes.length === 0) {
      return {
        imagenesDetectadas: 0,
        imagenesDescritas: 0,
        imagenesNoIndexables: 0,
        chunksDescripcionCreados: 0,
        figurasVectorizadas: 0,
        erroresMultimodal: 0,
      };
    }
    mkdirSync(args.multimodal.imagenesDir, { recursive: true, mode: 0o700 });
    const ahora = new Date().toISOString();
    let detectadas = 0;
    for (const img of imagenes) {
      if (img.bbox.w <= 0 || img.bbox.h <= 0) continue;
      const blobRef = `${img.hash.slice(0, 32)}.png`;
      writeFileSync(join(args.multimodal.imagenesDir, blobRef), Buffer.from(img.blob), {
        mode: 0o600,
      });
      upsertImagen(args.store, {
        id: `img-${args.sourceId}-${img.hash.slice(0, 16)}`,
        sourceId: args.sourceId,
        asignaturaId: args.asignaturaId,
        page: img.pageIndex,
        bbox: img.bbox,
        mime: img.mime,
        hash: img.hash,
        blobRef,
        createdAt: ahora,
      });
      detectadas++;
    }
    return {
      imagenesDetectadas: detectadas,
      imagenesDescritas: 0,
      imagenesNoIndexables: 0,
      chunksDescripcionCreados: 0,
      figurasVectorizadas: 0,
      erroresMultimodal: 0,
    };
  } catch (e) {
    if (args.multimodal.modo === 'required') throw e;
    return {
      imagenesDetectadas: 0,
      imagenesDescritas: 0,
      imagenesNoIndexables: 0,
      chunksDescripcionCreados: 0,
      figurasVectorizadas: 0,
      erroresMultimodal: 1,
    };
  }
}

async function vectorizarCaptionsFigura(
  args: ArgsEnriquecerFigurasPdf,
  chunks: ReadonlyArray<RegistroChunk>,
): Promise<{ readonly indexados: number; readonly errores: number }> {
  if (chunks.length === 0 || args.multimodal.embeddingsRouter === undefined) {
    return { indexados: 0, errores: 0 };
  }
  const unicos = [...new Map(chunks.map((chunk) => [chunk.id, chunk])).values()];
  try {
    const r = await indexarLote(args.store, args.multimodal.embeddingsRouter, unicos);
    return { indexados: r.indexados, errores: 0 };
  } catch (e) {
    if (args.multimodal.modo === 'required') throw e;
    return { indexados: 0, errores: 1 };
  }
}

function resultadoTextoPlano(archivo: ArchivoSoportado, datos: Uint8Array): ResultadoIngesta {
  const textoCrudo = Buffer.from(datos).toString('utf8');
  const texto = convertirTextoLocal(textoCrudo, archivo.formatoTexto ?? 'plain');
  return {
    tipo: 'text',
    texto,
    paginas: [{ numero: 1, texto }],
  };
}

function convertirTextoLocal(texto: string, formato: FormatoTextoLocal): string {
  if (formato === 'html') {
    return htmlToTextSeguro(texto, { limiteCaracteres: 5_000_000 });
  }
  if (formato === 'json') return normalizarJson(texto);
  if (formato === 'jsonl') return normalizarJsonl(texto);
  return texto;
}

function normalizarJson(texto: string): string {
  try {
    return JSON.stringify(JSON.parse(texto), null, 2);
  } catch {
    return texto;
  }
}

function normalizarJsonl(texto: string): string {
  const lineas = texto.split(/\r?\n/u);
  return lineas
    .map((linea) => {
      const limpia = linea.trim();
      if (limpia.length === 0) return '';
      try {
        return JSON.stringify(JSON.parse(limpia), null, 2);
      } catch {
        return linea;
      }
    })
    .join('\n');
}

function resolverContextoMultimodal(args: {
  readonly modo: ModoIngestaMultimodal;
  readonly imagenesDir: string;
  readonly rutaPerfil?: string;
  readonly driverVision?: DriverLLMVision;
  readonly modeloVision?: string;
  readonly embeddingsRouter?: EmbeddingsRouter;
}): ContextoMultimodal {
  if (args.modo === 'off') {
    return {
      modo: args.modo,
      imagenesDir: args.imagenesDir,
      ...(args.embeddingsRouter !== undefined ? { embeddingsRouter: args.embeddingsRouter } : {}),
    };
  }
  if (args.driverVision !== undefined) {
    return {
      modo: args.modo,
      imagenesDir: args.imagenesDir,
      vision: {
        driver: args.driverVision,
        modelo: args.modeloVision ?? 'modelo-vision',
        proveedor: args.driverVision.proveedor,
      },
      ...(args.embeddingsRouter !== undefined ? { embeddingsRouter: args.embeddingsRouter } : {}),
    };
  }
  const rutaPerfil = args.rutaPerfil ?? obtenerRutaPerfil();
  if (!existsSync(rutaPerfil)) {
    if (args.modo === 'required') {
      throw new Error(`No se ha encontrado profile.yml para activar visión: ${rutaPerfil}`);
    }
    return {
      modo: args.modo,
      imagenesDir: args.imagenesDir,
      ...(args.embeddingsRouter !== undefined ? { embeddingsRouter: args.embeddingsRouter } : {}),
    };
  }
  try {
    return {
      modo: args.modo,
      imagenesDir: args.imagenesDir,
      vision: crearDriverVisionDesdePerfil({ rutaPerfil }),
      ...(args.embeddingsRouter !== undefined ? { embeddingsRouter: args.embeddingsRouter } : {}),
    };
  } catch (e) {
    if (args.modo === 'required') throw e;
    return {
      modo: args.modo,
      imagenesDir: args.imagenesDir,
      ...(args.embeddingsRouter !== undefined ? { embeddingsRouter: args.embeddingsRouter } : {}),
    };
  }
}

function unidadesChunking(resultado: ResultadoIngesta): ReadonlyArray<UnidadChunking> {
  const paginas = resultado.paginas.filter((p) => p.texto.trim().length > 0);
  if (paginas.length > 0) {
    return paginas.map((p) => ({
      pagina: p.numero,
      texto: p.texto,
      ...(p.parser !== undefined ? { parser: p.parser } : {}),
      ...(p.anchura !== undefined ? { anchura: p.anchura } : {}),
      ...(p.altura !== undefined ? { altura: p.altura } : {}),
      ...(p.cajasTexto !== undefined
        ? {
            cajasTexto: p.cajasTexto.map((c) => ({
              texto: c.texto,
              x: c.x,
              y: c.y,
              width: c.width,
              height: c.height,
            })),
          }
        : {}),
    }));
  }
  if (resultado.texto.trim().length === 0) return [];
  return [{ pagina: 1, texto: resultado.texto }];
}

function metadatosParserPagina(
  unidad: UnidadChunking,
  localizacion: LocalizacionChunk,
): Record<string, unknown> {
  const textItemCount = unidad.cajasTexto?.length ?? 0;
  const pageSpatial =
    unidad.anchura !== undefined || unidad.altura !== undefined || textItemCount > 0
      ? {
          ...(unidad.anchura !== undefined ? { width: unidad.anchura } : {}),
          ...(unidad.altura !== undefined ? { height: unidad.altura } : {}),
          textItemCount,
        }
      : undefined;
  const spatial =
    localizacion.precision !== 'none'
      ? {
          precision: localizacion.precision,
          ...(localizacion.charStart !== undefined ? { charStart: localizacion.charStart } : {}),
          ...(localizacion.charEnd !== undefined ? { charEnd: localizacion.charEnd } : {}),
          ...(localizacion.textItemStart !== undefined
            ? { textItemStart: localizacion.textItemStart }
            : {}),
          ...(localizacion.textItemEnd !== undefined
            ? { textItemEnd: localizacion.textItemEnd }
            : {}),
          ...(localizacion.bbox !== undefined ? { bbox: localizacion.bbox } : {}),
        }
      : undefined;
  return {
    ...(unidad.parser !== undefined ? { parserBackend: unidad.parser } : {}),
    ...(pageSpatial !== undefined ? { pageSpatial } : {}),
    ...(spatial !== undefined ? { spatial } : {}),
  };
}

function localizarChunkEnPagina(
  unidad: UnidadChunking,
  contenido: string,
  desde: number,
): LocalizacionChunk {
  const texto = contenido.trim();
  const charStart = texto.length > 0 ? unidad.texto.indexOf(texto, Math.max(0, desde)) : -1;
  const charEnd = charStart >= 0 ? charStart + texto.length : undefined;
  const base = {
    ...(charStart >= 0 ? { charStart } : {}),
    ...(charEnd !== undefined ? { charEnd } : {}),
  };
  const cajas = unidad.cajasTexto ?? [];
  if (cajas.length === 0) {
    return { ...base, precision: 'none' };
  }
  const rango = localizarRangoCajas(cajas, texto);
  if (rango !== undefined) {
    const bbox = bboxCajas(cajas.slice(rango.inicio, rango.fin + 1));
    return {
      ...base,
      textItemStart: rango.inicio,
      textItemEnd: rango.fin,
      ...(bbox !== undefined ? { bbox } : {}),
      precision: 'text_item_range',
    };
  }
  const bbox = bboxCajas(cajas);
  return {
    ...base,
    ...(bbox !== undefined ? { bbox } : {}),
    precision: 'page_text_bbox',
  };
}

function localizarRangoCajas(
  cajas: ReadonlyArray<CajaTextoIngesta>,
  contenido: string,
): { readonly inicio: number; readonly fin: number } | undefined {
  const texto = contenido.trim().replace(/\s+/gu, ' ');
  if (texto.length === 0) return undefined;
  let unido = '';
  const rangos: Array<{ readonly inicio: number; readonly fin: number }> = [];
  for (let i = 0; i < cajas.length; i++) {
    if (unido.length > 0) unido += ' ';
    const inicio = unido.length;
    unido += (cajas[i]?.texto ?? '').replace(/\s+/gu, ' ');
    rangos.push({ inicio, fin: unido.length });
  }
  const inicioTexto = unido.indexOf(texto);
  if (inicioTexto < 0) return undefined;
  const finTexto = inicioTexto + texto.length;
  const inicio = rangos.findIndex((r) => r.fin > inicioTexto);
  const fin = rangos.findIndex((r) => r.inicio < finTexto && r.fin >= finTexto);
  if (inicio < 0 || fin < 0) return undefined;
  return { inicio, fin };
}

function bboxCajas(cajas: ReadonlyArray<CajaTextoIngesta>): BBox | undefined {
  if (cajas.length === 0) return undefined;
  const xs = cajas.map((c) => c.x);
  const ys = cajas.map((c) => c.y);
  const x2s = cajas.map((c) => c.x + c.width);
  const y2s = cajas.map((c) => c.y + c.height);
  const x = Math.min(...xs);
  const y = Math.min(...ys);
  const x2 = Math.max(...x2s);
  const y2 = Math.max(...y2s);
  return {
    x: Number(x.toFixed(2)),
    y: Number(y.toFixed(2)),
    w: Number((x2 - x).toFixed(2)),
    h: Number((y2 - y).toFixed(2)),
  };
}

function expandirHome(ruta: string): string {
  if (ruta === '~') return process.env['HOME'] ?? ruta;
  if (ruta.startsWith('~/')) return join(process.env['HOME'] ?? '', ruta.slice(2));
  return ruta;
}

function esUrlHttp(valor: string): boolean {
  return /^https?:\/\//iu.test(valor.trim());
}
