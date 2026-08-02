/**
 * @module @uni-686f6c61/teacher-kb/api
 *
 * API pública orquestadora del pipeline HU-39 + HU-40.
 *
 *   - `proponerTaxonomia`: clustering + nombrado LLM + prerequisitos +
 *     persistencia. Devuelve la propuesta validada por el schema zod.
 *   - `revisarTaxonomia`: modo headless (con `decisiones` precanonadas)
 *     o modo interactivo (con `ui` inyectada).
 *   - `kbTaxonomiaValidada`: gate funcional para fases superiores.
 *
 */

import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { extname } from 'node:path';
import { CODIGOS_ERROR, ErrorTipado } from '@uni-686f6c61/core';
import type { Router as LlmRouter } from '@uni-686f6c61/teacher-llm-router';
import { aplicarBinding as aplicarBindingInterno } from './calendar/binding.js';
import { detectarHuecos as detectarHuecosInterno } from './calendar/gaps.js';
import { exportarIcal, importarIcal } from './calendar/ical.js';
import { validarRutaCalendario } from './calendar/ruta.js';
import type { ResultadoHuecos, SesionCalendario, UmbralesHuecos } from './calendar/tipos.js';
import { emitirCalendarioYaml, parsearCalendarioYaml } from './calendar/yaml.js';
import { nombrarClusters } from './categorize/cluster-names.js';
import {
  hdbscanLite,
  type ParametrosHdbscan,
  type VectorEntrada,
} from './categorize/hdbscan-lite/algorithm.js';
import { detectarPrerequisitos } from './categorize/prerequisites.js';
import { generarPropuesta, type TaxonomiaPropuesta } from './categorize/proposal.js';
import {
  type ChunkConPath,
  type ClusterReordenable,
  reordenadoEstructural,
} from './categorize/reordenado-estructural.js';
import type { EventBusFase2 } from './events/topics.js';
import { type StoreCitas, verificarCitas } from './skin-in-the-game/citation-verify.js';
import { verificarCodigo } from './skin-in-the-game/code-verify.js';
import { verificarFormula } from './skin-in-the-game/math-verify.js';
import { verificarTabla } from './skin-in-the-game/table-verify.js';
import { listarSesiones, upsertSesion } from './store/calendar.js';
import {
  buscarHibrido,
  type FiltrosBuscarHibrido,
  type OpcionesBuscarHibrido,
  type ResultadoBusquedaHibrida,
} from './store/chunks.js';
import type { Store } from './store/db.js';
import {
  buscarPorArtefacto,
  type EntradaChunkManifest,
  type KindArtefacto,
  type RegistroArtefacto,
  type RegistroArtefactoConChunks,
  registrarManifiesto,
  type SourceModule,
} from './store/manifests.js';
import {
  insertarVerificacion,
  type RegistroVerificacion,
  type VerifKind,
  type VerifStatus,
} from './store/verifications.js';
import type { DecisionTaxonomia } from './validate/actions.js';
import { aplicarAcciones, type ResultadoAplicarAcciones } from './validate/apply.js';
import { recogerDecisionesInteractivas } from './validate/prompts.js';
import { crearUiInquirer, type UiPort } from './validate/ui.js';

export interface OpcionesProponerTaxonomia {
  readonly asignaturaId: string;
  readonly cursoId: string;
  readonly parametrosHdbscan?: Partial<ParametrosHdbscan>;
  readonly algoritmo?: 'hdbscan-lite' | 'dbscan';
  readonly deps: {
    readonly store: Store;
    readonly bus: EventBusFase2;
    readonly llmRouter: LlmRouter;
  };
}

export interface ResultadoProponerTaxonomia extends TaxonomiaPropuesta {
  readonly taxonomiaId: string;
}

export interface OpcionesRevisarTaxonomia {
  readonly taxonomiaId: string;
  readonly decisiones?: ReadonlyArray<DecisionTaxonomia>;
  /** Propaga `asignaturaId` a `aplicarAcciones` para `TAXONOMY_VALIDATED`. */
  readonly asignaturaId?: string;
  readonly deps: {
    readonly store: Store;
    readonly bus: EventBusFase2;
    readonly ui?: UiPort;
  };
}

interface FilaChunkVec {
  readonly chunk_id: string;
  readonly chunk_idx: number;
  readonly section_path: string | null;
  readonly content: string;
  readonly embedding: Buffer;
}

function leerChunksConVector(store: Store): ReadonlyArray<{
  chunkId: string;
  chunkIdx: number;
  sectionPath: string | undefined;
  content: string;
  vector: ReadonlyArray<number>;
}> {
  const db = store.conexion();
  const sql = `SELECT c.id AS chunk_id, c.chunk_idx, c.section_path, c.content, v.embedding
               FROM chunks c JOIN chunks_vec v ON v.chunk_id = c.id
               ORDER BY c.source_id, c.chunk_idx`;
  const filas = db.prepare(sql).all() as ReadonlyArray<FilaChunkVec>;
  const dim = store.dimEmbeddings();
  return filas.map((f) => {
    const buf = f.embedding;
    const f32 = new Float32Array(buf.buffer, buf.byteOffset, dim);
    return {
      chunkId: f.chunk_id,
      chunkIdx: f.chunk_idx,
      sectionPath: f.section_path ?? undefined,
      content: f.content,
      vector: Array.from(f32),
    };
  });
}

function slugify(texto: string): string {
  return texto
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/\s+/g, '-')
    .replace(/[^a-z0-9-]/g, '')
    .replace(/-+/g, '-')
    .replace(/^-+|-+$/g, '');
}

/**
 * Calcula el centroide (media vectorial componente a componente) de una
 * lista de vectores. Asume todos con la misma dimensión.
 *
 * @param vectores - Lista no vacía de vectores.
 * @returns Vector centroide.
 */
function centroideDe(vectores: ReadonlyArray<ReadonlyArray<number>>): ReadonlyArray<number> {
  const dim = vectores[0]?.length ?? 0;
  const acc = new Float64Array(dim);
  for (const v of vectores) {
    for (let i = 0; i < dim; i++) acc[i] = (acc[i] ?? 0) + (v[i] ?? 0);
  }
  const out = new Array<number>(dim);
  for (let i = 0; i < dim; i++) out[i] = (acc[i] ?? 0) / vectores.length;
  return out;
}

/**
 * Distancia coseno (1 - similitud coseno) entre dos vectores. Si alguno
 * tiene norma cero, devuelve 1 (máxima distancia) como salvaguarda.
 *
 * @param a - Vector A.
 * @param b - Vector B.
 * @returns Distancia coseno en [0, 2].
 */
function distanciaCoseno(a: ReadonlyArray<number>, b: ReadonlyArray<number>): number {
  let dot = 0;
  let normaA = 0;
  let normaB = 0;
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) {
    const ai = a[i] ?? 0;
    const bi = b[i] ?? 0;
    dot += ai * bi;
    normaA += ai * ai;
    normaB += bi * bi;
  }
  if (normaA === 0 || normaB === 0) return 1;
  return 1 - dot / (Math.sqrt(normaA) * Math.sqrt(normaB));
}

/**
 * Ejecuta el pipeline completo de categorización (HU-39):
 *   1. Cargar chunks con sus vectores.
 *   2. HDBSCAN-lite (o DBSCAN si `algoritmo='dbscan'`).
 *   3. Reasignar puntos noise (label=-1) al cluster del centroide más
 *      cercano por coseno. No se descartan: el PRD exige no perder chunks.
 *   4. Reordenado estructural (regla del 60% sobre section_path).
 *   5. Nombrado LLM por cluster en PARALELO (Promise.all).
 *   6. Detección heurística de prerrequisitos.
 *   7. Serializa y persiste la propuesta. Emite eventos.
 *
 * @param opciones - asignatura, curso, deps inyectadas.
 * @returns Propuesta persistida con `taxonomiaId`.
 */
export async function proponerTaxonomia(
  opciones: OpcionesProponerTaxonomia,
): Promise<ResultadoProponerTaxonomia> {
  const puntos = leerChunksConVector(opciones.deps.store);
  if (puntos.length < 1) {
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.KB_SOURCE_NO_ENCONTRADA,
      mensaje: 'No hay chunks con vectores en el store para categorizar.',
      metadatos: { asignaturaId: opciones.asignaturaId },
    });
  }

  // Clustering.
  const vectoresEntrada: VectorEntrada[] = puntos.map((p) => ({
    chunkId: p.chunkId,
    chunkIdx: p.chunkIdx,
    vector: p.vector,
  }));
  const salidaHdbscan = hdbscanLite(vectoresEntrada, opciones.parametrosHdbscan);

  // 1. Agrupar por cluster (excluyendo ruido en primera pasada).
  const grupos = new Map<number, Array<(typeof puntos)[number]>>();
  const ruido: Array<(typeof puntos)[number]> = [];
  for (let i = 0; i < puntos.length; i++) {
    const lbl = salidaHdbscan.etiquetas[i];
    const p = puntos[i];
    if (p === undefined) continue;
    if (lbl === undefined || lbl === -1) {
      ruido.push(p);
      continue;
    }
    if (!grupos.has(lbl)) grupos.set(lbl, []);
    grupos.get(lbl)?.push(p);
  }

  // 2. Política de ruido (H-10): reasignar al centroide más cercano por
  // coseno. Si no hay clusters, los puntos noise constituyen un único
  // tema agrupador más abajo.
  if (grupos.size > 0 && ruido.length > 0) {
    const centroides = new Map<number, ReadonlyArray<number>>();
    for (const [cid, miembros] of grupos) {
      centroides.set(cid, centroideDe(miembros.map((m) => m.vector)));
    }
    for (const p of ruido) {
      let mejorId: number | undefined;
      let mejorDist = Number.POSITIVE_INFINITY;
      for (const [cid, centro] of centroides) {
        const d = distanciaCoseno(p.vector, centro);
        if (d < mejorDist || (d === mejorDist && (mejorId === undefined || cid < mejorId))) {
          mejorDist = d;
          mejorId = cid;
        }
      }
      if (mejorId !== undefined) {
        grupos.get(mejorId)?.push(p);
      }
    }
  }

  // 3. Reordenado estructural (regla del 60% sobre section_path).
  if (grupos.size > 1) {
    const clustersIn: ClusterReordenable[] = Array.from(grupos.entries())
      .sort((a, b) => a[0] - b[0])
      .map(([clusterId, miembros]) => ({
        clusterId,
        chunkIds: miembros.map((m) => m.chunkId),
      }));
    const chunksConPath: ChunkConPath[] = puntos.map((p) => ({
      chunkId: p.chunkId,
      sectionPath: p.sectionPath,
    }));
    const reordenados = reordenadoEstructural(clustersIn, chunksConPath);
    // Reconstruir `grupos` a partir del resultado reordenado.
    const puntoPorId = new Map(puntos.map((p) => [p.chunkId, p]));
    grupos.clear();
    for (const cl of reordenados) {
      const miembros: Array<(typeof puntos)[number]> = [];
      for (const cid of cl.chunkIds) {
        const p = puntoPorId.get(cid);
        if (p !== undefined) miembros.push(p);
      }
      if (miembros.length > 0) grupos.set(cl.clusterId, miembros);
    }
  }

  // 4. Nombrado LLM en PARALELO (P1 performance, Promise.all).
  const clustersParaNombrar = Array.from(grupos.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([clusterId, miembros]) => {
      const cabeceras = Array.from(
        new Set(miembros.map((m) => m.sectionPath).filter((s): s is string => Boolean(s))),
      );
      return {
        clusterId,
        cabeceras,
        chunksRepresentativos: miembros.slice(0, 3).map((c) => c.content),
      };
    });
  const nombradosLlm = await nombrarClusters(clustersParaNombrar, opciones.deps.llmRouter);

  const temasOut: TaxonomiaPropuesta['temas'] = [];
  let posicion = 0;
  const clustersOrdenados = Array.from(grupos.entries()).sort((a, b) => a[0] - b[0]);
  for (let i = 0; i < clustersOrdenados.length; i++) {
    const entrada = clustersOrdenados[i];
    if (entrada === undefined) continue;
    const [clusterId, miembros] = entrada;
    const nombrado = nombradosLlm[i];
    if (nombrado === undefined) continue;
    const slug = slugify(nombrado.titulo) || `tema${clusterId}`;
    const idTema = `tema-${String(posicion + 1).padStart(2, '0')}-${slug}`;
    temasOut.push({
      id: idTema,
      titulo: nombrado.titulo,
      descripcion: nombrado.descripcion,
      chunkIds: miembros.map((m) => m.chunkId),
      clusterId,
    });
    posicion += 1;
  }

  // Si no hay clusters (todo ruido), creamos un único tema agrupador.
  if (temasOut.length === 0) {
    temasOut.push({
      id: 'tema-01-sin-categorizar',
      titulo: 'material sin categorizar',
      descripcion: 'chunks sin asignación clara por el clustering automático',
      chunkIds: puntos.map((p) => p.chunkId),
      clusterId: 0,
    });
  }

  // Detección heurística de prerrequisitos.
  const temasParaPrereq = temasOut.map((t) => ({
    id: t.id,
    textosChunks: t.chunkIds
      .map((cid) => puntos.find((p) => p.chunkId === cid)?.content ?? '')
      .filter((s) => s.length > 0),
  }));
  const prereqs = detectarPrerequisitos({ temas: temasParaPrereq, umbral: 0.4 });

  // Construir propuesta y persistir.
  const propuesta: TaxonomiaPropuesta = {
    asignaturaId: opciones.asignaturaId,
    cursoId: opciones.cursoId,
    generadoEn: new Date().toISOString(),
    temas: temasOut,
    prerequisitos: prereqs.map((p) => ({
      origenTemaId: p.origenTemaId,
      prerequisitoTemaId: p.prerequisitoTemaId,
      kind: p.kind,
      score: p.score,
    })),
    metadata: {
      algoritmo: opciones.algoritmo ?? 'hdbscan-lite',
      seedUsado: salidaHdbscan.seedUsado,
      minClusterSize: opciones.parametrosHdbscan?.minClusterSize ?? 3,
      versionModulo: salidaHdbscan.version,
    },
  };

  const r = await generarPropuesta(propuesta, {
    store: opciones.deps.store,
    bus: opciones.deps.bus,
  });

  return { ...propuesta, taxonomiaId: r.taxonomiaId };
}

/**
 * Revisión humana de una taxonomía propuesta (HU-40).
 *
 *   - Si `decisiones` está presente, ejecuta en modo headless.
 *   - Si no, abre la UI inyectada (por defecto `@inquirer/prompts`) y
 *     recoge una decisión por tema, luego aplica.
 *
 * @param opciones - taxonomiaId, decisiones (opcional), deps.
 * @returns Resultado de la aplicación (lista de temas validados, flag).
 */
export async function revisarTaxonomia(
  opciones: OpcionesRevisarTaxonomia,
): Promise<ResultadoAplicarAcciones> {
  let decisiones: ReadonlyArray<DecisionTaxonomia>;
  if (opciones.decisiones !== undefined) {
    decisiones = opciones.decisiones;
  } else {
    const ui = opciones.deps.ui ?? crearUiInquirer();
    const db = opciones.deps.store.conexion();
    const filas = db
      .prepare(
        "SELECT id, title, description FROM topics WHERE taxonomy_id=? AND status='proposed' ORDER BY position",
      )
      .all(opciones.taxonomiaId) as ReadonlyArray<{
      id: string;
      title: string;
      description: string;
    }>;
    decisiones = await recogerDecisionesInteractivas({
      ui,
      temas: filas.map((f) => ({
        id: f.id,
        titulo: f.title,
        descripcion: f.description,
        chunksRepresentativos: [],
        prerequisitos: [],
      })),
    });
  }
  return aplicarAcciones({
    taxonomiaId: opciones.taxonomiaId,
    decisiones,
    store: opciones.deps.store,
    bus: opciones.deps.bus,
    ...(opciones.asignaturaId !== undefined ? { asignaturaId: opciones.asignaturaId } : {}),
  });
}

/**
 * Predicado de gate funcional para fases 3-6. Devuelve `true` si la
 * taxonomía está validada; `false` si está en `proposed` o no existe.
 *
 * Con `strict: true`, lanza `KB_TAXONOMIA_NO_VALIDADA` si no está
 * validada (en lugar de devolver `false`). Útil cuando una fase superior
 * exige que esté validada.
 *
 * @param store - Store abierto.
 * @param taxonomiaId - Identificador de la taxonomía.
 * @param options - `{ strict: boolean }` opcional.
 * @returns `true` si validada, `false` si no.
 */
export function kbTaxonomiaValidada(
  store: Store,
  taxonomiaId: string,
  options?: { readonly strict?: boolean },
): boolean {
  const fila = store
    .conexion()
    .prepare('SELECT status FROM taxonomies WHERE id=?')
    .get(taxonomiaId) as { status: string } | undefined;
  const validada = fila?.status === 'validated';
  if (!validada && options?.strict === true) {
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.KB_TAXONOMIA_NO_VALIDADA,
      mensaje: `Taxonomía ${taxonomiaId} no está validada (status=${fila?.status ?? 'no existe'})`,
      metadatos: { taxonomiaId, status: fila?.status },
    });
  }
  return validada;
}

// =============================================================================
// HU-38 + HU-44 — Wrappers de alto nivel
// =============================================================================

export interface OpcionesBuscarConocimiento {
  readonly query: string;
  readonly queryEmbedding: ReadonlyArray<number>;
  readonly topK?: number;
  readonly alpha?: number;
  /**
   * Filtros opcionales sobre los chunks candidatos (PRD §5.1).
   * Se propagan transparentemente a `buscarHibrido`.
   */
  readonly filtros?: FiltrosBuscarHibrido;
  readonly deps: {
    readonly store: Store;
  };
}

/**
 * Fachada de la búsqueda híbrida (HU-38). Envuelve `buscarHibrido`
 * preservando la firma `{ deps }` del resto de la API pública de fase 2.
 * El caller es responsable de calcular el `queryEmbedding` con el router
 * de embeddings; esto desacopla el contrato de búsqueda del backend
 * concreto (que puede ser local, remoto, mock).
 */
export async function buscarConocimiento(
  opciones: OpcionesBuscarConocimiento,
): Promise<ResultadoBusquedaHibrida> {
  const opcionesBusqueda: OpcionesBuscarHibrido = {
    query: opciones.query,
    queryEmbedding: opciones.queryEmbedding,
    ...(opciones.alpha !== undefined && { alpha: opciones.alpha }),
    ...(opciones.topK !== undefined && { topK: opciones.topK }),
    ...(opciones.filtros !== undefined && { filtros: opciones.filtros }),
  };
  return buscarHibrido(opciones.deps.store, opcionesBusqueda);
}

export interface OpcionesRegistrarArtefacto {
  readonly artifactId: string;
  readonly kind: KindArtefacto;
  readonly sourceModule: SourceModule;
  readonly chunkIds: ReadonlyArray<EntradaChunkManifest>;
  readonly topicId?: string;
  readonly deps: {
    readonly store: Store;
  };
}

/**
 * Fachada del registro de manifiestos (HU-44). Delega en
 * `registrarManifiesto` con la misma semántica de validación
 * (TM2-23): UUID v4, kind/sourceModule cerrados, transaccional.
 */
export function registrarArtefacto(opciones: OpcionesRegistrarArtefacto): RegistroArtefacto {
  return registrarManifiesto(opciones.deps.store, {
    artifactId: opciones.artifactId,
    kind: opciones.kind,
    sourceModule: opciones.sourceModule,
    chunkIds: opciones.chunkIds,
    ...(opciones.topicId !== undefined && { topicId: opciones.topicId }),
  });
}

export interface OpcionesConsultarArtefacto {
  readonly artifactId: string;
  readonly deps: {
    readonly store: Store;
  };
}

/**
 * Consulta inversa por `artifactId` (HU-44). Estricta: lanza
 * `KB_MANIFIESTO_ARTEFACTO_NO_ENCONTRADO` si el artefacto no existe.
 * Para una consulta no-estricta usar `buscarPorArtefacto` directamente.
 */
export function consultarArtefacto(
  opciones: OpcionesConsultarArtefacto,
): RegistroArtefactoConChunks {
  const r = buscarPorArtefacto(opciones.deps.store, opciones.artifactId);
  if (r === null) {
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.KB_MANIFIESTO_ARTEFACTO_NO_ENCONTRADO,
      mensaje: `Artefacto no encontrado: ${opciones.artifactId}`,
      metadatos: { artifactId: opciones.artifactId },
    });
  }
  return r;
}

// =============================================================================
// HU-41 + HU-42 — Fachadas de calendario
// =============================================================================

export type FormatoCalendarioOpcion = 'yaml' | 'ical';

export interface OpcionesImportarCalendario {
  readonly rutaArchivo: string;
  readonly asignaturaId: string;
  /** Si se omite, se autodetecta por extensión (.yml/.yaml/.ics). */
  readonly formato?: FormatoCalendarioOpcion;
  /** Directorio base permitido para la validación de path traversal. */
  readonly basePermitida: string;
  readonly deps: {
    readonly store: Store;
  };
}

export interface ResultadoImportarCalendario {
  readonly sesiones: ReadonlyArray<SesionCalendario>;
  readonly total: number;
  readonly nuevas: number;
  readonly actualizadas: number;
}

function detectarFormatoPorExtension(ruta: string): FormatoCalendarioOpcion {
  const ext = extname(ruta).toLowerCase();
  if (ext === '.yml' || ext === '.yaml') return 'yaml';
  if (ext === '.ics') return 'ical';
  throw new ErrorTipado({
    codigo: CODIGOS_ERROR.KB_CALENDAR_FORMATO_INVALIDO,
    mensaje: `Extensión no reconocible para autodetectar formato: "${ext}".`,
    metadatos: { extension: ext },
  });
}

/**
 * Importa un calendario YAML o iCal desde fichero, valida el path
 * contra `basePermitida`, persiste las sesiones (upsert idempotente) y
 * devuelve el contador de altas vs actualizaciones.
 *
 * Política HTTP ADR-013: solo lectura local; ninguna URL.
 *
 * @throws KB_CALENDAR_RUTA_INVALIDA, KB_CALENDAR_FORMATO_INVALIDO,
 *   KB_CALENDAR_DEMASIADO_GRANDE, KB_CALENDAR_YAML_INVALIDO,
 *   KB_CALENDAR_ICAL_INVALIDO según el caso.
 */
export function importarCalendario(
  opciones: OpcionesImportarCalendario,
): ResultadoImportarCalendario {
  const rutaResuelta = validarRutaCalendario(opciones.rutaArchivo, opciones.basePermitida);
  const formato: FormatoCalendarioOpcion =
    opciones.formato ?? detectarFormatoPorExtension(rutaResuelta);
  if (formato !== 'yaml' && formato !== 'ical') {
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.KB_CALENDAR_FORMATO_INVALIDO,
      mensaje: `Formato no soportado: "${String(formato)}".`,
      metadatos: { formato },
    });
  }

  const buffer = readFileSync(rutaResuelta);
  const sesiones = formato === 'yaml' ? parsearCalendarioYaml(buffer) : importarIcal(buffer);

  // Persistir en transacción: contamos cuántas son altas nuevas.
  let nuevas = 0;
  let actualizadas = 0;
  const db = opciones.deps.store.conexion();
  const ejecutar = db.transaction(() => {
    for (const s of sesiones) {
      const r = upsertSesion(opciones.deps.store, {
        id: s.id,
        fecha: s.fecha,
        kind: s.kind,
        tema_ids: s.tema_ids,
        ...(s.summary !== undefined ? { summary: s.summary } : {}),
        ...(s.duracion_min !== undefined ? { duracion_min: s.duracion_min } : {}),
        metadata: s.metadata,
      });
      if (r.insertada) nuevas += 1;
      else actualizadas += 1;
    }
  });
  ejecutar();

  return { sesiones, total: sesiones.length, nuevas, actualizadas };
}

export interface OpcionesExportarCalendario {
  readonly asignaturaId: string;
  readonly formato: FormatoCalendarioOpcion;
  readonly deps: {
    readonly store: Store;
  };
}

/**
 * Exporta el calendario completo persistido como cadena `.yml` o `.ics`
 * lista para `fs.writeFile`. Lee de `calendar_sessions`.
 */
export function exportarCalendario(opciones: OpcionesExportarCalendario): string {
  const filas = listarSesiones(opciones.deps.store);
  const sesiones: ReadonlyArray<SesionCalendario> = filas.map((f) => {
    let metadata: SesionCalendario['metadata'] = { source_format: f.source_format };
    let duracion_min: number | undefined;
    try {
      const meta = JSON.parse(f.metadata_json) as Record<string, unknown>;
      const tzid = typeof meta['tzid'] === 'string' ? meta['tzid'] : undefined;
      const source_uid = typeof meta['source_uid'] === 'string' ? meta['source_uid'] : undefined;
      const dur = meta['duracion_min'];
      if (typeof dur === 'number' && Number.isFinite(dur) && dur > 0) duracion_min = dur;
      metadata = {
        source_format: f.source_format,
        ...(tzid !== undefined ? { tzid } : {}),
        ...(source_uid !== undefined ? { source_uid } : {}),
      };
    } catch {
      // metadata_json corrupto: degradación silenciosa al mínimo.
    }
    return {
      id: f.id,
      fecha: f.fecha,
      kind: f.kind,
      tema_ids: [],
      ...(f.summary !== undefined ? { summary: f.summary } : {}),
      ...(duracion_min !== undefined ? { duracion_min } : {}),
      metadata,
    };
  });

  if (opciones.formato === 'yaml') return emitirCalendarioYaml(sesiones);
  if (opciones.formato === 'ical') return exportarIcal(sesiones);
  throw new ErrorTipado({
    codigo: CODIGOS_ERROR.KB_CALENDAR_FORMATO_INVALIDO,
    mensaje: `Formato no soportado: "${String(opciones.formato)}".`,
    metadatos: { formato: opciones.formato },
  });
}

export interface OpcionesAplicarBindingCalendario {
  readonly sesiones: ReadonlyArray<SesionCalendario>;
  /** Identifica la taxonomía. Reservado para uso futuro multi-curso. */
  readonly taxonomiaId?: string;
  readonly deps: {
    readonly store: Store;
  };
}

/**
 * Fachada de `aplicarBinding` (HU-41.c). Idempotente.
 */
export function aplicarBindingCalendario(opciones: OpcionesAplicarBindingCalendario): {
  readonly bindingsInsertados: number;
  readonly sesionesAfectadas: number;
} {
  return aplicarBindingInterno(opciones.sesiones, opciones.deps.store);
}

export interface OpcionesDetectarHuecosCurso {
  readonly asignaturaId: string;
  readonly cursoId?: string;
  readonly umbrales?: Partial<UmbralesHuecos>;
  readonly deps: {
    readonly store: Store;
  };
}

/**
 * Fachada de `detectarHuecos` (HU-42). Devuelve siempre un objeto
 * `ResultadoHuecos`, nunca `null`.
 */
export function detectarHuecosCurso(opciones: OpcionesDetectarHuecosCurso): ResultadoHuecos {
  return detectarHuecosInterno(opciones.deps.store, opciones.umbrales);
}

// =============================================================================
// HU-43 — Skin-in-the-game: verificarArtefacto
// =============================================================================

/** Tipos de artefactos verificables (subset relevante de KindArtefacto). */
export type KindArtefactoVerificable = 'test' | 'exercise' | 'rubric' | 'explanation';

export interface OpcionesVerificarArtefacto {
  /** Texto completo del artefacto en Markdown. */
  readonly artefactoMd: string;
  /** Tipo del artefacto; determina los verificadores a invocar. */
  readonly kind: KindArtefactoVerificable;
  /** Id del artefacto (UUID v4). Se usa como target_id de las verificaciones. */
  readonly artifactId: string;
  /** Opciones de los verificadores. */
  readonly opciones?: {
    readonly timeoutCodigoMs?: number;
    readonly permitirBash?: boolean;
    /** Contexto numerico opcional para verificar formulas con variables. */
    readonly contextoMath?: Readonly<Record<string, number>>;
  };
  readonly deps: {
    readonly store: Store;
  };
}

export interface ResultadoVerificarArtefacto {
  readonly totalVerificaciones: number;
  readonly fallos: number;
  readonly needsReview: number;
  /** Ids de los `RegistroVerificacion` persistidos en `verifications`. */
  readonly registroIds: ReadonlyArray<string>;
}

interface BloqueExtraido {
  readonly tipo: 'math' | 'code' | 'tabla';
  readonly contenido: string;
  readonly lenguaje?: string;
}

/**
 * Extrae bloques markdown que son verificables.
 *   - Formulas: $$ ... $$ inline o multilinea simple.
 *   - Codigo: triple backtick con lenguaje TS/JS/Python.
 *   - Tablas: bloques contiguos de `| ... |` con separador.
 */
function extraerBloques(md: string): ReadonlyArray<BloqueExtraido> {
  const bloques: BloqueExtraido[] = [];
  const lineas = md.split('\n');

  // Codigo: fences ```lang ... ```
  let dentroFence = false;
  let lenguajeFence: string | undefined;
  let bufferFence: string[] = [];
  for (let i = 0; i < lineas.length; i++) {
    const linea = lineas[i] ?? '';
    const fence = linea.match(/^```\s*([a-zA-Z0-9_-]*)\s*$/);
    if (fence !== null) {
      if (!dentroFence) {
        dentroFence = true;
        lenguajeFence = (fence[1] ?? '').toLowerCase();
        bufferFence = [];
      } else {
        const lang = lenguajeFence ?? '';
        if (['ts', 'typescript', 'js', 'javascript', 'python', 'py'].includes(lang)) {
          bloques.push({ tipo: 'code', contenido: bufferFence.join('\n'), lenguaje: lang });
        }
        dentroFence = false;
        lenguajeFence = undefined;
        bufferFence = [];
      }
      continue;
    }
    if (dentroFence) bufferFence.push(linea);
  }

  // Formulas $$...$$ inline o multilinea sencillo.
  const formulaRegex = /\$\$([^$]+?)\$\$/g;
  let m: RegExpExecArray | null = formulaRegex.exec(md);
  while (m !== null) {
    const expr = (m[1] ?? '').trim();
    if (expr.length > 0) bloques.push({ tipo: 'math', contenido: expr });
    m = formulaRegex.exec(md);
  }

  // Tablas: subgrupos contiguos.
  let dentroTabla = false;
  let bufferTabla: string[] = [];
  for (let i = 0; i < lineas.length; i++) {
    const linea = (lineas[i] ?? '').trim();
    const esFila = linea.startsWith('|') && linea.endsWith('|');
    if (esFila) {
      bufferTabla.push(linea);
      dentroTabla = true;
    } else if (dentroTabla) {
      if (bufferTabla.length >= 2) {
        bloques.push({ tipo: 'tabla', contenido: bufferTabla.join('\n') });
      }
      bufferTabla = [];
      dentroTabla = false;
    }
  }
  if (dentroTabla && bufferTabla.length >= 2) {
    bloques.push({ tipo: 'tabla', contenido: bufferTabla.join('\n') });
  }

  return bloques;
}

function adaptarStoreCitas(store: Store): StoreCitas {
  return {
    topics: {
      existe(id: string): boolean {
        const fila = store.conexion().prepare('SELECT 1 AS x FROM topics WHERE id = ?').get(id) as
          | { x: number }
          | undefined;
        return fila !== undefined;
      },
    },
    chunks: {
      buscarPorSeccion(path: string): ReadonlyArray<{ readonly id: string }> {
        return store
          .conexion()
          .prepare('SELECT id FROM chunks WHERE section_path = ?')
          .all(path) as ReadonlyArray<{ readonly id: string }>;
      },
    },
  };
}

/**
 * Verifica un artefacto Markdown invocando los verificadores que
 * correspondan a su `kind`:
 *
 *   - test/exercise: math + code + citation.
 *   - rubric: citation.
 *   - explanation: math + table + citation.
 *
 * Persiste un `RegistroVerificacion` por cada bloque verificado y
 * devuelve un agregado con contadores y los ids registrados.
 */
export async function verificarArtefacto(
  opciones: OpcionesVerificarArtefacto,
): Promise<ResultadoVerificarArtefacto> {
  if (typeof opciones.artefactoMd !== 'string') {
    throw new TypeError(
      `verificarArtefacto: artefactoMd debe ser string, recibido ${typeof opciones.artefactoMd}`,
    );
  }
  const bloques = extraerBloques(opciones.artefactoMd);
  const registroIds: string[] = [];
  let fallos = 0;
  let needsReview = 0;
  const ahora = new Date().toISOString();
  const incluirMath =
    opciones.kind === 'test' || opciones.kind === 'exercise' || opciones.kind === 'explanation';
  const incluirCode = opciones.kind === 'test' || opciones.kind === 'exercise';
  const incluirTabla = opciones.kind === 'explanation';

  const persistir = (
    kind: VerifKind,
    status: VerifStatus,
    evidence: Record<string, unknown>,
  ): void => {
    const id = randomUUID();
    const reg: RegistroVerificacion = {
      id,
      targetKind: 'artifact',
      targetId: opciones.artifactId,
      kind,
      status,
      evidence,
      createdAt: ahora,
    };
    insertarVerificacion(opciones.deps.store, reg);
    registroIds.push(id);
    if (status === 'fallo') fallos += 1;
    if (status === 'needs_review') needsReview += 1;
  };

  for (const b of bloques) {
    if (b.tipo === 'math' && incluirMath) {
      const r = verificarFormula(b.contenido, opciones.opciones?.contextoMath);
      // Las fórmulas en LaTeX (\text, \approx, subíndices con llaves...)
      // no son parseables por MathJS: eso no las hace incorrectas, solo
      // no verificables automáticamente. Se marcan needs_review en vez
      // de fallo (backlog auditoría de proveedores 2026-06: los modelos
      // tipo Claude producen LaTeX rico y generaban falsos KO).
      const status: VerifStatus = r.valido
        ? 'ok'
        : esFormulaLatex(b.contenido)
          ? 'needs_review'
          : 'fallo';
      persistir('math', status, {
        expresion: b.contenido,
        valor: r.valor === undefined ? null : (r.valor as unknown),
        error: r.error ?? null,
        codigo: r.codigo ?? null,
        ...(status === 'needs_review' ? { motivo: 'formula_latex_no_verificable' } : {}),
      });
    } else if (b.tipo === 'code' && incluirCode) {
      const lenguaje = (b.lenguaje ?? 'ts') as 'ts' | 'js' | 'python';
      const rc = await verificarCodigo({
        lenguaje,
        codigo: b.contenido,
        ...(opciones.opciones?.timeoutCodigoMs !== undefined
          ? { timeoutMs: opciones.opciones.timeoutCodigoMs }
          : {}),
        ...(opciones.opciones?.permitirBash === true ? { permitirBash: true } : {}),
      });
      const status: VerifStatus = rc.ok ? 'ok' : 'fallo';
      persistir('code', status, {
        lenguaje,
        stdout: rc.stdout,
        stderr: rc.stderr,
        exitCode: rc.exitCode,
        codigo: rc.codigo ?? null,
      });
    } else if (b.tipo === 'tabla' && incluirTabla) {
      const rt = verificarTabla(b.contenido);
      let status: VerifStatus = 'ok';
      if (!rt.ok && rt.codigo !== undefined) status = 'fallo';
      else if (rt.needsReview === true) status = 'needs_review';
      else if (!rt.ok) status = 'fallo';
      persistir('tabla', status, {
        errores: rt.errores,
        codigo: rt.codigo ?? null,
        needsReview: rt.needsReview ?? false,
      });
    }
  }

  // Citas se evaluan siempre (toda clase de artefacto puede contener referencias).
  const adaptado = adaptarStoreCitas(opciones.deps.store);
  const r = verificarCitas(opciones.artefactoMd, adaptado);
  const statusCitas: VerifStatus = r.ok ? 'ok' : 'fallo';
  persistir('cita_interna', statusCitas, {
    citasNoResueltas: r.citasNoResueltas,
    citasAmbiguas: r.citasAmbiguas,
  });

  return {
    totalVerificaciones: registroIds.length,
    fallos,
    needsReview,
    registroIds,
  };
}

/**
 * Heurística de detección de LaTeX: comandos con barra invertida o
 * agrupaciones de subíndice/superíndice con llaves. MathJS no los
 * entiende, así que la fórmula se considera no verificable (en vez de
 * incorrecta).
 */
function esFormulaLatex(expresion: string): boolean {
  return /\\[a-zA-Z]+|[_^]\{/.test(expresion);
}
