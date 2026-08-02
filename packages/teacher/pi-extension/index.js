/**
 * Pi package entrypoint for @uni-686f6c61/teacher.
 *
 * Pi loads this file from package.json#pi.extensions when the package is
 * installed with:
 *
 *   pi install npm:@uni-686f6c61/teacher
 *
 * Keep this file in plain JavaScript so the published npm package can be
 * loaded without an extra build step inside Pi. The domain code lives in
 * ../dist and is produced by the normal package build.
 *
 * Security and packaging notes:
 * - This file never builds import paths from user input.
 * - It registers only commands present in NOMBRES_COMANDO_VALIDOS and HANDLERS.
 * - It does not call the shell, eval, Function, vm or dynamic require.
 * - Raw Pi command text is tokenized by teacher's own shell-free parser.
 * - Runtime dependencies must stay in package.json#dependencies because Pi
 *   installs packages with production dependencies.
 */

import { dependenciasProd } from '../dist/commands/dependencias-prod.js';
import { HANDLERS, obtenerHandler } from '../dist/commands/index.js';
import { parsearFlags, tokenizarLineaComando } from '../dist/lib/args.js';
import { CLI_TAGLINE, CLI_VERSION, GITHUB_OWNER, GITHUB_REPO } from '../dist/lib/branding.js';
import { NOMBRES_COMANDO_VALIDOS } from '../dist/lib/workflows-schema.js';

/**
 * Minimal shape of the Pi API used by this package.
 *
 * We intentionally keep this entrypoint free from a runtime import of
 * @earendil-works/pi-coding-agent. Pi provides the actual API object when it
 * loads the extension; avoiding that import means the package does not need a
 * Pi peer dependency just for types.
 *
 * @typedef {{
 *   registerCommand: (
 *     name: string,
 *     options: {
 *       description: string,
 *       handler: (args: string, ctx: PiCommandContext) => Promise<void> | void
 *     }
 *   ) => void
 * }} PiApi
 *
 * @typedef {{
 *   ui: {
 *     notify: (message: string, kind?: 'info' | 'success' | 'warning' | 'error') => void
 *   }
 * }} PiCommandContext
 *
 * @typedef {Record<string, boolean | string>} ParsedPiArgs
 */

const DESCRIPCIONES = Object.freeze({
  'teacher:setup': 'Configura proveedor, modelo y credenciales de teacher.',
  'teacher:onboard': 'Crea o selecciona una asignatura local.',
  'teacher:status': 'Comprueba instalación, credenciales e índice.',
  'teacher:config': 'Actualiza course.config.yml de forma validada.',
  'teacher:ingest': 'Ingiere PDFs, documentos, carpetas o URLs de temario.',
  'teacher:reindex': 'Vectoriza fragmentos pendientes del temario.',
  'teacher:propose-topics': 'Propone una taxonomía inicial del corpus.',
  'teacher:review-topics': 'Aplica la revisión humana de temas propuestos.',
  'teacher:bind-calendar': 'Vincula calendario y temas del curso.',
  'teacher:export-calendar': 'Exporta el calendario docente.',
  'teacher:gaps': 'Detecta huecos, prerrequisitos o sesiones sin tema.',
  'teacher:verify-sources': 'Audita citas y referencias usadas por artefactos.',
  'teacher:preparar-tema': 'Genera un guión docente verificado de un tema.',
  'teacher:generar-vocabulario': 'Genera vocabulario clave con referencias.',
  'teacher:generar-practica': 'Genera un pack de prácticas o laboratorios.',
  'teacher:generar-laboratorio': 'Genera un laboratorio completo de un tema.',
  'teacher:bibliografia': 'Genera bibliografía relacionada y verificable.',
  'teacher:verificar-refs': 'Verifica DOI, arXiv o ISBN en un fichero.',
  'teacher:grafo-conceptual': 'Crea un grafo conceptual de un tema.',
  'teacher:grafo-curso': 'Crea el grafo global del curso.',
  'teacher:export-md': 'Exporta un artefacto a Markdown.',
  'teacher:export-latex': 'Exporta un artefacto a LaTeX.',
  'teacher:export-pdf': 'Exporta un artefacto a PDF.',
  'teacher:export-docx': 'Exporta un artefacto a DOCX.',
  'teacher:export-html': 'Genera HTML navegable desde artefactos o carpetas.',
  'teacher:export-moodle': 'Exporta preguntas a Moodle.',
  'teacher:export-ics': 'Exporta calendario a ICS.',
  'teacher:cost': 'Muestra consumo local de tokens y modelos.',
  'teacher:generar': 'Genera ejercicios por niveles con solución y citas.',
  'teacher:rubrica': 'Crea, lista o exporta rúbricas.',
  'teacher:evaluar': 'Evalúa una entrega con rúbrica o criterios provisionales.',
  'teacher:foro': 'Responde dudas de alumnado con citas verificables.',
  'teacher:exportar': 'Exporta un artefacto JSON a Markdown o LaTeX.',
});

// Commands whose first positional argument is the human topic name. This keeps
// Pi usage pleasant: `/teacher:preparar-tema "Tema 1"` works without forcing
// non-technical users to write `--tema`.
const COMANDOS_TEMA = new Set([
  'teacher:preparar-tema',
  'teacher:generar-vocabulario',
  'teacher:generar-laboratorio',
  'teacher:bibliografia',
  'teacher:grafo-conceptual',
  'teacher:export-moodle',
]);

// Commands whose first positional argument is a filesystem path.
const COMANDOS_RUTA = new Set(['teacher:bind-calendar', 'teacher:verificar-refs']);

// Export commands accept either a positional artifact reference or the explicit
// `--artefacto-path` flag used by the terminal CLI.
const COMANDOS_ARTEFACTO = new Set([
  'teacher:export-md',
  'teacher:export-latex',
  'teacher:export-pdf',
  'teacher:export-docx',
  'teacher:export-html',
  'teacher:export-ics',
  'teacher:exportar',
]);

function descripcion(nombre) {
  return DESCRIPCIONES[nombre] ?? `Comando ${nombre} de teacher.`;
}

/**
 * Adapts Pi's raw command-line string to the same argument shape used by the
 * terminal CLI handlers.
 *
 * Pi commands receive a single string after the command name. We do not pass
 * that through a shell. Instead we use teacher's tokenizer and flag parser,
 * then fill the few ergonomic positional aliases that Pi users expect.
 *
 * @param {string} nombre Full slash command name, for example `teacher:ingest`.
 * @param {string} lineaArgs Raw text after the slash command.
 * @returns {ParsedPiArgs}
 */
export function parsearArgsPi(nombre, lineaArgs) {
  const tokenizado = tokenizarLineaComando(lineaArgs ?? '');
  if (!tokenizado.ok) {
    throw new Error(tokenizado.mensaje);
  }
  const { posicional, flags } = parsearFlags(tokenizado.tokens);
  const args = { ...flags };

  if (nombre === 'teacher:ingest' && args.origen === undefined && posicional[0] !== undefined) {
    args.origen = posicional[0];
  }

  if (COMANDOS_TEMA.has(nombre) && args.tema === undefined && posicional.length > 0) {
    args.tema = posicional.join(' ');
  }

  if (nombre === 'teacher:generar' && args.temaFiltro === undefined && posicional.length > 0) {
    args.temaFiltro = posicional.join(' ');
  }

  if (nombre === 'teacher:generar-practica' && args.temas === undefined && posicional.length > 0) {
    args.temas = posicional.join(' ');
  }

  if (COMANDOS_RUTA.has(nombre) && args.ruta === undefined && posicional[0] !== undefined) {
    args.ruta = posicional[0];
  }

  if (COMANDOS_ARTEFACTO.has(nombre) && args.id === undefined && posicional[0] !== undefined) {
    args.id = posicional[0];
    args.artefactoPath = posicional[0];
  }

  if (
    nombre === 'teacher:evaluar' &&
    args.carpetaPath === undefined &&
    posicional[0] !== undefined
  ) {
    args.carpetaPath = posicional[0];
    args.ruta = posicional[0];
  }

  if (nombre === 'teacher:foro' && args.pregunta === undefined && posicional.length > 0) {
    args.pregunta = posicional.join(' ');
  }

  if (nombre === 'teacher:rubrica' && args.accion === undefined && posicional[0] !== undefined) {
    args.accion = posicional[0];
  }

  if (nombre === 'teacher:config') {
    if (args.clave === undefined && posicional[0] !== undefined) args.clave = posicional[0];
    if (args.valor === undefined && posicional[1] !== undefined) args.valor = posicional[1];
  }

  if (nombre === 'teacher:onboard') {
    if (args.asignaturaId === undefined && posicional[0] !== undefined) {
      args.asignaturaId = posicional[0];
    }
    if (args.asignaturaNombre === undefined && posicional.length > 1) {
      args.asignaturaNombre = posicional.slice(1).join(' ');
    }
  }

  return args;
}

/**
 * Normalizes the varied handler payloads into a compact Pi notification.
 *
 * Domain handlers may return strings, `{ detalle }` summaries or richer objects
 * with `rutaEscrita` and `archivos`. Pi notifications should stay readable and
 * actionable, so this function keeps only the part a teacher can use next.
 *
 * @param {unknown} datos
 * @returns {string}
 */
function formatearDatos(datos) {
  if (datos === undefined || datos === null) return '';
  if (typeof datos === 'string') return datos;
  if (typeof datos === 'object' && typeof datos.detalle === 'string') {
    return datos.detalle;
  }
  if (typeof datos === 'object' && typeof datos.rutaEscrita === 'string') {
    const archivos = Array.isArray(datos.archivos)
      ? `\nArchivos: ${datos.archivos.map((a) => `\`${a}\``).join(', ')}`
      : '';
    return `Escrito en \`${datos.rutaEscrita}\`.${archivos}`;
  }
  return JSON.stringify(datos, null, 2);
}

/**
 * Converts a ResultadoHandler into a user-facing message.
 *
 * Typed errors already carry translated guidance from the CLI layer. Preserve
 * that wording here instead of inventing a Pi-specific error vocabulary.
 */
function formatearResultado(nombre, resultado) {
  if (resultado.ok) {
    const datos = formatearDatos(resultado.datos);
    return datos.length > 0 ? datos : `${nombre} completado.`;
  }
  if (resultado.error !== undefined) {
    return [
      `${resultado.error.mensaje}`,
      '',
      `Acción recomendada: ${resultado.error.accion}`,
      `Código: ${resultado.error.codigo}`,
    ].join('\n');
  }
  return `${nombre} no se pudo completar (exit ${String(resultado.exitCode)}).`;
}

/**
 * Maps teacher exit status to Pi notification severity.
 */
function tipoNotificacion(resultado) {
  if (resultado.ok) return 'success';
  if (resultado.exitCode === 2) return 'warning';
  return 'error';
}

/**
 * Pi extension factory.
 *
 * Pi calls this default export once when the package is loaded. We construct
 * production dependencies once, then register one Pi command per whitelisted
 * teacher handler plus `/teacher` as a friendly landing command.
 *
 * @param {PiApi} pi
 */
export default function teacherPiPackage(pi) {
  const deps = dependenciasProd();

  for (const nombre of NOMBRES_COMANDO_VALIDOS) {
    if (!HANDLERS.has(nombre)) continue;
    pi.registerCommand(nombre, {
      description: descripcion(nombre),
      handler: async (lineaArgs, ctx) => {
        try {
          const args = parsearArgsPi(nombre, lineaArgs ?? '');
          const handler = obtenerHandler(nombre);
          const resultado = await handler(args, deps);
          ctx.ui.notify(formatearResultado(nombre, resultado), tipoNotificacion(resultado));
        } catch (err) {
          const detalle = err instanceof Error ? err.message : String(err);
          ctx.ui.notify(`Error en ${nombre}: ${detalle}`, 'error');
        }
      },
    });
  }

  pi.registerCommand('teacher', {
    description: 'Muestra versión, propósito y comandos principales de teacher.',
    handler: (_lineaArgs, ctx) => {
      ctx.ui.notify(
        [
          `${GITHUB_OWNER}/${GITHUB_REPO} v${CLI_VERSION}`,
          CLI_TAGLINE,
          '',
          'Empieza con /teacher:setup, después /teacher:onboard, /teacher:ingest y /teacher:status.',
          'Para ver materiales: /teacher:preparar-tema, /teacher:generar-vocabulario, /teacher:generar-laboratorio, /teacher:generar, /teacher:evaluar.',
        ].join('\n'),
        'info',
      );
    },
  });
}
