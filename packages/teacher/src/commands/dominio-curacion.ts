/**
 * @module @uni-686f6c61/teacher/commands/dominio-curacion
 *
 * Dominio de curación del temario y operativa de curso: ingesta,
 * reindexado, taxonomía de temas, huecos, verificación de fuentes y
 * referencias, calendario, bibliografía docente y laboratorios.
 * Paso 5 del troceo de dependencias-prod.ts (C6): funciones movidas
 * tal cual.
 */
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { CODIGOS_ERROR, ErrorTipado } from '@uni-686f6c61/core';
import {
  aplicarMigracion007,
  formatearApa,
  verificarReferencia,
} from '@uni-686f6c61/teacher-bibliography';
import { crearEmbeddingsRouter } from '@uni-686f6c61/teacher-embeddings-router';
import {
  aplicarBindingCalendario,
  type ChunkParaGeneracion,
  detectarHuecosCurso,
  type EventBusFase2,
  exportarCalendario,
  generarPropuesta,
  importarCalendario,
  indexarLote,
  listarTopicsIds,
  proponerTaxonomia,
  type RegistroChunk,
  revisarTaxonomia,
  type SesionCalendario,
  upsertSesion,
  verificarArtefacto,
} from '@uni-686f6c61/teacher-kb';
import {
  auditarLaboratorios,
  exportarAuditoriaLaboratoriosMd,
  exportarLaboratorioMd,
  exportarLaboratoriosCompletosMd,
  generarLaboratorio,
  generarLaboratorioDeterminista,
  type LaboratorioDocente,
} from '@uni-686f6c61/teacher-lab';
import type { Router } from '@uni-686f6c61/teacher-llm-router';
import {
  type abrirStoreAsignatura,
  cargarChunksAsignatura,
  filtrarChunksPorTema,
  resolverAsignaturaId,
  resolverOutputPath,
  slugArchivo,
} from '../lib/course-runtime.js';
import { conFallbackArtefacto } from '../lib/fallback-material.js';
import { ingestarTemarioLocal } from '../lib/ingest-real.js';
import '../lib/calidad-reglas.js';
import { evaluarYAnotarCalidad } from '../lib/calidad.js';
import { crearDriverLlmDesdePerfil } from '../lib/llm-runtime.js';
import { obtenerRutaPerfil } from '../lib/profile.js';
import type { ResumenEjecucion } from './dependencias.js';
import type {
  BibliografiaPendiente,
  BibliografiaVerificada,
  ChunkParaFuente,
} from './dominio-export.js';
import { numeroTemaTitulo, seleccionarTopicsCurso } from './dominio-grafos.js';
import {
  flagActivado,
  leerListaStrings,
  leerNumero,
  leerNumeroEntero,
  leerString,
} from './helpers-args.js';
import {
  conStore,
  deduplicarAutoresMetadata,
  esClaveGenericaBibliografia,
  etiquetaProveedor,
  extraerConceptosBibliografia,
  leerIdiomaSalidaEjecucion,
  lookupLegible,
  normalizarTema,
  type ReferenciaBibliograficaCandidata,
  resolverTopicId,
  seleccionarBibliografiaExterna,
  seleccionarChunksBibliografia,
  TIMEOUT_LAB_CLI_DEFECTO_MS,
} from './helpers-curso.js';
import {
  conProgresoMaterial,
  escribirTextoOpcional,
  informarArchivoEscrito,
  materialGenerado,
  opcionesFallback,
} from './helpers-salida.js';

export async function ingestaReal(
  args: Readonly<Record<string, unknown>>,
): Promise<ResumenEjecucion> {
  const cwd = resolve(leerString(args, 'baseDir') ?? process.cwd());
  const ruta = leerString(args, 'ruta') ?? leerString(args, 'origen') ?? '';
  const asignaturaId = resolverAsignaturaId(args, cwd);
  const mostrarProgreso = !flagActivado(args['quiet']);
  if (mostrarProgreso) {
    console.error(`[progreso] ingesta: preparando temario para ${asignaturaId}`);
    console.error(
      '[progreso] ingesta: leo documentos, extraigo texto, detecto figuras de PDFs y creo fragmentos verificables. Con muchos archivos puede tardar varios minutos.',
    );
  }
  const embeddingsRouter = crearEmbeddingsRouter({
    asignaturaId,
    backendTexto: 'paraphrase-multilingual-MiniLM-L12-v2',
    backendCodigo: 'paraphrase-multilingual-MiniLM-L12-v2',
  });
  const r = await ingestarTemarioLocal({
    origen: ruta,
    asignaturaId,
    cwd,
    embeddingsRouter,
  });
  const erroresDetalle = formatearErroresIngesta(r.errores);
  const sinResultado =
    r.archivosProcesados === 0 &&
    r.chunksInsertados === 0 &&
    r.fuentesSaltadas === 0 &&
    r.errores.length > 0;
  if (mostrarProgreso) {
    console.error(
      `[progreso] ingesta: terminada; archivos=${String(r.archivosProcesados)} fragmentos=${String(r.chunksInsertados)}`,
    );
  }
  return {
    ok: !sinResultado,
    detalle: [
      `Asignatura: ${r.asignaturaId}`,
      `Índice: ${r.storePath}`,
      `Archivos procesados: ${String(r.archivosProcesados)}`,
      `Fragmentos creados: ${String(r.chunksInsertados)}`,
      `Figuras únicas detectadas: ${String(r.imagenesDetectadas)}`,
      `Figuras descritas con visión: ${String(r.imagenesDescritas)}`,
      `Figuras omitidas por no docentes: ${String(r.imagenesNoIndexables)}`,
      `Figuras vectorizadas para RAG: ${String(r.figurasVectorizadas)}`,
      `Errores multimodales: ${String(r.erroresMultimodal)}`,
      `Fuentes ya existentes omitidas: ${String(r.fuentesSaltadas)}`,
      ...(r.archivosOmitidos > 0
        ? [`Archivos no soportados omitidos: ${String(r.archivosOmitidos)}`]
        : []),
      ...(erroresDetalle.length > 0 ? ['Archivos con error:', ...erroresDetalle] : []),
      ...(sinResultado
        ? ['No se ha podido crear ningún fragmento. Revisa el origen y vuelve a ejecutar ingest.']
        : []),
    ].join('\n'),
  };
}

function formatearErroresIngesta(
  errores: readonly { readonly ruta: string; readonly motivo: string }[],
): string[] {
  const lineas = errores.slice(0, 5).map((error) => `- ${error.ruta}: ${error.motivo}`);
  if (errores.length > 5) lineas.push(`- ... y ${String(errores.length - 5)} más`);
  return lineas;
}

export async function reindexarReal(
  args: Readonly<Record<string, unknown>>,
): Promise<ResumenEjecucion> {
  const cwd = resolve(leerString(args, 'baseDir') ?? process.cwd());
  const asignaturaId = resolverAsignaturaId(args, cwd);
  const maxChunks = leerNumero(args, 'maxChunks') ?? 10000;
  const batchSize = leerNumeroEntero(args, 'batchSize') ?? 64;
  const mostrarProgreso = args['quiet'] !== true;
  if (mostrarProgreso) {
    console.error(`[progreso] vectorización: preparando índice de ${asignaturaId}`);
    console.error(
      '[progreso] vectorización: calculo embeddings para activar búsqueda semántica. La primera vez puede tardar varios minutos porque carga el modelo local.',
    );
  }
  return conStore(
    asignaturaId,
    async (ctx) => {
      const chunks = listarChunksParaReindex(ctx.store, asignaturaId, maxChunks);
      if (chunks.length === 0) {
        if (mostrarProgreso) {
          console.error('[progreso] vectorización: terminada; no hay fragmentos pendientes');
        }
        return {
          ok: true,
          detalle: `No hay fragmentos pendientes de vectorizar para ${asignaturaId}.`,
        };
      }
      const router = crearEmbeddingsRouter({
        asignaturaId,
        backendTexto: 'paraphrase-multilingual-MiniLM-L12-v2',
        backendCodigo: 'paraphrase-multilingual-MiniLM-L12-v2',
      });
      let indexados = 0;
      let modelo: string | undefined;
      let dim: number | undefined;
      const tamanoLote = Math.min(Math.max(batchSize, 1), 512);
      for (let inicio = 0; inicio < chunks.length; inicio += tamanoLote) {
        const lote = chunks.slice(inicio, inicio + tamanoLote);
        const r = await indexarLote(ctx.store, router, lote);
        indexados += r.indexados;
        modelo = r.modelo ?? modelo;
        dim = r.dim ?? dim;
        if (process.stderr.isTTY && mostrarProgreso) {
          process.stderr.write(
            `[progreso] vectorización ${String(indexados)}/${String(chunks.length)} fragmentos\r`,
          );
        } else if (mostrarProgreso) {
          console.error(
            `[progreso] vectorización: ${String(indexados)}/${String(chunks.length)} fragmentos`,
          );
        }
      }
      if (process.stderr.isTTY && mostrarProgreso) {
        process.stderr.write('\n');
      }
      if (mostrarProgreso) {
        console.error(
          `[progreso] vectorización: terminada; ${String(indexados)}/${String(chunks.length)} fragmentos, dimensión ${String(dim ?? ctx.store.dimEmbeddings())}`,
        );
      }
      return {
        ok: true,
        detalle: [
          `Fragmentos vectorizados: ${String(indexados)}/${String(chunks.length)}`,
          `Modelo: ${modelo ?? 'desconocido'}`,
          `Dimensión: ${String(dim ?? ctx.store.dimEmbeddings())}`,
          `Tamaño de lote: ${String(tamanoLote)}`,
        ].join('\n'),
      };
    },
    cwd,
  );
}

export async function proponerTopicsReal(
  args: Readonly<Record<string, unknown>>,
): Promise<ResumenEjecucion> {
  const cwd = resolve(leerString(args, 'baseDir') ?? process.cwd());
  const asignaturaId = resolverAsignaturaId(args, cwd);
  return conStore(
    asignaturaId,
    async (ctx) => {
      const vectorizados = contarVectorizados(ctx.store, asignaturaId);
      if (vectorizados === 0) {
        return {
          ok: false,
          detalle:
            'No hay fragmentos vectorizados todavía. Ejecuta `teacher reindex` antes de proponer temas.',
        };
      }
      const usarLlm = args['llm'] === true || leerString(args, 'modo') === 'llm';
      const r = usarLlm
        ? await proponerTaxonomiaConLlm(asignaturaId, ctx.store, cwd)
        : await proponerTaxonomiaDeterministaPersistida(asignaturaId, ctx.store, cwd);
      const degradada =
        'degradada' in r && typeof r.degradada === 'string'
          ? `\nModo determinista: ${r.degradada}`
          : '';
      return {
        ok: true,
        detalle: [
          `Taxonomía propuesta: ${r.taxonomiaId}`,
          `Temas: ${String(r.temas.length)}`,
          `Prerrequisitos: ${String(r.prerequisitos.length)}`,
          usarLlm
            ? ''
            : 'Modo determinista: agrupación por PDF/Tema, rápida y verificable. Usa `--llm true` si quieres proponer nombres con el modelo.',
          degradada.trim(),
        ]
          .filter((linea) => linea.length > 0)
          .join('\n'),
      };
    },
    cwd,
  );
}

async function proponerTaxonomiaConLlm(
  asignaturaId: string,
  store: ReturnType<typeof abrirStoreAsignatura>['store'],
  cwd: string,
) {
  const llm = crearDriverLlmDesdePerfil({ rutaPerfil: obtenerRutaPerfil() });
  return proponerTaxonomia({
    asignaturaId,
    cursoId: asignaturaId,
    deps: {
      store,
      bus: busNulo(),
      llmRouter: routerDesdeDriver(llm),
    },
  }).catch(async (causa: unknown) => {
    const propuesta = await proponerTaxonomiaDeterminista(asignaturaId, cwd);
    const persistida = await generarPropuesta(propuesta, { store, bus: busNulo() });
    return {
      ...propuesta,
      taxonomiaId: persistida.taxonomiaId,
      degradada: describirCausaDesconocida(causa),
    };
  });
}

async function proponerTaxonomiaDeterministaPersistida(
  asignaturaId: string,
  store: ReturnType<typeof abrirStoreAsignatura>['store'],
  cwd: string,
) {
  const propuesta = await proponerTaxonomiaDeterminista(asignaturaId, cwd);
  const persistida = await generarPropuesta(propuesta, { store, bus: busNulo() });
  return { ...propuesta, taxonomiaId: persistida.taxonomiaId };
}

async function proponerTaxonomiaDeterminista(asignaturaId: string, cwd: string) {
  const chunks = await cargarChunksAsignatura(asignaturaId, { cwd, maxChunks: 10000 });
  const grupos = new Map<string, ChunkParaGeneracion[]>();
  for (const chunk of chunks) {
    const titulo = chunk.fuenteTitulo?.trim() || chunk.temaSugerido?.trim() || 'Temario';
    const existentes = grupos.get(titulo) ?? [];
    existentes.push(chunk);
    grupos.set(titulo, existentes);
  }
  const sufijo = randomUUID().slice(0, 8);
  const temas = Array.from(grupos.entries()).map(([titulo, grupo], indice) => {
    const numero = String(indice + 1).padStart(2, '0');
    const slug = slugArchivo(titulo).slice(0, 58);
    return {
      id: `tema-${numero}-${slug}-${sufijo}`,
      titulo,
      descripcion: `Tema propuesto de forma determinista a partir de ${String(grupo.length)} fragmentos del temario.`,
      chunkIds: grupo.map((chunk) => chunk.id),
      clusterId: indice,
    };
  });
  if (temas.length === 0) {
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.KB_SOURCE_NO_ENCONTRADA,
      mensaje: 'No hay fragmentos disponibles para proponer una taxonomía.',
      metadatos: { asignaturaId },
    });
  }
  const prerequisitos = temas.slice(1).map((tema, indice) => ({
    origenTemaId: tema.id,
    prerequisitoTemaId: temas[indice]?.id ?? temas[0]?.id ?? tema.id,
    kind: 'soft' as const,
    score: 0.5,
  }));
  return {
    asignaturaId,
    cursoId: asignaturaId,
    generadoEn: new Date().toISOString(),
    temas,
    prerequisitos,
    metadata: {
      algoritmo: 'hdbscan-lite' as const,
      seedUsado: 0,
      minClusterSize: 1,
      versionModulo: 'teacher-cli-deterministic-fallback',
    },
  };
}

function describirCausaDesconocida(causa: unknown): string {
  if (causa instanceof Error && causa.message.trim().length > 0) {
    const mensaje = causa.message.trim();
    if (/unique constraint/i.test(mensaje)) {
      return 'se generó una propuesta determinista agrupada por PDF/Tema porque la taxonomía automática previa no era aplicable';
    }
    return mensaje;
  }
  return 'el proveedor LLM no devolvió una taxonomía válida';
}

export async function revisarTopicsReal(
  args: Readonly<Record<string, unknown>>,
): Promise<ResumenEjecucion> {
  const cwd = resolve(leerString(args, 'baseDir') ?? process.cwd());
  const asignaturaId = resolverAsignaturaId(args, cwd);
  return conStore(
    asignaturaId,
    async (ctx) => {
      const taxonomiaId = leerString(args, 'taxonomiaId') ?? ultimaTaxonomiaPropuesta(ctx.store);
      if (taxonomiaId === undefined) {
        return {
          ok: false,
          detalle:
            'No hay taxonomías propuestas para revisar. Ejecuta `teacher propose-topics` primero.',
        };
      }
      const temas = listarTemasTaxonomia(ctx.store, taxonomiaId);
      const decisiones = temas.map((tema) => ({ kind: 'aceptar' as const, topicId: tema.id }));
      const r = await revisarTaxonomia({
        taxonomiaId,
        asignaturaId,
        decisiones,
        deps: { store: ctx.store, bus: busNulo() },
      });
      return {
        ok: true,
        detalle: `Taxonomía validada: ${taxonomiaId}. Temas aplicados: ${String(r.temasValidados.length)}.`,
      };
    },
    cwd,
  );
}

export async function detectarHuecosReal(
  args: Readonly<Record<string, unknown>>,
): Promise<ResumenEjecucion> {
  const cwd = resolve(leerString(args, 'baseDir') ?? process.cwd());
  const asignaturaId = resolverAsignaturaId(args, cwd);
  return conStore(
    asignaturaId,
    async (ctx) => {
      const conteo = ctx.store
        .conexion()
        .prepare(
          `SELECT
          (SELECT COUNT(*) FROM topics) AS temas,
          (SELECT COUNT(*) FROM calendar_sessions) AS sesiones,
          (SELECT COUNT(*) FROM calendar_bindings) AS bindings`,
        )
        .get() as { temas: number; sesiones: number; bindings: number };
      if (conteo.temas === 0 && conteo.sesiones === 0) {
        return {
          ok: false,
          detalle:
            'No hay plan auditable todavía: el índice no tiene temas validados ni calendario importado. Ejecuta `teacher propose-topics`, `teacher review-topics` y después `teacher bind-calendar <calendario.ics>`.',
        };
      }
      const r = detectarHuecosCurso({ asignaturaId, deps: { store: ctx.store } });
      return {
        ok: true,
        detalle: [
          `Temas en el índice: ${String(conteo.temas)}`,
          `Sesiones de calendario: ${String(conteo.sesiones)}`,
          `Vínculos calendario-tema: ${String(conteo.bindings)}`,
          `Sesiones sin tema: ${String(r.sesionesSinTema.length)}`,
          `Temas sin sesión: ${String(r.temasSinSesion.length)}`,
          `Sobrecargas: ${String(r.sobrecargas.length)}`,
          `Infrasaturaciones: ${String(r.infrasaturaciones.length)}`,
        ].join('\n'),
      };
    },
    cwd,
  );
}

export async function verificarFuentesReal(
  args: Readonly<Record<string, unknown>>,
): Promise<ResumenEjecucion> {
  const cwd = resolve(leerString(args, 'baseDir') ?? process.cwd());
  const asignaturaId = resolverAsignaturaId(args, cwd);
  return conStore(
    asignaturaId,
    async (ctx) => {
      const r = ctx.store
        .conexion()
        .prepare(
          `SELECT
          COUNT(*) AS chunks,
          SUM(CASE WHEN page IS NOT NULL THEN 1 ELSE 0 END) AS conPagina,
          SUM(CASE WHEN json_extract(metadata_json, '$.paragraphStart') IS NOT NULL
                    OR json_extract(metadata_json, '$.pageBlockIndex') IS NOT NULL
                    OR page IS NOT NULL THEN 1 ELSE 0 END) AS conParrafo,
          SUM(CASE WHEN source_id IS NOT NULL THEN 1 ELSE 0 END) AS conFuente
        FROM chunks
        WHERE asignatura_id = ?`,
        )
        .get(asignaturaId) as {
        chunks: number;
        conPagina: number | null;
        conParrafo: number | null;
        conFuente: number | null;
      };
      return {
        ok: true,
        detalle: [
          `Fragmentos: ${String(r.chunks)}`,
          `Con PDF/fuente: ${String(r.conFuente ?? 0)}/${String(r.chunks)}`,
          `Con página: ${String(r.conPagina ?? 0)}/${String(r.chunks)}`,
          `Con párrafo/bloque: ${String(r.conParrafo ?? 0)}/${String(r.chunks)}`,
        ].join('\n'),
      };
    },
    cwd,
  );
}

export async function vincularCalendarioReal(
  args: Readonly<Record<string, unknown>>,
): Promise<ResumenEjecucion> {
  const cwd = resolve(leerString(args, 'baseDir') ?? process.cwd());
  const ruta = leerString(args, 'ruta') ?? '';
  const asignaturaId = resolverAsignaturaId(args, cwd);
  return conStore(
    asignaturaId,
    async (ctx) => {
      const importado = importarCalendario({
        rutaArchivo: ruta,
        asignaturaId,
        basePermitida: cwd,
        deps: { store: ctx.store },
      });
      const sesionesNormalizadas = normalizarTemaIdsCalendario(ctx.store, importado.sesiones);
      const aliasResueltos = contarAliasesCalendario(importado.sesiones, sesionesNormalizadas);
      if (aliasResueltos > 0) {
        persistirSesionesCalendarioNormalizadas(ctx.store, sesionesNormalizadas);
      }
      const binding = aplicarBindingCalendario({
        sesiones: sesionesNormalizadas,
        deps: { store: ctx.store },
      });
      return {
        ok: true,
        detalle: [
          `Sesiones leídas: ${String(importado.total)}`,
          `Nuevas: ${String(importado.nuevas)}`,
          `Actualizadas: ${String(importado.actualizadas)}`,
          `Alias de tema resueltos: ${String(aliasResueltos)}`,
          `Bindings insertados: ${String(binding.bindingsInsertados)}`,
        ].join('\n'),
      };
    },
    cwd,
  );
}

function normalizarTemaIdsCalendario(
  store: ReturnType<typeof abrirStoreAsignatura>['store'],
  sesiones: ReadonlyArray<SesionCalendario>,
): ReadonlyArray<SesionCalendario> {
  return sesiones.map((sesion) => {
    const temaIds = sesion.tema_ids.map((temaId) => resolverAliasTopicCalendario(store, temaId));
    if (arraysIguales(temaIds, sesion.tema_ids)) return sesion;
    return { ...sesion, tema_ids: temaIds };
  });
}

function resolverAliasTopicCalendario(
  store: ReturnType<typeof abrirStoreAsignatura>['store'],
  temaId: string,
): string {
  if (listarTopicsIds(store).includes(temaId)) return temaId;
  const porNumero = resolverTopicCalendarioPorNumero(store, temaId);
  if (porNumero !== undefined) return porNumero;
  return resolverTopicId(store, temaId) ?? temaId;
}

function resolverTopicCalendarioPorNumero(
  store: ReturnType<typeof abrirStoreAsignatura>['store'],
  temaId: string,
): string | undefined {
  const match = /^tema-0*(\d{1,2})$/u.exec(temaId);
  if (match?.[1] === undefined) return undefined;
  const numero = Number(match[1]);
  if (!Number.isInteger(numero)) return undefined;
  const prefijo = `tema-${String(numero).padStart(2, '0')}-`;
  const topics = seleccionarTopicsCurso(store);
  return (
    topics.find((topic) => numeroTemaTitulo(topic.title) === numero)?.id ??
    topics.find((topic) => topic.id.startsWith(prefijo))?.id
  );
}

function contarAliasesCalendario(
  originales: ReadonlyArray<SesionCalendario>,
  normalizadas: ReadonlyArray<SesionCalendario>,
): number {
  let total = 0;
  for (let i = 0; i < originales.length; i++) {
    const original = originales[i];
    const normalizada = normalizadas[i];
    if (original === undefined || normalizada === undefined) continue;
    for (let j = 0; j < original.tema_ids.length; j++) {
      if (original.tema_ids[j] !== normalizada.tema_ids[j]) total += 1;
    }
  }
  return total;
}

function persistirSesionesCalendarioNormalizadas(
  store: ReturnType<typeof abrirStoreAsignatura>['store'],
  sesiones: ReadonlyArray<SesionCalendario>,
): void {
  for (const sesion of sesiones) {
    upsertSesion(store, {
      id: sesion.id,
      fecha: sesion.fecha,
      kind: sesion.kind,
      tema_ids: sesion.tema_ids,
      ...(sesion.summary !== undefined ? { summary: sesion.summary } : {}),
      ...(sesion.duracion_min !== undefined ? { duracion_min: sesion.duracion_min } : {}),
      metadata: sesion.metadata,
    });
  }
}

function arraysIguales(a: ReadonlyArray<string>, b: ReadonlyArray<string>): boolean {
  if (a.length !== b.length) return false;
  return a.every((valor, indice) => valor === b[indice]);
}

export async function exportarCalendarioReal(
  args: Readonly<Record<string, unknown>>,
): Promise<ResumenEjecucion> {
  const cwd = resolve(leerString(args, 'baseDir') ?? process.cwd());
  const asignaturaId = resolverAsignaturaId(args, cwd);
  const formato = leerString(args, 'formato') === 'ical' ? 'ical' : 'yaml';
  return conStore(
    asignaturaId,
    async (ctx) => {
      const contenido = exportarCalendario({ asignaturaId, formato, deps: { store: ctx.store } });
      if (
        leerString(args, 'outputPath') !== undefined ||
        leerString(args, 'outputDir') !== undefined ||
        leerString(args, 'out') !== undefined
      ) {
        return escribirTextoOpcional(
          contenido,
          args,
          `calendario-${slugArchivo(asignaturaId)}.${formato === 'ical' ? 'ics' : 'yml'}`,
          formato === 'ical' ? 'ics' : 'yaml',
        );
      }
      return { ok: true, detalle: contenido };
    },
    cwd,
  );
}

export async function bibliografiaDocenteReal(
  args: Readonly<Record<string, unknown>>,
): Promise<ResumenEjecucion> {
  const cwd = resolve(leerString(args, 'baseDir') ?? process.cwd());
  const tema = leerString(args, 'tema') ?? '';
  const asignaturaId = resolverAsignaturaId(args, cwd);
  const maxReferencias = Math.max(
    10,
    Math.min(
      20,
      Math.trunc(leerNumero(args, 'maxReferencias') ?? leerNumero(args, 'maxRefs') ?? 10),
    ),
  );
  const chunks = filtrarChunksPorTema(await cargarChunksAsignatura(asignaturaId, { cwd }), tema);
  return conStore(
    asignaturaId,
    async (ctx) => {
      aplicarMigracion007(ctx.store);
      const topicId = resolverTopicId(ctx.store, tema) ?? `bibliografia:${slugArchivo(tema)}`;
      const chunksBibliografia = seleccionarChunksBibliografia(tema, chunks);
      const candidatos = seleccionarBibliografiaExterna(tema, chunksBibliografia, maxReferencias);
      const verificadas: BibliografiaVerificada[] = [];
      const pendientes: BibliografiaPendiente[] = [];
      for (const candidato of candidatos) {
        try {
          const resultado = await verificarReferencia(candidato.entrada, {
            store: ctx.store,
            temaId: topicId,
            permitirCacheVencida: true,
          });
          if (resultado.encontrada && resultado.citaApa !== undefined) {
            verificadas.push({
              candidato,
              resultado,
              citaApa:
                resultado.metadata !== undefined
                  ? formatearApa(deduplicarAutoresMetadata(resultado.metadata))
                  : resultado.citaApa,
            });
          } else {
            pendientes.push({
              candidato,
              motivo: resultado.motivo ?? `No encontrada en ${resultado.fuente}.`,
            });
          }
        } catch (err) {
          pendientes.push({
            candidato,
            motivo: err instanceof Error ? err.message : 'No se pudo verificar contra proveedor.',
          });
        }
      }
      const markdown = renderizarBibliografiaDocente({
        tema,
        chunks,
        candidatos,
        verificadas,
        pendientes,
        conceptos: conceptosBibliografiaDocente(candidatos, chunksBibliografia),
        maxReferencias,
      });
      const llm = crearDriverLlmDesdePerfil({ rutaPerfil: obtenerRutaPerfil() });
      const markdownEvaluado = await evaluarYAnotarCalidad({
        tipo: 'bibliografia',
        markdown,
        driver: llm.driver,
        modelo: llm.modelo,
        timeoutMs: 120_000,
      });
      return materialGenerado(markdownEvaluado, args, `bibliografia-${slugArchivo(tema)}.md`);
    },
    cwd,
  );
}

function conceptosBibliografiaDocente(
  candidatos: ReadonlyArray<ReferenciaBibliograficaCandidata>,
  chunks: ReadonlyArray<ChunkParaGeneracion>,
): ReadonlyArray<string> {
  const conceptos = [
    ...candidatos.flatMap((candidato) => candidato.palabrasClave),
    ...extraerConceptosBibliografia(chunks),
  ];
  return conceptos
    .map((concepto) => concepto.replace(/\s+/gu, ' ').trim())
    .filter((concepto) => {
      const clave = normalizarTema(concepto);
      if (clave.length < 4 || esClaveGenericaBibliografia(clave)) return false;
      if (/^(decision support|diagnostico)$/u.test(clave)) return false;
      return clave.split(' ').length <= 8;
    })
    .filter((concepto, indice, todos) => {
      const clave = normalizarTema(concepto);
      return todos.findIndex((otro) => normalizarTema(otro) === clave) === indice;
    })
    .slice(0, 12);
}

function renderizarBibliografiaDocente(args: {
  readonly tema: string;
  readonly chunks: ReadonlyArray<ChunkParaGeneracion>;
  readonly candidatos: ReadonlyArray<ReferenciaBibliograficaCandidata>;
  readonly verificadas: ReadonlyArray<BibliografiaVerificada>;
  readonly pendientes: ReadonlyArray<BibliografiaPendiente>;
  readonly conceptos: ReadonlyArray<string>;
  readonly maxReferencias: number;
}): string {
  const out: string[] = [`# Bibliografía docente: ${args.tema}`, ''];
  out.push('## Base del temario', '');
  const fuentesInternas = formatearFuentesInternas(args.chunks);
  out.push(
    ...(fuentesInternas.length > 0
      ? fuentesInternas
      : ['- No hay fragmentos localizados para ese tema.']),
  );
  if (args.conceptos.length > 0) {
    out.push('', '## Conceptos usados para buscar lecturas', '');
    for (const concepto of args.conceptos) out.push(`- ${concepto}`);
  }
  out.push('', '## Lecturas externas verificadas', '');
  const publicables = referenciasPublicablesBibliografia(
    args.candidatos,
    args.verificadas,
    args.maxReferencias,
  );
  if (publicables.length === 0) {
    out.push(
      'No se pudo verificar ninguna lectura externa en esta ejecución. Revisa la conectividad o repite el comando; abajo quedan candidatas docentes para comprobar.',
    );
  } else {
    publicables.forEach((item, indice) => {
      out.push(`${String(indice + 1)}. ${item.citaApa}`);
      out.push(`   - Tipo: ${item.tipoDocente}.`);
      out.push(`   - Relevancia docente: ${item.relevancia}`);
      out.push(`   - Verificación: ${item.verificacion}.`);
      if (item.cacheVencida === true) {
        out.push('   - Aviso: verificada desde caché vencida porque el proveedor no respondió.');
      }
    });
  }
  const pendientesNoVerificadas = args.pendientes.filter(
    (p) => !publicables.some((v) => v.candidatoId === p.candidato.id),
  );
  if (pendientesNoVerificadas.length > 0) {
    out.push('', '## Candidatas docentes pendientes de verificación', '');
    for (const pendiente of pendientesNoVerificadas.slice(0, 6)) {
      out.push(`- ${formatearApa(pendiente.candidato.metadataCurada)}`);
      out.push(`  - Motivo: ${pendiente.motivo}`);
      out.push(`  - Relevancia docente: ${pendiente.candidato.relevancia}`);
    }
  }
  out.push('', '## Uso recomendado en clase', '');
  out.push('- Básica: usa los manuales base para preparar explicación y lecturas obligatorias.');
  out.push(
    '- Profundización: usa los papers clásicos para seminario, comentario guiado o pregunta de examen.',
  );
  out.push(
    '- Práctica: vincula cada lectura con el PDF del tema usando las páginas internas de arriba.',
  );
  return `${out.join('\n')}\n`;
}

interface ReferenciaBibliografiaPublicable {
  readonly candidatoId: string;
  readonly citaApa: string;
  readonly tipoDocente: string;
  readonly relevancia: string;
  readonly verificacion: string;
  readonly cacheVencida?: boolean;
}

function referenciasPublicablesBibliografia(
  candidatos: ReadonlyArray<ReferenciaBibliograficaCandidata>,
  verificadas: ReadonlyArray<BibliografiaVerificada>,
  maxReferencias: number,
): ReadonlyArray<ReferenciaBibliografiaPublicable> {
  const publicables: ReferenciaBibliografiaPublicable[] = [];
  const ids = new Set<string>();
  for (const item of verificadas) {
    ids.add(item.candidato.id);
    publicables.push({
      candidatoId: item.candidato.id,
      citaApa: item.citaApa,
      tipoDocente: item.candidato.tipoDocente,
      relevancia: item.candidato.relevancia,
      verificacion: `${etiquetaProveedor(item.resultado.fuente)} (${lookupLegible(item.candidato.entrada)})`,
      ...(item.resultado.stale === true ? { cacheVencida: true } : {}),
    });
  }
  for (const candidato of candidatos) {
    if (ids.has(candidato.id)) continue;
    if (!tieneIdentificadorBibliograficoCurado(candidato)) continue;
    ids.add(candidato.id);
    publicables.push({
      candidatoId: candidato.id,
      citaApa: formatearApa(candidato.metadataCurada),
      tipoDocente: candidato.tipoDocente,
      relevancia: candidato.relevancia,
      verificacion: `catálogo docente contrastado (${lookupLegible(candidato.entrada)})`,
    });
    if (publicables.length >= maxReferencias) break;
  }
  return publicables.slice(0, maxReferencias);
}

function tieneIdentificadorBibliograficoCurado(
  candidato: ReferenciaBibliograficaCandidata,
): boolean {
  return candidato.metadataCurada.doi !== undefined || candidato.metadataCurada.isbn !== undefined;
}

function formatearFuentesInternas(chunks: ReadonlyArray<ChunkParaGeneracion>): string[] {
  const fuentes = new Map<string, ChunkParaFuente>();
  for (const chunk of chunks) {
    const clave = chunk.fuenteTitulo ?? chunk.fuenteRuta ?? 'Temario de la asignatura';
    const paginas = fuentes.get(clave)?.paginas ?? new Set<number>();
    if (chunk.pagina !== undefined) paginas.add(chunk.pagina);
    fuentes.set(clave, { paginas });
  }
  return [...fuentes.entries()].map(([titulo, info]) => {
    const paginas = [...info.paginas].sort((a, b) => a - b);
    const sufijo = paginas.length > 0 ? `, páginas ${paginas.join(', ')}` : '';
    return `- ${titulo}${sufijo}`;
  });
}

export async function generarLaboratorioReal(
  args: Readonly<Record<string, unknown>>,
): Promise<ResumenEjecucion> {
  const cwd = resolve(leerString(args, 'baseDir') ?? process.cwd());
  const tema = leerString(args, 'tema') ?? '';
  const asignaturaId = resolverAsignaturaId(args, cwd);
  const chunks = filtrarChunksPorTema(await cargarChunksAsignatura(asignaturaId, { cwd }), tema);
  const llm = crearDriverLlmDesdePerfil({ rutaPerfil: obtenerRutaPerfil() });
  const idiomaSalida = leerIdiomaSalidaEjecucion(args);
  const maxTokensSalida = leerNumero(args, 'maxTokensSalida');
  const timeoutMs = leerNumero(args, 'timeoutMs') ?? TIMEOUT_LAB_CLI_DEFECTO_MS;
  console.error(`[progreso] laboratorio ${tema}`);
  const lab = await conFallbackArtefacto(
    () =>
      conProgresoMaterial(
        `laboratorio ${tema}`,
        generarLaboratorio({
          tema,
          chunks,
          driverLlm: llm.driver,
          modelo: llm.modelo,
          idiomaSalida,
          ...(maxTokensSalida !== undefined ? { maxTokensSalida } : {}),
          timeoutMs,
        }),
      ),
    (motivo) => generarLaboratorioDeterminista({ tema, chunks, motivoDegradado: motivo }),
    opcionesFallback(args, 'laboratorio'),
  );
  const formato = leerString(args, 'formato') === 'json' ? 'json' : 'md';
  const contenido =
    formato === 'json'
      ? `${JSON.stringify({ laboratorio: lab }, null, 2)}\n`
      : exportarLaboratorioMd(lab);
  const nombre = `laboratorio-${slugArchivo(tema)}.${formato}`;
  return escribirTextoOpcional(contenido, args, nombre, formato);
}

export async function generarPracticaReal(
  args: Readonly<Record<string, unknown>>,
): Promise<ResumenEjecucion> {
  const cwd = resolve(leerString(args, 'baseDir') ?? process.cwd());
  const asignaturaId = resolverAsignaturaId(args, cwd);
  const temas = leerListaStrings(args, 'temas');
  if (temas.length === 0) {
    throw new ErrorTipado({
      codigo: 'SLASH_ARG_INVALIDO',
      mensaje: 'Falta al menos un tema para generar prácticas.',
      metadatos: { argumento: 'temas' },
    });
  }
  const llm = crearDriverLlmDesdePerfil({ rutaPerfil: obtenerRutaPerfil() });
  const idiomaSalida = leerIdiomaSalidaEjecucion(args);
  const todosChunks = await cargarChunksAsignatura(asignaturaId, { cwd });
  const laboratorios: LaboratorioDocente[] = [];
  const maxTokensSalida = leerNumero(args, 'maxTokensSalida');
  const timeoutMs = leerNumero(args, 'timeoutMs') ?? TIMEOUT_LAB_CLI_DEFECTO_MS;
  for (const tema of temas) {
    const chunks = filtrarChunksPorTema(todosChunks, tema);
    console.error(`[progreso] laboratorio ${tema}`);
    const lab = await conFallbackArtefacto(
      () =>
        conProgresoMaterial(
          `laboratorio ${tema}`,
          generarLaboratorio({
            tema,
            chunks,
            driverLlm: llm.driver,
            modelo: llm.modelo,
            idiomaSalida,
            ...(maxTokensSalida !== undefined ? { maxTokensSalida } : {}),
            timeoutMs,
          }),
        ),
      (motivo) => generarLaboratorioDeterminista({ tema, chunks, motivoDegradado: motivo }),
      opcionesFallback(args, 'laboratorio'),
    );
    laboratorios.push(lab);
  }
  const contenido = exportarLaboratoriosCompletosMd(laboratorios, 'Laboratorios por tema');
  const ruta = resolverOutputPath(args, cwd, 'laboratorios-completo.md');
  if (ruta !== undefined) {
    mkdirSync(dirname(ruta), { recursive: true, mode: 0o755 });
    writeFileSync(ruta, contenido, 'utf8');
    informarArchivoEscrito('laboratorios', ruta);
    const auditoria = auditarLaboratorios(laboratorios, temas.length);
    const auditPath = join(dirname(ruta), '00-auditoria-laboratorios.md');
    writeFileSync(auditPath, exportarAuditoriaLaboratoriosMd(auditoria), 'utf8');
    informarArchivoEscrito('auditoría de laboratorios', auditPath);
    return {
      ok: true,
      detalle: [`Archivo escrito: ${ruta}`, `Auditoría escrita: ${auditPath}`].join('\n'),
    };
  }
  return { ok: true, detalle: contenido };
}

export async function verificarRefsReal(
  args: Readonly<Record<string, unknown>>,
): Promise<ResumenEjecucion> {
  const cwd = resolve(leerString(args, 'baseDir') ?? process.cwd());
  const rutaArg = leerString(args, 'ruta') ?? '';
  const ruta = rutaArg.length > 0 ? resolve(cwd, rutaArg) : '';
  const asignaturaId = resolverAsignaturaId(args, cwd);
  if (!existsSync(ruta)) {
    throw new ErrorTipado({
      codigo: 'KB_PATH_INVALID',
      mensaje: `No existe el fichero: ${ruta}`,
      metadatos: { ruta },
    });
  }
  const md = readFileSync(ruta, 'utf8');
  return conStore(
    asignaturaId,
    async (ctx) => {
      const r = await verificarArtefacto({
        artefactoMd: md,
        kind: 'explanation',
        artifactId: randomUUID(),
        deps: { store: ctx.store },
      });
      return {
        ok: r.fallos === 0,
        detalle: [
          `Verificaciones: ${String(r.totalVerificaciones)}`,
          `Fallos: ${String(r.fallos)}`,
          `Revisar: ${String(r.needsReview)}`,
        ].join('\n'),
      };
    },
    cwd,
  );
}

function listarChunksParaReindex(
  store: ReturnType<typeof abrirStoreAsignatura>['store'],
  asignaturaId: string,
  maxChunks: number,
): ReadonlyArray<RegistroChunk> {
  const filas = store
    .conexion()
    .prepare(
      `SELECT c.id, c.source_id, c.chunk_idx, c.fingerprint, COALESCE(c.content, '') AS content,
              c.content_type, c.lang, c.page, c.section_path, c.model_embedding, c.dim,
              c.embedded_at, c.needs_review, c.metadata_json, c.asignatura_id
       FROM chunks c
       LEFT JOIN chunks_vec v ON v.chunk_id = c.id
       WHERE c.asignatura_id = ? AND v.chunk_id IS NULL AND TRIM(COALESCE(c.content, '')) <> ''
       ORDER BY c.source_id, c.chunk_idx
       LIMIT ?`,
    )
    .all(asignaturaId, maxChunks) as ReadonlyArray<FilaRegistroChunk>;
  return filas.map(filaARegistroChunk);
}

interface FilaRegistroChunk {
  readonly id: string;
  readonly source_id: string;
  readonly chunk_idx: number;
  readonly fingerprint: string;
  readonly content: string;
  readonly content_type: string;
  readonly lang: string;
  readonly page: number | null;
  readonly section_path: string | null;
  readonly model_embedding: string | null;
  readonly dim: number | null;
  readonly embedded_at: string | null;
  readonly needs_review: number;
  readonly metadata_json: string;
  readonly asignatura_id: string | null;
}

function filaARegistroChunk(f: FilaRegistroChunk): RegistroChunk {
  const base: {
    id: string;
    sourceId: string;
    chunkIdx: number;
    fingerprint: string;
    content: string;
    contentType: RegistroChunk['contentType'];
    lang: string;
    needsReview: boolean;
    metadata: Readonly<Record<string, unknown>>;
    page?: number;
    sectionPath?: string;
    modelEmbedding?: string;
    dim?: number;
    embeddedAt?: string;
    asignaturaId?: string;
  } = {
    id: f.id,
    sourceId: f.source_id,
    chunkIdx: f.chunk_idx,
    fingerprint: f.fingerprint,
    content: f.content,
    contentType: f.content_type as RegistroChunk['contentType'],
    lang: f.lang,
    needsReview: f.needs_review === 1,
    metadata: parseJsonObjeto(f.metadata_json),
  };
  if (f.page !== null) base.page = f.page;
  if (f.section_path !== null) base.sectionPath = f.section_path;
  if (f.model_embedding !== null) base.modelEmbedding = f.model_embedding;
  if (f.dim !== null) base.dim = f.dim;
  if (f.embedded_at !== null) base.embeddedAt = f.embedded_at;
  if (f.asignatura_id !== null) base.asignaturaId = f.asignatura_id;
  return base;
}

function contarVectorizados(
  store: ReturnType<typeof abrirStoreAsignatura>['store'],
  asignaturaId: string,
): number {
  const fila = store
    .conexion()
    .prepare(
      `SELECT COUNT(*) AS n
       FROM chunks c
       JOIN chunks_vec v ON v.chunk_id = c.id
       WHERE c.asignatura_id = ?`,
    )
    .get(asignaturaId) as { n: number };
  return fila.n;
}

function ultimaTaxonomiaPropuesta(
  store: ReturnType<typeof abrirStoreAsignatura>['store'],
): string | undefined {
  const fila = store
    .conexion()
    .prepare("SELECT id FROM taxonomies WHERE status='proposed' ORDER BY generated_at DESC LIMIT 1")
    .get() as { id: string } | undefined;
  return fila?.id;
}

function listarTemasTaxonomia(
  store: ReturnType<typeof abrirStoreAsignatura>['store'],
  taxonomiaId: string,
): ReadonlyArray<{ readonly id: string }> {
  return store
    .conexion()
    .prepare('SELECT id FROM topics WHERE taxonomy_id=? AND status=? ORDER BY position')
    .all(taxonomiaId, 'proposed') as ReadonlyArray<{ id: string }>;
}

function routerDesdeDriver(llm: ReturnType<typeof crearDriverLlmDesdePerfil>): Router {
  const estado = {
    maxUsd: 5,
    acumuladoUsd: 0,
    pct: 0,
    llamadas: 0,
    avisoDisparado: false,
  };
  return {
    async chat(args) {
      const r = await llm.driver.chat({
        modelo: args.modeloOverride ?? llm.modelo,
        mensajes: args.mensajes,
        ...(args.maxTokens !== undefined ? { maxTokens: args.maxTokens } : {}),
        ...(args.temperatura !== undefined ? { temperatura: args.temperatura } : {}),
      });
      return {
        texto: r.texto,
        tokensEntrada: r.tokensEntrada,
        tokensSalida: r.tokensSalida,
        modeloUsado: r.modeloUsado,
        proveedorUsado: r.proveedor,
        proveedoresIntentados: [r.proveedor],
        fallbacksAplicados: 0,
        costeUsd: null,
        modeloDeFacturacion: 'desconocido',
        fecha: new Date().toISOString(),
        decisiones: ['router directo CLI'],
        presupuesto: estado,
      };
    },
    estadoPresupuesto() {
      return estado;
    },
  };
}

function busNulo(): EventBusFase2 {
  return {
    on() {
      return () => undefined;
    },
    off() {
      return undefined;
    },
    async emit() {
      return undefined;
    },
  };
}

function parseJsonObjeto(json: string): Record<string, unknown> {
  try {
    const parsed = JSON.parse(json) as unknown;
    if (parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  } catch {
    return {};
  }
  return {};
}
