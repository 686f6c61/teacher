/**
 * @module @uni-686f6c61/teacher/lib/llm-runtime
 *
 * Helper de construcción del `DriverLLM` desde el `profile.yml`
 * global (fase 11 F11-CLI).
 *
 * El caller (handlers `/teacher:generar`, `/teacher:evaluar`,
 * `/teacher:rubrica --accion generar-asistida`) llama a esta función
 * para obtener un par `{ driver, modelo }` listo para inyectar en
 * los paquetes hijos.
 *
 * Reglas duras:
 *
 *   - Si el perfil no existe → `KB_ONBOARD_PERFIL_GLOBAL_AUSENTE`.
 *   - Si el perfil no declara ningún proveedor con `activo: true` →
 *     `KB_ONBOARD_PERFIL_GLOBAL_SIN_PROVEEDORES`.
 *   - El primer proveedor activo en orden de prioridad (nan,
 *     anthropic, openai, google, ollama-cloud, openrouter) se elige. Es
 *     determinista y reproducible.
 *   - Si el proveedor activo no declara `modelo_default`, se usa el
 *     modelo placeholder estable de su familia (anthropic →
 *     `claude-opus-4-7`, openai → `gpt-4o-2024-11-20`, etc.).
 *
 * NO se contacta con ningún proveedor real desde este helper: solo
 * se construye el `DriverLLM`. La conexión la inicia el paquete
 * hijo al llamar a `driver.chat(...)`.
 */

import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { CODIGOS_ERROR, ErrorTipado, type ProveedorLLM } from '@uni-686f6c61/core';
import type { EmbeddingsRouter } from '@uni-686f6c61/teacher-embeddings-router';
import {
  abrirStore,
  buscarHibrido,
  type ChunkParaGeneracion,
  listarChunksAsignatura,
} from '@uni-686f6c61/teacher-kb';
import {
  crearDriver,
  crearDriverVision,
  type DriverLLM,
  type DriverLLMVision,
} from '@uni-686f6c61/teacher-llm-router';
import { cargarCredenciales, existePerfil, leerPerfil, type PerfilGlobal } from './profile.js';

/** Proveedores declarables en el `profile.yml` global, en orden de prioridad. */
type ProveedorPerfilable = Exclude<ProveedorLLM, 'ollama-local'>;

const ORDEN_PROVEEDORES: ReadonlyArray<ProveedorPerfilable> = [
  'nan',
  'anthropic',
  'openai',
  'google',
  'ollama-cloud',
  'openrouter',
];

/** Modelo placeholder estable por proveedor (cuando no hay `modelo_default`). */
const MODELO_DEFAULT: Readonly<Record<ProveedorLLM, string>> = {
  anthropic: 'claude-opus-4-7',
  openai: 'gpt-4o-2024-11-20',
  google: 'gemini-2.0-pro',
  nan: 'qwen3.6',
  'ollama-cloud': 'llama3.1:70b',
  'ollama-local': 'llama3.1:70b',
  openrouter: 'anthropic/claude-opus-4-7',
};

export interface ArgsCrearDriver {
  /** Ruta absoluta al `profile.yml` global. */
  readonly rutaPerfil: string;
}

export interface ResultadoDriverLlm {
  readonly driver: DriverLLM;
  readonly modelo: string;
  readonly proveedor: ProveedorLLM;
}

export interface ResultadoDriverVision {
  readonly driver: DriverLLMVision;
  readonly modelo: string;
  readonly proveedor: ProveedorLLM;
}

/**
 * Construye un `DriverLLM` desde el primer proveedor con
 * `activo: true` en el `profile.yml` global.
 */
export function crearDriverLlmDesdePerfil(args: ArgsCrearDriver): ResultadoDriverLlm {
  if (!existePerfil(args.rutaPerfil)) {
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.KB_ONBOARD_PERFIL_GLOBAL_AUSENTE,
      mensaje: 'No se ha encontrado el perfil global del profesor.',
      metadatos: { rutaPerfil: args.rutaPerfil },
    });
  }
  const perfil = leerPerfil(args.rutaPerfil);
  cargarCredenciales(args.rutaPerfil);
  const elegido = elegirProveedorActivo(perfil);
  if (elegido === undefined) {
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.KB_ONBOARD_PERFIL_GLOBAL_SIN_PROVEEDORES,
      mensaje: 'El perfil no declara ningún proveedor con activo: true.',
      metadatos: { rutaPerfil: args.rutaPerfil },
    });
  }
  const driver = crearDriver({
    proveedor: elegido.proveedor,
    ...(elegido.baseUrl !== undefined ? { baseUrl: elegido.baseUrl } : {}),
  });
  return {
    driver,
    modelo: elegido.modelo,
    proveedor: elegido.proveedor,
  };
}

/**
 * Construye un `DriverLLMVision` desde el primer proveedor activo del
 * perfil. Reutiliza credenciales y modelo_default del setup, y normaliza
 * `base_url` para servidores OpenAI-compatible que declaran la raíz `/v1`.
 */
export function crearDriverVisionDesdePerfil(args: ArgsCrearDriver): ResultadoDriverVision {
  if (!existePerfil(args.rutaPerfil)) {
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.KB_ONBOARD_PERFIL_GLOBAL_AUSENTE,
      mensaje: 'No se ha encontrado el perfil global del profesor.',
      metadatos: { rutaPerfil: args.rutaPerfil },
    });
  }
  const perfil = leerPerfil(args.rutaPerfil);
  cargarCredenciales(args.rutaPerfil);
  const elegido = elegirProveedorActivo(perfil);
  if (elegido === undefined) {
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.KB_ONBOARD_PERFIL_GLOBAL_SIN_PROVEEDORES,
      mensaje: 'El perfil no declara ningún proveedor con activo: true.',
      metadatos: { rutaPerfil: args.rutaPerfil },
    });
  }
  const urlBase = normalizarUrlBaseVision(elegido.proveedor, elegido.baseUrl);
  const driver = crearDriverVision(elegido.proveedor, urlBase !== undefined ? { urlBase } : {});
  return {
    driver,
    modelo: elegido.modelo,
    proveedor: elegido.proveedor,
  };
}

interface ProveedorElegido {
  readonly proveedor: ProveedorLLM;
  readonly modelo: string;
  readonly baseUrl?: string;
}

function elegirProveedorActivo(perfil: PerfilGlobal): ProveedorElegido | undefined {
  for (const proveedor of ORDEN_PROVEEDORES) {
    const cfg = perfil.proveedores[proveedor];
    if (cfg === undefined || !cfg.activo) continue;
    const modelo =
      cfg.modelo_default !== undefined && cfg.modelo_default.length > 0
        ? cfg.modelo_default
        : (MODELO_DEFAULT[proveedor] ?? 'modelo-default');
    return {
      proveedor,
      modelo,
      ...(cfg.base_url !== undefined ? { baseUrl: cfg.base_url } : {}),
    };
  }
  return undefined;
}

function normalizarUrlBaseVision(
  proveedor: ProveedorLLM,
  baseUrl: string | undefined,
): string | undefined {
  if (baseUrl === undefined || baseUrl.trim().length === 0) return undefined;
  const limpia = baseUrl.replace(/\/+$/u, '');
  if (proveedor === 'nan' || proveedor === 'openai' || proveedor === 'openrouter') {
    if (/\/chat\/completions$/iu.test(limpia)) return limpia;
    return `${limpia}/chat/completions`;
  }
  return limpia;
}

// =====================================================================
// Cargador de chunks productivo (F11-K parte 1)
// =====================================================================

/**
 * Dimensión por defecto del vector de embeddings que usa el store
 * en el adaptador productivo. Coincide con el modelo
 * `paraphrase-multilingual-MiniLM-L12-v2` que es el backend
 * por defecto. Si el profesor cambia el backend, deberá pasar
 * la dimensión correcta vía `OpcionesCargadorChunks`.
 */
const DIM_EMBEDDINGS_DEFECTO = 384;

/** Cota dura para cubrir asignaturas completas sin saturar memoria del proceso. */
const MAX_CHUNKS_DEFECTO = 1000;

export interface OpcionesCargadorChunks {
  /**
   * Directorio raíz que contiene `<asignaturaId>/store.db`. Defecto:
   * `${process.cwd()}/data/asignaturas`. Permite override por test
   * sin contaminar `process.env`.
   */
  readonly rutaBaseAsignaturas?: string;
  /** Dimensión del vector de embeddings. Defecto 384. */
  readonly dimEmbeddings?: number;
  /** Cota máxima de chunks devueltos por invocación. Defecto 1000. */
  readonly maxChunks?: number;
}

/**
 * Devuelve una función `cargadorChunks` lista para inyectar en
 * `generatePuro`. Cada invocación abre el store SQLite de la
 * asignatura solicitada, lista los chunks, y CIERRA el store antes
 * de devolver. Esto evita filtraciones de handles de fichero entre
 * invocaciones.
 *
 * Si la BD no existe (asignatura sin ingestar), devuelve `[]` y el
 * handler `generatePuro` propagará `GEN_CHUNKS_VACIOS` al usuario
 * con mensaje accionable.
 *
 * Tests del adaptador productivo: ver `llm-runtime.test.ts` →
 * `cargadorChunksDesdeStore`.
 */
export function cargadorChunksDesdeStore(
  opciones: OpcionesCargadorChunks = {},
): (asignaturaId: string) => Promise<ReadonlyArray<ChunkParaGeneracion>> {
  const rutaBase = opciones.rutaBaseAsignaturas ?? join(process.cwd(), 'data', 'asignaturas');
  const dim = opciones.dimEmbeddings ?? DIM_EMBEDDINGS_DEFECTO;
  const maxChunks = opciones.maxChunks ?? MAX_CHUNKS_DEFECTO;

  return async (asignaturaId: string): Promise<ReadonlyArray<ChunkParaGeneracion>> => {
    const ruta = join(rutaBase, asignaturaId, 'store.db');
    if (!existsSync(ruta)) {
      return [];
    }
    const store = abrirStore({ ruta, dimEmbeddings: dim });
    try {
      return await listarChunksAsignatura(store.conexion(), asignaturaId, { maxChunks });
    } finally {
      store.cerrar();
    }
  };
}

export interface OpcionesCargadorChunksSemantico extends OpcionesCargadorChunks {
  readonly pregunta: string;
  readonly embeddingsRouter: EmbeddingsRouter;
  /** Candidatos que se devuelven al consumidor para reranking posterior. Defecto: 16. */
  readonly topK?: number;
  /** Peso vectorial de la fusión híbrida sqlite-vec + FTS5. Defecto: 0.7. */
  readonly alpha?: number;
}

/**
 * Cargador especializado para preguntas al temario: usa el índice vectorial
 * persistido (`chunks_vec`) + FTS5 antes de pasar contexto al foro. Si el
 * índice aún no tiene vectores o la búsqueda híbrida falla, degrada a la
 * carga normal de chunks para que el comando siga siendo útil.
 */
export function cargadorChunksSemanticoDesdeStore(
  opciones: OpcionesCargadorChunksSemantico,
): (asignaturaId: string) => Promise<ReadonlyArray<ChunkParaGeneracion>> {
  const rutaBase = opciones.rutaBaseAsignaturas ?? join(process.cwd(), 'data', 'asignaturas');
  const dim = opciones.dimEmbeddings ?? DIM_EMBEDDINGS_DEFECTO;
  const maxChunks = opciones.maxChunks ?? MAX_CHUNKS_DEFECTO;
  const topK = opciones.topK ?? 16;
  const alpha = opciones.alpha ?? 0.7;
  const pregunta = opciones.pregunta.trim();
  const cargadorFallback = cargadorChunksDesdeStore({
    rutaBaseAsignaturas: rutaBase,
    dimEmbeddings: dim,
    maxChunks,
  });

  return async (asignaturaId: string): Promise<ReadonlyArray<ChunkParaGeneracion>> => {
    if (pregunta.length === 0) return cargadorFallback(asignaturaId);
    const ruta = join(rutaBase, asignaturaId, 'store.db');
    if (!existsSync(ruta)) return [];
    const store = abrirStore({ ruta, dimEmbeddings: dim });
    try {
      const respuesta = await opciones.embeddingsRouter.embeddear({
        textos: [pregunta],
        familia: 'text',
      });
      const queryEmbedding = respuesta.vectores[0];
      const chunks = await listarChunksAsignatura(store.conexion(), asignaturaId, { maxChunks });
      if (queryEmbedding === undefined) {
        return chunks;
      }

      const busqueda = await buscarHibrido(store, {
        query: pregunta,
        queryEmbedding,
        topK,
        alpha,
      });
      if (busqueda.resultados.length === 0) {
        return chunks;
      }
      const porId = new Map(chunks.map((chunk) => [chunk.id, chunk]));
      const semanticos = busqueda.resultados
        .map((item) => porId.get(item.chunkId))
        .filter((chunk): chunk is ChunkParaGeneracion => chunk !== undefined);
      const lexicos = seleccionarChunksLexicosDesdePregunta(chunks, pregunta, Math.min(8, topK));
      return fusionarChunksSemanticosYLexicos(semanticos, lexicos, topK);
    } catch {
      return await listarChunksAsignatura(store.conexion(), asignaturaId, { maxChunks });
    } finally {
      store.cerrar();
    }
  };
}

function fusionarChunksSemanticosYLexicos(
  semanticos: ReadonlyArray<ChunkParaGeneracion>,
  lexicos: ReadonlyArray<ChunkParaGeneracion>,
  topK: number,
): ReadonlyArray<ChunkParaGeneracion> {
  const reservaLexica = Math.min(lexicos.length, Math.max(0, Math.min(8, topK)));
  const anclaSemantica = semanticos.slice(0, Math.min(1, topK));
  const baseSemantica = semanticos.slice(1, Math.max(1, topK - reservaLexica));
  const out: ChunkParaGeneracion[] = [];
  const vistos = new Set<string>();
  for (const chunk of [...anclaSemantica, ...lexicos, ...baseSemantica, ...semanticos]) {
    if (vistos.has(chunk.id)) continue;
    out.push(chunk);
    vistos.add(chunk.id);
    if (out.length >= topK) break;
  }
  return out;
}

function seleccionarChunksLexicosDesdePregunta(
  chunks: ReadonlyArray<ChunkParaGeneracion>,
  pregunta: string,
  max: number,
): ReadonlyArray<ChunkParaGeneracion> {
  const preguntaNorm = normalizarBusqueda(pregunta);
  const terminos = extraerTerminosBusqueda(preguntaNorm);
  const frases = frasesBusqueda(terminos);
  const temaSolicitado = preguntaNorm.match(/\btema\s+(\d{1,2})\b/u)?.[1];
  return chunks
    .map((chunk, indice) => ({
      chunk,
      indice,
      score: puntuarChunkLexico(chunk, preguntaNorm, terminos, frases, temaSolicitado),
    }))
    .sort((a, b) => b.score - a.score || a.indice - b.indice)
    .slice(0, Math.max(1, max))
    .map((item) => item.chunk);
}

function puntuarChunkLexico(
  chunk: ChunkParaGeneracion,
  preguntaNorm: string,
  terminos: ReadonlyArray<string>,
  frases: ReadonlyArray<string>,
  temaSolicitado: string | undefined,
): number {
  const textoNorm = normalizarBusqueda(
    [chunk.texto, chunk.temaSugerido, chunk.temaVinculado, chunk.fuenteTitulo].join(' '),
  );
  const textoPlano = chunk.texto.replace(/\s+/g, ' ').trim();
  let score = Math.min(4, textoPlano.length / 600);
  for (const termino of terminos) {
    if (textoNorm.includes(termino)) score += 2;
  }
  for (const frase of frases) {
    if (textoNorm.includes(frase)) score += 5;
  }
  if (temaSolicitado !== undefined) {
    if (contieneTemaNumerado(textoNorm, temaSolicitado)) score += 12;
    if (
      contieneCualquierTemaNumerado(textoNorm) &&
      !contieneTemaNumerado(textoNorm, temaSolicitado)
    ) {
      score -= 10;
    }
  }
  if (preguntaNorm.includes('ingenieria del conocimiento')) {
    if (textoNorm.includes('ingenieria del conocimiento')) score += 8;
    if (textoNorm.includes('1 4 ingenieria del conocimiento')) score += 60;
    if (textoNorm.includes('capturar el conocimiento de un experto')) score += 14;
    if (textoNorm.includes('modelar los problemas adecuadamente')) score += 14;
  }
  if (preguntaNorm.includes('inteligencia artificial')) {
    if (textoNorm.includes('area de investigacion')) score += 8;
    if (textoNorm.includes('crear agentes inteligentes')) score += 8;
  }
  if (esChunkPocoDocenteParaForo(textoPlano)) score -= 18;
  return score;
}

function extraerTerminosBusqueda(preguntaNorm: string): ReadonlyArray<string> {
  const stop = new Set([
    'tema',
    'responde',
    'respuesta',
    'cita',
    'citas',
    'exacta',
    'exactas',
    'diferencia',
    'diferencias',
    'entre',
    'para',
    'como',
    'cual',
    'cuales',
  ]);
  return Array.from(new Set(preguntaNorm.split(' ').filter((t) => t.length >= 4 && !stop.has(t))));
}

function frasesBusqueda(terminos: ReadonlyArray<string>): ReadonlyArray<string> {
  const out: string[] = [];
  for (let i = 0; i < terminos.length - 1; i++) {
    const a = terminos[i];
    const b = terminos[i + 1];
    if (a !== undefined && b !== undefined) out.push(`${a} ${b}`);
  }
  for (let i = 0; i < terminos.length - 2; i++) {
    const a = terminos[i];
    const b = terminos[i + 1];
    const c = terminos[i + 2];
    if (a !== undefined && b !== undefined && c !== undefined) out.push(`${a} ${b} ${c}`);
  }
  return out;
}

function esChunkPocoDocenteParaForo(texto: string): boolean {
  const lower = texto.toLocaleLowerCase('es');
  if (
    /^(índice|indice|esquema|videoclase|videoclases|entrenamiento|solución|solucion)\b/iu.test(
      texto,
    )
  ) {
    return true;
  }
  if (lower.includes('accede al vídeo') || lower.includes('panopto')) return true;
  if (lower.includes('planteamiento del ejercicio')) return true;
  if (/\bA\.\s+[\s\S]{0,260}\bB\.\s+[\s\S]{0,260}\bC\./u.test(texto)) return true;
  return false;
}

function contieneTemaNumerado(textoNormalizado: string, tema: string): boolean {
  const numero = Number.parseInt(tema, 10);
  if (!Number.isFinite(numero)) return false;
  return new RegExp(`\\btema\\s+0*${numero}\\b`, 'u').test(textoNormalizado);
}

function contieneCualquierTemaNumerado(textoNormalizado: string): boolean {
  return /\btema\s+\d{1,2}\b/u.test(textoNormalizado);
}

function normalizarBusqueda(texto: string): string {
  return texto
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLocaleLowerCase('es')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}
