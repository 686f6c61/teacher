/**
 * Dependencias reales para el adaptador Pi.
 *
 * El paquete @uni-686f6c61/teacher define la interfaz `Dependencias` con
 * 23 API hijas (`kbIngerir`, `bibliografia`, `graphConceptual`, etc.) que
 * el dispatcher llama desde cada handler.
 *
 * En esta versión del adaptador:
 *  - `kbIngerir` es un pipeline end-to-end: dispatchIngesta → chunkearTexto
 *    → insertarSource → insertarChunk con `asignaturaId`. NO genera
 *    embeddings; eso es responsabilidad explícita de `/teacher:reindex`.
 *    Resuelve la asignatura desde args (`--asignatura-id`) o de la
 *    variable de entorno `TEACHER_ASIGNATURA_ID`. Persiste en
 *    `<cwd>/data/asignaturas/<asignaturaId>/store.db` con dim 384.
 *  - El resto devuelve un `ResumenEjecucion` con `ok: false` y un
 *    `detalle` accionable que indica exactamente qué API del paquete
 *    correspondiente requiere ser expuesta para activar ese flujo.
 *
 * No hay "operaciones simuladas" silenciosas: cada respuesta es
 * trazable y dice al usuario qué falta.
 */

import { spawnSync } from 'node:child_process';
import {
  appendFileSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { dirname, extname, join } from 'node:path';

interface ResumenEjecucion {
  readonly ok: boolean;
  readonly detalle: string;
}

type ApiHija = (args: Readonly<Record<string, unknown>>) => Promise<ResumenEjecucion>;

interface DependenciasReales {
  readonly kbIngerir: ApiHija;
  readonly kbReindexar: ApiHija;
  readonly kbProponerTopics: ApiHija;
  readonly kbRevisarTopics: ApiHija;
  readonly kbDetectarHuecos: ApiHija;
  readonly kbVerificarFuentes: ApiHija;
  readonly calendarVincular: ApiHija;
  readonly calendarExportar: ApiHija;
  readonly generationPrepararTema: ApiHija;
  readonly generationGenerarVocab: ApiHija;
  readonly generationGenerarPractica: ApiHija;
  readonly labGenerarLab: ApiHija;
  readonly bibliografia: ApiHija;
  readonly verificarRefs: ApiHija;
  readonly graphConceptual: ApiHija;
  readonly graphCurso: ApiHija;
  readonly exportMd: ApiHija;
  readonly exportLatex: ApiHija;
  readonly exportPdf: ApiHija;
  readonly exportDocx: ApiHija;
  readonly exportMoodle: ApiHija;
  readonly exportIcs: ApiHija;
  readonly reporteCoste: ApiHija;
}

const DIM_EMBEDDINGS = 384;
const TAM_OBJETIVO_CHUNK = 1200;
const OVERLAP_CHUNK = 120;

const MIME_POR_EXTENSION: Readonly<Record<string, string>> = {
  '.pdf': 'application/pdf',
  '.md': 'text/markdown',
  '.txt': 'text/plain',
  '.html': 'text/html',
  '.htm': 'text/html',
  '.ipynb': 'application/x-ipynb+json',
  '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  '.py': 'text/x-python',
  '.ts': 'application/typescript',
  '.js': 'application/javascript',
  '.java': 'text/x-java',
  '.cpp': 'text/x-c++',
  '.rs': 'text/x-rust',
  '.go': 'text/x-go',
};

const ASIGNATURA_ID_REGEX = /^[a-z0-9][a-z0-9-]{0,63}$/;

function detectarMime(ruta: string): string | undefined {
  const ext = extname(ruta).toLowerCase();
  return MIME_POR_EXTENSION[ext];
}

function tieneEsquemaUrl(s: string): boolean {
  return /^[a-z][a-z0-9+.-]*:\/\//i.test(s);
}

function listarFicheros(ruta: string): readonly string[] {
  if (tieneEsquemaUrl(ruta)) return [ruta];
  try {
    const stat = statSync(ruta);
    if (stat.isFile()) return [ruta];
    if (stat.isDirectory()) {
      return readdirSync(ruta)
        .map((f) => join(ruta, f))
        .filter((f) => {
          try {
            return statSync(f).isFile();
          } catch {
            return false;
          }
        });
    }
    return [];
  } catch {
    return [];
  }
}

function resolverAsignaturaId(args: Readonly<Record<string, unknown>>): string | undefined {
  const candidato =
    typeof args['asignaturaId'] === 'string'
      ? args['asignaturaId']
      : typeof process.env['TEACHER_ASIGNATURA_ID'] === 'string'
        ? process.env['TEACHER_ASIGNATURA_ID']
        : undefined;
  if (candidato === undefined || candidato.length === 0) return undefined;
  if (!ASIGNATURA_ID_REGEX.test(candidato)) return undefined;
  return candidato;
}

function idChunk(sourceId: string, idx: number): string {
  return `${sourceId}:c${String(idx).padStart(5, '0')}`;
}

function idSource(fingerprint: string): string {
  return `src_${fingerprint.slice(0, 16)}`;
}

/**
 * `kbIngerir` real: parsea (PDF, Office, código, URL...) → chunkea →
 * persiste source + chunks etiquetados con `asignatura_id`. Los
 * embeddings se generan después con `/teacher:reindex`.
 *
 * Resolución de asignatura:
 *   1. args['asignaturaId']
 *   2. process.env['TEACHER_ASIGNATURA_ID']
 *   Si ninguno → error accionable.
 *
 * Ruta del store: `<cwd>/data/asignaturas/<asignaturaId>/store.db`.
 */
const kbIngerir: ApiHija = async (args) => {
  const ruta = typeof args['ruta'] === 'string' ? args['ruta'] : undefined;
  if (ruta === undefined || ruta.length === 0) {
    return { ok: false, detalle: 'falta el parámetro `ruta`' };
  }
  const asignaturaId = resolverAsignaturaId(args);
  if (asignaturaId === undefined) {
    return {
      ok: false,
      detalle:
        'falta `asignaturaId`. Pasa `--asignatura-id <id>` o exporta `TEACHER_ASIGNATURA_ID=<id>`. El identificador debe coincidir con `^[a-z0-9][a-z0-9-]{0,63}$`.',
    };
  }

  try {
    const orchestrator = await import(
      '__PROJECT_ROOT__/packages/teacher-kb/dist/ingest/orchestrator.js'
    );
    const fingerprintMod = await import(
      '__PROJECT_ROOT__/packages/teacher-kb/dist/ingest/fingerprint.js'
    );
    const idempotencia = await import(
      '__PROJECT_ROOT__/packages/teacher-kb/dist/ingest/idempotencia.js'
    );
    const chunkMod = await import('__PROJECT_ROOT__/packages/teacher-kb/dist/chunk/semantic.js');
    const dbMod = await import('__PROJECT_ROOT__/packages/teacher-kb/dist/store/db.js');
    const sourcesMod = await import('__PROJECT_ROOT__/packages/teacher-kb/dist/store/sources.js');
    const chunksMod = await import('__PROJECT_ROOT__/packages/teacher-kb/dist/store/chunks.js');

    const ficheros = listarFicheros(ruta);
    if (ficheros.length === 0) {
      return { ok: false, detalle: `no se encontró ningún fichero soportado en \`${ruta}\`` };
    }

    const rutaStore = join(process.cwd(), 'data', 'asignaturas', asignaturaId, 'store.db');
    mkdirSync(dirname(rutaStore), { recursive: true });
    const store = dbMod.abrirStore({ ruta: rutaStore, dimEmbeddings: DIM_EMBEDDINGS });

    let sourcesNuevos = 0;
    let sourcesDuplicados = 0;
    let chunksInsertados = 0;
    let falloCount = 0;
    const errores: string[] = [];

    try {
      for (const fichero of ficheros) {
        try {
          let resultado: { readonly tipo: string; readonly texto: string };
          let fingerprintSource: string;

          if (tieneEsquemaUrl(fichero)) {
            const r = await orchestrator.dispatchIngesta({ url: fichero });
            resultado = r;
            fingerprintSource = fingerprintMod.fingerprintTextoNormalizado(r.texto);
          } else {
            const mime = detectarMime(fichero);
            if (mime === undefined) {
              continue;
            }
            const datos = readFileSync(fichero);
            const bytes = new Uint8Array(datos);
            fingerprintSource = fingerprintMod.fingerprintBinario(bytes);
            const r = await orchestrator.dispatchIngesta({ mime, ruta: fichero, datos: bytes });
            resultado = r;
          }

          if (idempotencia.yaIngerida(store, fingerprintSource)) {
            sourcesDuplicados += 1;
            continue;
          }

          const sourceId = idSource(fingerprintSource);
          sourcesMod.insertarSource(store, {
            id: sourceId,
            ruta: fichero,
            tipo: resultado.tipo,
            fingerprint: fingerprintSource,
            fechaIngesta: new Date().toISOString(),
            status: 'ready',
            metadata: {},
          });
          sourcesNuevos += 1;

          const chunks = chunkMod.chunkearTexto(resultado.texto, {
            tamanoObjetivo: TAM_OBJETIVO_CHUNK,
            overlap: OVERLAP_CHUNK,
          });
          for (const c of chunks) {
            chunksMod.insertarChunk(store, {
              id: idChunk(sourceId, c.chunkIdx),
              sourceId,
              chunkIdx: c.chunkIdx,
              fingerprint: c.fingerprint,
              content: c.content,
              contentType: c.contentType,
              lang: 'es',
              sectionPath: c.sectionPath,
              needsReview: false,
              metadata: {},
              asignaturaId,
            });
            chunksInsertados += 1;
          }
        } catch (err) {
          falloCount += 1;
          const detalle = err instanceof Error ? err.message : String(err);
          errores.push(`${fichero}: ${detalle}`);
        }
      }
    } finally {
      store.cerrar();
    }

    const partes: string[] = [];
    partes.push(`asignatura \`${asignaturaId}\``);
    partes.push(`${String(sourcesNuevos)} fuente(s) nueva(s)`);
    if (sourcesDuplicados > 0) partes.push(`${String(sourcesDuplicados)} duplicada(s)`);
    partes.push(`${String(chunksInsertados)} chunk(s) persistido(s)`);
    if (falloCount > 0) partes.push(`${String(falloCount)} fallido(s)`);
    const sumario = partes.join(', ');
    const detalle =
      sourcesNuevos === 0 && sourcesDuplicados === 0
        ? `no se ingirió nada: ${errores.slice(0, 3).join('; ')}`
        : `${sumario}. Lanza \`/teacher:reindex --asignatura-id ${asignaturaId}\` para generar embeddings.`;
    return {
      ok: sourcesNuevos > 0 || sourcesDuplicados > 0,
      detalle,
    };
  } catch (err) {
    const detalle = err instanceof Error ? err.message : String(err);
    return { ok: false, detalle: `kbIngerir falló: ${detalle}` };
  }
};

/**
 * `kbReindexar({})`: lee `asignaturaId` de entorno, abre store, lista
 * chunks SIN embedding, instancia `EmbeddingsRouter` y reindexa con
 * `indexarLote`. Backend por defecto `transformers-local`
 * (`paraphrase-multilingual-MiniLM-L12-v2`, dim 384, ~118 MB locales).
 * Vía `TEACHER_EMBEDDINGS_MOCK=1` se usa mock determinista para pruebas.
 */
const kbReindexar: ApiHija = async (args) => {
  const asignaturaId = resolverAsignaturaId(args);
  if (asignaturaId === undefined) {
    return {
      ok: false,
      detalle: 'falta `asignaturaId`. Exporta `TEACHER_ASIGNATURA_ID=<id>` antes de invocar.',
    };
  }
  const rutaStore = join(process.cwd(), 'data', 'asignaturas', asignaturaId, 'store.db');
  if (!statSyncSafe(rutaStore)?.isFile()) {
    return {
      ok: false,
      detalle: `no existe store para asignatura \`${asignaturaId}\` (\`${rutaStore}\`). Ingiere primero con \`/teacher:ingest\`.`,
    };
  }
  try {
    const dbMod = await import('__PROJECT_ROOT__/packages/teacher-kb/dist/store/db.js');
    const batchMod = await import('__PROJECT_ROOT__/packages/teacher-kb/dist/embed/batch.js');
    const routerMod = await import(
      '__PROJECT_ROOT__/packages/teacher-embeddings-router/dist/index.js'
    );

    const store = dbMod.abrirStore({ ruta: rutaStore, dimEmbeddings: DIM_EMBEDDINGS });
    try {
      const conexion = store.conexion();
      const pendientes = conexion
        .prepare(
          `SELECT id, source_id AS sourceId, chunk_idx AS chunkIdx, fingerprint,
                  content, content_type AS contentType, lang,
                  page, section_path AS sectionPath, needs_review AS needsReview
           FROM chunks
           WHERE asignatura_id = ? AND embedded_at IS NULL
           ORDER BY rowid ASC
           LIMIT 5000`,
        )
        .all(asignaturaId) as ReadonlyArray<{
        id: string;
        sourceId: string;
        chunkIdx: number;
        fingerprint: string;
        content: string;
        contentType: string;
        lang: string;
        page: number | null;
        sectionPath: string | null;
        needsReview: number;
      }>;
      if (pendientes.length === 0) {
        return {
          ok: true,
          detalle: `no hay chunks pendientes para asignatura \`${asignaturaId}\`.`,
        };
      }
      const usaMock = process.env['TEACHER_EMBEDDINGS_MOCK'] === '1';
      const router = routerMod.crearEmbeddingsRouter({
        asignaturaId,
        backendTexto: 'paraphrase-multilingual-MiniLM-L12-v2',
        mock: usaMock,
      });
      const chunksReg = pendientes.map((p) => ({
        id: p.id,
        sourceId: p.sourceId,
        chunkIdx: p.chunkIdx,
        fingerprint: p.fingerprint,
        content: p.content,
        contentType: p.contentType,
        lang: p.lang,
        ...(p.page !== null && { page: p.page }),
        ...(p.sectionPath !== null && { sectionPath: p.sectionPath }),
        needsReview: p.needsReview === 1,
        metadata: {},
      }));
      const resultado = await batchMod.indexarLote(store, router, chunksReg);
      const modelo = resultado.modelo ?? 'mock';
      return {
        ok: true,
        detalle: `reindexados ${String(resultado.indexados)} chunk(s) con \`${modelo}\` (dim ${String(resultado.dim ?? DIM_EMBEDDINGS)}, familia ${resultado.familia}).`,
      };
    } finally {
      store.cerrar();
    }
  } catch (err) {
    const detalle = err instanceof Error ? err.message : String(err);
    return { ok: false, detalle: `kbReindexar falló: ${detalle}` };
  }
};

function statSyncSafe(ruta: string): ReturnType<typeof statSync> | undefined {
  try {
    return statSync(ruta);
  } catch {
    return undefined;
  }
}

/**
 * `calendarVincular({ ruta })`: lee fichero YAML (sesiones canónicas),
 * persiste cada sesión vía `upsertSesion` y aplica el binding
 * sesión↔temas. Devuelve totales (sesiones, bindings).
 */
const calendarVincular: ApiHija = async (args) => {
  const ruta = typeof args['ruta'] === 'string' ? args['ruta'] : undefined;
  if (ruta === undefined || ruta.length === 0) {
    return { ok: false, detalle: 'falta el parámetro `ruta` al fichero calendar.yml' };
  }
  const asignaturaId = resolverAsignaturaId(args);
  if (asignaturaId === undefined) {
    return {
      ok: false,
      detalle: 'falta `asignaturaId`. Exporta `TEACHER_ASIGNATURA_ID=<id>`.',
    };
  }
  const rutaStore = join(process.cwd(), 'data', 'asignaturas', asignaturaId, 'store.db');
  if (!statSyncSafe(rutaStore)?.isFile()) {
    return {
      ok: false,
      detalle: `no existe store para \`${asignaturaId}\`. Ejecuta \`/teacher:onboard\` y \`/teacher:ingest\` primero.`,
    };
  }
  try {
    const yamlMod = await import('__PROJECT_ROOT__/packages/teacher-kb/dist/calendar/yaml.js');
    const bindingMod = await import(
      '__PROJECT_ROOT__/packages/teacher-kb/dist/calendar/binding.js'
    );
    const calStoreMod = await import('__PROJECT_ROOT__/packages/teacher-kb/dist/store/calendar.js');
    const dbMod = await import('__PROJECT_ROOT__/packages/teacher-kb/dist/store/db.js');

    const buffer = readFileSync(ruta);
    const sesiones = yamlMod.parsearCalendarioYaml(buffer);
    const store = dbMod.abrirStore({ ruta: rutaStore, dimEmbeddings: DIM_EMBEDDINGS });
    try {
      for (const s of sesiones) {
        calStoreMod.upsertSesion(store, s);
      }
      const r = bindingMod.aplicarBinding(sesiones, store);
      return {
        ok: true,
        detalle: `vinculadas ${String(r.sesionesAfectadas)} sesion(es), ${String(r.bindingsInsertados)} binding(s) sesión↔tema.`,
      };
    } finally {
      store.cerrar();
    }
  } catch (err) {
    const detalle = err instanceof Error ? err.message : String(err);
    return { ok: false, detalle: `calendarVincular falló: ${detalle}` };
  }
};

/**
 * `calendarExportar({})`: lista sesiones del store y serializa a YAML
 * en `<cwd>/data/asignaturas/<asignaturaId>/calendar.yml`.
 */
const calendarExportar: ApiHija = async (args) => {
  const asignaturaId = resolverAsignaturaId(args);
  if (asignaturaId === undefined) {
    return {
      ok: false,
      detalle: 'falta `asignaturaId`. Exporta `TEACHER_ASIGNATURA_ID=<id>`.',
    };
  }
  const rutaStore = join(process.cwd(), 'data', 'asignaturas', asignaturaId, 'store.db');
  if (!statSyncSafe(rutaStore)?.isFile()) {
    return { ok: false, detalle: `no existe store para \`${asignaturaId}\`.` };
  }
  try {
    const yamlMod = await import('__PROJECT_ROOT__/packages/teacher-kb/dist/calendar/yaml.js');
    const calStoreMod = await import('__PROJECT_ROOT__/packages/teacher-kb/dist/store/calendar.js');
    const dbMod = await import('__PROJECT_ROOT__/packages/teacher-kb/dist/store/db.js');

    const store = dbMod.abrirStore({ ruta: rutaStore, dimEmbeddings: DIM_EMBEDDINGS });
    try {
      const sesiones = calStoreMod.listarSesiones(store);
      const yaml = yamlMod.emitirCalendarioYaml(sesiones);
      const rutaSalida = join(process.cwd(), 'data', 'asignaturas', asignaturaId, 'calendar.yml');
      writeFileSync(rutaSalida, yaml, { encoding: 'utf8', mode: 0o644 });
      return {
        ok: true,
        detalle: `exportadas ${String(sesiones.length)} sesion(es) a \`${rutaSalida}\`.`,
      };
    } finally {
      store.cerrar();
    }
  } catch (err) {
    const detalle = err instanceof Error ? err.message : String(err);
    return { ok: false, detalle: `calendarExportar falló: ${detalle}` };
  }
};

/**
 * `exportIcs({ id })`: lista sesiones del store y exporta a formato
 * iCal en `<cwd>/data/asignaturas/<asignaturaId>/<id>.ics`. El `id`
 * actúa como nombre del fichero de salida.
 */
const exportIcs: ApiHija = async (args) => {
  const id = typeof args['id'] === 'string' ? args['id'] : 'calendar';
  const asignaturaId = resolverAsignaturaId(args);
  if (asignaturaId === undefined) {
    return {
      ok: false,
      detalle: 'falta `asignaturaId`. Exporta `TEACHER_ASIGNATURA_ID=<id>`.',
    };
  }
  const rutaStore = join(process.cwd(), 'data', 'asignaturas', asignaturaId, 'store.db');
  if (!statSyncSafe(rutaStore)?.isFile()) {
    return { ok: false, detalle: `no existe store para \`${asignaturaId}\`.` };
  }
  try {
    const icalMod = await import('__PROJECT_ROOT__/packages/teacher-kb/dist/calendar/ical.js');
    const calStoreMod = await import('__PROJECT_ROOT__/packages/teacher-kb/dist/store/calendar.js');
    const dbMod = await import('__PROJECT_ROOT__/packages/teacher-kb/dist/store/db.js');

    const store = dbMod.abrirStore({ ruta: rutaStore, dimEmbeddings: DIM_EMBEDDINGS });
    try {
      const sesiones = calStoreMod.listarSesiones(store);
      const ics = icalMod.exportarIcal(sesiones);
      const rutaSalida = join(process.cwd(), 'data', 'asignaturas', asignaturaId, `${id}.ics`);
      writeFileSync(rutaSalida, ics, { encoding: 'utf8', mode: 0o644 });
      return {
        ok: true,
        detalle: `exportadas ${String(sesiones.length)} sesion(es) a iCal en \`${rutaSalida}\`.`,
      };
    } finally {
      store.cerrar();
    }
  } catch (err) {
    const detalle = err instanceof Error ? err.message : String(err);
    return { ok: false, detalle: `exportIcs falló: ${detalle}` };
  }
};

// ---------------------------------------------------------------------------
// Helpers LLM compartidos por los handlers que necesitan driver real
// ---------------------------------------------------------------------------

interface DriverChat {
  chat(args: {
    mensajes: ReadonlyArray<{ rol: 'system' | 'user' | 'assistant'; contenido: string }>;
    modelo: string;
    temperatura?: number;
    maxTokens?: number;
  }): Promise<{
    texto: string;
    tokensEntrada?: number;
    tokensSalida?: number;
    modeloUsado?: string;
    proveedor?: string;
  }>;
}

const RUTA_COSTLOG = join(homedir(), '.config', 'uni-686f6c61', 'cost-log.jsonl');

function registrarCoste(entrada: Readonly<Record<string, unknown>>): void {
  try {
    mkdirSync(dirname(RUTA_COSTLOG), { recursive: true });
    appendFileSync(RUTA_COSTLOG, `${JSON.stringify(entrada)}\n`, {
      encoding: 'utf8',
      mode: 0o600,
    });
  } catch {
    /* el log es best-effort; no rompe la operación principal. */
  }
}

interface ContextoLlm {
  readonly driver: DriverChat;
  readonly modelo: string;
  readonly chunks: ReadonlyArray<{ readonly id: string; readonly texto: string }>;
  readonly rutaArtefactos: string;
}

const MAX_CHUNKS_CONTEXTO = 60;
const MAX_CHARS_CONTEXTO = 28000;

async function cargarContextoLlm(
  asignaturaId: string,
): Promise<ContextoLlm | { readonly error: string }> {
  const rutaStore = join(process.cwd(), 'data', 'asignaturas', asignaturaId, 'store.db');
  if (!statSyncSafe(rutaStore)?.isFile()) {
    return {
      error: `no existe store para \`${asignaturaId}\`. Ingiere primero con \`/teacher:ingest\`.`,
    };
  }
  try {
    const runtimeMod = await import('__PROJECT_ROOT__/packages/teacher/dist/lib/llm-runtime.js');
    const profileMod = await import('__PROJECT_ROOT__/packages/teacher/dist/lib/profile.js');
    const dbMod = await import('__PROJECT_ROOT__/packages/teacher-kb/dist/store/db.js');
    const listarMod = await import(
      '__PROJECT_ROOT__/packages/teacher-kb/dist/store/listar-chunks-asignatura.js'
    );

    const rutaPerfil = profileMod.obtenerRutaPerfil();
    const r = runtimeMod.crearDriverLlmDesdePerfil({ rutaPerfil });

    const store = dbMod.abrirStore({ ruta: rutaStore, dimEmbeddings: DIM_EMBEDDINGS });
    let chunks: ReadonlyArray<{ id: string; texto: string }> = [];
    try {
      const filas = listarMod.listarChunksAsignatura(store.conexion(), asignaturaId, {
        maxChunks: MAX_CHUNKS_CONTEXTO,
      });
      chunks = filas.map((c) => ({ id: c.id, texto: c.texto }));
    } finally {
      store.cerrar();
    }
    const rutaArtefactos = join(process.cwd(), 'data', 'asignaturas', asignaturaId);
    return {
      driver: r.driver as unknown as DriverChat,
      modelo: r.modelo,
      chunks,
      rutaArtefactos,
    };
  } catch (err) {
    const detalle = err instanceof Error ? err.message : String(err);
    return { error: detalle };
  }
}

function recortarContexto(
  chunks: ReadonlyArray<{ readonly id: string; readonly texto: string }>,
): string {
  const partes: string[] = [];
  let total = 0;
  for (const c of chunks) {
    const linea = `[${c.id}] ${c.texto.slice(0, 1200)}`;
    if (total + linea.length > MAX_CHARS_CONTEXTO) break;
    partes.push(linea);
    total += linea.length;
  }
  return partes.join('\n\n');
}

async function ejecutarPromptYGuardar(
  ctx: ContextoLlm,
  promptSistema: string,
  promptUsuario: string,
  nombreFichero: string,
  operacion: string,
): Promise<ResumenEjecucion> {
  try {
    const respuesta = await ctx.driver.chat({
      mensajes: [
        { rol: 'system', contenido: promptSistema },
        { rol: 'user', contenido: promptUsuario },
      ],
      modelo: ctx.modelo,
      temperatura: 0.3,
      maxTokens: 4096,
    });
    registrarCoste({
      timestamp: new Date().toISOString(),
      operacion,
      modelo: respuesta.modeloUsado ?? ctx.modelo,
      proveedor: respuesta.proveedor ?? 'desconocido',
      tokensEntrada: respuesta.tokensEntrada ?? 0,
      tokensSalida: respuesta.tokensSalida ?? 0,
      asignaturaId: basename(ctx.rutaArtefactos),
      artefacto: nombreFichero,
    });
    mkdirSync(ctx.rutaArtefactos, { recursive: true });
    const rutaSalida = join(ctx.rutaArtefactos, nombreFichero);
    writeFileSync(rutaSalida, respuesta.texto, { encoding: 'utf8', mode: 0o644 });
    return {
      ok: true,
      detalle: `artefacto generado en \`${rutaSalida}\` (${String(respuesta.texto.length)} caracteres).`,
    };
  } catch (err) {
    const detalle = err instanceof Error ? err.message : String(err);
    return { ok: false, detalle: `llamada al LLM falló: ${detalle}` };
  }
}

function basename(ruta: string): string {
  const partes = ruta.split('/');
  return partes[partes.length - 1] ?? ruta;
}

function validarTema(args: Readonly<Record<string, unknown>>): string | undefined {
  const tema = typeof args['tema'] === 'string' ? args['tema'].trim() : '';
  if (tema.length === 0 || tema.length > 120) return undefined;
  if (!/^[\w\s\-áéíóúñÁÉÍÓÚÑ]+$/u.test(tema)) return undefined;
  return tema;
}

function slugTema(tema: string): string {
  return tema
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
}

/**
 * `generationPrepararTema({ tema })`: materiales del tema (resumen,
 * objetivos, conceptos clave, ejemplos). Persiste en
 * `data/asignaturas/<id>/preparacion-<tema>.md`.
 */
const generationPrepararTema: ApiHija = async (args) => {
  const asignaturaId = resolverAsignaturaId(args);
  if (asignaturaId === undefined) {
    return { ok: false, detalle: 'falta `asignaturaId`. Exporta `TEACHER_ASIGNATURA_ID=<id>`.' };
  }
  const tema = validarTema(args);
  if (tema === undefined) return { ok: false, detalle: 'parámetro `tema` inválido' };
  const ctx = await cargarContextoLlm(asignaturaId);
  if ('error' in ctx) return { ok: false, detalle: `generationPrepararTema: ${ctx.error}` };
  const promptSistema =
    'Eres un asistente docente que prepara materiales didácticos en castellano neutro (RAE). Sin emojis. Sin latinismos. Usa títulos en minúscula salvo la primera letra. Cita los fragmentos del temario por su identificador entre corchetes.';
  const promptUsuario = [
    `Tema: ${tema}`,
    '',
    'Contexto (fragmentos del temario):',
    recortarContexto(ctx.chunks),
    '',
    'Genera un documento Markdown con las siguientes secciones:',
    '1. Resumen ejecutivo (3-5 frases).',
    '2. Objetivos de aprendizaje (lista de 4-6 objetivos verificables).',
    '3. Conceptos clave (lista con definición breve).',
    '4. Ejemplos resueltos (2-3 ejemplos con cita al chunk de origen).',
    '5. Lecturas recomendadas (referencias del propio temario).',
  ].join('\n');
  return ejecutarPromptYGuardar(
    ctx,
    promptSistema,
    promptUsuario,
    `preparacion-${slugTema(tema)}.md`,
    'preparar-tema',
  );
};

/**
 * `generationGenerarVocab({ tema })`: vocabulario clave del tema en
 * formato tabla término↔definición.
 */
const generationGenerarVocab: ApiHija = async (args) => {
  const asignaturaId = resolverAsignaturaId(args);
  if (asignaturaId === undefined) {
    return { ok: false, detalle: 'falta `asignaturaId`. Exporta `TEACHER_ASIGNATURA_ID=<id>`.' };
  }
  const tema = validarTema(args);
  if (tema === undefined) return { ok: false, detalle: 'parámetro `tema` inválido' };
  const ctx = await cargarContextoLlm(asignaturaId);
  if ('error' in ctx) return { ok: false, detalle: `generationGenerarVocab: ${ctx.error}` };
  const promptSistema =
    'Eres un asistente docente que extrae vocabulario técnico de un temario, en castellano neutro (RAE). Sin emojis ni latinismos.';
  const promptUsuario = [
    `Tema: ${tema}`,
    '',
    'Contexto (fragmentos del temario):',
    recortarContexto(ctx.chunks),
    '',
    'Extrae entre 15 y 25 términos clave. Devuelve una tabla Markdown con tres columnas:',
    '| Término | Definición breve (1-2 frases) | Chunk de origen |',
    '',
    'No inventes términos ausentes del contexto. Si dudas, omite la entrada.',
  ].join('\n');
  return ejecutarPromptYGuardar(
    ctx,
    promptSistema,
    promptUsuario,
    `vocabulario-${slugTema(tema)}.md`,
    'generar-vocabulario',
  );
};

/**
 * `generationGenerarPractica({ temas })`: práctica con ejercicios
 * cubriendo varios temas.
 */
const generationGenerarPractica: ApiHija = async (args) => {
  const asignaturaId = resolverAsignaturaId(args);
  if (asignaturaId === undefined) {
    return { ok: false, detalle: 'falta `asignaturaId`. Exporta `TEACHER_ASIGNATURA_ID=<id>`.' };
  }
  const temasRaw = args['temas'];
  const temas = Array.isArray(temasRaw)
    ? (temasRaw as readonly unknown[]).filter((t): t is string => typeof t === 'string')
    : typeof args['tema'] === 'string'
      ? [args['tema']]
      : [];
  if (temas.length === 0) {
    return { ok: false, detalle: 'falta el parámetro `temas` (lista) o `tema`' };
  }
  const ctx = await cargarContextoLlm(asignaturaId);
  if ('error' in ctx) return { ok: false, detalle: `generationGenerarPractica: ${ctx.error}` };
  const promptSistema =
    'Eres un asistente docente que diseña prácticas en castellano neutro (RAE). Cada ejercicio cita el chunk de origen. Sin emojis ni latinismos.';
  const promptUsuario = [
    `Temas: ${temas.join(', ')}`,
    '',
    'Contexto (fragmentos del temario):',
    recortarContexto(ctx.chunks),
    '',
    'Genera 6-8 ejercicios graduados (de dificultad ascendente). Por cada uno:',
    '- Enunciado claro.',
    '- Dificultad (básica, media, avanzada).',
    '- Chunk de origen entre corchetes.',
    '- Solución resumida bajo "Solución" (1-3 frases).',
  ].join('\n');
  const sufijo = slugTema(temas.join('-'));
  return ejecutarPromptYGuardar(
    ctx,
    promptSistema,
    promptUsuario,
    `practica-${sufijo}.md`,
    'generar-practica',
  );
};

/**
 * `labGenerarLab({ tema })`: guion de laboratorio para el tema con
 * objetivos, materiales y procedimiento paso a paso.
 */
const labGenerarLab: ApiHija = async (args) => {
  const asignaturaId = resolverAsignaturaId(args);
  if (asignaturaId === undefined) {
    return { ok: false, detalle: 'falta `asignaturaId`. Exporta `TEACHER_ASIGNATURA_ID=<id>`.' };
  }
  const tema = validarTema(args);
  if (tema === undefined) return { ok: false, detalle: 'parámetro `tema` inválido' };
  const ctx = await cargarContextoLlm(asignaturaId);
  if ('error' in ctx) return { ok: false, detalle: `labGenerarLab: ${ctx.error}` };
  const promptSistema =
    'Eres un asistente docente que diseña laboratorios prácticos en castellano neutro (RAE). Cada paso cita el chunk de origen cuando aplica. Sin emojis ni latinismos.';
  const promptUsuario = [
    `Tema: ${tema}`,
    '',
    'Contexto (fragmentos del temario):',
    recortarContexto(ctx.chunks),
    '',
    'Genera un guion de laboratorio con las siguientes secciones:',
    '1. Título y objetivos (3-5 objetivos verificables).',
    '2. Materiales y prerrequisitos.',
    '3. Procedimiento paso a paso (8-12 pasos).',
    '4. Resultados esperados.',
    '5. Cuestiones para el informe (4-6 preguntas).',
    '6. Criterios de evaluación.',
  ].join('\n');
  return ejecutarPromptYGuardar(
    ctx,
    promptSistema,
    promptUsuario,
    `laboratorio-${slugTema(tema)}.md`,
    'generar-laboratorio',
  );
};

/**
 * `graphConceptual({ tema })`: grafo conceptual del tema en formato
 * Mermaid + lista de relaciones.
 */
const graphConceptual: ApiHija = async (args) => {
  const asignaturaId = resolverAsignaturaId(args);
  if (asignaturaId === undefined) {
    return { ok: false, detalle: 'falta `asignaturaId`. Exporta `TEACHER_ASIGNATURA_ID=<id>`.' };
  }
  const tema = validarTema(args);
  if (tema === undefined) return { ok: false, detalle: 'parámetro `tema` inválido' };
  const ctx = await cargarContextoLlm(asignaturaId);
  if ('error' in ctx) return { ok: false, detalle: `graphConceptual: ${ctx.error}` };
  const promptSistema =
    'Eres un asistente docente que construye grafos conceptuales en castellano neutro (RAE). Devuelve siempre Mermaid válido. Sin emojis ni latinismos.';
  const promptUsuario = [
    `Tema: ${tema}`,
    '',
    'Contexto (fragmentos del temario):',
    recortarContexto(ctx.chunks),
    '',
    'Genera un grafo conceptual del tema con:',
    '- Bloque ```mermaid graph LR``` con 8-15 nodos y aristas etiquetadas (es-prerrequisito-de, generaliza, es-ejemplo-de).',
    '- Bajo el bloque, lista numerada con la justificación textual de cada arista (incluye el chunk de origen entre corchetes).',
  ].join('\n');
  return ejecutarPromptYGuardar(
    ctx,
    promptSistema,
    promptUsuario,
    `grafo-conceptual-${slugTema(tema)}.md`,
    'grafo-conceptual',
  );
};

/**
 * `graphCurso({})`: grafo conceptual del curso completo a partir de
 * todos los chunks disponibles.
 */
const graphCurso: ApiHija = async (args) => {
  const asignaturaId = resolverAsignaturaId(args);
  if (asignaturaId === undefined) {
    return { ok: false, detalle: 'falta `asignaturaId`. Exporta `TEACHER_ASIGNATURA_ID=<id>`.' };
  }
  const ctx = await cargarContextoLlm(asignaturaId);
  if ('error' in ctx) return { ok: false, detalle: `graphCurso: ${ctx.error}` };
  const promptSistema =
    'Eres un asistente docente que sintetiza grafos conceptuales globales en castellano neutro (RAE). Devuelve siempre Mermaid válido. Sin emojis ni latinismos.';
  const promptUsuario = [
    'Construye un grafo conceptual del curso completo a partir del contexto.',
    '',
    'Contexto (fragmentos del temario):',
    recortarContexto(ctx.chunks),
    '',
    'Genera:',
    '- Bloque ```mermaid graph TB``` con 15-25 nodos agrupados por subgraph (uno por gran bloque temático).',
    '- Bajo el bloque, una sección "Lectura" que explique en 3-5 párrafos el itinerario sugerido.',
  ].join('\n');
  return ejecutarPromptYGuardar(ctx, promptSistema, promptUsuario, `grafo-curso.md`, 'grafo-curso');
};

/**
 * `kbProponerTopics({})`: taxonomía propuesta a partir de los chunks
 * (sin validación humana, esa es responsabilidad de review-topics).
 */
const kbProponerTopics: ApiHija = async (args) => {
  const asignaturaId = resolverAsignaturaId(args);
  if (asignaturaId === undefined) {
    return { ok: false, detalle: 'falta `asignaturaId`. Exporta `TEACHER_ASIGNATURA_ID=<id>`.' };
  }
  const ctx = await cargarContextoLlm(asignaturaId);
  if ('error' in ctx) return { ok: false, detalle: `kbProponerTopics: ${ctx.error}` };
  const promptSistema =
    'Eres un asistente docente que infiere taxonomías de temas a partir de un corpus, en castellano neutro (RAE). Sin emojis ni latinismos.';
  const promptUsuario = [
    'Infiere una taxonomía de 6-12 temas con sus subtemas a partir del contexto.',
    '',
    'Contexto (fragmentos del temario):',
    recortarContexto(ctx.chunks),
    '',
    'Devuelve un YAML válido con esta estructura:',
    '```yaml',
    'temas:',
    '  - id: <slug-corto>',
    '    titulo: "<título breve>"',
    '    resumen: "<1-2 frases>"',
    '    subtemas:',
    '      - "<subtema 1>"',
    '      - "<subtema 2>"',
    '    chunks: ["<chunk-id-1>", "<chunk-id-2>"]',
    '```',
    '',
    'No incluyas explicaciones fuera del bloque YAML.',
  ].join('\n');
  return ejecutarPromptYGuardar(
    ctx,
    promptSistema,
    promptUsuario,
    `taxonomia-propuesta.md`,
    'propose-topics',
  );
};

/**
 * `bibliografia({ tema })`: lista las citas APA ya verificadas del
 * tema (no llama a LLM ni a APIs externas). Si no hay verificaciones
 * previas, devuelve un mensaje accionable indicando cómo poblarlas.
 */
const bibliografia: ApiHija = async (args) => {
  const tema = typeof args['tema'] === 'string' ? args['tema'] : undefined;
  if (tema === undefined || tema.length === 0) {
    return { ok: false, detalle: 'falta el parámetro `tema`' };
  }
  const asignaturaId = resolverAsignaturaId(args);
  if (asignaturaId === undefined) {
    return {
      ok: false,
      detalle: 'falta `asignaturaId`. Exporta `TEACHER_ASIGNATURA_ID=<id>`.',
    };
  }
  const rutaStore = join(process.cwd(), 'data', 'asignaturas', asignaturaId, 'store.db');
  if (!statSyncSafe(rutaStore)?.isFile()) {
    return { ok: false, detalle: `no existe store para \`${asignaturaId}\`.` };
  }
  try {
    const bibMod = await import('__PROJECT_ROOT__/packages/teacher-bibliography/dist/api.js');
    const dbMod = await import('__PROJECT_ROOT__/packages/teacher-kb/dist/store/db.js');

    const store = dbMod.abrirStore({ ruta: rutaStore, dimEmbeddings: DIM_EMBEDDINGS });
    try {
      const citas = await bibMod.generarBibliografia(tema, store);
      if (citas.length === 0) {
        return {
          ok: false,
          detalle: `no hay citas verificadas para el tema \`${tema}\`. Ejecuta verificación de referencias primero (orquestador no expuesto en el barrel).`,
        };
      }
      const rutaSalida = join(
        process.cwd(),
        'data',
        'asignaturas',
        asignaturaId,
        `bibliografia-${tema}.md`,
      );
      const md = [`# Bibliografía — ${tema}`, '', ...citas.map((c) => `- ${c}`), ''].join('\n');
      writeFileSync(rutaSalida, md, { encoding: 'utf8', mode: 0o644 });
      return {
        ok: true,
        detalle: `${String(citas.length)} cita(s) APA escritas en \`${rutaSalida}\`.`,
      };
    } finally {
      store.cerrar();
    }
  } catch (err) {
    const detalle = err instanceof Error ? err.message : String(err);
    return { ok: false, detalle: `bibliografia falló: ${detalle}` };
  }
};

/**
 * `kbDetectarHuecos({})`: ejecuta `detectarHuecos` sobre el store y
 * devuelve un reporte compacto. No escribe ficheros.
 */
const kbDetectarHuecos: ApiHija = async (args) => {
  const asignaturaId = resolverAsignaturaId(args);
  if (asignaturaId === undefined) {
    return {
      ok: false,
      detalle: 'falta `asignaturaId`. Exporta `TEACHER_ASIGNATURA_ID=<id>`.',
    };
  }
  const rutaStore = join(process.cwd(), 'data', 'asignaturas', asignaturaId, 'store.db');
  if (!statSyncSafe(rutaStore)?.isFile()) {
    return { ok: false, detalle: `no existe store para \`${asignaturaId}\`.` };
  }
  try {
    const gapsMod = await import('__PROJECT_ROOT__/packages/teacher-kb/dist/calendar/gaps.js');
    const dbMod = await import('__PROJECT_ROOT__/packages/teacher-kb/dist/store/db.js');

    const store = dbMod.abrirStore({ ruta: rutaStore, dimEmbeddings: DIM_EMBEDDINGS });
    try {
      const reporte = gapsMod.detectarHuecos(store);
      const totalHuecos =
        reporte.temasSinSesion.length +
        reporte.sesionesSinTema.length +
        reporte.temasSubrepresentados.length;
      const detalle =
        totalHuecos === 0
          ? `no se detectaron huecos para asignatura \`${asignaturaId}\`.`
          : `${String(reporte.temasSinSesion.length)} tema(s) sin sesión, ${String(reporte.sesionesSinTema.length)} sesion(es) sin tema, ${String(reporte.temasSubrepresentados.length)} subrepresentado(s).`;
      return { ok: true, detalle };
    } finally {
      store.cerrar();
    }
  } catch (err) {
    const detalle = err instanceof Error ? err.message : String(err);
    return { ok: false, detalle: `kbDetectarHuecos falló: ${detalle}` };
  }
};

// ---------------------------------------------------------------------------
// reporteCoste: agrega el JSONL ~/.config/uni-686f6c61/cost-log.jsonl
// ---------------------------------------------------------------------------

/**
 * `reporteCoste({})`: agrega el log de tokens persistido por las
 * llamadas LLM y devuelve totales por modelo. El fichero JSONL se
 * escribe en `~/.config/uni-686f6c61/cost-log.jsonl` por cada llamada
 * de `ejecutarPromptYGuardar`.
 */
const reporteCoste: ApiHija = async (_args) => {
  void _args;
  if (!statSyncSafe(RUTA_COSTLOG)?.isFile()) {
    return {
      ok: true,
      detalle:
        'no hay registros de coste todavía. Ejecuta operaciones LLM para empezar a acumular.',
    };
  }
  try {
    const lineas = readFileSync(RUTA_COSTLOG, 'utf8')
      .split('\n')
      .filter((l) => l.trim().length > 0);
    interface Total {
      llamadas: number;
      tokensEntrada: number;
      tokensSalida: number;
    }
    const porModelo = new Map<string, Total>();
    let llamadasTotales = 0;
    let tokensInTotal = 0;
    let tokensOutTotal = 0;
    for (const linea of lineas) {
      try {
        const obj = JSON.parse(linea) as {
          modelo?: string;
          tokensEntrada?: number;
          tokensSalida?: number;
        };
        const modelo = obj.modelo ?? 'desconocido';
        const totales = porModelo.get(modelo) ?? {
          llamadas: 0,
          tokensEntrada: 0,
          tokensSalida: 0,
        };
        totales.llamadas += 1;
        totales.tokensEntrada += obj.tokensEntrada ?? 0;
        totales.tokensSalida += obj.tokensSalida ?? 0;
        porModelo.set(modelo, totales);
        llamadasTotales += 1;
        tokensInTotal += obj.tokensEntrada ?? 0;
        tokensOutTotal += obj.tokensSalida ?? 0;
      } catch {
        /* línea corrupta; saltar */
      }
    }
    const filas: string[] = [];
    for (const [modelo, t] of porModelo) {
      filas.push(
        `${modelo}: ${String(t.llamadas)} llamada(s), ${String(t.tokensEntrada)} in, ${String(t.tokensSalida)} out`,
      );
    }
    return {
      ok: true,
      detalle: `${String(llamadasTotales)} llamada(s) totales, ${String(tokensInTotal)} in, ${String(tokensOutTotal)} out. ${filas.join(' | ')}`,
    };
  } catch (err) {
    const detalle = err instanceof Error ? err.message : String(err);
    return { ok: false, detalle: `reporteCoste falló: ${detalle}` };
  }
};

// ---------------------------------------------------------------------------
// kbVerificarFuentes: itera artefactos MD y aplica verificarArtefacto
// ---------------------------------------------------------------------------

/**
 * `kbVerificarFuentes({})`: itera todos los artefactos `*.md` de la
 * asignatura, infiere `kind` por el nombre del fichero y aplica
 * `verificarArtefacto` (skin-in-the-game: math, code, table, cita).
 */
const kbVerificarFuentes: ApiHija = async (args) => {
  const asignaturaId = resolverAsignaturaId(args);
  if (asignaturaId === undefined) {
    return { ok: false, detalle: 'falta `asignaturaId`. Exporta `TEACHER_ASIGNATURA_ID=<id>`.' };
  }
  const rutaStore = join(process.cwd(), 'data', 'asignaturas', asignaturaId, 'store.db');
  if (!statSyncSafe(rutaStore)?.isFile()) {
    return { ok: false, detalle: `no existe store para \`${asignaturaId}\`.` };
  }
  const rutaArtefactos = join(process.cwd(), 'data', 'asignaturas', asignaturaId);
  let ficheros: readonly string[] = [];
  try {
    ficheros = readdirSync(rutaArtefactos)
      .filter((f) => f.endsWith('.md'))
      .map((f) => join(rutaArtefactos, f));
  } catch (err) {
    return { ok: false, detalle: `no se pueden listar artefactos: ${String(err)}` };
  }
  if (ficheros.length === 0) {
    return {
      ok: false,
      detalle: 'no hay artefactos `.md` para verificar. Genera materiales primero.',
    };
  }
  try {
    const apiMod = await import('__PROJECT_ROOT__/packages/teacher-kb/dist/api.js');
    const dbMod = await import('__PROJECT_ROOT__/packages/teacher-kb/dist/store/db.js');
    const store = dbMod.abrirStore({ ruta: rutaStore, dimEmbeddings: DIM_EMBEDDINGS });
    let okCount = 0;
    let totalVerif = 0;
    let fallidas = 0;
    const errores: string[] = [];
    try {
      for (const fichero of ficheros) {
        try {
          const md = readFileSync(fichero, 'utf8');
          const nombre = basename(fichero).replace(/\.md$/, '');
          const kind = inferirKindArtefacto(nombre);
          const artifactId = uuidEstable(nombre);
          const resultado = await apiMod.verificarArtefacto({
            artefactoMd: md,
            kind,
            artifactId,
            deps: { store },
          });
          okCount += 1;
          totalVerif += resultado.totalVerificaciones ?? 0;
          fallidas += resultado.fallidas ?? 0;
        } catch (err) {
          const detalle = err instanceof Error ? err.message : String(err);
          errores.push(`${basename(fichero)}: ${detalle}`);
        }
      }
    } finally {
      store.cerrar();
    }
    return {
      ok: okCount > 0,
      detalle:
        okCount === 0
          ? `no se verificó ningún artefacto: ${errores.slice(0, 3).join('; ')}`
          : `verificados ${String(okCount)}/${String(ficheros.length)} artefactos, ${String(totalVerif)} verificacion(es), ${String(fallidas)} fallida(s).`,
    };
  } catch (err) {
    const detalle = err instanceof Error ? err.message : String(err);
    return { ok: false, detalle: `kbVerificarFuentes falló: ${detalle}` };
  }
};

function inferirKindArtefacto(nombre: string): 'test' | 'exercise' | 'rubric' | 'explanation' {
  if (nombre.startsWith('practica-') || nombre.includes('ejercicio')) return 'exercise';
  if (nombre.startsWith('rubrica-') || nombre.includes('rubric')) return 'rubric';
  if (nombre.startsWith('test-')) return 'test';
  return 'explanation';
}

function uuidEstable(semilla: string): string {
  // UUIDv4 derivado deterministicamente de la semilla. No usa crypto
  // para evitar bloqueos en runtimes restringidos; suficiente para
  // identificar artefactos por nombre estable.
  let h = 0x811c9dc5;
  for (let i = 0; i < semilla.length; i++) {
    h ^= semilla.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  const hex = h.toString(16).padStart(8, '0');
  return `${hex}-0000-4000-8000-${hex}${hex.slice(0, 4)}`;
}

// ---------------------------------------------------------------------------
// kbRevisarTopics: aplica decisiones precargadas desde JSON
// ---------------------------------------------------------------------------

/**
 * `kbRevisarTopics({})`: aplica las decisiones del fichero
 * `data/asignaturas/<id>/decisiones-taxonomia.json` sobre la taxonomía
 * propuesta. El fichero debe contener `{taxonomiaId, decisiones: [...]}`.
 * Si no existe, devuelve mensaje con el esqueleto esperado.
 */
const kbRevisarTopics: ApiHija = async (args) => {
  const asignaturaId = resolverAsignaturaId(args);
  if (asignaturaId === undefined) {
    return { ok: false, detalle: 'falta `asignaturaId`. Exporta `TEACHER_ASIGNATURA_ID=<id>`.' };
  }
  const rutaStore = join(process.cwd(), 'data', 'asignaturas', asignaturaId, 'store.db');
  if (!statSyncSafe(rutaStore)?.isFile()) {
    return { ok: false, detalle: `no existe store para \`${asignaturaId}\`.` };
  }
  const rutaDecisiones = join(
    process.cwd(),
    'data',
    'asignaturas',
    asignaturaId,
    'decisiones-taxonomia.json',
  );
  if (!statSyncSafe(rutaDecisiones)?.isFile()) {
    return {
      ok: false,
      detalle: `falta \`${rutaDecisiones}\`. Esqueleto esperado: {"taxonomiaId":"...","decisiones":[{"kind":"aceptar","topicId":"..."}]}. Tipos soportados: aceptar, renombrar, fusionar_con, dividir_en, descartar, reasignar_chunks.`,
    };
  }
  try {
    const applyMod = await import('__PROJECT_ROOT__/packages/teacher-kb/dist/validate/apply.js');
    const actionsMod = await import(
      '__PROJECT_ROOT__/packages/teacher-kb/dist/validate/actions.js'
    );
    const dbMod = await import('__PROJECT_ROOT__/packages/teacher-kb/dist/store/db.js');

    const json = JSON.parse(readFileSync(rutaDecisiones, 'utf8')) as {
      taxonomiaId?: string;
      decisiones?: ReadonlyArray<unknown>;
    };
    if (typeof json.taxonomiaId !== 'string' || !Array.isArray(json.decisiones)) {
      return {
        ok: false,
        detalle: 'formato inválido. Debe contener `taxonomiaId: string` y `decisiones: [...]`.',
      };
    }
    const decisionesValidadas = json.decisiones.map(
      (d) => actionsMod.DecisionTaxonomiaSchema.parse(d) as never,
    );
    const store = dbMod.abrirStore({ ruta: rutaStore, dimEmbeddings: DIM_EMBEDDINGS });
    try {
      const bus = {
        emit: () => {
          /* bus no-op para uso CLI */
        },
        on: () => () => {
          /* */
        },
      };
      const r = await applyMod.aplicarAcciones({
        taxonomiaId: json.taxonomiaId,
        decisiones: decisionesValidadas,
        store,
        bus: bus as never,
        asignaturaId,
      });
      return {
        ok: true,
        detalle: `${String(r.temasValidados.length)} tema(s) validado(s). Taxonomía completa: ${r.taxonomiaValidada ? 'sí' : 'no'}.`,
      };
    } finally {
      store.cerrar();
    }
  } catch (err) {
    const detalle = err instanceof Error ? err.message : String(err);
    return { ok: false, detalle: `kbRevisarTopics falló: ${detalle}` };
  }
};

// ---------------------------------------------------------------------------
// verificarRefs: parser de citaciones en texto + verificarReferencia
// ---------------------------------------------------------------------------

const REGEX_DOI = /\b10\.\d{4,9}\/[-._;()/:A-Z0-9]+\b/gi;
const REGEX_ARXIV = /\barXiv:(\d{4}\.\d{4,5})(v\d+)?\b/gi;
const REGEX_ISBN =
  /\bISBN(?:-1[03])?:?\s*((?:97[89][- ]?)?\d{1,5}[- ]?\d{1,7}[- ]?\d{1,7}[- ]?[\dX])\b/gi;

/**
 * `verificarRefs({ ruta })`: lee un fichero MD, extrae DOIs, IDs arXiv
 * e ISBNs con regex, y los verifica con `verificarReferencia` contra
 * Crossref/arXiv/Open Library (red, requiere conexión).
 */
const verificarRefs: ApiHija = async (args) => {
  const ruta = typeof args['ruta'] === 'string' ? args['ruta'] : undefined;
  if (ruta === undefined || ruta.length === 0) {
    return { ok: false, detalle: 'falta el parámetro `ruta` al fichero a analizar' };
  }
  const asignaturaId = resolverAsignaturaId(args);
  if (asignaturaId === undefined) {
    return { ok: false, detalle: 'falta `asignaturaId`. Exporta `TEACHER_ASIGNATURA_ID=<id>`.' };
  }
  const rutaStore = join(process.cwd(), 'data', 'asignaturas', asignaturaId, 'store.db');
  if (!statSyncSafe(rutaStore)?.isFile()) {
    return { ok: false, detalle: `no existe store para \`${asignaturaId}\`.` };
  }
  let contenido = '';
  try {
    contenido = readFileSync(ruta, 'utf8');
  } catch (err) {
    return { ok: false, detalle: `no se pudo leer \`${ruta}\`: ${String(err)}` };
  }
  const dois = Array.from(new Set(contenido.match(REGEX_DOI) ?? []));
  const arxivIds = Array.from(
    new Set(Array.from(contenido.matchAll(REGEX_ARXIV)).map((m) => m[1] ?? '')),
  ).filter((x) => x.length > 0);
  const isbns = Array.from(
    new Set(
      Array.from(contenido.matchAll(REGEX_ISBN)).map((m) => (m[1] ?? '').replace(/[- ]/g, '')),
    ),
  ).filter((x) => x.length > 0);
  const total = dois.length + arxivIds.length + isbns.length;
  if (total === 0) {
    return {
      ok: false,
      detalle: 'no se detectaron referencias verificables (DOI, arXiv, ISBN) en el fichero.',
    };
  }
  try {
    const bibMod = await import('__PROJECT_ROOT__/packages/teacher-bibliography/dist/api.js');
    const dbMod = await import('__PROJECT_ROOT__/packages/teacher-kb/dist/store/db.js');
    const store = dbMod.abrirStore({ ruta: rutaStore, dimEmbeddings: DIM_EMBEDDINGS });
    let ok = 0;
    let fallo = 0;
    try {
      const entradas: ReadonlyArray<{ doi?: string; arxivId?: string; isbn?: string }> = [
        ...dois.map((d) => ({ doi: d })),
        ...arxivIds.map((a) => ({ arxivId: a })),
        ...isbns.map((i) => ({ isbn: i })),
      ];
      for (const entrada of entradas) {
        try {
          const r = await bibMod.verificarReferencia(entrada, { store });
          if (r.encontrada) ok += 1;
          else fallo += 1;
        } catch {
          fallo += 1;
        }
      }
    } finally {
      store.cerrar();
    }
    return {
      ok: ok > 0,
      detalle: `detectadas ${String(total)} referencia(s) (${String(dois.length)} DOI, ${String(arxivIds.length)} arXiv, ${String(isbns.length)} ISBN). Verificadas: ${String(ok)} OK, ${String(fallo)} fallida(s).`,
    };
  } catch (err) {
    const detalle = err instanceof Error ? err.message : String(err);
    return { ok: false, detalle: `verificarRefs falló: ${detalle}` };
  }
};

// ---------------------------------------------------------------------------
// exportMoodle: genera GIFT (banco de preguntas Moodle) vía LLM
// ---------------------------------------------------------------------------

/**
 * `exportMoodle({ tema })`: genera un banco de preguntas en formato
 * Moodle GIFT (text-based, importable desde Moodle). 6-10 preguntas
 * tipo opción múltiple con feedback. Persiste en `<tema>.gift`.
 */
const exportMoodle: ApiHija = async (args) => {
  const asignaturaId = resolverAsignaturaId(args);
  if (asignaturaId === undefined) {
    return { ok: false, detalle: 'falta `asignaturaId`. Exporta `TEACHER_ASIGNATURA_ID=<id>`.' };
  }
  const tema = validarTema(args);
  if (tema === undefined) return { ok: false, detalle: 'parámetro `tema` inválido' };
  const ctx = await cargarContextoLlm(asignaturaId);
  if ('error' in ctx) return { ok: false, detalle: `exportMoodle: ${ctx.error}` };
  const promptSistema =
    'Eres un asistente docente que genera bancos de preguntas Moodle en formato GIFT. Castellano neutro (RAE), sin emojis ni latinismos.';
  const promptUsuario = [
    `Tema: ${tema}`,
    '',
    'Contexto (fragmentos del temario):',
    recortarContexto(ctx.chunks),
    '',
    'Genera 6-10 preguntas tipo opción múltiple en formato GIFT estricto.',
    'Ejemplo de sintaxis válida:',
    '::Pregunta 1:: ¿Cuál es la capital de Francia? {',
    '  =París # correcto, la capital francesa',
    '  ~Roma # capital italiana',
    '  ~Berlín # capital alemana',
    '  ~Madrid # capital española',
    '}',
    '',
    'Reglas:',
    '- Cada pregunta empieza con `::Pregunta N::`.',
    '- Una sola respuesta correcta marcada con `=`.',
    '- Distractores marcados con `~`.',
    '- Feedback breve tras `#`.',
    '- No incluyas explicaciones fuera del bloque GIFT.',
  ].join('\n');
  return ejecutarPromptYGuardar(
    ctx,
    promptSistema,
    promptUsuario,
    `moodle-${slugTema(tema)}.gift`,
    'export-moodle',
  );
};

// ---------------------------------------------------------------------------
// Exporters por id de fichero MD ya existente
// ---------------------------------------------------------------------------

const ID_FICHERO_REGEX = /^[a-z0-9][a-z0-9-]{0,80}$/;

function resolverFicheroPorId(
  asignaturaId: string,
  id: string,
): { readonly ruta: string; readonly contenido: string } | { readonly error: string } {
  if (!ID_FICHERO_REGEX.test(id)) {
    return { error: `id inválido: \`${id}\` (debe coincidir con \`^[a-z0-9][a-z0-9-]{0,80}$\`).` };
  }
  const ruta = join(process.cwd(), 'data', 'asignaturas', asignaturaId, `${id}.md`);
  if (!statSyncSafe(ruta)?.isFile()) {
    return {
      error: `no existe \`${ruta}\`. Genera el artefacto primero (preparar-tema, vocab, practica, lab, grafo...).`,
    };
  }
  try {
    const contenido = readFileSync(ruta, 'utf8');
    return { ruta, contenido };
  } catch (err) {
    const detalle = err instanceof Error ? err.message : String(err);
    return { error: `no se pudo leer \`${ruta}\`: ${detalle}` };
  }
}

/**
 * `exportMd({ id })`: localiza un artefacto MD ya generado por su id
 * (slug) y reporta su ruta + tamaño. No transforma nada (el fichero ya
 * está en Markdown); su utilidad es confirmar la existencia y devolver
 * la ruta accionable.
 */
const exportMd: ApiHija = async (args) => {
  const asignaturaId = resolverAsignaturaId(args);
  if (asignaturaId === undefined) {
    return { ok: false, detalle: 'falta `asignaturaId`. Exporta `TEACHER_ASIGNATURA_ID=<id>`.' };
  }
  const id = typeof args['id'] === 'string' ? args['id'] : '';
  if (id.length === 0) return { ok: false, detalle: 'falta el parámetro `id`' };
  const r = resolverFicheroPorId(asignaturaId, id);
  if ('error' in r) return { ok: false, detalle: `exportMd: ${r.error}` };
  return {
    ok: true,
    detalle: `Markdown disponible en \`${r.ruta}\` (${String(r.contenido.length)} caracteres).`,
  };
};

function ejecutarPandoc(
  rutaEntrada: string,
  rutaSalida: string,
  formatoSalida: 'pdf' | 'docx' | 'latex',
): ResumenEjecucion {
  const binario =
    formatoSalida === 'docx' && !comandoDisponible('pandoc') ? 'libreoffice' : 'pandoc';
  if (!comandoDisponible(binario)) {
    return {
      ok: false,
      detalle: `\`${binario}\` no está instalado. Para PDF: \`apt install pandoc texlive-latex-recommended\`. Para DOCX: \`apt install pandoc\` o \`libreoffice\`.`,
    };
  }
  if (binario === 'libreoffice') {
    const r = spawnSync(
      'libreoffice',
      ['--headless', '--convert-to', 'docx', '--outdir', dirname(rutaSalida), rutaEntrada],
      { encoding: 'utf8', timeout: 60000 },
    );
    if (r.status !== 0) {
      return { ok: false, detalle: `libreoffice falló: ${r.stderr || r.stdout || 'sin salida'}` };
    }
    return { ok: true, detalle: `convertido a DOCX vía libreoffice: \`${rutaSalida}\`.` };
  }
  const argsPandoc =
    formatoSalida === 'pdf'
      ? [rutaEntrada, '-o', rutaSalida, '--pdf-engine=pdflatex']
      : formatoSalida === 'docx'
        ? [rutaEntrada, '-o', rutaSalida]
        : [rutaEntrada, '-o', rutaSalida, '-t', 'latex'];
  const r = spawnSync('pandoc', argsPandoc, { encoding: 'utf8', timeout: 60000 });
  if (r.status !== 0) {
    return { ok: false, detalle: `pandoc falló: ${r.stderr || r.stdout || 'sin salida'}` };
  }
  return { ok: true, detalle: `convertido a ${formatoSalida.toUpperCase()}: \`${rutaSalida}\`.` };
}

function comandoDisponible(cmd: string): boolean {
  const r = spawnSync('command', ['-v', cmd], { encoding: 'utf8', shell: '/bin/bash' });
  return r.status === 0 && r.stdout.trim().length > 0;
}

/**
 * `exportLatex({ id })`: convierte el artefacto MD a LaTeX vía pandoc.
 */
const exportLatex: ApiHija = async (args) => {
  const asignaturaId = resolverAsignaturaId(args);
  if (asignaturaId === undefined) {
    return { ok: false, detalle: 'falta `asignaturaId`. Exporta `TEACHER_ASIGNATURA_ID=<id>`.' };
  }
  const id = typeof args['id'] === 'string' ? args['id'] : '';
  if (id.length === 0) return { ok: false, detalle: 'falta el parámetro `id`' };
  const r = resolverFicheroPorId(asignaturaId, id);
  if ('error' in r) return { ok: false, detalle: `exportLatex: ${r.error}` };
  const rutaSalida = r.ruta.replace(/\.md$/, '.tex');
  return ejecutarPandoc(r.ruta, rutaSalida, 'latex');
};

/**
 * `exportPdf({ id })`: convierte el artefacto MD a PDF vía pandoc+pdflatex.
 */
const exportPdf: ApiHija = async (args) => {
  const asignaturaId = resolverAsignaturaId(args);
  if (asignaturaId === undefined) {
    return { ok: false, detalle: 'falta `asignaturaId`. Exporta `TEACHER_ASIGNATURA_ID=<id>`.' };
  }
  const id = typeof args['id'] === 'string' ? args['id'] : '';
  if (id.length === 0) return { ok: false, detalle: 'falta el parámetro `id`' };
  const r = resolverFicheroPorId(asignaturaId, id);
  if ('error' in r) return { ok: false, detalle: `exportPdf: ${r.error}` };
  const rutaSalida = r.ruta.replace(/\.md$/, '.pdf');
  return ejecutarPandoc(r.ruta, rutaSalida, 'pdf');
};

/**
 * `exportDocx({ id })`: convierte el artefacto MD a DOCX vía pandoc
 * (fallback a libreoffice si pandoc no está).
 */
const exportDocx: ApiHija = async (args) => {
  const asignaturaId = resolverAsignaturaId(args);
  if (asignaturaId === undefined) {
    return { ok: false, detalle: 'falta `asignaturaId`. Exporta `TEACHER_ASIGNATURA_ID=<id>`.' };
  }
  const id = typeof args['id'] === 'string' ? args['id'] : '';
  if (id.length === 0) return { ok: false, detalle: 'falta el parámetro `id`' };
  const r = resolverFicheroPorId(asignaturaId, id);
  if ('error' in r) return { ok: false, detalle: `exportDocx: ${r.error}` };
  const rutaSalida = r.ruta.replace(/\.md$/, '.docx');
  return ejecutarPandoc(r.ruta, rutaSalida, 'docx');
};

export function dependenciasReales(): DependenciasReales {
  return {
    kbIngerir,
    kbReindexar,
    kbProponerTopics,
    kbRevisarTopics,
    kbDetectarHuecos,
    kbVerificarFuentes,
    calendarVincular,
    calendarExportar,
    generationPrepararTema,
    generationGenerarVocab,
    generationGenerarPractica,
    labGenerarLab,
    bibliografia,
    verificarRefs,
    graphConceptual,
    graphCurso,
    exportMd,
    exportLatex,
    exportPdf,
    exportDocx,
    exportMoodle,
    exportIcs,
    reporteCoste,
  };
}
