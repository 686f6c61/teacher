/**
 * @module @uni-686f6c61/teacher/cli
 *
 * Punto de entrada para ejecución directa del CLI (sin Pi). Útil para
 * smoke, debugging y tests. En instalación real vía Pi, Pi invoca
 * directamente el export `handlers.X` del módulo.
 *
 * Reglas de seguridad:
 *  - Sin evaluación dinámica de código.
 *  - Sin require dinámico construido desde cadenas externas.
 *  - Sin spawn de subprocesos con shell.
 *  - Whitelist estática de comandos.
 */
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { esErrorTipado } from '@uni-686f6c61/core';
import {
  AYUDA_COMANDOS,
  formatearAyudaCli,
  formatearAyudaComando,
  nombreCortoComando,
  normalizarAliasComando,
  normalizarNombreComando,
  normalizarTokenAyuda,
} from './cli-ayuda.js';
import {
  crearEstadoSesionInicial,
  dependenciasCli,
  ejecutarActualizacionDirecta,
  ejecutarCalendarioGuiado,
  ejecutarConfiguradorMaterialesGuiado,
  ejecutarConsolaInteractiva,
  ejecutarCuracionTemasGuiada,
  ejecutarGrafosGuiado,
  ejecutarIdiomaSalidaGuiado,
  ejecutarRubricaGuiada,
  formatearCatalogoGuiado,
  formatearNumero,
  leerResumenIndiceAsignatura,
  rutaIndiceAsignatura,
} from './cli-interactivo.js';
import type { ResultadoHandler } from './commands/comun.js';
import type { ResumenEjecucion } from './commands/dependencias.js';
import { obtenerHandler } from './commands/index.js';
import type { ReporteEstado } from './commands/status.js';
import { parsearFlags } from './lib/args.js';
import { CLI_VERSION, GITHUB_OWNER, GITHUB_REPO } from './lib/branding.js';
import { generarCompletions } from './lib/completions.js';
import { ExitCode, type ExitCodeValor } from './lib/exit-codes.js';
import { traducir } from './lib/i18n-errors.js';
import {
  aviso,
  error as imprimirError,
  info,
  opcionesPorDefecto,
  sanitizarParaTty,
} from './lib/output.js';
import { sugerirParecido } from './lib/sugerencias.js';
import { NOMBRES_COMANDO_VALIDOS } from './lib/workflows-schema.js';

export const TIMEOUT_LAB_CLI_DEFECTO_MS = 60_000;
export const CARPETAS_IGNORADAS_TEMARIO = new Set([
  'node_modules',
  'dist',
  'build',
  'coverage',
  'release',
  'out',
  'data',
  'tmp',
  'temp',
]);

export async function dispatch(argv: readonly string[]): Promise<ExitCodeValor> {
  if (argv.length === 0) {
    if (debeAbrirConsolaInteractiva()) {
      return ejecutarConsolaInteractiva();
    }
    info(formatearAyudaCli());
    return ExitCode.OK;
  }
  if (esSolicitudAyudaGlobal(argv)) {
    info(formatearAyudaCli());
    return ExitCode.OK;
  }
  if (esSolicitudVersion(argv)) {
    info(`${GITHUB_OWNER}/${GITHUB_REPO} v${CLI_VERSION}`);
    return ExitCode.OK;
  }
  const [nombreCortoCrudo, ...resto] = argv;
  if (nombreCortoCrudo === undefined) return ExitCode.GENERIC_ERROR;
  if (nombreCortoCrudo === 'teacher') {
    if (resto.length === 0) {
      info(formatearAyudaCli());
      return ExitCode.OK;
    }
    return dispatch(resto);
  }
  if (normalizarTokenAyuda(nombreCortoCrudo) === 'help' && resto.length > 0) {
    const [nombreAyuda] = resto;
    if (nombreAyuda !== undefined) info(formatearAyudaComando(nombreAyuda));
    return ExitCode.OK;
  }
  const nombreCorto = normalizarAliasComando(nombreCortoCrudo);
  if (nombreCorto === 'exit' || nombreCorto === 'quit' || nombreCorto === 'q') {
    return ExitCode.OK;
  }
  if (resto.some((arg) => arg === '--help' || arg === '-h')) {
    info(formatearAyudaComando(nombreCorto));
    return ExitCode.OK;
  }
  if (nombreCorto === undefined) return ExitCode.GENERIC_ERROR;
  if (nombreCorto === 'update') {
    return ejecutarActualizacionDirecta(resto);
  }
  if (nombreCorto === 'completions') {
    const shell = resto[0];
    if (shell !== 'bash' && shell !== 'zsh') {
      imprimirError('Indica la shell: teacher completions bash | zsh', opcionesPorDefecto(argv));
      return ExitCode.TYPED_ERROR;
    }
    process.stdout.write(
      generarCompletions(
        shell,
        NOMBRES_COMANDO_VALIDOS.map((n) => n.replace(/^teacher:/u, '')),
      ),
    );
    return ExitCode.OK;
  }
  if (nombreCorto === 'idioma') {
    if (debeAbrirConsolaInteractiva()) {
      const lector = createInterface({ input: process.stdin, output: process.stdout });
      try {
        const resultado = await ejecutarIdiomaSalidaGuiado(lector, crearEstadoSesionInicial());
        return resultado.tipo === 'continuar' ? (resultado.exitCode ?? ExitCode.OK) : ExitCode.OK;
      } finally {
        lector.close();
      }
    }
    info('Para cambiar el idioma paso a paso, abre teacher y escribe idioma.');
    info('Para automatizarlo: teacher config --clave idioma-salida --valor en  # o es');
    return ExitCode.OK;
  }
  if (nombreCorto === 'configurador-materiales') {
    if (debeAbrirConsolaInteractiva()) {
      const lector = createInterface({ input: process.stdin, output: process.stdout });
      try {
        const resultado = await ejecutarConfiguradorMaterialesGuiado(
          lector,
          crearEstadoSesionInicial(),
        );
        return resultado.tipo === 'continuar' ? (resultado.exitCode ?? ExitCode.OK) : ExitCode.OK;
      } finally {
        lector.close();
      }
    }
    info(formatearCatalogoGuiado(crearEstadoSesionInicial()));
    info('Para usar el selector paso a paso, abre teacher y escribe configurador.');
    return ExitCode.OK;
  }
  if (nombreCorto === 'grafos') {
    if (debeAbrirConsolaInteractiva()) {
      const lector = createInterface({ input: process.stdin, output: process.stdout });
      try {
        const resultado = await ejecutarGrafosGuiado(lector, crearEstadoSesionInicial(), 'grafos');
        return resultado.tipo === 'continuar' ? (resultado.exitCode ?? ExitCode.OK) : ExitCode.OK;
      } finally {
        lector.close();
      }
    }
    info(formatearCatalogoGuiado(crearEstadoSesionInicial()));
    return ExitCode.OK;
  }
  if (resto.length === 0 && nombreCorto === 'rubrica' && debeAbrirConsolaInteractiva()) {
    const lector = createInterface({ input: process.stdin, output: process.stdout });
    try {
      const resultado = await ejecutarRubricaGuiada(lector, crearEstadoSesionInicial());
      return resultado.tipo === 'continuar' ? (resultado.exitCode ?? ExitCode.OK) : ExitCode.OK;
    } finally {
      lector.close();
    }
  }
  if (resto.length === 0 && nombreCorto === 'curar-temas' && debeAbrirConsolaInteractiva()) {
    const lector = createInterface({ input: process.stdin, output: process.stdout });
    try {
      const resultado = await ejecutarCuracionTemasGuiada(lector, crearEstadoSesionInicial());
      return resultado.tipo === 'continuar' ? (resultado.exitCode ?? ExitCode.OK) : ExitCode.OK;
    } finally {
      lector.close();
    }
  }
  if (resto.length === 0 && nombreCorto === 'calendario' && debeAbrirConsolaInteractiva()) {
    const lector = createInterface({ input: process.stdin, output: process.stdout });
    try {
      const resultado = await ejecutarCalendarioGuiado(lector, crearEstadoSesionInicial());
      return resultado.tipo === 'continuar' ? (resultado.exitCode ?? ExitCode.OK) : ExitCode.OK;
    } finally {
      lector.close();
    }
  }
  const nombre = normalizarNombreComando(nombreCorto);
  let seguimiento: SeguimientoDirecto | undefined;

  try {
    const handler = obtenerHandler(nombre);
    const { posicional, flags } = parsearFlags(resto);
    const args = construirArgsComando(nombreCorto, posicional, flags);
    const problemaArgs = diagnosticarArgumentosMinimos(nombreCorto, args);
    if (problemaArgs !== undefined) {
      const opc = opcionesPorDefecto(argv);
      imprimirError(problemaArgs.mensaje, opc);
      aviso(problemaArgs.accion, opc);
      return ExitCode.TYPED_ERROR;
    }
    seguimiento = iniciarSeguimientoDirecto(nombre, args);
    const resultado = await handler(args, dependenciasCli());
    if (resultado.datos !== undefined) {
      imprimirDatos(resultado.datos, argv);
    }
    if (!resultado.ok && resultado.error !== undefined) {
      const opc = opcionesPorDefecto(argv);
      imprimirError(resultado.error.mensaje, opc);
      if (argv.includes('--verbose') && resultado.error.detalle !== undefined) {
        aviso(`Detalle técnico: ${resultado.error.detalle}`, opc);
      } else if (!argv.includes('--verbose') || resultado.error.codigo !== 'INTERNAL') {
        aviso(resultado.error.accion, opc);
      } else {
        aviso('No hay más detalle disponible del error interno.', opc);
      }
    }
    let exitCode = resultado.exitCode;
    if (esResultadoSimulado(resultado.datos)) exitCode = ExitCode.TYPED_ERROR;
    if (esResumenEjecucion(resultado.datos) && !resultado.datos.ok) {
      exitCode = ExitCode.TYPED_ERROR;
    }
    seguimiento.finalizar(resultado, exitCode);
    return exitCode;
  } catch (e: unknown) {
    seguimiento?.fallar(e);
    const opc = opcionesPorDefecto(argv);
    if (esErrorTipado(e)) {
      const t = traducir(e.codigo);
      imprimirError(t.mensaje, opc);
      if (e.codigo === 'SLASH_COMANDO_DESCONOCIDO') {
        const sugerencia = sugerirParecido(
          nombreCorto,
          NOMBRES_COMANDO_VALIDOS.map((n) => n.replace(/^teacher:/u, '')),
        );
        if (sugerencia !== undefined) {
          aviso(`¿Quisiste decir \`teacher ${sugerencia}\`?`, opc);
        }
      }
      aviso(t.accion, opc);
      return ExitCode.TYPED_ERROR;
    }
    imprimirError(mensajeErrorInesperado(e), opc);
    if (argv.includes('--verbose')) {
      aviso(detalleErrorInesperado(e), opc);
    } else {
      aviso('Reinténtalo con --verbose para más detalle.', opc);
    }
    return ExitCode.INTERNAL_ERROR;
  }
}

export const ASIGNATURA_DEFECTO = 'curso-demo';
export const ASIGNATURA_NOMBRE_DEFECTO = 'Mi asignatura';
export const PROMPT_INTERACTIVO = 'teacher> ';
export const INTERVALO_PROGRESO_MS = 20_000;

/**
 * Comandos cuyo flujo es principalmente interactivo (esperan respuestas
 * del usuario). El heartbeat periódico "sigue trabajando" se omite para
 * ellos: imprimirlo mientras se espera una respuesta hace creer que el
 * CLI está procesando cuando en realidad está bloqueado en un prompt.
 */
const COMANDOS_INTERACTIVOS_SIN_HEARTBEAT: ReadonlySet<string> = new Set(['setup']);

export function debeAbrirConsolaInteractiva(): boolean {
  return (
    process.stdin.isTTY === true && process.stdout.isTTY === true && process.env['CI'] !== 'true'
  );
}

function esSolicitudAyudaGlobal(argv: readonly string[]): boolean {
  if (argv.length !== 1) return false;
  const primero = argv[0];
  if (primero === undefined) return false;
  const normalizado = normalizarTokenAyuda(primero);
  return normalizado === '--help' || normalizado === '-h' || normalizado === 'help';
}

function esSolicitudVersion(argv: readonly string[]): boolean {
  if (argv.length !== 1) return false;
  const primero = argv[0];
  if (primero === undefined) return false;
  const normalizado = normalizarTokenAyuda(primero);
  return normalizado === '--version' || normalizado === '-v' || normalizado === 'version';
}

interface ProblemaArgumentos {
  readonly mensaje: string;
  readonly accion: string;
}

function construirArgsComando(
  nombreCorto: string,
  posicional: readonly string[],
  flags: Readonly<Record<string, boolean | string>>,
): Record<string, unknown> {
  const flagsNormalizados = normalizarFlagsConAcentos(flags);
  const args: Record<string, unknown> = { ...flagsNormalizados };
  if (posicional.length > 0) {
    args['origen'] = posicional[0];
    args['ruta'] = posicional[0];
    args['tema'] = posicional[0];
    args['id'] = posicional[0];
    if (nombreCorto === 'evaluar') args['carpetaPath'] = posicional[0];
    if (posicional.length > 1) args['temas'] = posicional;
  }

  if (nombreCorto === 'config') {
    const set = flagsNormalizados['set'];
    if (typeof set === 'string') {
      args['clave'] = set;
      if (posicional[0] !== undefined) args['valor'] = posicional[0];
    } else if (posicional.length >= 2) {
      args['clave'] = posicional[0];
      args['valor'] = posicional[1];
    }
  }

  return args;
}

function normalizarFlagsConAcentos(
  flags: Readonly<Record<string, boolean | string>>,
): Record<string, boolean | string> {
  const normalizados: Record<string, boolean | string> = { ...flags };
  const copiar = (origen: string, destino: string): void => {
    const valor = normalizados[origen];
    if (valor !== undefined && normalizados[destino] === undefined) {
      normalizados[destino] = valor;
    }
  };
  copiar('acción', 'accion');
  copiar('descripción', 'descripcion');
  copiar('rúbrica-path', 'rubrica-path');
  copiar('rúbricaPath', 'rubricaPath');
  copiar('rubrica-path', 'rubricaPath');
  copiar('rubric-id', 'rubricId');
  copiar('actividad-path', 'actividadPath');
  copiar('idioma-salida', 'idiomaSalida');
  copiar('output-language', 'idiomaSalida');
  copiar('language', 'idiomaSalida');
  return normalizados;
}

function diagnosticarArgumentosMinimos(
  nombreCorto: string,
  args: Readonly<Record<string, unknown>>,
): ProblemaArgumentos | undefined {
  const ayuda = AYUDA_COMANDOS.find((c) => c.nombre === nombreCorto);
  const ejemplo = ayuda?.ejemplo ?? `teacher help ${nombreCorto}`;
  const accion = `Ejemplo: ${ejemplo}`;
  const falta = (mensaje: string): ProblemaArgumentos => ({ mensaje, accion });

  if (nombreCorto === 'ingest' && !hayTexto(args, 'origen') && !hayTexto(args, 'ruta')) {
    return falta('Falta la carpeta, documento o URL que quieres ingestar.');
  }
  if (
    ['bind-calendar', 'verificar-refs'].includes(nombreCorto) &&
    !hayTexto(args, 'ruta') &&
    !hayTexto(args, 'artefactoPath') &&
    !hayTexto(args, 'origen') &&
    !hayTexto(args, 'id')
  ) {
    return falta('Falta la ruta que debe usar el comando.');
  }
  if (
    [
      'preparar-tema',
      'generar-vocabulario',
      'caso',
      'introductor-tema',
      'diapositivas',
      'ficha-actividad',
      'preguntas-dinamizar',
      'simulador',
      'errores-frecuentes',
      'ejemplos-contraejemplos',
      'ticket-salida',
      'banco-analogias',
      'matriz-competencias',
      'generar-laboratorio',
      'bibliografia',
      'grafo-conceptual',
      'export-moodle',
    ].includes(nombreCorto) &&
    !hayTexto(args, 'tema')
  ) {
    return falta('Falta el tema. Escríbelo entre comillas si tiene espacios.');
  }
  if (
    [
      'export-md',
      'export-latex',
      'export-pdf',
      'export-docx',
      'export-html',
      'export-ics',
    ].includes(nombreCorto) &&
    !hayTexto(args, 'id') &&
    !hayTexto(args, 'artefactoPath') &&
    !hayTexto(args, 'artefacto') &&
    !hayTexto(args, 'ruta') &&
    !hayTexto(args, 'origen')
  ) {
    return falta('Falta la ruta o el identificador del artefacto.');
  }

  switch (nombreCorto) {
    case 'config':
      if (flagBooleano(args['check'])) {
        return undefined;
      }
      if (!hayTexto(args, 'clave') || !hayTexto(args, 'valor')) {
        return falta(
          'Falta qué clave cambiar y qué valor poner. Ejemplo: teacher config --clave perfil --valor nan. Para solo validar: teacher config --check.',
        );
      }
      return undefined;
    case 'onboard':
      if (!hayTexto(args, 'asignaturaId') || !hayTexto(args, 'asignaturaNombre')) {
        return falta('Faltan el ID y el nombre visible de la asignatura.');
      }
      return undefined;
    case 'generar':
      if (!hayAsignaturaSeleccionada(args) || !hayNumero(args, 'numEjercicios')) {
        return falta('Faltan la asignatura y el número de ejercicios.');
      }
      return undefined;
    case 'generar-practica':
      if (!hayAsignaturaSeleccionada(args) || !hayTemas(args)) {
        return falta('Faltan la asignatura y uno o varios temas.');
      }
      return undefined;
    case 'generar-laboratorio':
      if (!hayAsignaturaSeleccionada(args)) {
        return falta('Falta la asignatura. El laboratorio necesita saber qué índice usar.');
      }
      return undefined;
    case 'rubrica':
      if (!hayTexto(args, 'accion') || !hayAsignaturaSeleccionada(args)) {
        return falta('Faltan la acción y la asignatura de la rúbrica.');
      }
      if (args['accion'] === 'crear' && (!hayTexto(args, 'id') || !hayTexto(args, 'ficheroYaml'))) {
        return {
          mensaje: 'Para crear una rúbrica faltan el id y el fichero YAML.',
          accion:
            'Ejemplo: teacher rúbrica --acción crear --asignatura-id curso-101 --id lab-01 --fichero-yaml rubrica.yml',
        };
      }
      if (args['accion'] === 'eliminar' && !hayTexto(args, 'id')) {
        return {
          mensaje: 'Para eliminar una rúbrica falta el id.',
          accion:
            'Ejemplo: teacher rúbrica --acción eliminar --asignatura-id curso-101 --id lab-01',
        };
      }
      if (
        args['accion'] === 'exportar-md' &&
        (!hayTexto(args, 'id') || !hayTexto(args, 'outputPath'))
      ) {
        return {
          mensaje: 'Para exportar una rúbrica a Markdown faltan el id y la ruta de salida.',
          accion:
            'Ejemplo: teacher rúbrica --acción exportar-md --asignatura-id curso-101 --id lab-01 --output-path out/rubrica-lab-01.md',
        };
      }
      if (
        args['accion'] === 'generar-asistida' &&
        (!hayTexto(args, 'id') || !hayTexto(args, 'descripcion'))
      ) {
        return {
          mensaje: 'Para generar una rúbrica faltan el id y la descripción de la actividad.',
          accion:
            'Ejemplo: teacher rúbrica --acción generar-asistida --asignatura-id curso-101 --id actividad-01 --descripción "Actividad aplicada del tema 1"',
        };
      }
      return undefined;
    case 'evaluar':
      if (
        !hayAsignaturaSeleccionada(args) ||
        (!hayTexto(args, 'entregaPath') &&
          !hayTexto(args, 'carpetaPath') &&
          !hayTexto(args, 'ruta'))
      ) {
        return falta(
          'Falta la carpeta de la práctica o la ruta de la entrega. Usa `teacher evaluar <carpeta>` o `--entrega-path <fichero>`.',
        );
      }
      return undefined;
    case 'foro':
      if (!hayAsignaturaSeleccionada(args) || !hayTexto(args, 'pregunta')) {
        return falta('Faltan la asignatura y la pregunta que quieres responder con citas.');
      }
      return undefined;
    case 'exportar':
      if (!hayTexto(args, 'artefactoPath') || !hayTexto(args, 'formato')) {
        return falta('Faltan el JSON del artefacto y el formato de exportación.');
      }
      return undefined;
    default:
      return undefined;
  }
}

function hayTexto(args: Readonly<Record<string, unknown>>, clave: string): boolean {
  const valor = args[clave];
  return typeof valor === 'string' && valor.trim().length > 0;
}

function hayNumero(args: Readonly<Record<string, unknown>>, clave: string): boolean {
  const valor = args[clave];
  if (typeof valor === 'number') return Number.isFinite(valor);
  return typeof valor === 'string' && valor.trim().length > 0 && Number.isFinite(Number(valor));
}

function hayTemas(args: Readonly<Record<string, unknown>>): boolean {
  const temas = args['temas'];
  if (Array.isArray(temas)) return temas.some((t) => typeof t === 'string' && t.trim().length > 0);
  if (hayTexto(args, 'temas')) return true;
  return hayTexto(args, 'tema');
}

function hayAsignaturaSeleccionada(args: Readonly<Record<string, unknown>>): boolean {
  if (hayTexto(args, 'asignaturaId')) return true;
  return existsSync(resolve(process.cwd(), 'course.config.yml'));
}

function imprimirDatos(datos: unknown, argv: readonly string[]): void {
  const opc = opcionesPorDefecto(argv);
  if (typeof datos === 'string') {
    info(datos.endsWith('\n') ? datos.slice(0, -1) : datos, opc);
    return;
  }
  if (!salidaJsonSolicitada(argv)) {
    const humano = formatearDatosHumanos(datos, argv);
    if (humano !== undefined) {
      info(humano, opc);
      return;
    }
  }
  info(JSON.stringify(datos, null, 2), opc);
}

function salidaJsonSolicitada(argv: readonly string[]): boolean {
  return argv.includes('--json');
}

function formatearDatosHumanos(datos: unknown, argv: readonly string[]): string | undefined {
  const comando = comandoDesdeArgv(argv);
  if (esReporteEstado(datos)) return formatearReporteEstadoDirecto(datos, argv);
  if (esResultadoOnboard(datos)) return formatearResultadoOnboard(datos);
  if (esResultadoConfig(datos)) return formatearResultadoConfig(datos);
  if (esResultadoConfigCheck(datos)) return formatearResultadoConfigCheck(datos);
  if (esResultadoRubricas(datos)) return formatearResultadoRubricas(datos);
  if (esResumenEjecucion(datos)) return formatearResumenEjecucion(datos, comando);
  if (esSalidaConArchivos(datos)) return formatearSalidaConArchivos(datos);
  return undefined;
}

function comandoDesdeArgv(argv: readonly string[]): string {
  const primero = argv[0] === 'teacher' ? argv[1] : argv[0];
  if (primero === undefined) return 'teacher';
  return nombreCortoComando(normalizarNombreComando(normalizarAliasComando(primero)));
}

interface SeguimientoDirecto {
  finalizar(resultado: ResultadoHandler, exitCode: ExitCodeValor): void;
  fallar(error: unknown): void;
}

function iniciarSeguimientoDirecto(
  nombre: string,
  args: Readonly<Record<string, unknown>>,
): SeguimientoDirecto {
  if (!debeMostrarSeguimiento(args)) return SEGUIMIENTO_DIRECTO_NULO;
  const comando = nombreCortoComando(nombre);
  const inicio = Date.now();
  let cerrado = false;
  emitirProgresoDirecto(`[progreso] ${comando}: ${descripcionInicioSeguimiento(comando, args)}`);
  // Los comandos interactivos pasan la mayor parte del tiempo esperando
  // al usuario: un heartbeat "sigue trabajando" ahí es engañoso (parece
  // que el CLI procesa cuando en realidad espera una respuesta).
  const esInteractivo = COMANDOS_INTERACTIVOS_SIN_HEARTBEAT.has(comando);
  const temporizador = esInteractivo
    ? undefined
    : setInterval(() => {
        const segundos = Math.max(1, Math.round((Date.now() - inicio) / 1000));
        emitirProgresoDirecto(
          `[progreso] ${comando}: sigue trabajando (${String(segundos)} s). ${notaEsperaSeguimiento(comando)}`,
        );
      }, INTERVALO_PROGRESO_MS);
  if (
    temporizador !== undefined &&
    typeof temporizador === 'object' &&
    temporizador !== null &&
    'unref' in temporizador
  ) {
    temporizador.unref();
  }
  const cerrar = (): void => {
    if (cerrado) return;
    cerrado = true;
    if (temporizador !== undefined) clearInterval(temporizador);
  };
  return {
    finalizar(resultado, exitCode) {
      cerrar();
      const estado = exitCode === ExitCode.OK ? 'terminado' : 'no completado';
      emitirProgresoDirecto(
        `[progreso] ${comando}: ${estado}${resumenSalidaSeguimiento(resultado.datos)}`,
      );
    },
    fallar(error) {
      cerrar();
      emitirProgresoDirecto(
        `[progreso] ${comando}: no completado. ${mensajeCortoErrorSeguimiento(error)}`,
      );
    },
  };
}

const SEGUIMIENTO_DIRECTO_NULO: SeguimientoDirecto = {
  finalizar() {},
  fallar() {},
};

function debeMostrarSeguimiento(args: Readonly<Record<string, unknown>>): boolean {
  if (process.env['TEACHER_PROGRESS'] === '0') return false;
  return !flagBooleano(args['quiet']) && !flagBooleano(args['silencioso']);
}

function flagBooleano(valor: unknown): boolean {
  return valor === true || valor === 'true' || valor === '1' || valor === 'sí' || valor === 'si';
}

function emitirProgresoDirecto(mensaje: string): void {
  process.stderr.write(`${sanitizarParaTty(mensaje)}\n`);
}

function descripcionInicioSeguimiento(
  comando: string,
  args: Readonly<Record<string, unknown>>,
): string {
  switch (comando) {
    case 'status':
      return 'compruebo instalación, credenciales, proveedor e índice.';
    case 'setup':
      return 'abro configuración guiada de proveedor, modelo y credenciales.';
    case 'onboard':
      return 'preparo la asignatura y su configuración local.';
    case 'ingest':
      return 'preparo la ingesta del temario y la creación del índice.';
    case 'reindex':
      return 'preparo la vectorización de fragmentos para búsqueda semántica.';
    case 'propose-topics':
      return 'analizo el corpus para proponer una taxonomía de temas.';
    case 'review-topics':
      return 'reviso y aplico la taxonomía de temas.';
    case 'gaps':
      return 'busco huecos de material, temas o prerrequisitos.';
    case 'verify-sources':
      return 'audito fuentes, páginas y bloques del índice.';
    case 'preparar-tema':
      return `genero el guion docente de ${temaParaSeguimiento(args)} con citas verificables.`;
    case 'generar-vocabulario':
      return `genero el vocabulario docente de ${temaParaSeguimiento(args)} con referencias.`;
    case 'caso':
      return `genero un caso docente de ${temaParaSeguimiento(args)} con 4-6 preguntas abiertas.`;
    case 'introductor-tema':
      return `preparo un introductor de ${temaParaSeguimiento(args)} con caso cotidiano y lecturas de autoridad.`;
    case 'diapositivas':
      return `genero diapositivas de clase de ${temaParaSeguimiento(args)} con notas docentes.`;
    case 'ficha-actividad':
      return `genero una ficha breve de actividad para ${temaParaSeguimiento(args)}.`;
    case 'preguntas-dinamizar':
      return `genero preguntas para dinamizar la clase de ${temaParaSeguimiento(args)}.`;
    case 'simulador':
      return `genero un simulador de 10 preguntas para ${temaParaSeguimiento(args)}.`;
    case 'errores-frecuentes':
      return `genero errores frecuentes y correcciones docentes de ${temaParaSeguimiento(args)}.`;
    case 'ejemplos-contraejemplos':
      return `genero ejemplos, contraejemplos y casos límite de ${temaParaSeguimiento(args)}.`;
    case 'ticket-salida':
      return `genero un ticket de salida para cerrar la clase de ${temaParaSeguimiento(args)}.`;
    case 'banco-analogias':
      return `genero analogías docentes con límites para ${temaParaSeguimiento(args)}.`;
    case 'matriz-competencias':
      return `genero una matriz de competencias y evidencias de ${temaParaSeguimiento(args)}.`;
    case 'generar':
      return 'genero ejercicios auditables y reviso sus citas.';
    case 'generar-practica':
      return 'genero el pack de prácticas/laboratorios por temas.';
    case 'generar-laboratorio':
      return `genero un laboratorio completo de ${temaParaSeguimiento(args)}.`;
    case 'foro':
      return 'busco contexto del temario y redacto una respuesta citada.';
    case 'bibliografia':
      return `busco bibliografía útil para ${temaParaSeguimiento(args)} y preparo APA verificable.`;
    case 'verificar-refs':
      return 'compruebo referencias y fragmentos citados.';
    case 'grafo-conceptual':
      return `construyo el grafo conceptual de ${temaParaSeguimiento(args)}.`;
    case 'grafo-curso':
      return 'construyo el grafo global de prerrequisitos del curso.';
    case 'visor-rag':
      return 'creo un visor HTML local del índice RAG, chunks, figuras y vectores.';
    case 'rubrica':
      return 'preparo la operación de rúbrica solicitada.';
    case 'evaluar':
      return 'detecto entrega, actividad y rúbrica para generar el informe de valoración.';
    case 'cost':
      return 'reviso telemetría local de tokens y modelos.';
    default: {
      if (comando.startsWith('export')) return 'preparo la exportación del artefacto.';
      const ayuda = AYUDA_COMANDOS.find((c) => c.nombre === comando);
      return ayuda?.resumen.toLocaleLowerCase('es') ?? `ejecuto ${comando}.`;
    }
  }
}

function temaParaSeguimiento(args: Readonly<Record<string, unknown>>): string {
  const tema = args['tema'];
  return typeof tema === 'string' && tema.trim().length > 0 ? `"${tema.trim()}"` : 'este tema';
}

function notaEsperaSeguimiento(comando: string): string {
  if (comando === 'ingest') return 'Con muchos PDFs puede tardar varios minutos.';
  if (comando === 'reindex') {
    return 'La primera carga del modelo de embeddings puede tardar varios minutos.';
  }
  if (
    [
      'preparar-tema',
      'generar-vocabulario',
      'generar',
      'generar-practica',
      'generar-laboratorio',
      'foro',
      'bibliografia',
      'rubrica',
      'evaluar',
    ].includes(comando)
  ) {
    return 'Si el modelo está en cloud, puede tardar varios minutos.';
  }
  return 'Sigo trabajando.';
}

function resumenSalidaSeguimiento(datos: unknown): string {
  if (esSalidaConArchivos(datos)) return `; salida: ${datos.rutaEscrita}`;
  if (esResumenEjecucion(datos)) {
    const rutas = extraerRutasDetalleSeguimiento(datos.detalle);
    if (rutas.length === 1) return `; salida: ${rutas[0]}`;
    if (rutas.length > 1) return `; ${String(rutas.length)} archivos/rutas actualizados`;
  }
  return '';
}

export function extraerRutasDetalleSeguimiento(detalle: string): readonly string[] {
  const rutas: string[] = [];
  const patrones = [
    /Archivo escrito:\s*(.+)/gu,
    /HTML escrito:\s*(.+)/gu,
    /HTML interactivo escrito:\s*(.+)/gu,
    /GEXF escrito:\s*(.+)/gu,
    /Índice HTML escrito:\s*(.+)/gu,
    /Auditoría escrita:\s*(.+)/gu,
    /[^:\n]+ escrito:\s*(\/.+)/gu,
    /Salida:\s*(.+)/gu,
  ];
  for (const patron of patrones) {
    for (const match of detalle.matchAll(patron)) {
      const ruta = match[1]?.trim();
      if (ruta !== undefined && ruta.length > 0) rutas.push(ruta);
    }
  }
  return [...new Set(rutas)].slice(0, 5);
}

function mensajeCortoErrorSeguimiento(error: unknown): string {
  if (error instanceof Error && error.message.trim().length > 0) {
    return error.message.replace(/\s+/gu, ' ').slice(0, 180);
  }
  return 'Revisa el mensaje de error anterior.';
}

function mensajeErrorInesperado(e: unknown): string {
  if (esErrorModuloNativoNode(e)) {
    return 'Las dependencias nativas no coinciden con la versión de Node activa.';
  }
  return 'Se ha producido un error inesperado.';
}

function detalleErrorInesperado(e: unknown): string {
  if (e instanceof Error) {
    return e.stack ?? e.message;
  }
  return String(e);
}

function esErrorModuloNativoNode(e: unknown): boolean {
  if (!(e instanceof Error)) return false;
  const codigo = (e as { readonly code?: unknown }).code;
  return (
    codigo === 'ERR_DLOPEN_FAILED' ||
    e.message.includes('NODE_MODULE_VERSION') ||
    e.message.includes('better_sqlite3.node')
  );
}

function esReporteEstado(datos: unknown): datos is ReporteEstado {
  if (typeof datos !== 'object' || datos === null) return false;
  const candidato = datos as Partial<ReporteEstado>;
  return Array.isArray(candidato.paquetes) && candidato.claves !== undefined;
}

function formatearReporteEstadoDirecto(datos: ReporteEstado, argv: readonly string[]): string {
  const paquetesInstalados = datos.paquetes.filter((p) => p.estado === 'instalado').length;
  const claves = Object.entries(datos.claves).map(([nombre, estado]) => `  ${nombre}: ${estado}`);
  const baseDir = resolve(leerValorArgv(argv, 'base-dir', 'baseDir') ?? process.cwd());
  const estadoSesion = crearEstadoSesionInicial(baseDir);
  const asignaturaIdArgv = leerValorArgv(argv, 'asignatura-id', 'asignaturaId');
  const asignaturaId = asignaturaIdArgv ?? estadoSesion.asignaturaId;
  const asignaturaNombre =
    asignaturaId === estadoSesion.asignaturaId ? estadoSesion.asignaturaNombre : 'Sin nombre local';
  const indiceActual = rutaIndiceAsignatura(asignaturaId, baseDir);
  const resumenIndice = leerResumenIndiceAsignatura(asignaturaId, baseDir);
  const necesitaVectorizar =
    resumenIndice !== undefined &&
    resumenIndice.chunks > 0 &&
    resumenIndice.chunksVectorizados < resumenIndice.chunks;
  const detalleIndice =
    resumenIndice !== undefined
      ? [
          `  Fuentes/PDFs: ${String(resumenIndice.fuentes)}`,
          `  Fragmentos: ${String(resumenIndice.chunks)} (${formatearNumero(resumenIndice.mediaCaracteres)} caracteres de media)`,
          `  Vectorización: ${String(resumenIndice.chunksVectorizados)}/${String(resumenIndice.chunks)} fragmentos; dimensión ${String(resumenIndice.embeddingDim)}; modelo ${resumenIndice.modelos.length > 0 ? resumenIndice.modelos.join(', ') : 'pendiente'}`,
          `  Temas vinculados: ${String(resumenIndice.temas)} tema(s), ${String(resumenIndice.vinculosTemaChunk)} vínculo(s) tema-fragmento`,
        ]
      : ['  Sin detalle de índice todavía.'];
  let siguientePaso: string;
  if (necesitaVectorizar) {
    siguientePaso = `  Ejecuta teacher reindex --asignatura-id ${asignaturaId} para activar búsqueda semántica.`;
  } else if (datos.clavesCompletas) {
    siguientePaso =
      '  Abre teacher para continuar con el flujo guiado o ejecuta teacher status --json si necesitas automatizar.';
  } else {
    siguientePaso = '  Ejecuta teacher setup para configurar proveedor, modelo y credenciales.';
  }
  return [
    '',
    `teacher ${datos.umbrella.version}`,
    '',
    'Estado:',
    `  Paquetes instalados: ${String(paquetesInstalados)}/${String(datos.paquetes.length)}`,
    `  Credenciales para el perfil actual: ${datos.clavesCompletas ? 'OK' : 'incompletas'}`,
    '',
    'Claves detectadas:',
    ...claves,
    '',
    'Asignatura e índice:',
    // Sin course.config.yml no hay asignatura real: mostrar el fallback
    // "curso-demo" como si existiera confunde (auditoría 2026-06, D-8).
    asignaturaIdArgv === undefined &&
    asignaturaId === ASIGNATURA_DEFECTO &&
    !existsSync(resolve(baseDir, 'course.config.yml'))
      ? '  Asignatura actual: ninguna configurada todavía (ejecuta teacher onboard)'
      : `  ${asignaturaIdArgv === undefined ? 'Asignatura actual' : 'Asignatura consultada'}: ${asignaturaId} (${asignaturaNombre})`,
    `  Índice: ${existsSync(indiceActual) ? indiceActual : 'no encontrado'}`,
    ...detalleIndice,
    '',
    'Siguiente paso:',
    siguientePaso,
  ].join('\n');
}

function leerValorArgv(argv: readonly string[], ...nombres: readonly string[]): string | undefined {
  const flags = new Set(nombres.map((nombre) => `--${nombre}`));
  for (let i = 0; i < argv.length; i++) {
    const actual = argv[i];
    if (actual === undefined) continue;
    for (const flag of flags) {
      if (actual === flag) {
        const siguiente = argv[i + 1];
        if (siguiente !== undefined && !siguiente.startsWith('--')) return siguiente;
      }
      const prefijo = `${flag}=`;
      if (actual.startsWith(prefijo)) return actual.slice(prefijo.length);
    }
  }
  return undefined;
}

interface ResultadoOnboardHumano {
  readonly configEscrita: boolean;
  readonly rutaConfig: string;
  readonly lineasExport?: readonly string[];
}

function esResultadoOnboard(datos: unknown): datos is ResultadoOnboardHumano {
  if (typeof datos !== 'object' || datos === null) return false;
  const candidato = datos as Partial<ResultadoOnboardHumano>;
  return typeof candidato.configEscrita === 'boolean' && typeof candidato.rutaConfig === 'string';
}

function formatearResultadoOnboard(datos: ResultadoOnboardHumano): string {
  const exportaciones =
    datos.lineasExport !== undefined && datos.lineasExport.length > 0
      ? ['Credenciales:', ...datos.lineasExport.map((l) => `  ${l}`), '']
      : [];
  return [
    '',
    'Asignatura preparada.',
    `  Configuración: ${datos.rutaConfig}`,
    `  Archivo escrito: ${datos.configEscrita ? 'sí' : 'no'}`,
    '',
    ...exportaciones,
    'Siguiente paso:',
    '  teacher ingest --origen <carpeta-o-pdf> --asignatura-id <id>',
  ].join('\n');
}

interface ResultadoConfigHumano {
  readonly backupCreado: boolean;
  readonly rutaBackup?: string;
}

interface ResultadoConfigCheckHumano {
  readonly ok: true;
  readonly perfil: string;
  readonly asignaturaId: string;
  readonly rutaConfig: string;
}

function esResultadoConfig(datos: unknown): datos is ResultadoConfigHumano {
  if (typeof datos !== 'object' || datos === null) return false;
  const candidato = datos as Partial<ResultadoConfigHumano>;
  return typeof candidato.backupCreado === 'boolean';
}

function esResultadoConfigCheck(datos: unknown): datos is ResultadoConfigCheckHumano {
  if (typeof datos !== 'object' || datos === null) return false;
  const candidato = datos as Partial<ResultadoConfigCheckHumano>;
  return (
    candidato.ok === true &&
    typeof candidato.perfil === 'string' &&
    typeof candidato.asignaturaId === 'string' &&
    typeof candidato.rutaConfig === 'string' &&
    !('backupCreado' in candidato)
  );
}

function formatearResultadoConfig(datos: ResultadoConfigHumano): string {
  const backup =
    datos.backupCreado && datos.rutaBackup !== undefined
      ? [`  Backup anterior: ${datos.rutaBackup}`]
      : ['  Backup anterior: no creado'];
  return [
    '',
    'Configuración actualizada.',
    ...backup,
    '',
    'Siguiente paso:',
    '  teacher status',
  ].join('\n');
}

function formatearResultadoConfigCheck(datos: ResultadoConfigCheckHumano): string {
  return [
    '',
    'course.config.yml es válido.',
    `  Ruta: ${datos.rutaConfig}`,
    `  Asignatura: ${datos.asignaturaId}`,
    `  Perfil: ${datos.perfil}`,
  ].join('\n');
}

type ResultadoRubricasHumano =
  | { readonly rubrics: readonly string[] }
  | { readonly creada: string; readonly asignaturaId: string }
  | { readonly generada: string; readonly asignaturaId: string }
  | { readonly exportada: string; readonly asignaturaId: string; readonly outputPath: string }
  | { readonly eliminada: string; readonly encontrada: boolean };

function esResultadoRubricas(datos: unknown): datos is ResultadoRubricasHumano {
  if (typeof datos !== 'object' || datos === null) return false;
  const candidato = datos as Partial<{
    readonly rubrics: unknown;
    readonly creada: unknown;
    readonly generada: unknown;
    readonly exportada: unknown;
    readonly eliminada: unknown;
  }>;
  return (
    Array.isArray(candidato.rubrics) ||
    typeof candidato.creada === 'string' ||
    typeof candidato.generada === 'string' ||
    typeof candidato.exportada === 'string' ||
    typeof candidato.eliminada === 'string'
  );
}

function formatearResultadoRubricas(datos: ResultadoRubricasHumano): string {
  if ('rubrics' in datos) {
    const lista =
      datos.rubrics.length > 0
        ? datos.rubrics.map((id) => `  - ${id}`)
        : ['  No hay rúbricas guardadas para esta asignatura.'];
    return ['', 'Rúbricas:', ...lista].join('\n');
  }
  if ('creada' in datos) {
    return [
      '',
      'Rúbrica creada.',
      `  ID: ${datos.creada}`,
      `  Asignatura: ${datos.asignaturaId}`,
    ].join('\n');
  }
  if ('generada' in datos) {
    return [
      '',
      'Rúbrica generada.',
      `  ID: ${datos.generada}`,
      `  Asignatura: ${datos.asignaturaId}`,
    ].join('\n');
  }
  if ('exportada' in datos) {
    return [
      '',
      'Rúbrica exportada.',
      `  ID: ${datos.exportada}`,
      `  Asignatura: ${datos.asignaturaId}`,
      `  Salida: ${datos.outputPath}`,
    ].join('\n');
  }
  return [
    '',
    datos.encontrada ? 'Rúbrica eliminada.' : 'No existía una rúbrica con ese id.',
    `  ID: ${datos.eliminada}`,
  ].join('\n');
}

function esResumenEjecucion(datos: unknown): datos is ResumenEjecucion {
  if (typeof datos !== 'object' || datos === null) return false;
  const candidato = datos as Partial<ResumenEjecucion>;
  return typeof candidato.ok === 'boolean' && typeof candidato.detalle === 'string';
}

function formatearResumenEjecucion(datos: ResumenEjecucion, comando: string): string {
  if (esResultadoSimulado(datos)) {
    return [
      '',
      `teacher ${comando}`,
      '',
      'Este comando está registrado, pero el CLI directo todavía no tiene una implementación real conectada para esta acción.',
      'No se ha creado ni modificado ningún artefacto.',
      '',
      'Siguiente paso:',
      `  Revisa teacher help ${comando} o usa el menú guiado con teacher.`,
    ].join('\n');
  }
  const detalleLargo = datos.detalle.includes('\n') || datos.detalle.trim().startsWith('#');
  if (detalleLargo) {
    return [
      '',
      `teacher ${comando}`,
      '',
      `Estado: ${datos.ok ? 'OK' : 'KO'}`,
      '',
      datos.detalle.trim(),
    ].join('\n');
  }
  return [
    '',
    `teacher ${comando}`,
    '',
    `Estado: ${datos.ok ? 'OK' : 'KO'}`,
    `Detalle: ${datos.detalle}`,
  ].join('\n');
}

function esResultadoSimulado(datos: unknown): boolean {
  return esResumenEjecucion(datos) && datos.detalle === 'operación simulada';
}

interface SalidaConArchivos {
  readonly rutaEscrita: string;
  readonly formato?: string;
  readonly archivos?: readonly string[];
}

function esSalidaConArchivos(datos: unknown): datos is SalidaConArchivos {
  if (typeof datos !== 'object' || datos === null) return false;
  const candidato = datos as Partial<SalidaConArchivos>;
  return typeof candidato.rutaEscrita === 'string';
}

function formatearSalidaConArchivos(datos: SalidaConArchivos): string {
  const archivos =
    datos.archivos !== undefined && datos.archivos.length > 0
      ? ['', 'Archivos:', ...datos.archivos.map((a) => `  - ${a}`)]
      : [];
  return [
    '',
    'Artefacto generado.',
    `  Salida: ${datos.rutaEscrita}`,
    `  Formato: ${datos.formato ?? 'no indicado'}`,
    ...archivos,
  ].join('\n');
}

// Re-exports de ayuda (corte C6): API pública estable.
export {
  formatearAyudaCli,
  formatearAyudaComando,
  normalizarTokenAyuda,
} from './cli-ayuda.js';
// Re-exports de la consola interactiva (corte C6 de cli.ts): mantienen
// estable la API pública del módulo para tests y consumidores externos.
export {
  ejecutarConsolaInteractiva,
  formatearCatalogoGuiado,
  formatearConfiguradorMateriales,
  formatearMenuAuditoriaGuiado,
  formatearMenuCalendarioGuiado,
  formatearMenuCuracionTemasGuiado,
  formatearMenuEjerciciosGuiado,
  formatearMenuExportacionGuiado,
  formatearMenuGrafosGuiado,
  formatearMenuGuiado,
  formatearMenuRubricasGuiado,
  formatearSubmenuMaterialesGuiado,
  inferirAsignaturaTemaDesdeTexto,
  listarCarpetasCandidatasTemario,
} from './cli-interactivo.js';
