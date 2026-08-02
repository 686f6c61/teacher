/**
 * @module @uni-686f6c61/teacher/commands
 *
 * Whitelist estática de handlers (`Map<NombreComando, Entry>`).
 * Cierra TM-SLASH-06 (dispatcher): la cadena del YAML se usa **solo**
 * como clave de lookup. Imports estáticos, sin eval, sin require
 * dinámico construido, sin VM, sin Function-from-string.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { ErrorTipado } from '@uni-686f6c61/core';
import * as YAML from 'yaml';
import {
  leerCursoActual,
  leerIdiomaSalidaCurso,
  rutaBaseAsignaturas,
} from '../lib/course-runtime.js';
import { type IdiomaSalida, normalizarIdiomaSalida } from '../lib/idioma-salida.js';
import { resolverPathSeguro } from '../lib/paths.js';
import { existePerfil, leerPerfil, obtenerRutaPerfil } from '../lib/profile.js';
import type { NombreComando } from '../lib/workflows-schema.js';
import { NOMBRES_COMANDO_VALIDOS } from '../lib/workflows-schema.js';
import { calidadPuro } from './calidad.js';
import { ejecutarConTraduccion, type ResultadoHandler } from './comun.js';
import { configCheckPuro, configPuro } from './config.js';
import type { Dependencias } from './dependencias.js';
import { doctorPuro } from './doctor.js';
import {
  type ArgsCorrect,
  type ArgsGenerate,
  type ArgsRubric,
  correctPuro,
  generatePuro,
  rubricPuro,
} from './handlers-f11.js';
import { type ArgsExportarHandler, type ArgsForo, exportarPuro, foroPuro } from './handlers-f13.js';
import {
  bibliografiaPuro,
  bindCalendarPuro,
  costPuro,
  exportCalendarPuro,
  exportDocxPuro,
  exportHtmlPuro,
  exportIcsPuro,
  exportLatexPuro,
  exportMdPuro,
  exportMoodlePuro,
  exportPdfPuro,
  gapsPuro,
  generarBancoAnalogiasPuro,
  generarCasoPuro,
  generarDiapositivasPuro,
  generarEjemplosContraejemplosPuro,
  generarErroresFrecuentesPuro,
  generarFichaActividadPuro,
  generarIntroductorTemaPuro,
  generarLaboratorioPuro,
  generarMatrizCompetenciasPuro,
  generarPracticaPuro,
  generarPreguntasDinamizarPuro,
  generarSimuladorPuro,
  generarTicketSalidaPuro,
  generarVocabularioPuro,
  grafoConceptualPuro,
  grafoCursoPuro,
  prepararTemaPuro,
  proposeTopicsPuro,
  reindexPuro,
  reviewTopicsPuro,
  verificarRefsPuro,
  verifySourcesPuro,
  visorRagPuro,
} from './handlers-genericos.js';
import { escribirHtmlMarkdownAlLado } from './helpers-salida.js';
import { ingestPuro } from './ingest.js';
import { onboardPuro } from './onboard.js';
import type { ArgsSetup } from './setup.js';
import { ejecutarSetupHandler } from './setup.js';
import { construirArgsSetupDesdeFlags } from './setup-flags.js';
import { statusPuro } from './status.js';

/**
 * Firma compartida. Recibe argumentos ya parseados y las dependencias
 * inyectadas; devuelve un `ResultadoHandler` (nunca lanza).
 */
export type HandlerPuro = (
  args: Readonly<Record<string, unknown>>,
  deps: Dependencias,
) => Promise<ResultadoHandler>;

// Tipado interno: cada entry adapta los args específicos del handler.
type Entry = (
  args: Readonly<Record<string, unknown>>,
  deps: Dependencias,
) => Promise<ResultadoHandler>;

function adaptarRuta(
  fn: (a: { ruta: string; baseDir: string }, d: Dependencias) => Promise<ResultadoHandler>,
): Entry {
  return (args, deps) => {
    const ruta =
      leerString(args, 'ruta') ??
      leerString(args, 'artefactoPath') ??
      leerString(args, 'origen') ??
      leerString(args, 'id') ??
      '';
    const baseDir = typeof args['baseDir'] === 'string' ? args['baseDir'] : process.cwd();
    return fn({ ...args, ruta, baseDir }, deps);
  };
}

function adaptarTema(
  fn: (a: { tema: string }, d: Dependencias) => Promise<ResultadoHandler>,
): Entry {
  return (args, deps) => {
    const tema = typeof args['tema'] === 'string' ? args['tema'] : '';
    return fn({ ...args, tema }, deps);
  };
}

function adaptarId(fn: (a: { id: string }, d: Dependencias) => Promise<ResultadoHandler>): Entry {
  return (args, deps) => {
    const id =
      leerString(args, 'id') ??
      leerString(args, 'artefactoPath') ??
      leerString(args, 'artefacto') ??
      leerString(args, 'ruta') ??
      leerString(args, 'origen') ??
      '';
    return fn({ ...args, id }, deps);
  };
}

function adaptarVoid(
  fn: (a: Readonly<Record<string, never>>, d: Dependencias) => Promise<ResultadoHandler>,
): Entry {
  return (args, deps) => fn(args as Readonly<Record<string, never>>, deps);
}

function leerString(args: Readonly<Record<string, unknown>>, clave: string): string | undefined {
  const valor = args[clave];
  return typeof valor === 'string' ? valor : undefined;
}

function leerNumero(args: Readonly<Record<string, unknown>>, clave: string): number | undefined {
  const valor = args[clave];
  if (typeof valor === 'number') return valor;
  if (typeof valor !== 'string' || valor.trim().length === 0) return undefined;
  const numero = Number(valor);
  return Number.isFinite(numero) ? numero : Number.NaN;
}

function leerListaStrings(
  args: Readonly<Record<string, unknown>>,
  clave: string,
): ReadonlyArray<string> | undefined {
  const valor = args[clave];
  if (Array.isArray(valor)) return valor.filter((v): v is string => typeof v === 'string');
  if (typeof valor !== 'string') return undefined;
  return valor
    .split(',')
    .map((v) => v.trim())
    .filter((v) => v.length > 0);
}

function flagActivado(valor: unknown): boolean {
  return valor === true || valor === '' || valor === 'true' || valor === '1';
}

function quiereHtmlCli(args: Readonly<Record<string, unknown>>): boolean {
  const formato = leerString(args, 'formato')?.toLocaleLowerCase('es') ?? '';
  return (
    args['html'] === true ||
    args['exportHtml'] === true ||
    args['withHtml'] === true ||
    formato === 'html' ||
    formato === 'md+html'
  );
}

function leerPresentacionArgs(args: Readonly<Record<string, unknown>>):
  | {
      readonly institucion?: string;
      readonly docente?: string;
      readonly materia?: string;
    }
  | undefined {
  const objeto = args['presentacion'];
  const desdeObjeto =
    objeto !== null && typeof objeto === 'object' && !Array.isArray(objeto)
      ? (objeto as Readonly<Record<string, unknown>>)
      : {};
  const institucion = leerString(args, 'institucion') ?? leerString(desdeObjeto, 'institucion');
  const docente = leerString(args, 'docente') ?? leerString(desdeObjeto, 'docente');
  const materia = leerString(args, 'materia') ?? leerString(desdeObjeto, 'materia');
  const presentacion = {
    ...(institucion !== undefined ? { institucion } : {}),
    ...(docente !== undefined ? { docente } : {}),
    ...(materia !== undefined ? { materia } : {}),
  };
  return Object.keys(presentacion).length > 0 ? presentacion : undefined;
}

function leerFormatoLab(args: Readonly<Record<string, unknown>>): 'md' | 'json' | undefined {
  const formato = leerString(args, 'formato');
  if (formato === 'md' || formato === 'json') return formato;
  return undefined;
}

function leerIdiomaSalidaArgs(
  args: Readonly<Record<string, unknown>>,
  cwd = process.cwd(),
): IdiomaSalida {
  return (
    normalizarIdiomaSalida(args['idiomaSalida']) ??
    normalizarIdiomaSalida(args['idioma-salida']) ??
    normalizarIdiomaSalida(args['language']) ??
    leerIdiomaSalidaCurso(cwd)
  );
}

function numeroFinito(numero: number | undefined): number | undefined {
  return numero !== undefined && Number.isFinite(numero) ? numero : undefined;
}

function asignaturaCli(args: Readonly<Record<string, unknown>>, cwd: string): string {
  const explicita = leerString(args, 'asignaturaId');
  if (explicita !== undefined && explicita.trim().length > 0) return explicita.trim();
  if (!existsSync(join(cwd, 'course.config.yml'))) return '';
  return leerCursoActual(cwd).asignaturaId;
}

function normalizarPerfilStatus(
  valor: unknown,
): 'frontier' | 'nan' | 'ollama' | 'hybrid' | undefined {
  if (valor === 'frontier' || valor === 'nan' || valor === 'ollama' || valor === 'hybrid')
    return valor;
  return undefined;
}

function leerPerfilStatusDesdeCurso(
  cwd = process.cwd(),
): 'frontier' | 'nan' | 'ollama' | 'hybrid' | undefined {
  const rutaConfig = join(cwd, 'course.config.yml');
  if (!existsSync(rutaConfig)) return undefined;
  try {
    const doc = YAML.parse(readFileSync(rutaConfig, 'utf8')) as { readonly perfil?: unknown };
    return normalizarPerfilStatus(doc.perfil);
  } catch {
    return undefined;
  }
}

function leerPerfilStatusDesdePerfilGlobal(): 'frontier' | 'nan' | 'ollama' | 'hybrid' | undefined {
  const rutaPerfil = obtenerRutaPerfil();
  if (!existePerfil(rutaPerfil)) return undefined;
  try {
    const perfil = leerPerfil(rutaPerfil);
    const activos = Object.entries(perfil.proveedores)
      .filter(([, cfg]) => cfg?.activo === true)
      .map(([proveedor]) => proveedor);
    const tieneNan = activos.includes('nan');
    const tieneOllama = activos.includes('ollama-cloud');
    const tieneFrontier = activos.some((p) =>
      ['anthropic', 'openai', 'google', 'openrouter'].includes(p),
    );
    if (tieneNan) return 'nan';
    if (tieneFrontier && tieneOllama) return 'hybrid';
    if (tieneFrontier) return 'frontier';
    if (tieneOllama) return 'ollama';
    return undefined;
  } catch {
    return undefined;
  }
}

export function normalizarArgsGenerateDesdeCli(
  args: Readonly<Record<string, unknown>>,
  cwd = process.cwd(),
): ArgsGenerate {
  const tipos =
    leerListaStrings(args, 'tipos') ??
    ([
      'test_opcion_multiple',
      'pregunta_abierta',
      'problema_calculo',
      'ejercicio_codigo',
    ] as ArgsGenerate['tipos']);
  let out: ArgsGenerate = {
    asignaturaId: asignaturaCli(args, cwd),
    numEjercicios: leerNumero(args, 'numEjercicios') ?? Number.NaN,
    tipos: tipos as ArgsGenerate['tipos'],
    baseDir: leerString(args, 'baseDir') ?? cwd,
    idiomaSalida: leerIdiomaSalidaArgs(args, cwd),
    html: quiereHtmlCli(args),
  };
  const dificultadMin = leerNumero(args, 'dificultadMin');
  if (dificultadMin !== undefined) out = { ...out, dificultadMin };
  const dificultadMax = leerNumero(args, 'dificultadMax');
  if (dificultadMax !== undefined) out = { ...out, dificultadMax };
  const maxTokensSalida = leerNumero(args, 'maxTokensSalida');
  if (maxTokensSalida !== undefined) out = { ...out, maxTokensSalida };
  const timeoutMsPorEjercicio =
    leerNumero(args, 'timeoutMsPorEjercicio') ?? leerNumero(args, 'timeoutMs');
  if (timeoutMsPorEjercicio !== undefined) out = { ...out, timeoutMsPorEjercicio };
  const temaFiltro = leerString(args, 'temaFiltro');
  if (temaFiltro !== undefined) out = { ...out, temaFiltro };
  const outputPath = leerString(args, 'outputPath');
  if (outputPath !== undefined) out = { ...out, outputPath };
  const outputDir = leerString(args, 'outputDir');
  if (outputDir !== undefined) out = { ...out, outputDir };
  const formatoLeido = leerString(args, 'formato');
  const formato = formatoLeido === 'html' || formatoLeido === 'md+html' ? 'md' : formatoLeido;
  if (formato === 'md' || formato === 'json') out = { ...out, formato };
  if (
    flagActivado(args['requireLlm']) ||
    flagActivado(args['require-llm']) ||
    flagActivado(args['require_llm'])
  ) {
    out = { ...out, requireLlm: true };
  }
  return out;
}

interface ArgsLabCli {
  readonly asignaturaId: string;
  readonly tema: string;
  readonly temas: ReadonlyArray<string>;
  readonly baseDir: string;
  readonly outputPath?: string;
  readonly outputDir?: string;
  readonly formato?: 'md' | 'json';
  readonly html?: boolean;
  readonly idiomaSalida: IdiomaSalida;
  readonly maxTokensSalida?: number;
  readonly timeoutMs?: number;
  /** Si true, el fallo del LLM no degrada a plantilla determinista. */
  readonly requireLlm?: boolean;
}

const TIMEOUT_LAB_CLI_DEFECTO_MS = 60_000;

function normalizarArgsLabDesdeCli(
  args: Readonly<Record<string, unknown>>,
  cwd = process.cwd(),
): ArgsLabCli {
  const temasFlag = leerListaStrings(args, 'temas') ?? [];
  const temasPos = Array.isArray(args['temas'])
    ? args['temas'].filter((v): v is string => typeof v === 'string')
    : [];
  const tema = leerString(args, 'tema') ?? leerString(args, 'temaFiltro') ?? '';
  const temas = [...temasFlag, ...temasPos, ...(tema.length > 0 ? [tema] : [])];
  const outBase = {
    asignaturaId: asignaturaCli(args, cwd),
    tema,
    temas,
    baseDir: leerString(args, 'baseDir') ?? cwd,
    idiomaSalida: leerIdiomaSalidaArgs(args, cwd),
    html: quiereHtmlCli(args),
  };
  const outputPath = leerString(args, 'outputPath');
  const outputDir = leerString(args, 'outputDir');
  const formato = leerFormatoLab(args);
  const maxTokensSalida = numeroFinito(leerNumero(args, 'maxTokensSalida'));
  const timeoutMsLeido = numeroFinito(
    leerNumero(args, 'timeoutMs') ?? leerNumero(args, 'timeoutMsPorEjercicio'),
  );
  const timeoutMs = timeoutMsLeido ?? TIMEOUT_LAB_CLI_DEFECTO_MS;
  const requireLlm =
    flagActivado(args['requireLlm']) ||
    flagActivado(args['require-llm']) ||
    flagActivado(args['require_llm']);
  return {
    ...outBase,
    ...(outputPath !== undefined ? { outputPath } : {}),
    ...(outputDir !== undefined ? { outputDir } : {}),
    ...(formato !== undefined ? { formato } : {}),
    ...(maxTokensSalida !== undefined ? { maxTokensSalida } : {}),
    timeoutMs,
    ...(requireLlm ? { requireLlm: true } : {}),
  };
}

export function normalizarArgsRubricDesdeCli(
  args: Readonly<Record<string, unknown>>,
  cwd = process.cwd(),
): ArgsRubric {
  let out: ArgsRubric = {
    accion: (leerString(args, 'accion') ?? '') as ArgsRubric['accion'],
    asignaturaId: asignaturaCli(args, cwd),
    baseDir: leerString(args, 'baseDir') ?? cwd,
    html: quiereHtmlCli(args),
  };
  const id = leerString(args, 'id');
  if (id !== undefined) out = { ...out, id };
  const ficheroYaml = leerString(args, 'ficheroYaml');
  if (ficheroYaml !== undefined) out = { ...out, ficheroYaml };
  const descripcion = leerString(args, 'descripcion');
  if (descripcion !== undefined) out = { ...out, descripcion };
  const outputPath = leerString(args, 'outputPath');
  if (outputPath !== undefined) out = { ...out, outputPath };
  const maxTokensSalida = leerNumero(args, 'maxTokensSalida');
  if (maxTokensSalida !== undefined) out = { ...out, maxTokensSalida };
  const timeoutMs = leerNumero(args, 'timeoutMs');
  if (timeoutMs !== undefined) out = { ...out, timeoutMs };
  return out;
}

export function normalizarArgsCorrectDesdeCli(
  args: Readonly<Record<string, unknown>>,
  cwd = process.cwd(),
): ArgsCorrect {
  let out: ArgsCorrect = {
    asignaturaId: asignaturaCli(args, cwd),
    baseDir: leerString(args, 'baseDir') ?? cwd,
    html: quiereHtmlCli(args),
  };
  const carpetaPath =
    leerString(args, 'carpetaPath') ??
    leerString(args, 'carpeta') ??
    leerString(args, 'directorio') ??
    leerString(args, 'ruta');
  if (carpetaPath !== undefined) out = { ...out, carpetaPath };
  const entregaPath = leerString(args, 'entregaPath');
  if (entregaPath !== undefined) out = { ...out, entregaPath };
  const alumnoId = leerString(args, 'alumnoId');
  if (alumnoId !== undefined) out = { ...out, alumnoId };
  const ejercicioId = leerString(args, 'ejercicioId');
  if (ejercicioId !== undefined) out = { ...out, ejercicioId };
  const rubricId = leerString(args, 'rubricId');
  if (rubricId !== undefined) out = { ...out, rubricId };
  const rubricaPath = leerString(args, 'rubricaPath');
  if (rubricaPath !== undefined) out = { ...out, rubricaPath };
  const actividadPath = leerString(args, 'actividadPath');
  if (actividadPath !== undefined) out = { ...out, actividadPath };
  const descripcion = leerString(args, 'descripcion');
  if (descripcion !== undefined) out = { ...out, descripcion };
  const outputPath = leerString(args, 'outputPath');
  if (outputPath !== undefined) out = { ...out, outputPath };
  const formatoLeido = leerString(args, 'formato');
  const formato = formatoLeido === 'html' || formatoLeido === 'md+html' ? 'md' : formatoLeido;
  if (formato === 'md' || formato === 'json') out = { ...out, formato };
  const maxTokensCriterio = leerNumero(args, 'maxTokensCriterio');
  if (maxTokensCriterio !== undefined) out = { ...out, maxTokensCriterio };
  const maxTokensResumen = leerNumero(args, 'maxTokensResumen');
  if (maxTokensResumen !== undefined) out = { ...out, maxTokensResumen };
  const timeoutMs = leerNumero(args, 'timeoutMs');
  if (timeoutMs !== undefined) out = { ...out, timeoutMs };
  if (
    flagActivado(args['requireLlm']) ||
    flagActivado(args['require-llm']) ||
    flagActivado(args['require_llm'])
  ) {
    out = { ...out, requireLlm: true };
  }
  return out;
}

export function normalizarArgsForoDesdeCli(
  args: Readonly<Record<string, unknown>>,
  cwd = process.cwd(),
): ArgsForo {
  let out: ArgsForo = {
    asignaturaId: asignaturaCli(args, cwd),
    pregunta: leerString(args, 'pregunta') ?? '',
    idiomaSalida: leerIdiomaSalidaArgs(args, cwd),
    baseDir: leerString(args, 'baseDir') ?? cwd,
    html: quiereHtmlCli(args),
  };
  const outputPath = leerString(args, 'outputPath');
  if (outputPath !== undefined) out = { ...out, outputPath };
  const formatoLeido = leerString(args, 'formato');
  const formato = formatoLeido === 'html' || formatoLeido === 'md+html' ? 'md' : formatoLeido;
  if (formato === 'md' || formato === 'json') out = { ...out, formato };
  const maxChunksContexto = leerNumero(args, 'maxChunksContexto');
  if (maxChunksContexto !== undefined) out = { ...out, maxChunksContexto };
  const maxTokensSalida = leerNumero(args, 'maxTokensSalida');
  if (maxTokensSalida !== undefined) out = { ...out, maxTokensSalida };
  const timeoutMs = leerNumero(args, 'timeoutMs');
  if (timeoutMs !== undefined) out = { ...out, timeoutMs };
  if (
    flagActivado(args['requireLlm']) ||
    flagActivado(args['require-llm']) ||
    flagActivado(args['require_llm'])
  ) {
    out = { ...out, requireLlm: true };
  }
  return out;
}

/**
 * Adaptadores específicos de los 3 handlers F11-CLI. Construyen las
 * dependencias inyectables (driver LLM + cargadores) desde el
 * perfil global del profesor. El test path inyecta dependencias
 * directamente llamando a `generatePuro`/`rubricPuro`/`correctPuro`
 * sin pasar por este adaptador.
 */
function adaptarGenerate(): Entry {
  return async (args, _deps) => {
    const { crearDriverLlmDesdePerfil } = await import('../lib/llm-runtime.js');
    const { obtenerRutaPerfil } = await import('../lib/profile.js');
    const { cargadorChunksDesdeStore } = await import('../lib/llm-runtime.js');
    const r = crearDriverLlmDesdePerfil({ rutaPerfil: obtenerRutaPerfil() });
    const argsGen = normalizarArgsGenerateDesdeCli(args);
    return generatePuro(
      { ...argsGen, baseDir: argsGen.baseDir ?? process.cwd() },
      {
        driver: r.driver,
        modelo: r.modelo,
        cargadorChunks: cargadorChunksDesdeStore({
          rutaBaseAsignaturas: rutaBaseAsignaturas(argsGen.baseDir),
        }),
      },
    );
  };
}

function adaptarRubric(): Entry {
  return async (args, _deps) => {
    const { crearDriverLlmDesdePerfil } = await import('../lib/llm-runtime.js');
    const { obtenerRutaPerfil } = await import('../lib/profile.js');
    const r = crearDriverLlmDesdePerfil({ rutaPerfil: obtenerRutaPerfil() });
    const argsR = normalizarArgsRubricDesdeCli(args);
    return rubricPuro(
      { ...argsR, baseDir: argsR.baseDir ?? process.cwd() },
      {
        rutaBaseRubrics: rutaBaseAsignaturas(argsR.baseDir),
        driver: r.driver,
        modelo: r.modelo,
      },
    );
  };
}

function adaptarCorrect(): Entry {
  return async (args, _deps) => {
    const { crearDriverLlmDesdePerfil } = await import('../lib/llm-runtime.js');
    const { obtenerRutaPerfil } = await import('../lib/profile.js');
    const r = crearDriverLlmDesdePerfil({ rutaPerfil: obtenerRutaPerfil() });
    const argsC = normalizarArgsCorrectDesdeCli(args);
    return correctPuro(
      { ...argsC, baseDir: argsC.baseDir ?? process.cwd() },
      {
        rutaBaseRubrics: `${process.cwd()}/data/asignaturas`,
        driver: r.driver,
        modelo: r.modelo,
      },
    );
  };
}

/**
 * Adaptadores de los 2 handlers F13-CLI (`teacher:foro` y
 * `teacher:exportar`). Construyen las dependencias inyectables
 * desde el perfil global y desde el store de chunks de la
 * asignatura. Los tests llaman directamente a `foroPuro` /
 * `exportarPuro` con mocks.
 */
function adaptarForo(): Entry {
  return async (args, _deps) => {
    const { crearDriverLlmDesdePerfil, cargadorChunksSemanticoDesdeStore } = await import(
      '../lib/llm-runtime.js'
    );
    const { obtenerRutaPerfil } = await import('../lib/profile.js');
    const { crearEmbeddingsRouter } = await import('@uni-686f6c61/teacher-embeddings-router');
    const argsF = normalizarArgsForoDesdeCli(args);
    const r = crearDriverLlmDesdePerfil({ rutaPerfil: obtenerRutaPerfil() });
    // Router de embeddings local con Transformers.js (modelo por
    // defecto del proyecto: 384 dim). No requiere red ni API key.
    const embeddings = crearEmbeddingsRouter({
      asignaturaId: argsF.asignaturaId,
      backendTexto: 'paraphrase-multilingual-MiniLM-L12-v2',
    });
    return foroPuro(
      { ...argsF, baseDir: argsF.baseDir ?? process.cwd() },
      {
        driver: r.driver,
        modelo: r.modelo,
        embeddingsRouter: embeddings,
        cargadorChunks: cargadorChunksSemanticoDesdeStore({
          pregunta: argsF.pregunta,
          rutaBaseAsignaturas: rutaBaseAsignaturas(argsF.baseDir),
          embeddingsRouter: embeddings,
          topK: Math.min(512, Math.max((argsF.maxChunksContexto ?? 64) * 4, 128)),
        }),
      },
    );
  };
}

function adaptarExportar(): Entry {
  return async (args, _deps) => {
    let argsE: ArgsExportarHandler = {
      artefactoPath:
        leerString(args, 'artefactoPath') ??
        leerString(args, 'ruta') ??
        leerString(args, 'origen') ??
        leerString(args, 'id') ??
        '',
      formato: (leerString(args, 'formato') ?? '') as ArgsExportarHandler['formato'],
      baseDir: leerString(args, 'baseDir') ?? process.cwd(),
    };
    const outputPath = leerString(args, 'outputPath');
    if (outputPath !== undefined) argsE = { ...argsE, outputPath };
    return exportarPuro({ ...argsE, baseDir: argsE.baseDir ?? process.cwd() });
  };
}

function adaptarGenerarLaboratorio(): Entry {
  return async (args, deps) => {
    const argsLab = normalizarArgsLabDesdeCli(args);
    if (argsLab.asignaturaId.length === 0) {
      return generarLaboratorioPuro({ tema: argsLab.tema }, deps);
    }
    return ejecutarConTraduccion(async () => {
      const {
        auditarLaboratorios,
        exportarAuditoriaLaboratoriosMd,
        exportarLaboratorioMd,
        exportarLaboratoriosCompletosMd,
        generarLaboratorio,
        generarLaboratorioDeterminista,
      } = await import('@uni-686f6c61/teacher-lab');
      const { crearDriverLlmDesdePerfil, cargadorChunksDesdeStore } = await import(
        '../lib/llm-runtime.js'
      );
      const { obtenerRutaPerfil } = await import('../lib/profile.js');
      const r = crearDriverLlmDesdePerfil({ rutaPerfil: obtenerRutaPerfil() });
      const chunks = filtrarChunksLab(
        await cargadorChunksDesdeStore({
          rutaBaseAsignaturas: rutaBaseAsignaturas(argsLab.baseDir),
        })(argsLab.asignaturaId),
        argsLab.tema,
      );
      console.error(`[progreso] laboratorio ${argsLab.tema}`);
      const lab = await conFallbackLaboratorio(
        () =>
          conProgresoLaboratorio(
            argsLab.tema,
            generarLaboratorio({
              tema: argsLab.tema,
              chunks,
              driverLlm: r.driver,
              modelo: r.modelo,
              idiomaSalida: argsLab.idiomaSalida,
              ...(argsLab.maxTokensSalida !== undefined
                ? { maxTokensSalida: argsLab.maxTokensSalida }
                : {}),
              ...(argsLab.timeoutMs !== undefined ? { timeoutMs: argsLab.timeoutMs } : {}),
            }),
          ),
        (motivo) =>
          generarLaboratorioDeterminista({
            tema: argsLab.tema,
            chunks,
            motivoDegradado: motivo,
          }),
        argsLab.requireLlm === true,
      );
      console.error(
        `[progreso] laboratorio ${argsLab.tema} OK tokens=${String(lab.telemetria?.tokensEntrada ?? 0)}+${String(lab.telemetria?.tokensSalida ?? 0)} duracionMs=${String(lab.telemetria?.duracionMs ?? 0)}`,
      );
      const formato = argsLab.formato ?? 'md';
      const salida =
        formato === 'json'
          ? `${JSON.stringify({ laboratorio: lab }, null, 2)}\n`
          : exportarLaboratorioMd(lab);
      if (argsLab.outputDir !== undefined) {
        const dir = resolverPathSeguro(argsLab.outputDir, argsLab.baseDir);
        mkdirSync(dir, { recursive: true, mode: 0o755 });
        const mdPath = join(dir, '05-laboratorio.md');
        const jsonPath = join(dir, '05-laboratorio.json');
        const auditJsonPath = join(dir, '00-auditoria-laboratorios.json');
        const auditMdPath = join(dir, '00-auditoria-laboratorios.md');
        const completoPath = join(dir, 'laboratorios-completo.md');
        const auditoria = auditarLaboratorios([lab], 1);
        const markdownLab = exportarLaboratorioMd(lab);
        const markdownCompleto = exportarLaboratoriosCompletosMd([lab]);
        writeFileSync(mdPath, markdownLab, 'utf8');
        const htmlLabPath = escribirHtmlMarkdownAlLado(mdPath, markdownLab, {
          subtitulo: 'Laboratorio renderizado para revisión en navegador.',
        });
        writeFileSync(jsonPath, `${JSON.stringify({ laboratorio: lab }, null, 2)}\n`, 'utf8');
        writeFileSync(
          auditJsonPath,
          `${JSON.stringify({ auditoriaLaboratorios: auditoria }, null, 2)}\n`,
          'utf8',
        );
        writeFileSync(auditMdPath, exportarAuditoriaLaboratoriosMd(auditoria), 'utf8');
        writeFileSync(completoPath, markdownCompleto, 'utf8');
        const htmlCompletoPath = escribirHtmlMarkdownAlLado(completoPath, markdownCompleto, {
          subtitulo: 'Laboratorios por tema renderizados para revisión en navegador.',
        });
        return {
          rutaEscrita: dir,
          formato: 'laboratorio-pack',
          archivos: [
            mdPath,
            htmlLabPath,
            jsonPath,
            auditJsonPath,
            auditMdPath,
            completoPath,
            htmlCompletoPath,
          ],
        };
      }
      if (argsLab.outputPath !== undefined) {
        const ruta = resolverPathSeguro(argsLab.outputPath, argsLab.baseDir);
        mkdirSync(dirname(ruta), { recursive: true, mode: 0o755 });
        writeFileSync(ruta, salida, 'utf8');
        if (formato === 'md') {
          const htmlPath = escribirHtmlMarkdownAlLado(ruta, salida, {
            subtitulo: 'Laboratorio renderizado para revisión en navegador.',
          });
          return { rutaEscrita: ruta, formato: 'md+html', htmlPath };
        }
        return { rutaEscrita: ruta, formato };
      }
      return salida;
    });
  };
}

function adaptarGenerarPractica(): Entry {
  return async (args, deps) => {
    const argsLab = normalizarArgsLabDesdeCli(args);
    if (argsLab.asignaturaId.length === 0) {
      return generarPracticaPuro({ temas: argsLab.temas }, deps);
    }
    return ejecutarConTraduccion(async () => {
      const {
        auditarLaboratorios,
        exportarAuditoriaLaboratoriosMd,
        exportarIndiceLaboratoriosMd,
        exportarLaboratorioMd,
        exportarLaboratoriosCompletosMd,
        generarLaboratorio,
        generarLaboratorioDeterminista,
      } = await import('@uni-686f6c61/teacher-lab');
      const { crearDriverLlmDesdePerfil, cargadorChunksDesdeStore } = await import(
        '../lib/llm-runtime.js'
      );
      const { obtenerRutaPerfil } = await import('../lib/profile.js');
      const r = crearDriverLlmDesdePerfil({ rutaPerfil: obtenerRutaPerfil() });
      const temas = argsLab.temas.length > 0 ? argsLab.temas : [argsLab.tema];
      const todosChunks = await cargadorChunksDesdeStore({
        rutaBaseAsignaturas: rutaBaseAsignaturas(argsLab.baseDir),
      })(argsLab.asignaturaId);
      const dir =
        argsLab.outputDir !== undefined
          ? resolverPathSeguro(argsLab.outputDir, argsLab.baseDir)
          : undefined;
      const archivos: string[] = [];
      if (dir !== undefined) mkdirSync(dir, { recursive: true, mode: 0o755 });
      const laboratorios = [];
      for (const tema of temas) {
        const chunks = filtrarChunksLab(todosChunks, tema);
        console.error(`[progreso] laboratorio ${tema}`);
        const lab = await conFallbackLaboratorio(
          () =>
            conProgresoLaboratorio(
              tema,
              generarLaboratorio({
                tema,
                chunks,
                driverLlm: r.driver,
                modelo: r.modelo,
                idiomaSalida: argsLab.idiomaSalida,
                ...(argsLab.maxTokensSalida !== undefined
                  ? { maxTokensSalida: argsLab.maxTokensSalida }
                  : {}),
                ...(argsLab.timeoutMs !== undefined ? { timeoutMs: argsLab.timeoutMs } : {}),
              }),
            ),
          (motivo) => generarLaboratorioDeterminista({ tema, chunks, motivoDegradado: motivo }),
          argsLab.requireLlm === true,
        );
        laboratorios.push(lab);
        console.error(
          `[progreso] laboratorio ${tema} OK tokens=${String(lab.telemetria?.tokensEntrada ?? 0)}+${String(lab.telemetria?.tokensSalida ?? 0)} duracionMs=${String(lab.telemetria?.duracionMs ?? 0)}`,
        );
        if (dir !== undefined) {
          const base = `lab-${String(laboratorios.length).padStart(2, '0')}`;
          const mdPath = join(dir, `${base}.md`);
          const jsonPath = join(dir, `${base}.json`);
          const markdownLab = exportarLaboratorioMd(lab);
          writeFileSync(mdPath, markdownLab, 'utf8');
          const htmlLabPath = escribirHtmlMarkdownAlLado(mdPath, markdownLab, {
            subtitulo: 'Laboratorio del pack renderizado para revisión en navegador.',
          });
          writeFileSync(jsonPath, `${JSON.stringify({ laboratorio: lab }, null, 2)}\n`, 'utf8');
          archivos.push(mdPath, htmlLabPath, jsonPath);
        }
      }
      if (dir !== undefined) {
        const auditoria = auditarLaboratorios(laboratorios, temas.length);
        const indice = exportarIndiceLaboratoriosMd(laboratorios);
        const indicePath = join(dir, '00-indice-practicas.md');
        const auditJsonPath = join(dir, '00-auditoria-laboratorios.json');
        const auditMdPath = join(dir, '00-auditoria-laboratorios.md');
        const completoPath = join(dir, 'laboratorios-completo.md');
        writeFileSync(indicePath, indice, 'utf8');
        const indiceHtmlPath = escribirHtmlMarkdownAlLado(indicePath, indice, {
          subtitulo: 'Índice de laboratorios renderizado para revisión en navegador.',
        });
        writeFileSync(
          auditJsonPath,
          `${JSON.stringify({ auditoriaLaboratorios: auditoria }, null, 2)}\n`,
          'utf8',
        );
        writeFileSync(auditMdPath, exportarAuditoriaLaboratoriosMd(auditoria), 'utf8');
        const completoMarkdown = exportarLaboratoriosCompletosMd(
          laboratorios,
          'Laboratorios por tema',
        );
        writeFileSync(completoPath, completoMarkdown, 'utf8');
        const completoHtmlPath = escribirHtmlMarkdownAlLado(completoPath, completoMarkdown, {
          subtitulo: 'Laboratorios por tema renderizados para revisión en navegador.',
        });
        archivos.push(
          indicePath,
          indiceHtmlPath,
          auditJsonPath,
          auditMdPath,
          completoPath,
          completoHtmlPath,
        );
        return { rutaEscrita: dir, formato: 'practica-pack', archivos };
      }
      const markdownCompleto = exportarLaboratoriosCompletosMd(
        laboratorios,
        'Laboratorios por tema',
      );
      if (argsLab.outputPath !== undefined) {
        const ruta = resolverPathSeguro(argsLab.outputPath, argsLab.baseDir);
        mkdirSync(dirname(ruta), { recursive: true, mode: 0o755 });
        writeFileSync(ruta, markdownCompleto, 'utf8');
        const htmlPath = escribirHtmlMarkdownAlLado(ruta, markdownCompleto, {
          subtitulo: 'Laboratorios por tema renderizados para revisión en navegador.',
        });
        return { rutaEscrita: ruta, formato: 'md+html', htmlPath };
      }
      return markdownCompleto;
    });
  };
}

function filtrarChunksLab<
  T extends {
    readonly temaSugerido?: string;
    readonly temaVinculado?: string;
    readonly fuenteTitulo?: string;
    readonly fuenteRuta?: string;
  },
>(chunks: ReadonlyArray<T>, tema: string): ReadonlyArray<T> {
  if (tema.trim().length === 0) return chunks;
  const filtro = normalizarTextoLab(tema);
  const filtroTemaNumerico = /^tema \d+$/u.test(filtro) ? ` ${filtro} ` : undefined;
  if (filtroTemaNumerico !== undefined) {
    const porFuente = chunks.filter((chunk) =>
      camposFuenteChunkLab(chunk).some((campo) => ` ${campo} `.includes(filtroTemaNumerico)),
    );
    if (porFuente.length > 0) return porFuente;
  }
  return chunks.filter((chunk) => {
    const campos = camposBusquedaChunkLab(chunk);
    if (filtroTemaNumerico !== undefined) {
      return campos.some((campo) => ` ${campo} `.includes(filtroTemaNumerico));
    }
    return campos.some((campo) => campo.includes(filtro));
  });
}

function camposFuenteChunkLab(chunk: {
  readonly fuenteTitulo?: string;
  readonly fuenteRuta?: string;
  readonly temaSugerido?: string;
}): readonly string[] {
  return [chunk.fuenteTitulo, chunk.fuenteRuta, chunk.temaSugerido]
    .filter((campo): campo is string => typeof campo === 'string' && campo.trim().length > 0)
    .map(normalizarTextoLab);
}

function camposBusquedaChunkLab(chunk: {
  readonly temaSugerido?: string;
  readonly temaVinculado?: string;
  readonly fuenteTitulo?: string;
  readonly fuenteRuta?: string;
}): readonly string[] {
  return [chunk.temaSugerido, chunk.temaVinculado, chunk.fuenteTitulo, chunk.fuenteRuta]
    .filter((campo): campo is string => typeof campo === 'string' && campo.trim().length > 0)
    .map(normalizarTextoLab);
}

function normalizarTextoLab(texto: string): string {
  return texto
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLocaleLowerCase('es')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

async function conProgresoLaboratorio<T>(tema: string, tarea: Promise<T>): Promise<T> {
  const inicio = Date.now();
  const intervalo = setInterval(() => {
    const segundos = Math.round((Date.now() - inicio) / 1000);
    console.error(`[progreso] laboratorio ${tema} sigue generando (${String(segundos)}s)`);
  }, 20_000);
  try {
    return await tarea;
  } finally {
    clearInterval(intervalo);
  }
}

async function conFallbackLaboratorio<T>(
  generar: () => Promise<T>,
  fallback: (motivo: string) => T,
  requireLlm = false,
): Promise<T> {
  const { conFallbackArtefacto } = await import('../lib/fallback-material.js');
  return conFallbackArtefacto(generar, fallback, {
    etiqueta: 'laboratorio',
    requireLlm,
  });
}

/**
 * Whitelist estática: una entrada por nombre declarado en
 * `NOMBRES_COMANDO_VALIDOS`. Sin lookups dinámicos basados en cadenas
 * externas. La clave es `NombreComando` y cualquier comando nuevo debe
 * añadirse aquí, al schema y a los tests del catálogo.
 */
export const HANDLERS: ReadonlyMap<NombreComando, Entry> = new Map<NombreComando, Entry>([
  [
    'teacher:ingest',
    (args, deps) => {
      const origen = typeof args['origen'] === 'string' ? args['origen'] : '';
      const baseDir = typeof args['baseDir'] === 'string' ? args['baseDir'] : process.cwd();
      const asignaturaId =
        typeof args['asignaturaId'] === 'string' ? args['asignaturaId'] : undefined;
      return ingestPuro(
        {
          origen,
          baseDir,
          ...(asignaturaId !== undefined ? { asignaturaId } : {}),
        },
        deps,
      );
    },
  ],
  ['teacher:reindex', adaptarVoid(reindexPuro)],
  ['teacher:propose-topics', adaptarVoid(proposeTopicsPuro)],
  ['teacher:review-topics', adaptarVoid(reviewTopicsPuro)],
  ['teacher:bind-calendar', adaptarRuta(bindCalendarPuro)],
  ['teacher:export-calendar', adaptarVoid(exportCalendarPuro)],
  ['teacher:gaps', adaptarVoid(gapsPuro)],
  ['teacher:verify-sources', adaptarVoid(verifySourcesPuro)],
  ['teacher:preparar-tema', adaptarTema(prepararTemaPuro)],
  ['teacher:generar-vocabulario', adaptarTema(generarVocabularioPuro)],
  ['teacher:caso', adaptarTema(generarCasoPuro)],
  ['teacher:introductor-tema', adaptarTema(generarIntroductorTemaPuro)],
  ['teacher:diapositivas', adaptarTema(generarDiapositivasPuro)],
  ['teacher:ficha-actividad', adaptarTema(generarFichaActividadPuro)],
  ['teacher:preguntas-dinamizar', adaptarTema(generarPreguntasDinamizarPuro)],
  ['teacher:simulador', adaptarTema(generarSimuladorPuro)],
  ['teacher:errores-frecuentes', adaptarTema(generarErroresFrecuentesPuro)],
  ['teacher:ejemplos-contraejemplos', adaptarTema(generarEjemplosContraejemplosPuro)],
  ['teacher:ticket-salida', adaptarTema(generarTicketSalidaPuro)],
  ['teacher:banco-analogias', adaptarTema(generarBancoAnalogiasPuro)],
  ['teacher:matriz-competencias', adaptarTema(generarMatrizCompetenciasPuro)],
  ['teacher:generar-practica', adaptarGenerarPractica()],
  ['teacher:generar-laboratorio', adaptarGenerarLaboratorio()],
  ['teacher:bibliografia', adaptarTema(bibliografiaPuro)],
  ['teacher:verificar-refs', adaptarRuta(verificarRefsPuro)],
  ['teacher:grafo-conceptual', adaptarTema(grafoConceptualPuro)],
  ['teacher:grafo-curso', adaptarVoid(grafoCursoPuro)],
  ['teacher:export-md', adaptarId(exportMdPuro)],
  ['teacher:export-latex', adaptarId(exportLatexPuro)],
  ['teacher:export-pdf', adaptarId(exportPdfPuro)],
  ['teacher:export-docx', adaptarId(exportDocxPuro)],
  ['teacher:export-html', adaptarId(exportHtmlPuro)],
  ['teacher:visor-rag', adaptarVoid(visorRagPuro)],
  ['teacher:export-moodle', adaptarTema(exportMoodlePuro)],
  ['teacher:export-ics', adaptarId(exportIcsPuro)],
  [
    'teacher:config',
    (args, deps) => {
      void deps;
      const rutaConfig =
        typeof args['rutaConfig'] === 'string'
          ? args['rutaConfig']
          : `${process.cwd()}/course.config.yml`;
      if (args['check'] === true || args['check'] === 'true') {
        return configCheckPuro(rutaConfig);
      }
      const clave = typeof args['clave'] === 'string' ? args['clave'] : '';
      const valor = typeof args['valor'] === 'string' ? args['valor'] : '';
      return configPuro({ clave, valor, rutaConfig });
    },
  ],
  ['teacher:cost', adaptarVoid(costPuro)],
  ['teacher:doctor', (args, _deps) => doctorPuro(args as Record<string, unknown>)],
  ['teacher:calidad', (args, _deps) => calidadPuro(args as Record<string, unknown>)],
  [
    'teacher:status',
    (args, _deps) => {
      const perfil =
        normalizarPerfilStatus(args['perfil']) ??
        leerPerfilStatusDesdeCurso() ??
        leerPerfilStatusDesdePerfilGlobal() ??
        'ollama';
      return statusPuro({ perfil }) as Promise<ResultadoHandler>;
    },
  ],
  [
    'teacher:onboard',
    (args, _deps) => {
      const asignaturaId =
        typeof args['asignaturaId'] === 'string' ? args['asignaturaId'] : 'curso';
      const asignaturaNombre =
        typeof args['asignaturaNombre'] === 'string' ? args['asignaturaNombre'] : 'Curso';
      // Sin --perfil: se deja undefined y se infiere desde el perfil global
      // (setup). Antes se forzaba 'ollama' y nunca se leía profile.yml.
      const perfil =
        args['perfil'] === 'frontier' ||
        args['perfil'] === 'nan' ||
        args['perfil'] === 'ollama' ||
        args['perfil'] === 'hybrid'
          ? args['perfil']
          : undefined;
      const rutaConfig =
        typeof args['rutaConfig'] === 'string'
          ? args['rutaConfig']
          : `${process.cwd()}/course.config.yml`;
      // Solo se inyecta el perfil global si existe (o si el caller lo fuerza).
      // Si no hay setup previo y sí hay --perfil, se usa el camino retrocompatible.
      const rutaPerfilSolicitada =
        typeof args['rutaPerfilGlobal'] === 'string'
          ? args['rutaPerfilGlobal']
          : obtenerRutaPerfil();
      const rutaPerfilGlobal = existePerfil(rutaPerfilSolicitada)
        ? rutaPerfilSolicitada
        : typeof args['rutaPerfilGlobal'] === 'string'
          ? args['rutaPerfilGlobal']
          : undefined;
      const cancelar = args['cancelar'] === true;
      const presentacion = leerPresentacionArgs(args);
      const idiomaSalida = leerIdiomaSalidaArgs(args);
      return onboardPuro({
        asignaturaId,
        asignaturaNombre,
        ...(perfil !== undefined ? { perfil } : {}),
        rutaConfig,
        ...(rutaPerfilGlobal !== undefined ? { rutaPerfilGlobal } : {}),
        cancelar,
        idiomaSalida,
        ...(presentacion !== undefined ? { presentacion } : {}),
      });
    },
  ],
  [
    'teacher:setup',
    async (args, _deps) => {
      // El dispatcher recibe args como Record<string, unknown>. Hacemos
      // un cast defensivo: el schema zod dentro del handler vuelve a
      // validar todo. Si los datos no son consistentes, el handler
      // devuelve SLASH_ARG_INVALIDO sin lanzar.
      // `--proveedor`/`--modelo` activan el modo no interactivo con la
      // clave leída de la variable de entorno del proveedor (B4).
      let argsSetup: ArgsSetup;
      try {
        argsSetup = construirArgsSetupDesdeFlags(args as Record<string, unknown>, process.env);
      } catch (e: unknown) {
        return ejecutarConTraduccion(async () => {
          throw e;
        });
      }
      return ejecutarSetupHandler(argsSetup);
    },
  ],
  ['teacher:generar', adaptarGenerate()],
  ['teacher:rubrica', adaptarRubric()],
  ['teacher:evaluar', adaptarCorrect()],
  ['teacher:foro', adaptarForo()],
  ['teacher:exportar', adaptarExportar()],
]);

/**
 * Devuelve el handler asociado al `nombre` si está en la whitelist.
 * Lanza `SLASH_COMANDO_DESCONOCIDO` si no.
 */
export function obtenerHandler(nombre: string): Entry {
  // Defensa en profundidad: aunque NOMBRES_COMANDO_VALIDOS sea readonly,
  // re-checkeamos contra el `Map`. El cast a `NombreComando` se hace solo
  // tras pasar el `includes` con el array tipado de la whitelist.
  if (!(NOMBRES_COMANDO_VALIDOS as readonly string[]).includes(nombre)) {
    throw new ErrorTipado({
      codigo: 'SLASH_COMANDO_DESCONOCIDO',
      mensaje: `El comando "${nombre}" no existe.`,
    });
  }
  const fn = HANDLERS.get(nombre as NombreComando);
  if (fn === undefined) {
    throw new ErrorTipado({
      codigo: 'SLASH_COMANDO_DESCONOCIDO',
      mensaje: `El comando "${nombre}" no está registrado.`,
    });
  }
  return fn;
}

export { configPuro } from './config.js';
export type {
  ArgsCorrect,
  ArgsGenerate,
  ArgsRubric,
  DepsCorrect,
  DepsGenerate,
  DepsRubric,
} from './handlers-f11.js';
export {
  correctPuro,
  generatePuro,
  rubricPuro,
} from './handlers-f11.js';
export type { ArgsExportarHandler, ArgsForo, DepsForo } from './handlers-f13.js';
export { exportarPuro, foroPuro } from './handlers-f13.js';
export { ingestPuro } from './ingest.js';
export { onboardPuro } from './onboard.js';
export type { ArgsSetup, DatosNoInteractivos } from './setup.js';
export { ejecutarSetupHandler } from './setup.js';
export { statusPuro } from './status.js';
