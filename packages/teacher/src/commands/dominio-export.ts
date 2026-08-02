/**
 * @module @uni-686f6c61/teacher/commands/dominio-export
 *
 * Dominio de exportaciones (Markdown, LaTeX, PDF, DOCX, HTML, Moodle
 * XML, ICS) y del informe de coste por telemetría. Paso 4 del troceo
 * de dependencias-prod.ts (C6): funciones movidas tal cual.
 */
import {
  copyFileSync,
  type Dirent,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { basename, dirname, extname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { CODIGOS_ERROR, ErrorTipado } from '@uni-686f6c61/core';
import type { ResultadoVerificacion } from '@uni-686f6c61/teacher-bibliography';
import {
  type ArtefactoExportable,
  exportar as exportarUniversal,
} from '@uni-686f6c61/teacher-export';
import { type Ejercicio, exportarEjerciciosMd } from '@uni-686f6c61/teacher-generation';
import type { ChunkParaGeneracion, Conexion } from '@uni-686f6c61/teacher-kb';
import { exportarCalendario } from '@uni-686f6c61/teacher-kb';
import {
  type AuditoriaLaboratorios,
  exportarAuditoriaLaboratoriosMd,
  exportarLaboratorioMd,
  exportarLaboratoriosCompletosMd,
  type LaboratorioDocente,
} from '@uni-686f6c61/teacher-lab';
import {
  abrirStoreAsignatura,
  cargarChunksAsignatura,
  extractoLiteral,
  filtrarChunksPorTema,
  referenciaExactaChunk,
  resolverAsignaturaId,
  resolverOutputPath,
  rutaStoreAsignatura,
  slugArchivo,
} from '../lib/course-runtime.js';
import { resolverPathSeguro } from '../lib/paths.js';
import type { ResumenEjecucion } from './dependencias.js';
import { leerNumero, leerNumeroEntero, leerString } from './helpers-args.js';
import {
  conStore,
  esRuidoConceptual,
  limpiarConceptoGrafo,
  normalizarTema,
  type ReferenciaBibliograficaCandidata,
} from './helpers-curso.js';
import {
  crearDocxDesdeMarkdown,
  crearPdfTexto,
  escaparXml,
  markdownALatex,
  markdownATextoPlano,
} from './helpers-formatos.js';
import {
  archivosPrincipalesHtml,
  crearHtmlDesdeMarkdown,
  crearHtmlDocumento,
  crearIndiceHtmlMarkdown,
  EXTENSIONES_HTML_EXPORTABLES,
  leerPresentacionParaHtml,
  nombreOrdenableGrafo,
  tituloMarkdown,
} from './helpers-html.js';
import { escribirTextoOpcional, informarArchivoEscrito } from './helpers-salida.js';

export async function exportMdReal(
  args: Readonly<Record<string, unknown>>,
): Promise<ResumenEjecucion> {
  const artefacto = cargarArtefactoComoMarkdown(args);
  return escribirTextoOpcional(artefacto.markdown, args, `${artefacto.nombreBase}.md`, 'md');
}

export async function exportLatexReal(
  args: Readonly<Record<string, unknown>>,
): Promise<ResumenEjecucion> {
  const artefacto = cargarArtefactoComoTexto(args, 'latex');
  return escribirTextoOpcional(artefacto.texto, args, `${artefacto.nombreBase}.tex`, 'latex');
}

export async function exportPdfReal(
  args: Readonly<Record<string, unknown>>,
): Promise<ResumenEjecucion> {
  const artefacto = cargarArtefactoComoMarkdown(args);
  const cwd = resolve(leerString(args, 'baseDir') ?? process.cwd());
  const ruta =
    resolverOutputPath(args, cwd, `${artefacto.nombreBase}.pdf`) ??
    resolve(cwd, 'out', 'exports', `${artefacto.nombreBase}.pdf`);
  mkdirSync(dirname(ruta), { recursive: true, mode: 0o755 });
  writeFileSync(ruta, crearPdfTexto(markdownATextoPlano(artefacto.markdown)));
  informarArchivoEscrito('PDF', ruta);
  return {
    ok: true,
    detalle: [
      `Archivo escrito: ${ruta}`,
      'Formato: PDF básico, texto editable/seleccionable.',
    ].join('\n'),
  };
}

export async function exportDocxReal(
  args: Readonly<Record<string, unknown>>,
): Promise<ResumenEjecucion> {
  const artefacto = cargarArtefactoComoMarkdown(args);
  const cwd = resolve(leerString(args, 'baseDir') ?? process.cwd());
  const ruta =
    resolverOutputPath(args, cwd, `${artefacto.nombreBase}.docx`) ??
    resolve(cwd, 'out', 'exports', `${artefacto.nombreBase}.docx`);
  mkdirSync(dirname(ruta), { recursive: true, mode: 0o755 });
  crearDocxDesdeMarkdown(artefacto.markdown, ruta);
  informarArchivoEscrito('DOCX', ruta);
  return {
    ok: true,
    detalle: [`Archivo escrito: ${ruta}`, 'Formato: DOCX editable.'].join('\n'),
  };
}

export async function exportHtmlReal(
  args: Readonly<Record<string, unknown>>,
): Promise<ResumenEjecucion> {
  const cwd = resolve(leerString(args, 'baseDir') ?? process.cwd());
  const referencia = leerReferenciaArtefacto(args);
  const rutaEntrada = resolverRutaEntradaHtml(referencia, cwd);
  const stat = statSync(rutaEntrada);
  const presentacion = leerPresentacionParaHtml(rutaEntrada);
  if (stat.isDirectory()) {
    const archivos = archivosPrincipalesHtml(
      [
        ...listarArchivosRecursivo(
          rutaEntrada,
          EXTENSIONES_HTML_EXPORTABLES,
          leerNumeroEntero(args, 'maxFiles') ?? 10_000,
        ),
      ].sort((a, b) => nombreOrdenableGrafo(a).localeCompare(nombreOrdenableGrafo(b), 'es')),
    );
    const html =
      archivos.length > 0
        ? crearIndiceHtmlMarkdown({
            titulo: `Visor HTML: ${basename(rutaEntrada)}`,
            subtitulo: 'Artefactos renderizados para revisión en navegador.',
            baseDir: rutaEntrada,
            archivos,
            presentacion,
          })
        : crearHtmlDocumento({
            titulo: `Visor HTML: ${basename(rutaEntrada)}`,
            subtitulo: 'Carpeta sin artefactos exportables todavía.',
            contenido: '<p>No hay artefactos exportables en esta carpeta.</p>',
            conMermaid: false,
            presentacion,
          });
    const ruta = resolverOutputPath(args, cwd, 'index.html') ?? join(rutaEntrada, 'index.html');
    mkdirSync(dirname(ruta), { recursive: true, mode: 0o755 });
    writeFileSync(ruta, html, 'utf8');
    informarArchivoEscrito('HTML', ruta);
    return {
      ok: true,
      detalle: [
        `Archivo escrito: ${ruta}`,
        `Artefactos incluidos: ${String(archivos.length)}`,
        'Formato: HTML con visor Mermaid en blanco y negro.',
      ].join('\n'),
    };
  }

  const artefacto = cargarArtefactoComoMarkdown({ id: rutaEntrada, baseDir: cwd });
  const html = crearHtmlDesdeMarkdown({
    titulo: tituloMarkdown(artefacto.markdown) ?? artefacto.nombreBase,
    subtitulo: `Exportación HTML de ${artefacto.nombreBase}.`,
    markdown: artefacto.markdown,
    presentacion,
  });
  const ruta =
    resolverOutputPath(args, cwd, `${artefacto.nombreBase}.html`) ??
    resolve(cwd, 'out', 'exports', `${artefacto.nombreBase}.html`);
  mkdirSync(dirname(ruta), { recursive: true, mode: 0o755 });
  writeFileSync(ruta, html, 'utf8');
  informarArchivoEscrito('HTML', ruta);
  return {
    ok: true,
    detalle: [
      `Archivo escrito: ${ruta}`,
      'Formato: HTML con visor Mermaid en blanco y negro.',
    ].join('\n'),
  };
}

export async function visorRagReal(
  args: Readonly<Record<string, unknown>>,
): Promise<ResumenEjecucion> {
  const cwd = resolve(leerString(args, 'baseDir') ?? process.cwd());
  const asignaturaId = resolverAsignaturaId(args, cwd);
  const maxChunks = limitarEntero(leerNumeroEntero(args, 'maxChunks') ?? 2500, 1, 20_000);
  const maxImages = limitarEntero(leerNumeroEntero(args, 'maxImages') ?? 500, 1, 5000);
  const ruta =
    resolverOutputPath(args, cwd, 'index.html') ?? resolve(cwd, 'out', 'visor-rag', 'index.html');
  const { store, ruta: rutaStore } = abrirStoreAsignatura(asignaturaId, cwd);
  try {
    const db = store.conexion();
    const chunks = leerChunksVisor(db, asignaturaId, maxChunks);
    const fuentes = leerFuentesVisor(db);
    const imagenes = leerImagenesVisor(db, asignaturaId, maxImages);
    const statsChunks = leerStatsChunksVisor(db, asignaturaId);
    const statsImagenes = leerStatsImagenesVisor(db, asignaturaId);
    const vectoresChunks = leerVectoresChunksVisor(
      db,
      asignaturaId,
      maxChunks,
      store.dimEmbeddings(),
    );
    const puntos = proyectarEmbeddingsChunks(vectoresChunks);
    const snapshot = crearSnapshotVisorRag({
      asignaturaId,
      rutaStore,
      cwd,
      rutaHtml: ruta,
      chunks,
      fuentes,
      imagenes,
      vectoresChunks,
      puntos,
      statsChunks,
      statsImagenes,
    });
    const html = crearHtmlVisorRag(snapshot);
    mkdirSync(dirname(ruta), { recursive: true, mode: 0o755 });
    writeFileSync(ruta, html, 'utf8');
    informarArchivoEscrito('HTML', ruta);
    return {
      ok: true,
      detalle: [
        `Archivo escrito: ${ruta}`,
        `Asignatura: ${asignaturaId}`,
        `Fuentes: ${String(statsChunks.fuentes)}`,
        `Chunks: ${String(statsChunks.chunks)} (${String(statsChunks.vectorizados)} vectorizados)`,
        `Figuras: ${String(statsImagenes.total)} (${String(statsImagenes.descritas)} descritas, ${String(statsImagenes.vectorizadas)} vectorizadas)`,
        'Formato: visor HTML local para auditar índice RAG, chunks, figuras, linaje y referencias.',
      ].join('\n'),
    };
  } finally {
    store.cerrar();
  }
}

export async function exportMoodleReal(
  args: Readonly<Record<string, unknown>>,
): Promise<ResumenEjecucion> {
  const cwd = resolve(leerString(args, 'baseDir') ?? process.cwd());
  const tema = leerString(args, 'tema') ?? '';
  const asignaturaId = resolverAsignaturaId(args, cwd);
  const maxPreguntas = Math.max(
    1,
    Math.min(50, Math.trunc(leerNumero(args, 'numPreguntas') ?? 10)),
  );
  const chunks = seleccionarChunksMoodle(
    filtrarChunksPorTema(await cargarChunksAsignatura(asignaturaId, { cwd }), tema),
    maxPreguntas,
  );
  if (chunks.length === 0) {
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.GEN_CHUNKS_VACIOS,
      mensaje: `No hay fragmentos para exportar un banco Moodle del tema ${tema}.`,
      metadatos: { asignaturaId, tema },
    });
  }
  const xml = crearMoodleXml(tema, chunks);
  return escribirTextoOpcional(xml, args, `moodle-${slugArchivo(tema)}.xml`, 'moodle-xml');
}

export async function exportIcsReal(
  args: Readonly<Record<string, unknown>>,
): Promise<ResumenEjecucion> {
  const cwd = resolve(leerString(args, 'baseDir') ?? process.cwd());
  const asignaturaId = resolverAsignaturaId(args, cwd);
  return conStore(
    asignaturaId,
    async (ctx) => {
      const ics = exportarCalendario({ asignaturaId, formato: 'ical', deps: { store: ctx.store } });
      return escribirTextoOpcional(ics, args, `calendario-${slugArchivo(asignaturaId)}.ics`, 'ics');
    },
    cwd,
  );
}

export async function reporteCosteReal(
  args: Readonly<Record<string, unknown>>,
): Promise<ResumenEjecucion> {
  const cwd = resolve(leerString(args, 'baseDir') ?? process.cwd());
  const asignaturaId = resolverAsignaturaId(args, cwd);
  const rutas = resolverRutasCoste(args);
  const maxArchivos = leerNumeroEntero(args, 'maxFiles') ?? 10_000;
  const incluirLogs = args['includeLogs'] === true || leerString(args, 'includeLogs') === 'true';
  const extensiones = new Set(
    incluirLogs ? ['.json', '.ndjson', '.md', '.log', '.txt'] : ['.json', '.ndjson', '.md'],
  );
  const archivos = rutas.flatMap((ruta) =>
    listarArchivosTelemetria(ruta, extensiones, maxArchivos),
  );
  const telemetria = sumarTelemetriaArchivos(archivos);
  const storePath = rutaStoreAsignatura(asignaturaId, cwd);
  const lineas = [
    'Informe de consumo local',
    `Asignatura: ${asignaturaId}`,
    `Store: ${existsSync(storePath) ? storePath : 'no encontrado en este directorio'}`,
    `Rutas revisadas: ${rutas.length > 0 ? rutas.join(', ') : 'ninguna'}`,
    `Logs de auditoría incluidos: ${incluirLogs ? 'sí' : 'no'}`,
    `Archivos revisados: ${String(archivos.length)}`,
    `Archivos con telemetría: ${String(telemetria.archivosConTelemetria)}`,
    `Registros de telemetría detectados: ${String(telemetria.registros)}`,
    `Tokens de entrada detectados: ${String(telemetria.tokensEntrada)}`,
    `Tokens de salida detectados: ${String(telemetria.tokensSalida)}`,
    `Tokens totales detectados: ${String(telemetria.tokensEntrada + telemetria.tokensSalida)}`,
    `Modelos detectados: ${formatearModelosTelemetria(telemetria.modelos)}`,
    'Coste USD: no calculado; el proveedor/modelo local no trae una tabla de precios verificable.',
  ];
  // Plan calidad 2026-06: agregado de notas de los side-cars .calidad.json.
  const calidades = archivos
    .filter((a) => a.endsWith('.calidad.json'))
    .map((a) => {
      try {
        const datos = JSON.parse(readFileSync(a, 'utf8')) as { nota?: number };
        return typeof datos.nota === 'number' ? datos.nota : undefined;
      } catch {
        return undefined;
      }
    })
    .filter((n): n is number => n !== undefined);
  if (calidades.length > 0) {
    const media = Math.round(calidades.reduce((x, y) => x + y, 0) / calidades.length);
    lineas.push(
      `Calidad media: ${String(media)}/100 sobre ${String(calidades.length)} artefacto(s) evaluados.`,
    );
  }
  if (rutas.length === 0) {
    lineas.push(
      '',
      'No he encontrado una carpeta de salida por defecto. Usa, por ejemplo:',
      '  teacher cost /ruta/a/la/carpeta-de-artefactos',
      '  teacher cost --output-dir out',
      '  teacher cost /ruta/a/la/carpeta --include-logs',
    );
  } else if (telemetria.registros === 0) {
    lineas.push(
      '',
      'No he encontrado telemetría en esas rutas. Revisa que los artefactos incluyan JSON/logs con tokensEntrada/tokensSalida o usage.',
    );
  }
  if (leerString(args, 'modelos') !== undefined || args['modelos'] === true) {
    lineas.push(
      '',
      'Nota: teacher acumula tokens cuando los artefactos guardan telemetría. Para precios, añade una tabla local antes de convertir tokens a euros o USD.',
    );
  }
  return { ok: true, detalle: lineas.join('\n') };
}

export interface ChunkParaFuente {
  readonly paginas: Set<number>;
}

export interface BibliografiaVerificada {
  readonly candidato: ReferenciaBibliograficaCandidata;
  readonly resultado: ResultadoVerificacion;
  readonly citaApa: string;
}

export interface BibliografiaPendiente {
  readonly candidato: ReferenciaBibliograficaCandidata;
  readonly motivo: string;
}

export interface ArtefactoMarkdown {
  readonly markdown: string;
  readonly nombreBase: string;
}

export interface ArtefactoTexto {
  readonly texto: string;
  readonly nombreBase: string;
}

interface SumaTelemetria {
  readonly archivosConTelemetria: number;
  readonly registros: number;
  readonly tokensEntrada: number;
  readonly tokensSalida: number;
  readonly modelos: Map<string, number>;
}

const TIPOS_ARTEFACTO_EXPORTABLES = new Set([
  'ejercicio',
  'lote_ejercicios',
  'rubrica',
  'correccion',
  'bibliografia',
  'grafo',
  'calendar',
]);

interface FilaChunkVisor {
  readonly id: string;
  readonly source_id: string;
  readonly chunk_idx: number;
  readonly content: string;
  readonly content_type: string;
  readonly page: number | null;
  readonly section_path: string | null;
  readonly model_embedding: string | null;
  readonly dim: number | null;
  readonly embedded_at: string | null;
  readonly needs_review: number;
  readonly metadata_json: string;
  readonly source_title: string | null;
  readonly source_path: string | null;
  readonly source_type: string | null;
  readonly topic_titles: string | null;
}

interface FilaFuenteVisor {
  readonly id: string;
  readonly ruta: string;
  readonly tipo: string;
  readonly titulo: string | null;
  readonly status: string;
  readonly metadata_json: string;
}

interface FilaImagenVisor {
  readonly id: string;
  readonly source_id: string;
  readonly page: number;
  readonly bbox_x: number;
  readonly bbox_y: number;
  readonly bbox_w: number;
  readonly bbox_h: number;
  readonly descripcion_chunk_id: string | null;
  readonly embedding_modelo: string | null;
  readonly embedding_vec: Buffer | null;
  readonly blob_ref: string | null;
  readonly mime: string;
  readonly hash: string;
  readonly error: string | null;
  readonly source_title: string | null;
  readonly source_path: string | null;
  readonly descripcion_content: string | null;
  readonly descripcion_model_embedding: string | null;
  readonly descripcion_dim: number | null;
  readonly descripcion_chunk_idx: number | null;
  readonly descripcion_page: number | null;
  readonly descripcion_metadata_json: string | null;
}

interface FilaVectorChunkVisor {
  readonly id: string;
  readonly embedding: Buffer;
}

interface StatsChunksVisor {
  readonly chunks: number;
  readonly fuentes: number;
  readonly vectorizados: number;
  readonly pendientesRevision: number;
  readonly conPagina: number;
  readonly conLocalizador: number;
  readonly caracteresMedia: number;
  readonly modelos: readonly string[];
  readonly dimensiones: readonly number[];
}

interface StatsImagenesVisor {
  readonly total: number;
  readonly descritas: number;
  readonly vectorizadas: number;
  readonly conError: number;
  readonly modelos: readonly string[];
}

interface PuntoEmbeddingVisor {
  readonly x: number;
  readonly y: number;
  readonly modo: 'embedding' | 'metadata';
}

interface ChunkSnapshotVisor {
  readonly id: string;
  readonly indice: number;
  readonly indiceEtiqueta: string;
  readonly tipo: string;
  readonly tipoEtiqueta: string;
  readonly fuente: string;
  readonly fuenteRuta: string;
  readonly temas: readonly string[];
  readonly pagina?: number;
  readonly localizador: string;
  readonly referencia: string;
  readonly vectorizado: boolean;
  readonly modeloEmbedding: string;
  readonly dim?: number;
  readonly necesitaRevision: boolean;
  readonly caracteres: number;
  readonly extracto: string;
  readonly contenido: string;
  readonly x: number;
  readonly y: number;
  readonly modoMapa: 'embedding' | 'metadata';
  readonly figura?: FiguraChunkSnapshotVisor;
}

interface FiguraChunkSnapshotVisor {
  readonly id: string;
  readonly referencia: string;
  readonly zona: string;
  readonly src?: string;
  readonly descripcion: string;
  readonly vectorizada: boolean;
  readonly linaje: LinajeFiguraVisor;
}

interface FuenteSnapshotVisor {
  readonly id: string;
  readonly titulo: string;
  readonly ruta: string;
  readonly tipo: string;
  readonly status: string;
  readonly chunks: number;
}

interface ImagenSnapshotVisor {
  readonly id: string;
  readonly fuente: string;
  readonly pagina: number;
  readonly referencia: string;
  readonly zona: string;
  readonly src?: string;
  readonly descripcion: string;
  readonly vectorizada: boolean;
  readonly modeloEmbedding: string;
  readonly error: string;
  readonly linaje: LinajeFiguraVisor;
}

interface LinajeFiguraVisor {
  readonly viaRag: 'imagen' | 'descripcion' | 'pendiente';
  readonly usoCreacion: string;
  readonly usoVisionado: string;
  readonly imagenId: string;
  readonly hash: string;
  readonly blobRef: string;
  readonly descripcionChunkId: string;
  readonly descripcionReferencia: string;
  readonly embedding: EmbeddingResumenVisor;
}

interface EmbeddingResumenVisor {
  readonly disponible: boolean;
  readonly origen: 'imagen' | 'descripcion' | 'pendiente';
  readonly modelo: string;
  readonly dimensiones?: number;
  readonly norma?: number;
  readonly preview: readonly number[];
}

interface SnapshotVisorRag {
  readonly generadoEn: string;
  readonly asignaturaId: string;
  readonly resumen: {
    readonly fuentes: number;
    readonly chunks: number;
    readonly vectorizados: number;
    readonly pendientesRevision: number;
    readonly conPagina: number;
    readonly conLocalizador: number;
    readonly caracteresMedia: number;
    readonly figuras: number;
    readonly figurasDescritas: number;
    readonly figurasVectorizadas: number;
    readonly figurasConError: number;
    readonly modelosChunks: readonly string[];
    readonly dimensionesChunks: readonly number[];
    readonly modelosImagenes: readonly string[];
  };
  readonly fuentes: readonly FuenteSnapshotVisor[];
  readonly chunks: readonly ChunkSnapshotVisor[];
  readonly imagenes: readonly ImagenSnapshotVisor[];
}

function leerChunksVisor(
  db: Conexion,
  asignaturaId: string,
  maxChunks: number,
): readonly FilaChunkVisor[] {
  return db
    .prepare(
      `SELECT
         c.id, c.source_id, c.chunk_idx, c.content, c.content_type, c.page,
         c.section_path, c.model_embedding, c.dim, c.embedded_at, c.needs_review,
         c.metadata_json, s.titulo AS source_title, s.ruta AS source_path,
         s.tipo AS source_type,
         (
           SELECT GROUP_CONCAT(DISTINCT t.title)
           FROM topic_chunks tc
           JOIN topics t ON t.id = tc.topic_id
           WHERE tc.chunk_id = c.id
         ) AS topic_titles
       FROM chunks c
       LEFT JOIN sources s ON s.id = c.source_id
       WHERE c.asignatura_id = ? OR c.asignatura_id IS NULL
       ORDER BY c.source_id, c.page, c.chunk_idx
       LIMIT ?`,
    )
    .all(asignaturaId, maxChunks) as readonly FilaChunkVisor[];
}

function leerFuentesVisor(db: Conexion): readonly FilaFuenteVisor[] {
  return db
    .prepare(
      `SELECT id, ruta, tipo, titulo, status, metadata_json
       FROM sources
       ORDER BY titulo, ruta`,
    )
    .all() as readonly FilaFuenteVisor[];
}

function leerImagenesVisor(
  db: Conexion,
  asignaturaId: string,
  maxImages: number,
): readonly FilaImagenVisor[] {
  return db
    .prepare(
      `SELECT
         i.id, i.source_id, i.page, i.bbox_x, i.bbox_y, i.bbox_w, i.bbox_h,
         i.descripcion_chunk_id, i.embedding_modelo, i.embedding_vec, i.blob_ref,
         i.mime, i.hash, i.error, s.titulo AS source_title, s.ruta AS source_path,
         c.content AS descripcion_content,
         c.model_embedding AS descripcion_model_embedding,
         c.dim AS descripcion_dim,
         c.chunk_idx AS descripcion_chunk_idx,
         c.page AS descripcion_page,
         c.metadata_json AS descripcion_metadata_json
       FROM imagenes i
       LEFT JOIN sources s ON s.id = i.source_id
       LEFT JOIN chunks c ON c.id = i.descripcion_chunk_id
       WHERE i.asignatura_id = ? OR i.asignatura_id IS NULL
       ORDER BY i.source_id, i.page, i.id
       LIMIT ?`,
    )
    .all(asignaturaId, maxImages) as readonly FilaImagenVisor[];
}

function leerStatsChunksVisor(db: Conexion, asignaturaId: string): StatsChunksVisor {
  const row = db
    .prepare(
      `SELECT
         COUNT(*) AS chunks,
         COUNT(DISTINCT source_id) AS fuentes,
         SUM(CASE WHEN model_embedding IS NOT NULL THEN 1 ELSE 0 END) AS vectorizados,
         SUM(CASE WHEN needs_review = 1 THEN 1 ELSE 0 END) AS pendientesRevision,
         SUM(CASE WHEN page IS NOT NULL THEN 1 ELSE 0 END) AS conPagina,
         SUM(CASE WHEN json_extract(metadata_json, '$.paragraphStart') IS NOT NULL
                   OR json_extract(metadata_json, '$.pageBlockIndex') IS NOT NULL
                   OR page IS NOT NULL THEN 1 ELSE 0 END) AS conLocalizador,
         AVG(LENGTH(content)) AS caracteresMedia
       FROM chunks
       WHERE asignatura_id = ? OR asignatura_id IS NULL`,
    )
    .get(asignaturaId) as {
    chunks: number;
    fuentes: number;
    vectorizados: number | null;
    pendientesRevision: number | null;
    conPagina: number | null;
    conLocalizador: number | null;
    caracteresMedia: number | null;
  };
  const modelos = db
    .prepare(
      `SELECT DISTINCT model_embedding AS modelo
       FROM chunks
       WHERE (asignatura_id = ? OR asignatura_id IS NULL)
         AND model_embedding IS NOT NULL
       ORDER BY model_embedding`,
    )
    .all(asignaturaId) as readonly { modelo: string }[];
  const dimensiones = db
    .prepare(
      `SELECT DISTINCT dim
       FROM chunks
       WHERE (asignatura_id = ? OR asignatura_id IS NULL)
         AND dim IS NOT NULL
       ORDER BY dim`,
    )
    .all(asignaturaId) as readonly { dim: number }[];
  return {
    chunks: row.chunks,
    fuentes: row.fuentes,
    vectorizados: row.vectorizados ?? 0,
    pendientesRevision: row.pendientesRevision ?? 0,
    conPagina: row.conPagina ?? 0,
    conLocalizador: row.conLocalizador ?? 0,
    caracteresMedia: Math.round(row.caracteresMedia ?? 0),
    modelos: modelos.map((m) => m.modelo),
    dimensiones: dimensiones.map((d) => d.dim),
  };
}

function leerStatsImagenesVisor(db: Conexion, asignaturaId: string): StatsImagenesVisor {
  const row = db
    .prepare(
      `SELECT
         COUNT(*) AS total,
         SUM(CASE WHEN descripcion_chunk_id IS NOT NULL THEN 1 ELSE 0 END) AS descritas,
         SUM(CASE WHEN embedding_vec IS NOT NULL OR c.model_embedding IS NOT NULL THEN 1 ELSE 0 END) AS vectorizadas,
         SUM(CASE WHEN error IS NOT NULL THEN 1 ELSE 0 END) AS conError
       FROM imagenes
       LEFT JOIN chunks c ON c.id = imagenes.descripcion_chunk_id
       WHERE imagenes.asignatura_id = ? OR imagenes.asignatura_id IS NULL`,
    )
    .get(asignaturaId) as {
    total: number;
    descritas: number | null;
    vectorizadas: number | null;
    conError: number | null;
  };
  const modelos = db
    .prepare(
      `SELECT DISTINCT modelo
       FROM (
         SELECT embedding_modelo AS modelo
         FROM imagenes
         WHERE (asignatura_id = ? OR asignatura_id IS NULL)
           AND embedding_modelo IS NOT NULL
         UNION
         SELECT c.model_embedding AS modelo
         FROM imagenes i
         JOIN chunks c ON c.id = i.descripcion_chunk_id
         WHERE (i.asignatura_id = ? OR i.asignatura_id IS NULL)
           AND c.model_embedding IS NOT NULL
       )
       ORDER BY modelo`,
    )
    .all(asignaturaId, asignaturaId) as readonly { modelo: string }[];
  return {
    total: row.total,
    descritas: row.descritas ?? 0,
    vectorizadas: row.vectorizadas ?? 0,
    conError: row.conError ?? 0,
    modelos: modelos.map((m) => m.modelo),
  };
}

function leerVectoresChunksVisor(
  db: Conexion,
  asignaturaId: string,
  maxChunks: number,
  dimEmbeddings: number,
): readonly { id: string; vector: Float32Array }[] {
  const filas = db
    .prepare(
      `SELECT c.id AS id, v.embedding AS embedding
       FROM chunks c
       JOIN chunks_vec v ON v.chunk_id = c.id
       WHERE c.asignatura_id = ? OR c.asignatura_id IS NULL
       ORDER BY c.source_id, c.page, c.chunk_idx
       LIMIT ?`,
    )
    .all(asignaturaId, maxChunks) as readonly FilaVectorChunkVisor[];
  const out: { id: string; vector: Float32Array }[] = [];
  for (const fila of filas) {
    const vector = bufferFloat32(fila.embedding, dimEmbeddings);
    if (vector !== undefined) out.push({ id: fila.id, vector });
  }
  return out;
}

function bufferFloat32(buffer: Buffer, dimEmbeddings: number): Float32Array | undefined {
  if (buffer.byteLength < 4) return undefined;
  const dim = Math.min(dimEmbeddings, Math.floor(buffer.byteLength / 4));
  if (dim <= 0) return undefined;
  const bytes = buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + dim * 4);
  return new Float32Array(bytes);
}

function bufferFloat32Completo(buffer: Buffer): Float32Array | undefined {
  if (buffer.byteLength < 4) return undefined;
  const dim = Math.floor(buffer.byteLength / 4);
  if (dim <= 0) return undefined;
  const bytes = buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + dim * 4);
  return new Float32Array(bytes);
}

function proyectarEmbeddingsChunks(
  vectores: readonly { id: string; vector: Float32Array }[],
): ReadonlyMap<string, PuntoEmbeddingVisor> {
  if (vectores.length === 0) return new Map();
  const dim = vectores[0]?.vector.length ?? 0;
  if (dim === 0) return new Map();
  if (vectores.length === 1) {
    const unico = vectores[0];
    return unico !== undefined
      ? new Map([[unico.id, { x: 50, y: 50, modo: 'embedding' as const }]])
      : new Map();
  }
  const media = mediaVectoresVisor(vectores, dim);
  const ejeX = componentePrincipalVisor(vectores, media, dim, 'teacher-rag-pca-1');
  const ejeY = componentePrincipalVisor(vectores, media, dim, 'teacher-rag-pca-2', ejeX);
  const crudos = vectores.map((v) => ({
    id: v.id,
    x: productoEscalarCentradoVisor(v.vector, ejeX, media),
    y: productoEscalarCentradoVisor(v.vector, ejeY, media),
  }));
  const xs = crudos.map((p) => p.x);
  const ys = crudos.map((p) => p.y);
  const minX = Math.min(...xs);
  const maxX = Math.max(...xs);
  const minY = Math.min(...ys);
  const maxY = Math.max(...ys);
  return new Map(
    crudos.map((p) => [
      p.id,
      {
        x: normalizarCoordenada(p.x, minX, maxX),
        y: normalizarCoordenada(p.y, minY, maxY),
        modo: 'embedding' as const,
      },
    ]),
  );
}

function mediaVectoresVisor(
  vectores: readonly { id: string; vector: Float32Array }[],
  dim: number,
): Float64Array {
  const media = new Float64Array(dim);
  for (const { vector } of vectores) {
    for (let i = 0; i < dim; i++) media[i] = (media[i] ?? 0) + (vector[i] ?? 0);
  }
  const total = vectores.length || 1;
  for (let i = 0; i < dim; i++) media[i] = (media[i] ?? 0) / total;
  return media;
}

function componentePrincipalVisor(
  vectores: readonly { id: string; vector: Float32Array }[],
  media: Float64Array,
  dim: number,
  sal: string,
  ortogonalA?: Float64Array,
): Float64Array {
  let eje = ejeAleatorioDeterminista(dim, sal);
  if (ortogonalA !== undefined) ortogonalizarVectorVisor(eje, ortogonalA);
  normalizarVectorVisor(eje);
  for (let iter = 0; iter < 28; iter++) {
    const siguiente = new Float64Array(dim);
    for (const { vector } of vectores) {
      const proyeccion = productoEscalarCentradoVisor(vector, eje, media);
      for (let i = 0; i < dim; i++) {
        siguiente[i] = (siguiente[i] ?? 0) + ((vector[i] ?? 0) - (media[i] ?? 0)) * proyeccion;
      }
    }
    if (ortogonalA !== undefined) ortogonalizarVectorVisor(siguiente, ortogonalA);
    if (!normalizarVectorVisor(siguiente)) return eje;
    eje = siguiente;
  }
  return eje;
}

function ejeAleatorioDeterminista(dim: number, sal: string): Float64Array {
  const eje = new Float64Array(dim);
  let norma = 0;
  for (let i = 0; i < dim; i++) {
    const valor = ruidoDeterminista(`${sal}:${String(i)}`);
    eje[i] = valor;
    norma += valor * valor;
  }
  const divisor = Math.sqrt(norma) || 1;
  for (let i = 0; i < dim; i++) eje[i] = (eje[i] ?? 0) / divisor;
  return eje;
}

function productoEscalarCentradoVisor(
  vector: Float32Array,
  eje: Float64Array,
  media: Float64Array,
): number {
  const dim = Math.min(vector.length, eje.length);
  let total = 0;
  for (let i = 0; i < dim; i++) total += ((vector[i] ?? 0) - (media[i] ?? 0)) * (eje[i] ?? 0);
  return total;
}

function ortogonalizarVectorVisor(vector: Float64Array, ejeBase: Float64Array): void {
  let proyeccion = 0;
  const dim = Math.min(vector.length, ejeBase.length);
  for (let i = 0; i < dim; i++) proyeccion += (vector[i] ?? 0) * (ejeBase[i] ?? 0);
  for (let i = 0; i < dim; i++) vector[i] = (vector[i] ?? 0) - proyeccion * (ejeBase[i] ?? 0);
}

function normalizarVectorVisor(vector: Float64Array): boolean {
  let norma = 0;
  for (const valor of vector) norma += valor * valor;
  const divisor = Math.sqrt(norma);
  if (!Number.isFinite(divisor) || divisor <= 1e-12) return false;
  for (let i = 0; i < vector.length; i++) vector[i] = (vector[i] ?? 0) / divisor;
  return true;
}

function normalizarCoordenada(valor: number, min: number, max: number): number {
  if (!Number.isFinite(valor) || !Number.isFinite(min) || !Number.isFinite(max) || min === max) {
    return 50;
  }
  return 4 + ((valor - min) / (max - min)) * 92;
}

function crearSnapshotVisorRag(input: {
  readonly asignaturaId: string;
  readonly rutaStore: string;
  readonly cwd: string;
  readonly rutaHtml: string;
  readonly chunks: readonly FilaChunkVisor[];
  readonly fuentes: readonly FilaFuenteVisor[];
  readonly imagenes: readonly FilaImagenVisor[];
  readonly vectoresChunks: readonly { id: string; vector: Float32Array }[];
  readonly puntos: ReadonlyMap<string, PuntoEmbeddingVisor>;
  readonly statsChunks: StatsChunksVisor;
  readonly statsImagenes: StatsImagenesVisor;
}): SnapshotVisorRag {
  const chunksPorFuente = new Map<string, number>();
  for (const chunk of input.chunks) {
    chunksPorFuente.set(chunk.source_id, (chunksPorFuente.get(chunk.source_id) ?? 0) + 1);
  }
  const fuentes = input.fuentes.map((fuente) => ({
    id: fuente.id,
    titulo: tituloFuenteVisor(fuente.titulo, fuente.ruta),
    ruta: basename(fuente.ruta),
    tipo: fuente.tipo,
    status: fuente.status,
    chunks: chunksPorFuente.get(fuente.id) ?? 0,
  }));
  const fuentePorId = new Map(fuentes.map((fuente) => [fuente.id, fuente]));
  const vectoresPorChunk = new Map(input.vectoresChunks.map((v) => [v.id, v.vector]));
  const imagenes = input.imagenes.map((img, index) => {
    const fuente = fuentePorId.get(img.source_id);
    const tituloFuente = fuente?.titulo ?? tituloFuenteVisor(img.source_title, img.source_path);
    const referencia = `${tituloFuente}, p. ${String(img.page)}, figura ${String(index + 1)}`;
    const vectorDescripcion =
      img.descripcion_chunk_id !== null
        ? vectoresPorChunk.get(img.descripcion_chunk_id)
        : undefined;
    const src = rutaImagenVisor({
      cwd: input.cwd,
      asignaturaId: input.asignaturaId,
      rutaHtml: input.rutaHtml,
      blobRef: img.blob_ref,
      hash: img.hash,
      mime: img.mime,
    });
    const descripcion = descripcionDocenteFiguraVisor(img.descripcion_content ?? '');
    return {
      id: img.id,
      fuente: tituloFuente,
      pagina: img.page,
      referencia,
      zona: `x=${num2(img.bbox_x)}, y=${num2(img.bbox_y)}, w=${num2(img.bbox_w)}, h=${num2(img.bbox_h)}`,
      ...(src !== undefined ? { src } : {}),
      descripcion:
        descripcion.length > 0
          ? recortarVisor(descripcion, 1600)
          : 'Sin descripción contextualizada.',
      vectorizada: img.embedding_vec !== null || img.descripcion_model_embedding !== null,
      modeloEmbedding: img.embedding_modelo ?? img.descripcion_model_embedding ?? 'pendiente',
      error: img.error ?? '',
      linaje: linajeFiguraVisor({ img, tituloFuente, referencia, vectorDescripcion }),
    };
  });
  const imagenPorChunk = new Map<string, ImagenSnapshotVisor>();
  for (const [index, img] of input.imagenes.entries()) {
    if (img.descripcion_chunk_id !== null) {
      const snapshotImagen = imagenes[index];
      if (snapshotImagen !== undefined)
        imagenPorChunk.set(img.descripcion_chunk_id, snapshotImagen);
    }
  }
  const chunks = input.chunks.map((chunk, index) => {
    const fuente = fuentePorId.get(chunk.source_id);
    const metadata = parsearJsonObjetoVisor(chunk.metadata_json);
    const localizador = localizadorChunkVisor(chunk, metadata);
    const imagen = imagenPorChunk.get(chunk.id);
    const punto =
      input.puntos.get(chunk.id) ??
      puntoFallbackChunkVisor(chunk, index, input.chunks.length, fuente?.chunks ?? 1);
    const contenido =
      chunk.content_type === 'figure_caption'
        ? descripcionDocenteFiguraVisor(chunk.content)
        : limpiarEspaciosVisor(chunk.content);
    return {
      id: chunk.id,
      indice: chunk.chunk_idx + 1,
      indiceEtiqueta: indiceEtiquetaChunkVisor(chunk),
      tipo: chunk.content_type,
      tipoEtiqueta: etiquetaTipoChunkVisor(chunk.content_type),
      fuente: fuente?.titulo ?? tituloFuenteVisor(chunk.source_title, chunk.source_path),
      fuenteRuta: basename(chunk.source_path ?? ''),
      temas: temasChunkVisor(chunk.topic_titles, chunk.section_path),
      ...(chunk.page !== null ? { pagina: chunk.page } : {}),
      localizador,
      referencia: referenciaChunkVisor(chunk, metadata),
      vectorizado: chunk.model_embedding !== null || input.puntos.has(chunk.id),
      modeloEmbedding: chunk.model_embedding ?? 'pendiente',
      ...(chunk.dim !== null ? { dim: chunk.dim } : {}),
      necesitaRevision: chunk.needs_review === 1,
      caracteres: contenido.length,
      extracto: recortarVisor(contenido, 260),
      contenido: recortarVisor(contenido, 4000),
      x: punto.x,
      y: punto.y,
      modoMapa: punto.modo,
      ...(imagen !== undefined ? { figura: figuraChunkSnapshotVisor(imagen) } : {}),
    };
  });
  return {
    generadoEn: new Date().toISOString(),
    asignaturaId: input.asignaturaId,
    resumen: {
      fuentes: input.statsChunks.fuentes,
      chunks: input.statsChunks.chunks,
      vectorizados: input.statsChunks.vectorizados,
      pendientesRevision: input.statsChunks.pendientesRevision,
      conPagina: input.statsChunks.conPagina,
      conLocalizador: input.statsChunks.conLocalizador,
      caracteresMedia: input.statsChunks.caracteresMedia,
      figuras: input.statsImagenes.total,
      figurasDescritas: input.statsImagenes.descritas,
      figurasVectorizadas: input.statsImagenes.vectorizadas,
      figurasConError: input.statsImagenes.conError,
      modelosChunks: input.statsChunks.modelos,
      dimensionesChunks: input.statsChunks.dimensiones,
      modelosImagenes: input.statsImagenes.modelos,
    },
    fuentes,
    chunks,
    imagenes,
  };
}

function linajeFiguraVisor(input: {
  readonly img: FilaImagenVisor;
  readonly tituloFuente: string;
  readonly referencia: string;
  readonly vectorDescripcion: Float32Array | undefined;
}): LinajeFiguraVisor {
  const vectorImagen =
    input.img.embedding_vec !== null ? bufferFloat32Completo(input.img.embedding_vec) : undefined;
  const modelo = input.img.embedding_modelo ?? input.img.descripcion_model_embedding ?? 'pendiente';
  const vector = vectorImagen ?? input.vectorDescripcion;
  const origen =
    vectorImagen !== undefined
      ? 'imagen'
      : input.vectorDescripcion !== undefined
        ? 'descripcion'
        : 'pendiente';
  const disponible =
    vector !== undefined ||
    input.img.embedding_modelo !== null ||
    input.img.descripcion_model_embedding !== null;
  const dimensiones = dimensionVectorFiguraVisor(input.img, vector);
  const norma = vector !== undefined ? normaVectorVisor(vector) : undefined;
  return {
    viaRag: origen,
    usoCreacion: usoCreacionFiguraVisor(origen),
    usoVisionado:
      'El visor muestra la imagen original aquí y el contenido usado para el embedding debajo del mapa, separado del linaje técnico.',
    imagenId: input.img.id,
    hash: input.img.hash,
    blobRef: blobRefFiguraVisor(input.img),
    descripcionChunkId: input.img.descripcion_chunk_id ?? 'sin chunk descriptivo',
    descripcionReferencia: referenciaDescripcionFiguraVisor(input.img, input.tituloFuente),
    embedding: {
      disponible,
      origen,
      modelo,
      ...(dimensiones !== undefined ? { dimensiones } : {}),
      ...(norma !== undefined ? { norma } : {}),
      preview: vector !== undefined ? previewVectorVisor(vector) : [],
    },
  };
}

function figuraChunkSnapshotVisor(imagen: ImagenSnapshotVisor): FiguraChunkSnapshotVisor {
  return {
    id: imagen.id,
    referencia: imagen.referencia,
    zona: imagen.zona,
    ...(imagen.src !== undefined ? { src: imagen.src } : {}),
    descripcion: imagen.descripcion,
    vectorizada: imagen.vectorizada,
    linaje: imagen.linaje,
  };
}

function blobRefFiguraVisor(img: FilaImagenVisor): string {
  const blob = img.blob_ref?.trim();
  if (blob !== undefined && blob.length > 0) {
    return blob.includes('/') ? blob : `imagenes/${blob}`;
  }
  return `imagenes/${img.hash}${extensionImagenVisor(img.mime)}`;
}

function usoCreacionFiguraVisor(origen: LinajeFiguraVisor['viaRag']): string {
  if (origen === 'imagen') {
    return 'La creación docente puede recuperar esta figura por embedding visual directo y por su descripción, si existe.';
  }
  if (origen === 'descripcion') {
    return 'La creación docente recupera esta figura mediante la descripción contextualizada vectorizada.';
  }
  return 'La figura queda visible para revisión, pero no debería alimentar generación RAG hasta describirse o vectorizarse.';
}

function dimensionVectorFiguraVisor(
  img: FilaImagenVisor,
  vector: Float32Array | undefined,
): number | undefined {
  if (vector !== undefined) return vector.length;
  return img.descripcion_dim ?? undefined;
}

function normaVectorVisor(vector: Float32Array): number {
  let suma = 0;
  for (const valor of vector) suma += valor * valor;
  return Number(Math.sqrt(suma).toFixed(6));
}

function previewVectorVisor(vector: Float32Array): readonly number[] {
  return Array.from(vector.slice(0, 12), (valor) => Number(valor.toFixed(6)));
}

function referenciaDescripcionFiguraVisor(img: FilaImagenVisor, tituloFuente: string): string {
  if (img.descripcion_chunk_id === null) return 'Sin descripción contextualizada vinculada.';
  const metadata = parsearJsonObjetoVisor(img.descripcion_metadata_json ?? '{}');
  const partes = [`PDF/Tema: ${tituloFuente}`];
  partes.push(`p. ${String(img.descripcion_page ?? img.page)}`);
  partes.push(localizadorDescripcionFiguraVisor(img, metadata));
  return partes.join(', ');
}

function localizadorDescripcionFiguraVisor(
  img: FilaImagenVisor,
  metadata: Readonly<Record<string, unknown>>,
): string {
  const parrafoInicio = numeroMetadataVisor(metadata, 'paragraphStart');
  const parrafoFin = numeroMetadataVisor(metadata, 'paragraphEnd') ?? parrafoInicio;
  if (parrafoInicio !== undefined && parrafoFin !== undefined) {
    return parrafoInicio === parrafoFin
      ? `párr. ${String(parrafoInicio)}`
      : `párrs. ${String(parrafoInicio)}-${String(parrafoFin)}`;
  }
  const bloque = numeroMetadataVisor(metadata, 'pageBlockIndex');
  const total = numeroMetadataVisor(metadata, 'pageBlockCount');
  if (bloque !== undefined && total !== undefined)
    return `bloque ${String(bloque)}/${String(total)}`;
  if (bloque !== undefined) return `bloque ${String(bloque)}`;
  if (img.descripcion_chunk_id?.startsWith('chunk-img-') === true)
    return 'descripción contextualizada de figura';
  return img.descripcion_chunk_idx !== null
    ? `bloque ${String(img.descripcion_chunk_idx + 1)}`
    : 'bloque sin identificar';
}

function tituloFuenteVisor(
  titulo: string | null | undefined,
  ruta: string | null | undefined,
): string {
  const directo = titulo?.trim();
  if (directo !== undefined && directo.length > 0) return limpiarNombreFuenteVisor(directo);
  const desdeRuta = ruta !== null && ruta !== undefined ? basename(ruta) : '';
  return limpiarNombreFuenteVisor(desdeRuta || 'Fuente sin título');
}

function limpiarNombreFuenteVisor(nombre: string): string {
  const ext = extname(nombre);
  const sinExt = esExtensionDocumentoVisor(ext) ? nombre.slice(0, -ext.length) : nombre;
  return sinExt
    .replace(/^\d+_full_\d+_/u, '')
    .replace(/_esl-ES$/u, '')
    .replace(/[_-]+/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim();
}

function esExtensionDocumentoVisor(ext: string): boolean {
  return ['.pdf', '.md', '.txt', '.html', '.htm', '.docx', '.pptx', '.ipynb'].includes(
    ext.toLocaleLowerCase('es'),
  );
}

function parsearJsonObjetoVisor(json: string): Readonly<Record<string, unknown>> {
  try {
    const parsed = JSON.parse(json) as unknown;
    if (parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Readonly<Record<string, unknown>>;
    }
  } catch {
    // Metadata corrupta legacy: el visor debe seguir abriendo.
  }
  return {};
}

function numeroMetadataVisor(
  metadata: Readonly<Record<string, unknown>>,
  clave: string,
): number | undefined {
  const valor = metadata[clave];
  return typeof valor === 'number' && Number.isFinite(valor) ? valor : undefined;
}

function localizadorChunkVisor(
  chunk: FilaChunkVisor,
  metadata: Readonly<Record<string, unknown>>,
): string {
  if (esChunkDescripcionFiguraVisor(chunk)) return 'descripción contextualizada de figura';
  const parrafoInicio = numeroMetadataVisor(metadata, 'paragraphStart');
  const parrafoFin = numeroMetadataVisor(metadata, 'paragraphEnd') ?? parrafoInicio;
  if (parrafoInicio !== undefined && parrafoFin !== undefined) {
    return parrafoInicio === parrafoFin
      ? `párr. ${String(parrafoInicio)}`
      : `párrs. ${String(parrafoInicio)}-${String(parrafoFin)}`;
  }
  const bloque = numeroMetadataVisor(metadata, 'pageBlockIndex');
  const total = numeroMetadataVisor(metadata, 'pageBlockCount');
  if (bloque !== undefined && total !== undefined) {
    return `bloque ${String(bloque)}/${String(total)}`;
  }
  if (bloque !== undefined) return `bloque ${String(bloque)}`;
  return `bloque ${String(chunk.chunk_idx + 1)}`;
}

function esChunkDescripcionFiguraVisor(
  chunk: Pick<FilaChunkVisor, 'id' | 'content_type'>,
): boolean {
  return chunk.content_type === 'figure_caption' && chunk.id.startsWith('chunk-img-');
}

function indiceEtiquetaChunkVisor(
  chunk: Pick<FilaChunkVisor, 'id' | 'content_type' | 'chunk_idx'>,
): string {
  return esChunkDescripcionFiguraVisor(chunk)
    ? 'figura contextualizada'
    : String(chunk.chunk_idx + 1);
}

function referenciaChunkVisor(
  chunk: FilaChunkVisor,
  metadata: Readonly<Record<string, unknown>>,
): string {
  const partes = [`PDF/Tema: ${tituloFuenteVisor(chunk.source_title, chunk.source_path)}`];
  if (chunk.page !== null) partes.push(`p. ${String(chunk.page)}`);
  partes.push(localizadorChunkVisor(chunk, metadata));
  return partes.join(', ');
}

function temasChunkVisor(
  topicTitles: string | null,
  sectionPath: string | null,
): readonly string[] {
  const directos =
    topicTitles
      ?.split(',')
      .map((t) => t.trim())
      .filter((t) => t.length > 0) ?? [];
  if (directos.length > 0) return directos;
  const seccion = sectionPath?.trim();
  return seccion !== undefined && seccion.length > 0 ? [seccion] : [];
}

function etiquetaTipoChunkVisor(tipo: string): string {
  switch (tipo) {
    case 'figure_caption':
      return 'Figura';
    case 'table':
      return 'Tabla';
    case 'formula':
      return 'Fórmula';
    case 'code':
      return 'Código';
    case 'list':
      return 'Lista';
    default:
      return 'Texto';
  }
}

function puntoFallbackChunkVisor(
  chunk: FilaChunkVisor,
  index: number,
  total: number,
  chunksFuente: number,
): PuntoEmbeddingVisor {
  const pagina = chunk.page ?? index + 1;
  const xBase = total <= 1 ? 50 : 6 + (index / Math.max(1, total - 1)) * 88;
  const yBase = 12 + (hashNumeroVisor(chunk.source_id) % 70);
  const y = Math.min(
    96,
    Math.max(4, yBase + ruidoDeterminista(chunk.id) * Math.min(12, chunksFuente)),
  );
  const x = Math.min(96, Math.max(4, xBase + (pagina % 7) * 0.8));
  return { x, y, modo: 'metadata' };
}

function rutaImagenVisor(input: {
  readonly cwd: string;
  readonly asignaturaId: string;
  readonly rutaHtml: string;
  readonly blobRef: string | null;
  readonly hash: string;
  readonly mime: string;
}): string | undefined {
  const base = resolve(input.cwd, 'data', 'asignaturas', input.asignaturaId);
  let baseReal = base;
  try {
    if (existsSync(base)) baseReal = realpathSync(base);
  } catch {
    baseReal = base;
  }
  for (const relativo of candidatosRutaImagenVisor(input)) {
    if (relativo.startsWith('/') || relativo.includes('..')) continue;
    const absoluta = resolve(base, relativo);
    const desdeBase = relative(base, absoluta);
    if (desdeBase.startsWith('..') || desdeBase === '') continue;
    if (!existsSync(absoluta)) continue;
    // S-M03: el destino real del symlink debe seguir bajo la asignatura.
    let realAbs: string;
    try {
      realAbs = realpathSync(absoluta);
    } catch {
      continue;
    }
    const desdeBaseReal = relative(baseReal, realAbs);
    if (desdeBaseReal.startsWith('..') || isAbsolute(desdeBaseReal)) continue;
    return copiarImagenVisor({ absoluta: realAbs, rutaHtml: input.rutaHtml });
  }
  return undefined;
}

function copiarImagenVisor(input: {
  readonly absoluta: string;
  readonly rutaHtml: string;
}): string {
  const dirAssets = resolve(dirname(input.rutaHtml), 'assets', 'imagenes');
  mkdirSync(dirAssets, { recursive: true, mode: 0o755 });
  const destino = resolve(dirAssets, basename(input.absoluta));
  if (resolve(input.absoluta) !== destino) copyFileSync(input.absoluta, destino);
  const desdeHtml = relative(dirname(input.rutaHtml), destino).split(sep).join('/');
  return desdeHtml.startsWith('.') ? desdeHtml : `./${desdeHtml}`;
}

function candidatosRutaImagenVisor(input: {
  readonly blobRef: string | null;
  readonly hash: string;
  readonly mime: string;
}): readonly string[] {
  const candidatos: string[] = [];
  const blob = input.blobRef?.trim();
  if (blob !== undefined && blob.length > 0) {
    candidatos.push(blob);
    if (!blob.includes('/')) candidatos.push(`imagenes/${blob}`);
  }
  candidatos.push(`imagenes/${input.hash}${extensionImagenVisor(input.mime)}`);
  return [...new Set(candidatos)];
}

function extensionImagenVisor(mime: string): string {
  if (mime.includes('jpeg') || mime.includes('jpg')) return '.jpg';
  if (mime.includes('webp')) return '.webp';
  return '.png';
}

function limpiarEspaciosVisor(texto: string): string {
  return texto.replace(/\s+/gu, ' ').trim();
}

function descripcionDocenteFiguraVisor(texto: string): string {
  let limpio = limpiarEspaciosVisor(texto);
  if (limpio.length === 0) return 'Sin descripción contextualizada.';
  limpio = limpio
    .replace(/^Figura detectada en PDF\/Tema:[\s\S]*?Descripción visual:\s*/iu, '')
    .replace(/^Figura detectada en PDF\/Tema:[^.]+(?:\.|$)\s*/iu, '')
    .replace(/^Zona visual:\s*x=[^.]+(?:\.|$)\s*/iu, '')
    .replace(/^Descripción visual:\s*/iu, '')
    .replace(/\s*NO_INDEXAR\b[\s\S]*$/iu, '')
    .trim();
  return limpio.length > 0 ? limpio : 'Sin descripción contextualizada.';
}

function recortarVisor(texto: string, max: number): string {
  if (texto.length <= max) return texto;
  return `${texto.slice(0, Math.max(0, max - 1)).trim()}…`;
}

function limitarEntero(numero: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, Math.trunc(numero)));
}

function num2(numero: number): string {
  return Number.isFinite(numero) ? numero.toFixed(2) : '0.00';
}

function hashNumeroVisor(texto: string): number {
  let h = 2166136261;
  for (let i = 0; i < texto.length; i++) {
    h ^= texto.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function ruidoDeterminista(texto: string): number {
  return (hashNumeroVisor(texto) / 0xffffffff) * 2 - 1;
}

function crearHtmlVisorRag(snapshot: SnapshotVisorRag): string {
  const json = JSON.stringify(snapshot).replace(/</gu, '\\u003c');
  return `<!doctype html>
<html lang="es">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Visor RAG - ${escaparHtml(snapshot.asignaturaId)}</title>
  <style>
    :root {
      color-scheme: light;
      --bg: #ffffff;
      --fg: #111111;
      --muted: #5f5f5f;
      --line: #d8d8d8;
      --soft: #f5f5f5;
      --soft-2: #ebebeb;
      --ok: #111111;
      --warn: #696969;
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      background: var(--bg);
      color: var(--fg);
      font: 15px/1.45 ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
    }
    header {
      border-bottom: 2px solid var(--fg);
      padding: 24px clamp(18px, 4vw, 48px);
    }
    header p { margin: 6px 0 0; color: var(--muted); max-width: 960px; }
    h1 { margin: 0; font-size: clamp(28px, 4vw, 42px); letter-spacing: 0; }
    h2 { margin: 0 0 12px; font-size: 21px; letter-spacing: 0; }
    h3 { margin: 0 0 8px; font-size: 16px; letter-spacing: 0; }
    main { padding: 24px clamp(18px, 4vw, 48px) 48px; }
    section { margin-top: 28px; }
    .metrics {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(150px, 1fr));
      gap: 10px;
    }
    .metric {
      border: 1px solid var(--line);
      border-radius: 8px;
      padding: 12px;
      min-height: 84px;
      background: var(--soft);
    }
    .metric strong { display: block; font-size: 26px; line-height: 1; margin-bottom: 8px; }
    .metric span { color: var(--muted); }
    .toolbar {
      display: grid;
      grid-template-columns: minmax(220px, 1fr) minmax(170px, 240px) minmax(150px, 210px) minmax(150px, 210px);
      gap: 10px;
      align-items: end;
      margin-bottom: 14px;
    }
    .quick-actions {
      display: flex;
      flex-wrap: wrap;
      gap: 8px;
      margin: -4px 0 14px;
    }
    button {
      border: 1px solid var(--fg);
      border-radius: 6px;
      padding: 8px 10px;
      background: #fff;
      color: var(--fg);
      font: inherit;
      cursor: pointer;
    }
    button:hover, button:focus-visible {
      background: var(--fg);
      color: #fff;
    }
    label { display: grid; gap: 4px; font-weight: 650; }
    input, select {
      width: 100%;
      border: 1px solid var(--fg);
      border-radius: 6px;
      padding: 9px 10px;
      background: #fff;
      color: var(--fg);
      font: inherit;
    }
    .layout {
      display: grid;
      grid-template-columns: minmax(0, 1.3fr) minmax(280px, 0.7fr);
      gap: 18px;
      align-items: start;
    }
    .panel {
      border: 1px solid var(--line);
      border-radius: 8px;
      padding: 14px;
      background: #fff;
    }
    #mapa {
      width: 100%;
      aspect-ratio: 16 / 9;
      border: 1px solid var(--fg);
      border-radius: 8px;
      background:
        linear-gradient(var(--soft) 1px, transparent 1px),
        linear-gradient(90deg, var(--soft) 1px, transparent 1px);
      background-size: 40px 40px;
    }
    .point { cursor: pointer; stroke: #111; stroke-width: 1.3; }
    .point[data-type="figure_caption"] { fill: #111; }
    .point[data-type="formula"], .point[data-type="table"] { fill: #666; }
    .point[data-type="code"] { fill: #999; }
    .point[data-review="true"] { stroke-width: 3; }
    .axis line { stroke: #999; stroke-width: 0.35; stroke-dasharray: 1.5 1.5; }
    .axis text { fill: #555; font-size: 3px; font-weight: 650; }
    .legend { display: flex; flex-wrap: wrap; gap: 10px; color: var(--muted); margin-top: 8px; }
    .legend span::before {
      content: "";
      display: inline-block;
      width: 10px;
      height: 10px;
      border: 1px solid #111;
      margin-right: 6px;
      vertical-align: -1px;
      background: #fff;
    }
    .map-explainer, .selected-embedding {
      margin-top: 12px;
      border: 1px solid var(--line);
      border-radius: 8px;
      padding: 12px;
      background: var(--soft);
    }
    .selected-embedding[hidden] {
      display: none;
    }
    .map-explainer h4, .selected-embedding h3 {
      margin: 0 0 8px;
      font-size: 15px;
    }
    .map-explainer p, .selected-embedding p {
      margin: 8px 0 0;
    }
    .map-explainer ul {
      margin: 8px 0 0;
      padding-left: 18px;
    }
    .map-explainer li {
      margin: 4px 0;
    }
    table { width: 100%; border-collapse: collapse; }
    th, td { border-bottom: 1px solid var(--line); padding: 9px 8px; text-align: left; vertical-align: top; }
    th { background: var(--soft); font-size: 13px; }
    tbody tr { cursor: pointer; }
    tbody tr:hover { background: var(--soft); }
    .badge {
      display: inline-block;
      border: 1px solid var(--fg);
      border-radius: 999px;
      padding: 1px 7px;
      font-size: 12px;
      line-height: 1.6;
      white-space: nowrap;
    }
    .muted { color: var(--muted); }
    .detail pre {
      white-space: pre-wrap;
      word-break: break-word;
      background: var(--soft);
      border: 1px solid var(--line);
      border-radius: 8px;
      padding: 10px;
      max-height: 360px;
      overflow: auto;
    }
    .detail-figure {
      border: 1px solid var(--line);
      border-radius: 8px;
      padding: 10px;
      margin: 10px 0;
      background: var(--soft);
    }
    .detail-figure img {
      width: 100%;
      max-height: 340px;
      object-fit: contain;
      border: 1px solid var(--line);
      background: #fff;
      margin-bottom: 8px;
    }
    .embedding-text {
      white-space: pre-wrap;
      overflow-wrap: anywhere;
      word-break: break-word;
      margin: 8px 0 0;
    }
    .figures {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(280px, 1fr));
      gap: 12px;
    }
    .figure {
      border: 1px solid var(--line);
      border-radius: 8px;
      padding: 12px;
      background: #fff;
    }
    .figure img {
      width: 100%;
      max-height: 260px;
      object-fit: contain;
      border: 1px solid var(--line);
      background: var(--soft);
      margin-bottom: 8px;
    }
    details.lineage {
      margin-top: 10px;
      border-top: 1px solid var(--line);
      padding-top: 10px;
    }
    details.lineage summary {
      cursor: pointer;
      font-weight: 700;
    }
    .lineage-grid {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(180px, 1fr));
      gap: 8px;
      margin-top: 10px;
    }
    .lineage-grid div {
      border: 1px solid var(--line);
      border-radius: 6px;
      padding: 8px;
      background: var(--soft);
      min-width: 0;
      overflow: hidden;
    }
    .lineage-grid strong {
      display: block;
      font-size: 12px;
      text-transform: uppercase;
      color: var(--muted);
      margin-bottom: 4px;
    }
    .lineage-value {
      display: block;
      max-width: 100%;
      overflow-wrap: anywhere;
      word-break: break-word;
      font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
      font-size: 12px;
      line-height: 1.45;
    }
    .lineage-value.plain {
      font-family: inherit;
      font-size: inherit;
    }
    .vector-preview {
      white-space: pre-wrap;
      overflow-wrap: anywhere;
      word-break: break-word;
      background: #fff;
      border: 1px solid var(--line);
      border-radius: 6px;
      padding: 8px;
      margin: 8px 0 0;
      max-height: 120px;
      overflow: auto;
    }
    .small { font-size: 13px; }
    .empty { padding: 24px; border: 1px dashed var(--line); color: var(--muted); border-radius: 8px; }
    @media (max-width: 900px) {
      .toolbar, .layout { grid-template-columns: 1fr; }
    }
  </style>
</head>
<body>
  <header>
    <h1>Visor RAG del temario</h1>
    <p>Auditoría local del índice vectorizado: fuentes, fragmentos, figuras, referencias humanas y cobertura de embeddings.</p>
    <p class="small">Asignatura: <strong>${escaparHtml(snapshot.asignaturaId)}</strong>. Generado: ${escaparHtml(snapshot.generadoEn)}.</p>
  </header>
  <main>
    <section class="metrics" aria-label="Resumen del índice">
      <div class="metric"><strong id="m-fuentes">0</strong><span>Fuentes</span></div>
      <div class="metric"><strong id="m-chunks">0</strong><span>Chunks</span></div>
      <div class="metric"><strong id="m-vectorizados">0</strong><span>Chunks vectorizados</span></div>
      <div class="metric"><strong id="m-localizador">0</strong><span>Con página/bloque</span></div>
      <div class="metric"><strong id="m-figuras">0</strong><span>Figuras detectadas</span></div>
      <div class="metric"><strong id="m-figuras-vector">0</strong><span>Figuras vectorizadas</span></div>
    </section>

    <section>
      <h2>Explorar índice</h2>
      <div class="toolbar">
        <label>Buscar en chunks
          <input id="q" type="search" placeholder="Ej.: validación, heurística, minimax">
        </label>
        <label>Tipo
          <select id="tipo"></select>
        </label>
        <label>Fuente
          <select id="fuente"></select>
        </label>
        <label>Vector
          <select id="vector">
            <option value="all">Todos</option>
            <option value="yes">Vectorizados</option>
            <option value="no">Pendientes</option>
          </select>
        </label>
      </div>
      <div class="quick-actions" aria-label="Acciones rápidas de la proyección">
        <button type="button" data-action="all">Mostrar todo</button>
        <button type="button" data-action="figures">Solo figuras</button>
        <button type="button" data-action="vectors">Solo vectorizados</button>
        <button type="button" data-action="pending">Solo sin embedding</button>
        <button type="button" data-action="clear">Limpiar búsqueda</button>
      </div>
      <div class="layout">
        <div class="panel">
          <h3>Proyección 2D del índice RAG</h3>
          <svg id="mapa" viewBox="0 0 100 100" role="img" aria-label="Proyección 2D de fragmentos del índice RAG"></svg>
          <div class="legend">
            <span>Texto</span><span>Figura</span><span>Tabla/Fórmula</span><span>Revisión marcada con borde grueso</span>
          </div>
        </div>
        <aside class="panel detail" id="detalle">
          <h3>Selecciona un fragmento</h3>
          <p class="muted">Pulsa un punto del mapa o una fila de la tabla para ver referencia, extracto y estado de vectorización.</p>
        </aside>
      </div>
      <div class="panel selected-embedding" id="contenido-embedding" hidden>
        <h3>Contenido usado para el embedding</h3>
        <p class="small muted">Texto contextualizado que Teacher ha vectorizado para que la figura pueda recuperarse en el RAG.</p>
        <p class="small embedding-text" id="contenido-embedding-texto"></p>
      </div>
      <div class="map-explainer" aria-label="Explicación del embedding y del linaje RAG">
        <h4>Linaje RAG y embedding</h4>
        <p class="small">Un <strong>embedding</strong> es el vector numérico que Teacher usa para comparar fragmentos del temario por significado, no por coincidencia literal de palabras. En una búsqueda RAG, los fragmentos o figuras con vectores cercanos son candidatos a recuperarse juntos para crear respuestas, actividades o materiales.</p>
        <ul class="small muted">
          <li><strong>Mapa:</strong> X e Y no son conceptos del temario. Si hay embeddings, X=PC1 e Y=PC2 de una proyección PCA local; sirve para ver cercanía aproximada, grupos y elementos raros.</li>
          <li><strong>Sin embedding:</strong> si un fragmento no tiene vector, se coloca por fuente/página como posición documental y conviene ejecutar <code>teacher reindex</code>.</li>
          <li><strong>Linaje:</strong> al seleccionar una figura se muestra cómo entra en el RAG: imagen, descripción, chunk descriptivo, modelo, dimensiones, hash y fichero. Esa traza permite auditar creación y visionado.</li>
        </ul>
      </div>
    </section>

    <section>
      <h2>Chunks</h2>
      <p class="small muted"><span id="contador">0</span> fragmentos visibles. La búsqueda es local para auditoría rápida; la generación docente usa el índice RAG real.</p>
      <div class="panel" style="overflow:auto">
        <table>
          <thead>
            <tr>
              <th>Tipo</th>
              <th>Fuente</th>
              <th>Página</th>
              <th>Referencia</th>
              <th>Vector</th>
              <th>Extracto</th>
            </tr>
          </thead>
          <tbody id="tabla"></tbody>
        </table>
      </div>
    </section>

    <section>
      <h2>Figuras</h2>
      <p class="small muted">Cada figura se muestra con su imagen, estado RAG y linaje técnico desplegable. Al seleccionarla en el mapa, el contenido usado para el embedding aparece debajo de la proyección.</p>
      <div class="figures" id="figuras"></div>
    </section>

    <section>
      <h2>Fuentes</h2>
      <div class="panel" style="overflow:auto">
        <table>
          <thead><tr><th>Fuente</th><th>Tipo</th><th>Estado</th><th>Chunks</th><th>Archivo</th></tr></thead>
          <tbody id="fuentes"></tbody>
        </table>
      </div>
    </section>
  </main>
  <script type="application/json" id="snapshot">${json}</script>
  <script>
    const DATA = JSON.parse(document.getElementById('snapshot').textContent);
    const $ = (id) => document.getElementById(id);
    const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
    const norm = (s) => String(s ?? '').normalize('NFD').replace(/[\\u0300-\\u036f]/g, '').toLowerCase();

    function init() {
      $('m-fuentes').textContent = DATA.resumen.fuentes;
      $('m-chunks').textContent = DATA.resumen.chunks;
      $('m-vectorizados').textContent = DATA.resumen.vectorizados;
      $('m-localizador').textContent = DATA.resumen.conLocalizador;
      $('m-figuras').textContent = DATA.resumen.figuras;
      $('m-figuras-vector').textContent = DATA.resumen.figurasVectorizadas;
      llenarSelects();
      ['q', 'tipo', 'fuente', 'vector'].forEach((id) => {
        $(id).addEventListener('input', render);
        $(id).addEventListener('change', render);
      });
      configurarAccionesRapidas();
      renderFuentes();
      renderFiguras();
      render();
    }

    function llenarSelects() {
      const tipos = [...new Map(DATA.chunks.map((c) => [c.tipo, c.tipoEtiqueta])).entries()].sort((a, b) => a[1].localeCompare(b[1], 'es'));
      $('tipo').innerHTML = '<option value="all">Todos (' + DATA.chunks.length + ')</option>' + tipos.map(([id, label]) => {
        const count = DATA.chunks.filter((c) => c.tipo === id).length;
        return '<option value="' + esc(id) + '">' + esc(label) + ' (' + count + ')</option>';
      }).join('');
      const fuentes = [...new Set(DATA.chunks.map((c) => c.fuente))].sort((a, b) => a.localeCompare(b, 'es'));
      $('fuente').innerHTML = '<option value="all">Todas</option>' + fuentes.map((f) => '<option value="' + esc(f) + '">' + esc(f) + '</option>').join('');
      const vectorizados = DATA.chunks.filter((c) => c.vectorizado).length;
      const pendientes = DATA.chunks.length - vectorizados;
      $('vector').innerHTML = '<option value="all">Todos (' + DATA.chunks.length + ')</option>' +
        '<option value="yes">Vectorizados (' + vectorizados + ')</option>' +
        '<option value="no">Sin embedding (' + pendientes + ')</option>';
    }

    function configurarAccionesRapidas() {
      document.querySelectorAll('[data-action]').forEach((button) => {
        button.addEventListener('click', () => {
          const action = button.getAttribute('data-action');
          if (action === 'all') {
            $('q').value = '';
            $('tipo').value = 'all';
            $('vector').value = 'all';
          }
          if (action === 'figures') {
            $('tipo').value = 'figure_caption';
            $('vector').value = 'all';
          }
          if (action === 'vectors') {
            $('vector').value = 'yes';
          }
          if (action === 'pending') {
            $('vector').value = 'no';
          }
          if (action === 'clear') {
            $('q').value = '';
          }
          render();
        });
      });
    }

    function visibles() {
      const q = norm($('q').value).split(/\\s+/).filter(Boolean);
      const tipo = $('tipo').value;
      const fuente = $('fuente').value;
      const vector = $('vector').value;
      return DATA.chunks
        .map((c) => ({ c, score: score(c, q) }))
        .filter(({ c, score }) => q.length === 0 || score > 0)
        .filter(({ c }) => tipo === 'all' || c.tipo === tipo)
        .filter(({ c }) => fuente === 'all' || c.fuente === fuente)
        .filter(({ c }) => vector === 'all' || (vector === 'yes' ? c.vectorizado : !c.vectorizado))
        .sort((a, b) => b.score - a.score || a.c.fuente.localeCompare(b.c.fuente, 'es') || (a.c.pagina ?? 0) - (b.c.pagina ?? 0))
        .map(({ c }) => c);
    }

    function score(c, terms) {
      if (terms.length === 0) return 0;
      const haystack = norm([c.fuente, c.referencia, c.temas.join(' '), c.contenido].join(' '));
      return terms.reduce((acc, t) => acc + (haystack.includes(t) ? 1 : 0), 0);
    }

    function render() {
      const rows = visibles();
      $('contador').textContent = rows.length;
      renderMapa(rows.slice(0, 900));
      renderTabla(rows.slice(0, 350));
    }

    function renderMapa(rows) {
      const svg = $('mapa');
      if (rows.length === 0) {
        svg.innerHTML = '<text x="50" y="50" text-anchor="middle" dominant-baseline="middle" fill="#666">Sin fragmentos con esos filtros</text>';
        return;
      }
      const hayEmbeddings = rows.some((c) => c.modoMapa === 'embedding');
      const ejes = hayEmbeddings
        ? '<g class="axis" aria-hidden="true"><line x1="4" y1="96" x2="96" y2="96"></line><line x1="4" y1="96" x2="4" y2="4"></line><text x="96" y="92" text-anchor="end">PC1</text><text x="7" y="8">PC2</text></g>'
        : '';
      svg.innerHTML = ejes + rows.map((c) => {
        const r = c.tipo === 'figure_caption' ? 1.45 : 1.15;
        return '<circle class="point" data-type="' + esc(c.tipo) + '" data-review="' + String(c.necesitaRevision) + '" cx="' + c.x.toFixed(2) + '" cy="' + c.y.toFixed(2) + '" r="' + r + '" tabindex="0" data-id="' + esc(c.id) + '"><title>' + esc(c.referencia) + '</title></circle>';
      }).join('');
      svg.querySelectorAll('.point').forEach((el) => {
        el.addEventListener('click', () => seleccionar(el.dataset.id));
        el.addEventListener('keydown', (event) => {
          if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault();
            seleccionar(el.dataset.id);
          }
        });
      });
    }

    function renderTabla(rows) {
      $('tabla').innerHTML = rows.map((c) => '<tr data-id="' + esc(c.id) + '">' +
        '<td><span class="badge">' + esc(c.tipoEtiqueta) + '</span></td>' +
        '<td>' + esc(c.fuente) + '</td>' +
        '<td>' + esc(c.pagina ?? 'sin página') + '</td>' +
        '<td>' + esc(c.referencia) + '</td>' +
        '<td>' + estadoVectorTabla(c) + '</td>' +
        '<td>' + esc(c.extracto) + '</td>' +
      '</tr>').join('');
      $('tabla').querySelectorAll('tr').forEach((tr) => tr.addEventListener('click', () => seleccionar(tr.dataset.id)));
    }

    function seleccionar(id) {
      const c = DATA.chunks.find((item) => item.id === id);
      if (!c) return;
      if (c.figura) {
        $('detalle').innerHTML = renderFiguraDetalle(c.figura);
        mostrarContenidoEmbedding(c.figura);
        return;
      }
      ocultarContenidoEmbedding();
      $('detalle').innerHTML = '<h3>' + esc(c.tipoEtiqueta) + ' · ' + esc(c.indiceEtiqueta) + '</h3>' +
        '<p><strong>Referencia:</strong><br>' + esc(c.referencia) + '</p>' +
        '<p><strong>Fuente:</strong> ' + esc(c.fuente) + '</p>' +
        '<p><strong>Vector:</strong> ' + estadoVectorDetalle(c) + '</p>' +
        (c.temas.length ? '<p><strong>Temas:</strong> ' + esc(c.temas.join(', ')) + '</p>' : '') +
        '<pre>' + esc(c.contenido) + '</pre>';
    }

    function estadoVectorTabla(c) {
      if (c.vectorizado) {
        return 'OK<br><span class="small muted">' + esc(c.dim ? c.dim + ' dim' : c.modeloEmbedding) + '</span>';
      }
      return 'Sin embedding<br><span class="small muted">Ejecuta reindex</span>';
    }

    function estadoVectorDetalle(c) {
      if (c.vectorizado) {
        return 'Vectorizado <span class="muted">' + esc(c.dim ? c.dim + ' dimensiones' : c.modeloEmbedding) + '</span>';
      }
      return 'Sin embedding <span class="muted">Ejecuta teacher reindex para incluirlo en búsqueda semántica.</span>';
    }

    function renderFiguraDetalle(figura) {
      if (!figura) return '';
      return '<div class="detail-figure">' +
        (figura.src ? '<img src="' + esc(figura.src) + '" alt="' + esc(figura.referencia) + '">' : '<div class="empty">Imagen no encontrada en disco</div>') +
        renderLinajeFigura(figura) +
      '</div>';
    }

    function mostrarContenidoEmbedding(figura) {
      $('contenido-embedding-texto').textContent = figura.descripcion ?? 'Sin descripción contextualizada.';
      $('contenido-embedding').hidden = false;
    }

    function ocultarContenidoEmbedding() {
      $('contenido-embedding-texto').textContent = '';
      $('contenido-embedding').hidden = true;
    }

    function renderFiguras() {
      const cont = $('figuras');
      if (DATA.imagenes.length === 0) {
        cont.innerHTML = '<div class="empty">No hay figuras registradas en este índice.</div>';
        return;
      }
      cont.innerHTML = DATA.imagenes.map((img) => '<article class="figure">' +
        (img.src ? '<img src="' + esc(img.src) + '" alt="' + esc(img.referencia) + '">' : '<div class="empty">Imagen no encontrada en disco</div>') +
        '<h3>' + esc(img.referencia) + '</h3>' +
        '<p class="small muted">' + esc(img.zona) + '</p>' +
        '<p><span class="badge">' + (img.vectorizada ? 'Vectorizada' : 'Pendiente') + '</span> ' + (img.error ? '<span class="badge">Error</span>' : '') + '</p>' +
        renderLinajeFigura(img) +
        (img.error ? '<p class="small"><strong>Motivo/error:</strong> ' + esc(img.error) + '</p>' : '') +
      '</article>').join('');
    }

    function renderLinajeFigura(img) {
      const lin = img.linaje ?? {};
      const emb = lin.embedding ?? {};
      const dims = emb.dimensiones !== undefined ? emb.dimensiones + ' dimensiones' : 'sin dimensión registrada';
      const norma = emb.norma !== undefined ? String(emb.norma) : 'sin norma disponible';
      const preview = Array.isArray(emb.preview) && emb.preview.length > 0
        ? emb.preview.map((v) => Number(v).toFixed(6)).join(', ')
        : 'No hay preview cargado en este HTML.';
      return '<details class="lineage">' +
        '<summary>Linaje</summary>' +
        '<p class="small"><strong>Referencia:</strong><br>' + esc(img.referencia ?? 'Sin referencia.') + '</p>' +
        '<p class="small"><strong>Área en página:</strong> ' + esc(img.zona ?? 'Sin área registrada.') + '</p>' +
        '<p class="small"><strong>Estado RAG:</strong> ' + (img.vectorizada ? 'Vectorizada' : 'Pendiente') + '</p>' +
        '<p class="small"><strong>Creación:</strong> ' + esc(lin.usoCreacion ?? 'Sin linaje de creación.') + '</p>' +
        '<p class="small"><strong>Visionado:</strong> ' + esc(lin.usoVisionado ?? 'Sin linaje de visionado.') + '</p>' +
        '<div class="lineage-grid">' +
          '<div><strong>Vía RAG</strong><span class="lineage-value plain">' + esc(lin.viaRag ?? 'pendiente') + '</span></div>' +
          '<div><strong>Modelo</strong><span class="lineage-value">' + esc(emb.modelo ?? 'pendiente') + '</span></div>' +
          '<div><strong>Dimensiones</strong><span class="lineage-value plain">' + esc(dims) + '</span></div>' +
          '<div><strong>Norma</strong><span class="lineage-value plain">' + esc(norma) + '</span></div>' +
          '<div><strong>Imagen ID</strong><span class="lineage-value">' + esc(lin.imagenId ?? img.id) + '</span></div>' +
          '<div><strong>Chunk descriptivo</strong><span class="lineage-value">' + esc(lin.descripcionChunkId ?? 'sin chunk descriptivo') + '</span></div>' +
          '<div><strong>Hash</strong><span class="lineage-value">' + esc(lin.hash ?? '') + '</span></div>' +
          '<div><strong>Blob/fichero</strong><span class="lineage-value">' + esc(lin.blobRef ?? '') + '</span></div>' +
        '</div>' +
        '<p class="small"><strong>Referencia del chunk descriptivo:</strong><br>' + esc(lin.descripcionReferencia ?? 'Sin referencia descriptiva.') + '</p>' +
        '<pre class="vector-preview">' + esc(preview) + '</pre>' +
      '</details>';
    }

    function renderFuentes() {
      $('fuentes').innerHTML = DATA.fuentes.map((f) => '<tr>' +
        '<td>' + esc(f.titulo) + '</td><td>' + esc(f.tipo) + '</td><td>' + esc(f.status) + '</td><td>' + esc(f.chunks) + '</td><td>' + esc(f.ruta) + '</td>' +
      '</tr>').join('');
    }

    init();
  </script>
</body>
</html>`;
}

function escaparHtml(texto: string): string {
  return texto
    .replace(/&/gu, '&amp;')
    .replace(/</gu, '&lt;')
    .replace(/>/gu, '&gt;')
    .replace(/"/gu, '&quot;')
    .replace(/'/gu, '&#39;');
}

export function cargarArtefactoComoTexto(
  args: Readonly<Record<string, unknown>>,
  formato: 'md' | 'latex',
): ArtefactoTexto {
  if (formato === 'md') {
    const artefacto = cargarArtefactoComoMarkdown(args);
    return { texto: artefacto.markdown, nombreBase: artefacto.nombreBase };
  }
  const ref = leerReferenciaArtefacto(args);
  const baseDir = resolve(leerString(args, 'baseDir') ?? process.cwd());
  const ruta = resolverRutaArtefacto(ref, baseDir);
  const extension = extname(ruta).toLocaleLowerCase('es');
  const nombreBase = slugArchivo(basename(ruta, extension));
  if (extension === '.json') {
    const raw = leerJsonArtefacto(ruta);
    if (esArtefactoExportable(raw)) {
      return {
        texto: exportarUniversal({ artefacto: raw, formato: 'latex' }),
        nombreBase,
      };
    }
  }
  const markdown = cargarArtefactoComoMarkdown(args);
  return { texto: markdownALatex(markdown.markdown), nombreBase: markdown.nombreBase };
}

export function cargarArtefactoComoMarkdown(
  args: Readonly<Record<string, unknown>>,
): ArtefactoMarkdown {
  const ref = leerReferenciaArtefacto(args);
  const baseDir = resolve(leerString(args, 'baseDir') ?? process.cwd());
  const ruta = resolverRutaArtefacto(ref, baseDir);
  const extension = extname(ruta).toLocaleLowerCase('es');
  const nombreBase = slugArchivo(basename(ruta, extension));
  if (extension === '.md' || extension === '.markdown') {
    return { markdown: readFileSync(ruta, 'utf8'), nombreBase };
  }
  if (extension === '.json') {
    const raw = leerJsonArtefacto(ruta);
    return { markdown: jsonAMarkdown(raw, nombreBase), nombreBase };
  }
  if (extension === '.tex') {
    return {
      markdown: [
        `# ${nombreBase}`,
        '',
        '```latex',
        readFileSync(ruta, 'utf8').trimEnd(),
        '```',
        '',
      ].join('\n'),
      nombreBase,
    };
  }
  return {
    markdown: [
      `# ${nombreBase}`,
      '',
      '```text',
      readFileSync(ruta, 'utf8').trimEnd(),
      '```',
      '',
    ].join('\n'),
    nombreBase,
  };
}

function leerReferenciaArtefacto(args: Readonly<Record<string, unknown>>): string {
  const ref =
    leerString(args, 'artefacto') ??
    leerString(args, 'artefactoPath') ??
    leerString(args, 'id') ??
    leerString(args, 'ruta') ??
    leerString(args, 'origen');
  if (ref === undefined) {
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.CLI_EXPORTAR_PATH_INVALIDO,
      mensaje: 'Falta la ruta o el identificador del artefacto.',
      metadatos: { argumento: 'artefacto' },
    });
  }
  return ref;
}

function resolverRutaArtefacto(referencia: string, baseDir = process.cwd()): string {
  const pareceRuta =
    referencia.includes('/') ||
    referencia.includes('\\') ||
    ['.json', '.md', '.markdown', '.tex', '.txt'].includes(
      extname(referencia).toLocaleLowerCase('es'),
    );
  if (pareceRuta) {
    const ruta = resolverPathSeguro(referencia, baseDir);
    if (existsSync(ruta) && statSync(ruta).isFile()) return ruta;
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.CLI_EXPORTAR_PATH_INVALIDO,
      mensaje: `No existe el artefacto indicado: ${ruta}.`,
      metadatos: { artefacto: referencia },
    });
  }

  const candidatos = buscarArtefactosPorId(referencia, baseDir);
  const elegido = candidatos[0];
  if (elegido !== undefined) return elegido;
  throw new ErrorTipado({
    codigo: CODIGOS_ERROR.CLI_EXPORTAR_PATH_INVALIDO,
    mensaje: `No encuentro un artefacto llamado "${referencia}". Prueba a pasar la ruta completa del .json o .md.`,
    metadatos: { artefacto: referencia },
  });
}

function resolverRutaEntradaHtml(referencia: string, baseDir = process.cwd()): string {
  const pareceRuta =
    referencia.includes('/') ||
    referencia.includes('\\') ||
    existsSync(resolve(baseDir, referencia)) ||
    ['.json', '.md', '.markdown', '.tex', '.txt'].includes(
      extname(referencia).toLocaleLowerCase('es'),
    );
  if (pareceRuta) {
    const ruta = resolverPathSeguro(referencia, baseDir);
    if (existsSync(ruta)) {
      const stat = statSync(ruta);
      if (stat.isFile() || stat.isDirectory()) return ruta;
    }
  }
  return resolverRutaArtefacto(referencia, baseDir);
}

function buscarArtefactosPorId(referencia: string, baseDir: string): readonly string[] {
  const slug = slugArchivo(referencia);
  const nombres = new Set([
    referencia,
    `${referencia}.json`,
    `${referencia}.md`,
    `${referencia}.markdown`,
    `${slug}.json`,
    `${slug}.md`,
    `${slug}.markdown`,
  ]);
  const raices = [baseDir, resolve(baseDir, 'out')].filter(
    (ruta, indice, arr) => arr.indexOf(ruta) === indice && existsSync(ruta),
  );
  const encontrados: string[] = [];
  for (const raiz of raices) {
    for (const ruta of listarArchivosRecursivo(
      raiz,
      new Set(['.json', '.md', '.markdown']),
      2000,
    )) {
      const nombre = basename(ruta);
      const sinExtension = basename(ruta, extname(ruta));
      if (nombres.has(nombre) || nombres.has(sinExtension) || slugArchivo(sinExtension) === slug) {
        encontrados.push(ruta);
      }
    }
  }
  return encontrados.sort(
    (a, b) => prioridadArtefacto(a) - prioridadArtefacto(b) || a.localeCompare(b),
  );
}

function prioridadArtefacto(ruta: string): number {
  const ext = extname(ruta).toLocaleLowerCase('es');
  if (ext === '.json') return 0;
  if (ext === '.md' || ext === '.markdown') return 1;
  return 2;
}

function leerJsonArtefacto(ruta: string): unknown {
  try {
    return JSON.parse(readFileSync(ruta, 'utf8')) as unknown;
  } catch (causa: unknown) {
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.CLI_EXPORTAR_ARTEFACTO_INVALIDO,
      mensaje: `El artefacto JSON no se puede leer: ${ruta}.`,
      metadatos: {
        ruta,
        motivo: causa instanceof Error ? causa.message.slice(0, 200) : 'desconocido',
      },
    });
  }
}

function jsonAMarkdown(raw: unknown, nombreBase: string): string {
  if (esArtefactoExportable(raw)) return exportarUniversal({ artefacto: raw, formato: 'md' });
  if (esObjeto(raw)) {
    const laboratorio = raw['laboratorio'];
    if (esObjeto(laboratorio))
      return exportarLaboratorioMd(laboratorio as unknown as LaboratorioDocente);
    const laboratorios = raw['laboratorios'];
    if (Array.isArray(laboratorios)) {
      return exportarLaboratoriosCompletosMd(
        laboratorios as unknown as ReadonlyArray<LaboratorioDocente>,
      );
    }
    const auditoria = raw['auditoriaLaboratorios'];
    if (esObjeto(auditoria)) {
      return exportarAuditoriaLaboratoriosMd(auditoria as unknown as AuditoriaLaboratorios);
    }
    const ejercicios = raw['ejercicios'];
    if (Array.isArray(ejercicios))
      return exportarEjerciciosMd(ejercicios as unknown as Ejercicio[]);
  }
  if (Array.isArray(raw) && raw.every(esObjeto)) {
    return exportarEjerciciosMd(raw as unknown as Ejercicio[]);
  }
  return [`# ${nombreBase}`, '', '```json', JSON.stringify(raw, null, 2), '```', ''].join('\n');
}

function esArtefactoExportable(raw: unknown): raw is ArtefactoExportable {
  if (!esObjeto(raw)) return false;
  const tipo = raw['tipo'];
  return typeof tipo === 'string' && TIPOS_ARTEFACTO_EXPORTABLES.has(tipo) && 'dato' in raw;
}

function seleccionarChunksMoodle(
  chunks: ReadonlyArray<ChunkParaGeneracion>,
  maxPreguntas: number,
): ReadonlyArray<ChunkParaGeneracion> {
  return chunks
    .map((chunk, indice) => ({
      chunk,
      indice,
      concepto: extraerConceptoPregunta(chunk.texto),
      score: puntuarChunkMoodle(chunk.texto),
    }))
    .filter((item) => item.concepto !== undefined)
    .sort((a, b) => b.score - a.score || a.indice - b.indice)
    .slice(0, maxPreguntas)
    .sort((a, b) => a.indice - b.indice)
    .map((item) => item.chunk);
}

function puntuarChunkMoodle(texto: string): number {
  const limpio = texto.replace(/\s+/g, ' ').trim();
  const lower = limpio.toLocaleLowerCase('es');
  let score = Math.min(8, limpio.length / 350);
  if (/\b\d+\.\s*\d+\./u.test(limpio)) score += 3;
  if (lower.includes('ideas clave') || lower.includes('ejemplo')) score += 1;
  if (/^[a-záéíóúñ]/u.test(limpio)) score -= 6;
  if (/^(índice|esquema|videoclase|solución|bibliografía)\b/iu.test(limpio)) score -= 8;
  if (lower.includes('accede al vídeo') || lower.includes('panopto')) score -= 5;
  return score;
}

function crearMoodleXml(tema: string, chunks: ReadonlyArray<ChunkParaGeneracion>): string {
  const out = ['<?xml version="1.0" encoding="UTF-8"?>', '<quiz>'];
  out.push(
    '  <question type="category">',
    `    <category><text>$course$/teacher/${escaparXml(tema)}</text></category>`,
    '  </question>',
  );
  for (let i = 0; i < chunks.length; i++) {
    const chunk = chunks[i];
    if (chunk === undefined) continue;
    const numero = i + 1;
    const concepto = extraerConceptoPregunta(chunk.texto) ?? tema;
    const referencia = referenciaExactaChunk(chunk);
    const fragmento = fragmentoRelevanteMoodle(chunk.texto, concepto);
    const pregunta = [
      `<p><strong>${escaparXml(`Pregunta ${String(numero)}. ${concepto}`)}</strong></p>`,
      `<p>Explica el concepto y aplícalo a un caso docente o técnico. La respuesta debe apoyarse en el temario indicado.</p>`,
    ].join('');
    const feedback = [
      `<p><strong>Referencia exacta:</strong> ${escaparXml(referencia)}</p>`,
      `<p><strong>Fragmento literal:</strong> ${escaparXml(fragmento)}</p>`,
    ].join('');
    out.push(
      '  <question type="essay">',
      `    <name><text>${escaparXml(`${tema} - ${String(numero)} - ${concepto}`)}</text></name>`,
      `    <questiontext format="html"><text><![CDATA[${cdataSeguro(pregunta)}]]></text></questiontext>`,
      `    <generalfeedback format="html"><text><![CDATA[${cdataSeguro(feedback)}]]></text></generalfeedback>`,
      '    <defaultgrade>1.0000000</defaultgrade>',
      '    <penalty>0.0000000</penalty>',
      '    <responseformat>editor</responseformat>',
      '    <responserequired>1</responserequired>',
      '    <responsefieldlines>15</responsefieldlines>',
      '  </question>',
    );
  }
  out.push('</quiz>', '');
  return out.join('\n');
}

function extraerConceptoPregunta(texto: string): string | undefined {
  const candidatos = [
    ...texto.matchAll(/\b\d+\.\s*\d+\.?\s*([A-ZÁÉÍÓÚÑ][^.:]{8,80})/gu),
    ...texto.matchAll(/\b([A-ZÁÉÍÓÚÑ][\p{L}\p{N} ]{6,80}):/gu),
  ];
  for (const candidato of candidatos) {
    const limpio = limpiarConceptoGrafo(candidato[1] ?? '');
    const clave = normalizarTema(limpio);
    if (limpio.length >= 6 && !/^[a-záéíóúñ]/u.test(limpio) && !esRuidoConceptual(clave)) {
      return limpio;
    }
  }
  return undefined;
}

function fragmentoRelevanteMoodle(texto: string, concepto: string): string {
  const limpio = texto.replace(/\s+/g, ' ').trim();
  const indice = limpio.toLocaleLowerCase('es').indexOf(concepto.toLocaleLowerCase('es'));
  if (indice < 0) return extractoLiteral(texto, 360);
  const puntoPrevio = limpio.lastIndexOf('.', Math.max(0, indice - 1));
  const inicio = puntoPrevio >= 0 ? puntoPrevio + 1 : 0;
  const puntoSiguiente = limpio.indexOf('.', indice + concepto.length);
  const fin = puntoSiguiente >= 0 ? puntoSiguiente + 1 : Math.min(limpio.length, inicio + 360);
  const fragmento = limpio.slice(inicio, fin).trim();
  return fragmento.length > 0 ? extractoLiteral(fragmento, 360) : extractoLiteral(texto, 360);
}

function listarArchivosRecursivo(
  raiz: string,
  extensiones: ReadonlySet<string>,
  maxArchivos: number,
): readonly string[] {
  const out: string[] = [];
  const visitar = (dir: string) => {
    if (out.length >= maxArchivos) return;
    let entradas: Dirent<string>[];
    try {
      entradas = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entrada of entradas) {
      if (out.length >= maxArchivos) return;
      const ruta = join(dir, entrada.name);
      if (entrada.isDirectory()) {
        if (entrada.name === 'node_modules' || entrada.name === '.git' || entrada.name === 'dist') {
          continue;
        }
        visitar(ruta);
      } else if (
        entrada.isFile() &&
        extensiones.has(extname(entrada.name).toLocaleLowerCase('es'))
      ) {
        out.push(ruta);
      }
    }
  };
  visitar(raiz);
  return out;
}

function resolverRutasCoste(args: Readonly<Record<string, unknown>>): readonly string[] {
  const baseDir = resolve(leerString(args, 'baseDir') ?? process.cwd());
  const explicitas = [
    leerString(args, 'outputDir'),
    leerString(args, 'dir'),
    leerString(args, 'path'),
    leerString(args, 'ruta'),
    leerString(args, 'origen'),
    leerString(args, 'artefactoPath'),
  ].filter((ruta): ruta is string => ruta !== undefined);
  const candidatas = explicitas.length > 0 ? explicitas : ['out'];
  const vistas = new Set<string>();
  const rutas: string[] = [];
  for (const candidata of candidatas) {
    const ruta = resolve(baseDir, candidata);
    if (!existsSync(ruta) || vistas.has(ruta)) continue;
    vistas.add(ruta);
    rutas.push(ruta);
  }
  return rutas;
}

function listarArchivosTelemetria(
  ruta: string,
  extensiones: ReadonlySet<string>,
  maxArchivos: number,
): readonly string[] {
  try {
    const st = statSync(ruta);
    if (st.isFile()) {
      return extensiones.has(extname(ruta).toLocaleLowerCase('es')) ? [ruta] : [];
    }
    if (st.isDirectory()) return listarArchivosRecursivo(ruta, extensiones, maxArchivos);
  } catch {
    return [];
  }
  return [];
}

function sumarTelemetriaArchivos(archivos: readonly string[]): SumaTelemetria {
  let archivosConTelemetria = 0;
  let registros = 0;
  let tokensEntrada = 0;
  let tokensSalida = 0;
  const modelos = new Map<string, number>();
  for (const ruta of archivos) {
    const ext = extname(ruta).toLocaleLowerCase('es');
    let contenido = '';
    try {
      contenido = readFileSync(ruta, 'utf8');
    } catch {
      continue;
    }
    if (ext === '.json') {
      try {
        const parcial = sumarTelemetriaJson(JSON.parse(contenido) as unknown);
        if (parcial.registros > 0) archivosConTelemetria += 1;
        registros += parcial.registros;
        tokensEntrada += parcial.tokensEntrada;
        tokensSalida += parcial.tokensSalida;
        for (const [modelo, n] of parcial.modelos)
          modelos.set(modelo, (modelos.get(modelo) ?? 0) + n);
      } catch {}
    } else if (ext === '.ndjson') {
      let registrosArchivo = 0;
      for (const linea of contenido.split(/\r?\n/u)) {
        if (linea.trim().length === 0) continue;
        try {
          const parcial = sumarTelemetriaJson(JSON.parse(linea) as unknown);
          registrosArchivo += parcial.registros;
          registros += parcial.registros;
          tokensEntrada += parcial.tokensEntrada;
          tokensSalida += parcial.tokensSalida;
          for (const [modelo, n] of parcial.modelos)
            modelos.set(modelo, (modelos.get(modelo) ?? 0) + n);
        } catch {}
      }
      if (registrosArchivo > 0) archivosConTelemetria += 1;
    } else {
      let registrosArchivo = 0;
      for (const match of contenido.matchAll(
        /Tokens(?:\s+LLM)?\s*:\s*entrada\s+(\d+),\s*salida\s+(\d+)/giu,
      )) {
        registrosArchivo += 1;
        registros += 1;
        tokensEntrada += Number(match[1] ?? 0);
        tokensSalida += Number(match[2] ?? 0);
      }
      for (const match of contenido.matchAll(/\btokens\s*=\s*(\d+)\s*\+\s*(\d+)/giu)) {
        registrosArchivo += 1;
        registros += 1;
        tokensEntrada += Number(match[1] ?? 0);
        tokensSalida += Number(match[2] ?? 0);
      }
      if (registrosArchivo > 0) archivosConTelemetria += 1;
    }
  }
  return { archivosConTelemetria, registros, tokensEntrada, tokensSalida, modelos };
}

function sumarTelemetriaJson(raw: unknown, profundidad = 0): SumaTelemetria {
  const modelos = new Map<string, number>();
  if (profundidad > 8)
    return { archivosConTelemetria: 0, registros: 0, tokensEntrada: 0, tokensSalida: 0, modelos };
  if (Array.isArray(raw)) {
    return raw.reduce<SumaTelemetria>(
      (acc, item) => combinarTelemetria(acc, sumarTelemetriaJson(item, profundidad + 1)),
      { archivosConTelemetria: 0, registros: 0, tokensEntrada: 0, tokensSalida: 0, modelos },
    );
  }
  if (!esObjeto(raw))
    return { archivosConTelemetria: 0, registros: 0, tokensEntrada: 0, tokensSalida: 0, modelos };
  const tokensEntrada = numeroDesdeCampo(raw['tokensEntrada']);
  const tokensSalida = numeroDesdeCampo(raw['tokensSalida']);
  const modelo = modeloDesdeObjeto(raw);
  let actual: SumaTelemetria = {
    archivosConTelemetria: 0,
    registros: 0,
    tokensEntrada: 0,
    tokensSalida: 0,
    modelos,
  };
  if (tokensEntrada !== undefined || tokensSalida !== undefined) {
    actual = {
      archivosConTelemetria: 0,
      registros: 1,
      tokensEntrada: tokensEntrada ?? 0,
      tokensSalida: tokensSalida ?? 0,
      modelos: modelo !== undefined ? new Map([[modelo, 1]]) : new Map(),
    };
  }
  const usage = esObjeto(raw['usage']) ? raw['usage'] : undefined;
  if (usage !== undefined) {
    const parcialUsage = telemetriaDesdeUsage(usage, modelo);
    actual = combinarTelemetria(actual, parcialUsage);
  }
  for (const [clave, valor] of Object.entries(raw)) {
    if (clave === 'usage') continue;
    actual = combinarTelemetria(actual, sumarTelemetriaJson(valor, profundidad + 1));
  }
  return actual;
}

function combinarTelemetria(a: SumaTelemetria, b: SumaTelemetria): SumaTelemetria {
  const modelos = new Map(a.modelos);
  for (const [modelo, n] of b.modelos) modelos.set(modelo, (modelos.get(modelo) ?? 0) + n);
  return {
    archivosConTelemetria: a.archivosConTelemetria + b.archivosConTelemetria,
    registros: a.registros + b.registros,
    tokensEntrada: a.tokensEntrada + b.tokensEntrada,
    tokensSalida: a.tokensSalida + b.tokensSalida,
    modelos,
  };
}

function telemetriaDesdeUsage(
  usage: Readonly<Record<string, unknown>>,
  modelo: string | undefined,
): SumaTelemetria {
  const tokensEntrada =
    numeroDesdeCampo(usage['prompt_tokens']) ?? numeroDesdeCampo(usage['input_tokens']);
  const tokensSalida =
    numeroDesdeCampo(usage['completion_tokens']) ?? numeroDesdeCampo(usage['output_tokens']);
  const modelos = modelo !== undefined ? new Map([[modelo, 1]]) : new Map<string, number>();
  if (tokensEntrada === undefined && tokensSalida === undefined) {
    return { archivosConTelemetria: 0, registros: 0, tokensEntrada: 0, tokensSalida: 0, modelos };
  }
  return {
    archivosConTelemetria: 0,
    registros: 1,
    tokensEntrada: tokensEntrada ?? 0,
    tokensSalida: tokensSalida ?? 0,
    modelos,
  };
}

function modeloDesdeObjeto(raw: Readonly<Record<string, unknown>>): string | undefined {
  const valor = raw['modeloUsado'] ?? raw['modelo'] ?? raw['model'];
  return typeof valor === 'string' && valor.trim().length > 0 ? valor.trim() : undefined;
}

function formatearModelosTelemetria(modelos: ReadonlyMap<string, number>): string {
  if (modelos.size === 0) return 'ninguno';
  return [...modelos.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'es'))
    .map(([modelo, n]) => `${modelo} (${String(n)})`)
    .join(', ');
}

function numeroDesdeCampo(valor: unknown): number | undefined {
  return typeof valor === 'number' && Number.isFinite(valor) ? valor : undefined;
}

export function esObjeto(raw: unknown): raw is Record<string, unknown> {
  return typeof raw === 'object' && raw !== null && !Array.isArray(raw);
}

function cdataSeguro(texto: string): string {
  return texto.replace(/\]\]>/gu, ']]]]><![CDATA[>');
}
