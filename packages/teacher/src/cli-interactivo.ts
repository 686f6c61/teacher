/**
 * @module @uni-686f6c61/teacher/cli-interactivo
 *
 * Consola interactiva del CLI directo: menú guiado, asistentes paso a
 * paso (setup, ingesta, materiales, packs, grafos, evaluación,
 * exportaciones, auditoría) y actualización guiada. Corte 1 del troceo
 * de cli.ts (C6, docs/plan-troceo-monolitos.md): código movido tal
 * cual.
 */
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { esErrorTipado } from '@uni-686f6c61/core';
import { abrirStore } from '@uni-686f6c61/teacher-kb';
import * as YAML from 'yaml';
import {
  ASIGNATURA_DEFECTO,
  ASIGNATURA_NOMBRE_DEFECTO,
  CARPETAS_IGNORADAS_TEMARIO,
  debeAbrirConsolaInteractiva,
  dispatch,
  extraerRutasDetalleSeguimiento,
  formatearAyudaCli,
  formatearAyudaComando,
  INTERVALO_PROGRESO_MS,
  normalizarTokenAyuda,
  PROMPT_INTERACTIVO,
  TIMEOUT_LAB_CLI_DEFECTO_MS,
} from './cli.js';
import { imprimirResultadoError, type ResultadoHandler } from './commands/comun.js';
import { dependenciasStub } from './commands/dependencias.js';
import { dependenciasProd } from './commands/dependencias-prod.js';
import { obtenerHandler } from './commands/index.js';
import { type ReporteEstado, statusPuro } from './commands/status.js';
import { parsearFlags, tokenizarLineaComando } from './lib/args.js';
import { formatearMarcaCli } from './lib/branding.js';
import { preguntaConfirmacion } from './lib/cli-prompts.js';
import {
  leerIdiomaSalidaCurso,
  leerPresentacionCurso,
  type PresentacionCurso,
} from './lib/course-runtime.js';
import { estiloTerminal } from './lib/estilo.js';
import { ExitCode, type ExitCodeValor } from './lib/exit-codes.js';
import { traducir } from './lib/i18n-errors.js';
import {
  etiquetaIdiomaSalida,
  type IdiomaSalida,
  idiomaSalidaDesdeValor,
  normalizarIdiomaSalida,
} from './lib/idioma-salida.js';
import { CONFIG_INGESTA_LOCAL, ingestarTemarioLocal } from './lib/ingest-real.js';
import { aviso, error as imprimirError, info } from './lib/output.js';
import {
  existePerfil,
  leerPerfil,
  obtenerRutaCredenciales,
  obtenerRutaPerfil,
} from './lib/profile.js';
import {
  comprobarActualizacion,
  type EstadoActualizacionOk,
  instalarActualizacionDesdeGithub,
} from './lib/update.js';

type LectorInteractivo = ReturnType<typeof createInterface>;
type ResultadoEntradaInteractiva =
  | { readonly tipo: 'continuar'; readonly exitCode?: ExitCodeValor }
  | { readonly tipo: 'salir' };

interface EstadoSesionInteractiva {
  asignaturaId: string;
  asignaturaNombre: string;
  idiomaSalida: IdiomaSalida;
  carpetaSalida?: string;
}

interface RutaPegada {
  readonly tipo: 'temario' | 'store';
  readonly ruta: string;
}

export interface CarpetaTemarioCandidata {
  readonly ruta: string;
  readonly nombre: string;
  readonly archivosSoportados: number;
}

type TipoAccionGuiada = 'setup' | 'onboard' | 'ingest' | 'reindex' | 'pack-practicas' | 'status';

interface AccionGuiada {
  readonly tipo: TipoAccionGuiada;
  readonly etiqueta: string;
  readonly titulo: string;
  readonly descripcion: string;
  readonly requiereConfirmacion: boolean;
}

export async function ejecutarConsolaInteractiva(): Promise<ExitCodeValor> {
  const lector = createInterface({ input: process.stdin, output: process.stdout });
  const estado = crearEstadoSesionInicial();
  info(formatearBienvenidaConsola(estado));
  let ultimoExitCode: ExitCodeValor = ExitCode.OK;
  try {
    const resultadoUpdate = await revisarActualizacionEnArranque(lector);
    if (resultadoUpdate === 'salir') return ExitCode.OK;
    while (true) {
      let linea = '';
      try {
        linea = (await lector.question(PROMPT_INTERACTIVO)).trim();
      } catch {
        info('\nHasta luego.');
        return ExitCode.OK;
      }
      if (linea.length === 0) {
        const resultadoSiguiente = await ejecutarSiguienteGuiado(lector, estado);
        if (resultadoSiguiente.tipo === 'salir') return ExitCode.OK;
        if (resultadoSiguiente.exitCode !== undefined) {
          ultimoExitCode = resultadoSiguiente.exitCode;
          if (ultimoExitCode !== ExitCode.OK) {
            aviso(
              'No se pudo completar la acción. Escribe menu para orientarte o elige otro paso.',
            );
          }
        }
        continue;
      }
      let resultadoEntrada: ResultadoEntradaInteractiva;
      try {
        resultadoEntrada = await manejarEntradaInteractiva(lector, linea, estado);
      } catch (e: unknown) {
        if (esCancelacionInteractiva(e)) {
          info('\nHasta luego.');
          return ExitCode.OK;
        }
        throw e;
      }
      if (resultadoEntrada.tipo === 'salir') return ExitCode.OK;
      if (resultadoEntrada.exitCode !== undefined) {
        ultimoExitCode = resultadoEntrada.exitCode;
        if (ultimoExitCode !== ExitCode.OK) {
          aviso('No se pudo completar la acción. Pulsa Enter para ver el menú o elige otro paso.');
        }
      }
    }
  } finally {
    lector.close();
  }
}

async function manejarEntradaInteractiva(
  lector: LectorInteractivo,
  linea: string,
  estado: EstadoSesionInteractiva,
): Promise<ResultadoEntradaInteractiva> {
  const normalizada = normalizarTokenAyuda(linea);
  if (normalizada === 'exit' || normalizada === 'quit' || normalizada === 'q') {
    info('Hasta luego.');
    return { tipo: 'salir' };
  }
  if (normalizada === 'menu') {
    info(formatearMenuGuiado(estado));
    return { tipo: 'continuar' };
  }
  // En el menú guiado, "ayuda" enseña los atajos en lenguaje docente;
  // la referencia técnica de comandos sigue en "comandos" o "help <cmd>".
  if (normalizada === 'help') {
    info(formatearAyudaAtajos());
    info(estiloTerminal().descripcion('Para la lista técnica de comandos escribe: comandos'));
    return { tipo: 'continuar' };
  }
  if (normalizada === 'comandos') {
    info(formatearAyudaCli());
    return { tipo: 'continuar' };
  }
  if (normalizada === 'siguiente') {
    return ejecutarSiguienteGuiado(lector, estado);
  }
  const opcionGuiada = await ejecutarOpcionGuiada(lector, normalizada, estado);
  if (opcionGuiada !== undefined) return opcionGuiada;
  const rutaPegada = interpretarRutaPegada(linea);
  if (rutaPegada !== undefined) {
    if (rutaPegada.tipo === 'store') {
      anunciarOpcion('5', 'Importar un índice store.db existente');
      return ejecutarImportarStoreGuiado(lector, estado, rutaPegada.ruta);
    }
    anunciarOpcion('4', 'Ingestar temario desde documentos o carpeta');
    return ejecutarIngestGuiado(lector, estado, rutaPegada.ruta);
  }
  if (/^\d+$/u.test(normalizada)) {
    aviso('No existe esa opción. Escribe un número del 0 al 9, o pulsa Enter para ver el menú.');
    return { tipo: 'continuar' };
  }

  const tokenizado = tokenizarLineaComando(linea);
  if (!tokenizado.ok) {
    aviso(tokenizado.mensaje);
    return { tipo: 'continuar' };
  }
  const tokens =
    tokenizado.tokens[0] === 'teacher' ? tokenizado.tokens.slice(1) : tokenizado.tokens;
  if (tokens.length === 0) {
    info(formatearAyudaCli());
    return { tipo: 'continuar' };
  }
  const [primero, segundo] = tokens;
  const primeroNormalizado = primero !== undefined ? normalizarTokenAyuda(primero) : '';
  if (primeroNormalizado === 'help') {
    if (segundo === undefined) info(formatearAyudaCli());
    else info(formatearAyudaComando(segundo));
    return { tipo: 'continuar' };
  }
  return { tipo: 'continuar', exitCode: await dispatch(tokens) };
}

function formatearBienvenidaConsola(estado: EstadoSesionInteractiva): string {
  return [
    formatearMarcaCli(),
    '',
    'Te guío paso a paso. Si dudas, pulsa Enter y haré el siguiente paso recomendado.',
    'Puedes escribir menu en cualquier momento para volver aquí.',
    '',
    formatearMenuGuiado(estado),
  ].join('\n');
}

export function formatearMenuGuiado(
  estado?: Pick<EstadoSesionInteractiva, 'asignaturaId' | 'asignaturaNombre'> &
    Partial<Pick<EstadoSesionInteractiva, 'idiomaSalida'>>,
): string {
  const estadoMenu = estado ?? {
    asignaturaId: ASIGNATURA_DEFECTO,
    asignaturaNombre: ASIGNATURA_NOMBRE_DEFECTO,
    idiomaSalida: 'es' as const,
  };
  const accion = calcularAccionRecomendada(estadoMenu);
  const e = estiloTerminal();
  const opcion = (numero: string, titulo: string, detalle: string): string =>
    `  ${e.numero(`[${numero}]`)} ${titulo.padEnd(30)} ${e.descripcion(detalle)}`;
  return [
    ...lineasEstadoRapido(estadoMenu),
    '',
    `${e.titulo('Siguiente recomendado:')} ${accion.etiqueta} ${accion.titulo}`,
    `  ${e.descripcion(accion.descripcion)}`,
    `  ${e.descripcion('Pulsa Enter para hacerlo, o elige otra opción.')}`,
    '',
    opcion('1', 'Mi asignatura y temario', 'crear, traer documentos, portada'),
    opcion('2', 'Crear materiales de clase', 'guiones, diapositivas, casos…'),
    opcion('3', 'Ejercicios y evaluación', 'tests, prácticas, corregir, Moodle'),
    opcion('4', 'Preguntar al temario', 'respuesta con cita exacta'),
    opcion('5', 'Exportar y revisar', 'HTML, PDF, Word, auditar'),
    '',
    `  ${e.numero('[8]')} Ver más opciones   ${e.numero('[9]')} Ajustes   ${e.numero('[0]')} Salir`,
    '',
    e.descripcion(
      `Escribe ${e.atajo('ayuda')} para ver los atajos. Pegar aquí una carpeta o un PDF inicia la lectura del temario.`,
    ),
    '',
  ].join('\n');
}

/**
 * Pantalla de atajos (auditoría UX 2026-06): la lista completa sale del
 * menú principal y vive aquí, agrupada y explicada.
 */
export function formatearAyudaAtajos(): string {
  const e = estiloTerminal();
  const fila = (atajo: string, detalle: string): string =>
    `  ${e.atajo(atajo.padEnd(14))} ${e.descripcion(detalle)}`;
  return [
    '',
    e.titulo('Atajos: escríbelos en cualquier momento'),
    '',
    fila('clase', 'preparar una clase completa de un tema'),
    fila('todo', 'crear el pack completo del curso'),
    fila('configurador', 'elegir paquetes o materiales concretos'),
    fila('prácticas', 'prácticas o laboratorios por temas'),
    fila('ejercicios', 'tests, problemas y banco Moodle'),
    fila('evaluar', 'corregir una entrega con rúbrica'),
    fila('exportar', 'HTML, PDF, Word, LaTeX, Moodle, ICS'),
    fila('auditar', 'revisar citas, cobertura y costes'),
    fila('grafos', 'mapas conceptuales del temario'),
    fila('idioma', 'cambiar el idioma de los materiales'),
    fila('portada', 'editar la portada de los documentos'),
    fila('actualizar', 'buscar una versión nueva de teacher'),
    fila('menu', 'volver al menú principal'),
    fila('salir', 'cerrar teacher'),
    '',
  ].join('\n');
}

const ANCHO_CAJA_SUBMENU = 58;
type ModoCabeceraGuiada = 'menu' | 'asistente' | 'consulta';

function lineaCajaSubmenu(texto: string, decorar?: (t: string) => string): string {
  const recortado =
    texto.length > ANCHO_CAJA_SUBMENU ? `${texto.slice(0, ANCHO_CAJA_SUBMENU - 3)}...` : texto;
  const contenido = recortado.padEnd(ANCHO_CAJA_SUBMENU);
  return `│ ${decorar !== undefined ? decorar(contenido) : contenido} │`;
}

function lineasCabeceraSubmenu(
  titulo: string,
  ruta: string,
  modo: ModoCabeceraGuiada = 'asistente',
): readonly string[] {
  const navegacion =
    modo === 'menu'
      ? 'Navegación: [0] Volver; menu vuelve al inicio.'
      : modo === 'consulta'
        ? 'Navegación: al terminar, escribe menu para volver.'
        : 'Navegación: Enter acepta sugeridos; Ctrl+C cancela.';
  const e = estiloTerminal();
  const horizontal = '─'.repeat(ANCHO_CAJA_SUBMENU + 2);
  return [
    '',
    `┌${horizontal}┐`,
    lineaCajaSubmenu(titulo, e.titulo),
    lineaCajaSubmenu(`Ruta: ${ruta}`, e.descripcion),
    lineaCajaSubmenu(navegacion, e.descripcion),
    `└${horizontal}┘`,
    '',
  ];
}

function esSeleccionVolver(valor: string): boolean {
  const normalizada = valor.trim().toLocaleLowerCase('es');
  return (
    normalizada === '0' ||
    normalizada === 'volver' ||
    normalizada === 'menu' ||
    normalizada === 'menú'
  );
}

function lineasEstadoRapido(
  estado: Pick<EstadoSesionInteractiva, 'asignaturaId' | 'asignaturaNombre'> &
    Partial<Pick<EstadoSesionInteractiva, 'idiomaSalida'>>,
): readonly string[] {
  const proveedor = leerProveedorActivoPrincipal();
  const estadoCredencial =
    proveedor === undefined ? 'no configurado' : credencialActivaOk(proveedor) ? 'OK' : 'pendiente';
  const resumenIndice = leerResumenIndiceAsignatura(estado.asignaturaId);
  const lineas = [
    `Asignatura actual: ${estado.asignaturaId} (${estado.asignaturaNombre})`,
    `Idioma de salida: ${etiquetaIdiomaSalida(idiomaSalidaDesdeValor(estado.idiomaSalida))}`,
    proveedor === undefined
      ? 'Proveedor IA: no configurado'
      : `Proveedor IA: ${proveedor.proveedor} (${proveedor.modelo}); credenciales ${estadoCredencial}`,
    existsSync(resolve(process.cwd(), 'course.config.yml'))
      ? 'Configuración de asignatura: OK'
      : 'Configuración de asignatura: pendiente',
  ];
  if (resumenIndice === undefined) {
    lineas.push('Temario: todavía sin índice conectado');
    return lineas;
  }
  lineas.push(
    `Temario: ${String(resumenIndice.fuentes)} fuente(s), ${String(resumenIndice.chunks)} fragmentos`,
    `Búsqueda semántica: ${String(resumenIndice.chunksVectorizados)}/${String(resumenIndice.chunks)} fragmentos vectorizados; dimensión ${String(resumenIndice.embeddingDim)}`,
  );
  if (resumenIndice.vinculosTemaChunk > 0) {
    lineas.push(`Temas: ${String(resumenIndice.temas)} tema(s) vinculados al índice`);
  }
  return lineas;
}

function calcularAccionRecomendada(
  estado: Pick<EstadoSesionInteractiva, 'asignaturaId' | 'asignaturaNombre'>,
): AccionGuiada {
  const proveedor = leerProveedorActivoPrincipal();
  if (proveedor === undefined || !credencialActivaOk(proveedor)) {
    return {
      tipo: 'setup',
      etiqueta: '[9]',
      titulo: 'Configurar proveedor y modelo',
      descripcion: 'Primero preparo la conexión con NaN, Ollama Cloud u otro servidor compatible.',
      requiereConfirmacion: false,
    };
  }
  if (!existsSync(resolve(process.cwd(), 'course.config.yml'))) {
    return {
      tipo: 'onboard',
      etiqueta: '[1]',
      titulo: 'Crear o seleccionar una asignatura',
      descripcion: 'Después guardaré el ID y el nombre visible de la asignatura actual.',
      requiereConfirmacion: false,
    };
  }
  const resumenIndice = leerResumenIndiceAsignatura(estado.asignaturaId);
  if (resumenIndice === undefined) {
    return {
      tipo: 'ingest',
      etiqueta: '[1]',
      titulo: 'Ingestar documentos o carpeta de temario',
      descripcion:
        'Leeré documentos, extraeré texto y crearé referencias por tema, página y bloque.',
      requiereConfirmacion: false,
    };
  }
  if (resumenIndice.chunks > 0 && resumenIndice.chunksVectorizados < resumenIndice.chunks) {
    return {
      tipo: 'reindex',
      etiqueta: '[reindex]',
      titulo: 'Vectorizar el índice',
      descripcion: 'Calcularé embeddings para activar búsqueda semántica sobre el temario.',
      requiereConfirmacion: true,
    };
  }
  return {
    tipo: 'pack-practicas',
    etiqueta: '[3]',
    titulo: 'Crear pack inicial de prácticas/laboratorios',
    descripcion: 'Generaré materiales reales por temas para que puedas revisar calidad y citas.',
    requiereConfirmacion: true,
  };
}

function credencialActivaOk(proveedor: ProveedorActivoPrincipal): boolean {
  const directa = process.env[proveedor.envVar];
  if (typeof directa === 'string' && directa.trim().length > 0) return true;
  const rutaPerfil = obtenerRutaPerfil();
  const rutaCredenciales = obtenerRutaCredenciales(rutaPerfil);
  if (!existsSync(rutaCredenciales)) return false;
  try {
    const modo = statSync(rutaCredenciales).mode & 0o777;
    if (modo !== 0o600) return false;
    const contenido = readFileSync(rutaCredenciales, 'utf8');
    const prefijo = `${proveedor.envVar}=`;
    return contenido
      .split('\n')
      .some((linea) => linea.startsWith(prefijo) && linea.slice(prefijo.length).trim().length > 0);
  } catch {
    return false;
  }
}

export function formatearCatalogoGuiado(
  estado: Pick<EstadoSesionInteractiva, 'asignaturaId' | 'asignaturaNombre'>,
): string {
  const e = estiloTerminal();
  const fila = (nombre: string, detalle: string): string =>
    `  · ${nombre.padEnd(26)} ${e.descripcion(detalle)}`;
  const grupo = (titulo: string): string => e.titulo(titulo);
  return [
    ...lineasCabeceraSubmenu('Catálogo de materiales', 'Menú principal > [2] > [8]', 'consulta'),
    '',
    `Asignatura actual: ${estado.asignaturaId} (${estado.asignaturaNombre})`,
    e.descripcion('Pantalla de consulta: aquí no se genera nada.'),
    e.descripcion(
      'Para crear cualquiera de estos materiales usa el configurador ([2] > [1]) o el atajo entre paréntesis.',
    ),
    '',
    grupo('Para preparar la clase'),
    fila('Guion docente', 'plan de clase listo para impartir'),
    fila('Vocabulario', 'glosario con definición, ejemplo y cita'),
    fila('Introductor al tema', 'contexto previo con caso cotidiano'),
    fila('Diapositivas', 'secuencia visual con notas docentes'),
    fila('Caso docente', 'debate con 4-6 preguntas abiertas'),
    fila('Bibliografía', 'libros y papers verificados del tema'),
    '',
    grupo('Para la clase en vivo'),
    fila('Ficha de actividad', 'tarea corta con entregable y criterios'),
    fila('Preguntas para dinamizar', 'activar conversación en el aula'),
    fila('Banco de analogías', 'analogías útiles y sus límites'),
    fila('Errores frecuentes', 'malentendidos típicos y cómo corregirlos'),
    fila('Ejemplos y contraejemplos', 'banco para explicar y corregir'),
    '',
    grupo('Para evaluar y repasar'),
    fila('Simulador', '10 preguntas de comprensión con guía'),
    fila('Ticket de salida', 'cierre rápido de clase con OK/KO'),
    fila('Ejercicios', 'tests, abiertas, problemas y código'),
    fila('Laboratorio', 'práctica completa con solución'),
    fila('Pack de prácticas', 'varias prácticas en una pasada'),
    fila('Matriz de competencias', 'resultados y evidencias alineados'),
    '',
    grupo('Para ver relaciones'),
    fila('Grafo de tema', 'mapa conceptual navegable en HTML'),
    fila('Grafo del curso', 'mapa global con prerrequisitos'),
    '',
    e.descripcion(
      'Atajos directos: clase (una clase completa), todo (curso entero), configurador (elegir), ejercicios, lab, prácticas, grafos.',
    ),
    e.descripcion('Los comandos técnicos equivalentes están en la guía: docs/commands.md.'),
    '',
  ].join('\n');
}

export function formatearSubmenuMaterialesGuiado(
  estado: Pick<EstadoSesionInteractiva, 'asignaturaId' | 'asignaturaNombre'>,
): string {
  const e = estiloTerminal();
  const fila = (n: string, titulo: string, detalle: string): string =>
    `  ${e.numero(`[${n}]`)} ${titulo.padEnd(42)} ${e.descripcion(detalle)}`;
  return [
    ...lineasCabeceraSubmenu('Materiales docentes', 'Menú principal > [2]', 'menu'),
    `Asignatura actual: ${estado.asignaturaId} (${estado.asignaturaNombre})`,
    '',
    e.descripcion('Elige una acción. No genero nada hasta que entres en un asistente y confirmes.'),
    '',
    fila('1', 'Configurador guiado', 'elegir paquetes o materiales sueltos'),
    fila('2', 'Preparar una clase completa', 'todo lo de un tema en una pasada'),
    fila('3', 'Crear pack completo de curso', 'todos los temas, con HTML y auditoría'),
    fila('4', 'Laboratorio de un tema', 'práctica completa con solución'),
    fila('5', 'Prácticas por temas', 'varias prácticas en una pasada'),
    fila('6', 'Ejercicios, tests y Moodle', 'evaluación y repaso por niveles'),
    fila('7', 'Grafos y mapas', 'mapa de tema y mapa global del curso'),
    fila('8', 'Ver catálogo de materiales', 'qué es cada material, sin generar'),
    fila('9', 'Revisar, exportar o auditar', 'HTML, PDF, Word, citas y costes'),
    `  ${e.numero('[0]')} Volver al menú principal`,
    '',
    e.descripcion(
      'Atajos: configurador, clase, todo, lab, prácticas, ejercicios, grafos, catálogo.',
    ),
    '',
  ].join('\n');
}

export function formatearMenuRubricasGuiado(): string {
  return [
    ...lineasCabeceraSubmenu('Rúbricas', 'Menú principal > [3] > Rúbricas', 'menu'),
    '  [1] Listar rúbricas de la asignatura',
    '  [2] Generar una rúbrica asistida por IA',
    '  [3] Exportar una rúbrica a Markdown',
    '  [4] Eliminar una rúbrica',
    '  [5] Importar una rúbrica YAML',
    '  [0] Volver',
    '',
  ].join('\n');
}

export function formatearMenuCuracionTemasGuiado(): string {
  return [
    ...lineasCabeceraSubmenu(
      'Curación de temas y cobertura',
      'Menú principal > [8] > Temas',
      'menu',
    ),
    '  [1] Proponer taxonomía inicial del temario',
    '  [2] Revisar o aceptar la taxonomía propuesta',
    '  [3] Detectar huecos de temario, calendario o prerrequisitos',
    '  [4] Verificar fuentes, páginas y bloques del índice',
    '  [0] Volver',
    '',
  ].join('\n');
}

export function formatearMenuCalendarioGuiado(): string {
  return [
    ...lineasCabeceraSubmenu('Calendario', 'Menú principal > [8] > Calendario', 'menu'),
    '  [1] Vincular un calendario ICS/YAML a los temas',
    '  [2] Exportar calendario del curso a YAML',
    '  [3] Exportar calendario a ICS',
    '  [0] Volver',
    '',
  ].join('\n');
}

export function formatearMenuGrafosGuiado(): string {
  return [
    ...lineasCabeceraSubmenu('Grafos y mapas', 'Menú principal > [2] > [7]', 'menu'),
    'Crearé mapas del temario con referencias: Markdown/Mermaid, HTML estático, HTML interactivo sin instalar nada y GEXF para Gephi.',
    '',
    'Opciones de grafo:',
    '  [1] Grafo conceptual de un tema',
    '  [2] Grafo global del curso',
    '  [3] Ambos',
    '  [0] Volver',
    '',
  ].join('\n');
}

async function ejecutarSiguienteGuiado(
  lector: LectorInteractivo,
  estado: EstadoSesionInteractiva,
): Promise<ResultadoEntradaInteractiva> {
  const accion = calcularAccionRecomendada(estado);
  anunciarOpcion('siguiente', accion.titulo);
  switch (accion.tipo) {
    case 'setup':
      info(accion.descripcion);
      return ejecutarSetupGuiado();
    case 'onboard':
      info(accion.descripcion);
      return ejecutarOnboardGuiado(lector, estado);
    case 'ingest':
      info(accion.descripcion);
      return ejecutarIngestGuiado(lector, estado);
    case 'reindex':
      if (
        !(await confirmarAccionGuiada(lector, accion, [
          'Calcularé embeddings para los fragmentos pendientes.',
          'Esto puede tardar varios minutos según el proveedor.',
        ]))
      ) {
        info('De acuerdo, no vectorizo todavía. Escribe menu para elegir otra cosa.');
        return { tipo: 'continuar' };
      }
      return ejecutarReindexGuiado(estado);
    case 'pack-practicas':
      info(accion.descripcion);
      return ejecutarPracticasGuiado(lector, estado);
    case 'status':
      return ejecutarStatusGuiado(estado);
  }
}

async function confirmarAccionGuiada(
  lector: LectorInteractivo,
  accion: Pick<AccionGuiada, 'titulo'>,
  detalles: readonly string[],
): Promise<boolean> {
  info('');
  info(`Antes de empezar: ${accion.titulo}`);
  for (const detalle of detalles) {
    info(`  - ${detalle}`);
  }
  info('');
  return preguntaConfirmacion(lector, '¿Continúo?', 's');
}

async function revisarActualizacionEnArranque(
  lector: LectorInteractivo,
): Promise<'continuar' | 'salir'> {
  if (process.env['TEACHER_NO_UPDATE_CHECK'] === '1') return 'continuar';
  const estado = await comprobarActualizacion();
  if (!estado.ok || !estado.disponible) return 'continuar';

  info('');
  info(`Hay una versión nueva de teacher: v${estado.ultimaVersion}.`);
  info(`Versión instalada: v${estado.versionActual}. Release: ${estado.htmlUrl}`);
  info('Si actualizas ahora, cerraré esta sesión al terminar para que vuelvas a abrir teacher.');
  const instalar = await preguntaConfirmacion(
    lector,
    '¿Quieres instalar la actualización ahora?',
    's',
  );
  if (!instalar) {
    info('De acuerdo. Puedes actualizar más tarde con: teacher update');
    return 'continuar';
  }
  const exitCode = await instalarActualizacionGuiada(estado);
  return exitCode === ExitCode.OK ? 'salir' : 'continuar';
}

export async function ejecutarActualizacionDirecta(
  argv: readonly string[],
): Promise<ExitCodeValor> {
  const { flags } = parsearFlags(argv);
  const json = flagBooleana(flags, 'json');
  const yes = flagBooleana(flags, 'yes') || flagBooleana(flags, 'si') || flagBooleana(flags, 'sí');
  const checkOnly =
    flagBooleana(flags, 'check-only') ||
    flagBooleana(flags, 'checkOnly') ||
    flagBooleana(flags, 'solo-comprobar');
  const estado = await comprobarActualizacion({
    forzar: true,
    usarCache: !flagBooleana(flags, 'no-cache'),
  });

  if (json) {
    info(JSON.stringify(estado, null, 2));
    return estado.ok ? ExitCode.OK : ExitCode.TYPED_ERROR;
  }
  if (!estado.ok) {
    imprimirError('No he podido comprobar actualizaciones.');
    aviso(estado.mensaje);
    return ExitCode.TYPED_ERROR;
  }
  if (!estado.disponible) {
    info(`Teacher ya está actualizado: v${estado.versionActual}.`);
    return ExitCode.OK;
  }

  info(`Hay una versión nueva de teacher: v${estado.ultimaVersion}.`);
  info(`Versión instalada: v${estado.versionActual}. Release: ${estado.htmlUrl}`);
  if (checkOnly) return ExitCode.OK;
  if (yes) return instalarActualizacionGuiada(estado);
  if (!debeAbrirConsolaInteractiva()) {
    aviso('Ejecuta teacher update --yes para instalarla automáticamente.');
    return ExitCode.OK;
  }

  const lector = createInterface({ input: process.stdin, output: process.stdout });
  try {
    const instalar = await preguntaConfirmacion(
      lector,
      '¿Quieres instalar la actualización ahora?',
      's',
    );
    if (!instalar) {
      info('Actualización cancelada.');
      return ExitCode.OK;
    }
  } finally {
    lector.close();
  }
  return instalarActualizacionGuiada(estado);
}

async function ejecutarActualizacionInteractiva(lector: LectorInteractivo): Promise<ExitCodeValor> {
  const estado = await comprobarActualizacion({ forzar: true });
  if (!estado.ok) {
    imprimirError('No he podido comprobar actualizaciones.');
    aviso(estado.mensaje);
    return ExitCode.TYPED_ERROR;
  }
  if (!estado.disponible) {
    info(`Teacher ya está actualizado: v${estado.versionActual}.`);
    return ExitCode.OK;
  }
  info(`Hay una versión nueva de teacher: v${estado.ultimaVersion}.`);
  info(`Versión instalada: v${estado.versionActual}. Release: ${estado.htmlUrl}`);
  const instalar = await preguntaConfirmacion(
    lector,
    '¿Quieres instalar la actualización ahora?',
    's',
  );
  if (!instalar) {
    info('Actualización cancelada.');
    return ExitCode.OK;
  }
  return instalarActualizacionGuiada(estado);
}

async function instalarActualizacionGuiada(estado: EstadoActualizacionOk): Promise<ExitCodeValor> {
  info('');
  info(`Instalando teacher ${estado.tagName}. Esto puede tardar unos minutos.`);
  const exitCode = await instalarActualizacionDesdeGithub(estado);
  if (exitCode !== 0) {
    imprimirError('La actualización no se completó.');
    aviso('Revisa la salida anterior y vuelve a ejecutar teacher update.');
    return ExitCode.TYPED_ERROR;
  }
  info('');
  info(`Actualización instalada: ${estado.tagName}.`);
  info(
    'Reinicia el CLI para cargar la nueva versión: cierra esta sesión y ejecuta teacher de nuevo.',
  );
  return ExitCode.OK;
}

function flagBooleana(flags: Readonly<Record<string, boolean | string>>, nombre: string): boolean {
  return flags[nombre] === true || flags[nombre] === 'true' || flags[nombre] === '1';
}

async function ejecutarOpcionGuiada(
  lector: LectorInteractivo,
  opcion: string,
  estado: EstadoSesionInteractiva,
): Promise<ResultadoEntradaInteractiva | undefined> {
  switch (opcion) {
    case '0':
      info('Hasta luego.');
      return { tipo: 'salir' };
    case '1':
    case 'asignatura':
      anunciarOpcion('1', 'Mi asignatura y temario');
      return ejecutarAsignaturaTemarioGuiado(lector, estado);
    case 'status':
      anunciarOpcion('status', 'Comprobar instalación, conexión e índice');
      return ejecutarStatusGuiado(estado);
    case 'update':
      anunciarOpcion('actualizar', 'Comprobar e instalar actualización de teacher');
      return { tipo: 'continuar', exitCode: await ejecutarActualizacionInteractiva(lector) };
    case 'setup':
      anunciarOpcion('setup', 'Configurar proveedor y modelo');
      info('Te iré preguntando proveedor, modelo y credenciales. Puedes cancelar con Ctrl+C.');
      return ejecutarSetupGuiado();
    case 'onboard':
      anunciarOpcion('asignatura', 'Crear o seleccionar una asignatura');
      return ejecutarOnboardGuiado(lector, estado);
    case 'portada':
      anunciarOpcion('portada', 'Editar portada docente');
      return ejecutarPortadaGuiada(lector, estado);
    case 'idioma':
      anunciarOpcion('idioma', 'Cambiar idioma de salida');
      return ejecutarIdiomaSalidaGuiado(lector, estado);
    case 'ingest':
      anunciarOpcion('temario', 'Leer temario desde documentos o carpeta');
      return ejecutarIngestGuiado(lector, estado);
    case 'importar-store':
      anunciarOpcion('importar', 'Importar un índice de temario ya creado (store.db)');
      return ejecutarImportarStoreGuiado(lector, estado);
    case 'reindex':
    case 'vectorizar':
      anunciarOpcion('reindex', 'Vectorizar el índice para activar búsqueda semántica');
      return ejecutarReindexGuiado(estado);
    case '2':
    case 'materiales':
    case 'artefactos':
      anunciarOpcion('2', 'Crear materiales de clase');
      return ejecutarMaterialesGuiado(lector, estado);
    case 'configurador-materiales':
      anunciarOpcion('configurador', 'Configurar materiales docentes');
      return ejecutarConfiguradorMaterialesGuiado(lector, estado);
    case 'catalogo':
    case 'catálogo':
      anunciarOpcion('catálogo', 'Ver catálogo de materiales docentes');
      info(formatearCatalogoGuiado(estado));
      return { tipo: 'continuar' };
    case 'clase':
      anunciarOpcion('clase', 'Preparar una clase completa de un tema');
      return ejecutarClaseGuiada(lector, estado);
    case 'grafos':
    case 'grafo-conceptual':
    case 'grafo-curso':
      anunciarOpcion('grafos', 'Crear grafos y mapas del temario');
      return ejecutarGrafosGuiado(lector, estado, opcion);
    case 'curar-temas':
    case 'propose-topics':
    case 'review-topics':
      anunciarOpcion('temas', 'Curar temas, taxonomía y cobertura');
      return ejecutarCuracionTemasGuiada(lector, estado, opcion);
    case 'calendario':
    case 'bind-calendar':
    case 'export-calendar':
    case 'export-ics':
      anunciarOpcion('calendario', 'Vincular o exportar calendario');
      return ejecutarCalendarioGuiado(lector, estado, opcion);
    case 'pack-completo':
      anunciarOpcion('todo', 'Crear pack completo de curso');
      return ejecutarPackCompletoGuiado(lector, estado);
    case 'generar':
      anunciarOpcion('ejercicios', 'Crear ejercicios y pruebas');
      return ejecutarEjerciciosGuiado(lector, estado);
    case 'generar-laboratorio':
      anunciarOpcion('lab', 'Generar un laboratorio de un tema');
      return ejecutarLaboratorioGuiado(lector, estado);
    case 'generar-practica':
      anunciarOpcion('prácticas', 'Generar prácticas para varios temas');
      return ejecutarPracticasGuiado(lector, estado);
    case '4':
    case 'foro':
      anunciarOpcion('4', 'Preguntar al temario con respuesta citada');
      return ejecutarForoGuiado(lector, estado);
    case 'rubrica':
      anunciarOpcion('rúbrica', 'Crear, listar, exportar o eliminar rúbricas');
      return ejecutarRubricaGuiada(lector, estado);
    case 'evaluar':
    case 'teacher:evaluar':
      anunciarOpcion('evaluar', 'Evaluar o corregir una entrega');
      return ejecutarEvaluarGuiado(lector, estado);
    case 'exportar':
      anunciarOpcion('exportar', 'Exportar materiales');
      return ejecutarExportarGuiado(lector, estado);
    case 'auditar':
      anunciarOpcion('auditar', 'Auditar índice, citas y artefactos');
      return ejecutarAuditoriaGuiada(lector, estado);
    case '3':
    case 'evaluacion':
      anunciarOpcion('3', 'Ejercicios y evaluación');
      return ejecutarEvaluacionGuiada(lector, estado);
    case '5':
    case 'revisar':
      anunciarOpcion('5', 'Exportar y revisar');
      return ejecutarRevisionGuiada(lector, estado);
    case '9':
    case 'ajustes':
      anunciarOpcion('9', 'Ajustes');
      return ejecutarAjustesGuiado(lector, estado);
    case 'ayuda':
    case 'help':
      info(formatearAyudaAtajos());
      return { tipo: 'continuar' };
    case '8':
    case 'mas-acciones':
      anunciarOpcion('8', 'Ver más opciones');
      return ejecutarMasAccionesGuiado(lector, estado);
    default:
      return undefined;
  }
}

async function ejecutarMaterialesGuiado(
  lector: LectorInteractivo,
  estado: EstadoSesionInteractiva,
): Promise<ResultadoEntradaInteractiva> {
  info(formatearSubmenuMaterialesGuiado(estado));
  const seleccion = await preguntarConDefecto(lector, '¿Qué eliges? [número] (0 = volver)', '1');
  if (esSeleccionVolver(seleccion)) {
    info(formatearMenuGuiado(estado));
    return { tipo: 'continuar' };
  }
  switch (seleccion.trim().toLocaleLowerCase('es')) {
    case '1':
    case 'configurador':
    case 'selector':
      anunciarOpcion('6.1', 'Configurador guiado de materiales');
      return ejecutarConfiguradorMaterialesGuiado(lector, estado);
    case '2':
    case 'clase':
      anunciarOpcion('6.2', 'Preparar una clase completa de un tema');
      return ejecutarClaseGuiada(lector, estado);
    case '3':
    case 'todo':
    case 'pack':
    case 'completo':
      anunciarOpcion('6.3', 'Crear pack completo de curso');
      return ejecutarPackCompletoGuiado(lector, estado);
    case '4':
    case 'lab':
    case 'laboratorio':
      anunciarOpcion('6.4', 'Generar un laboratorio de un tema');
      return ejecutarLaboratorioGuiado(lector, estado);
    case '5':
    case 'practica':
    case 'práctica':
    case 'practicas':
    case 'prácticas':
      anunciarOpcion('6.5', 'Generar prácticas para varios temas');
      return ejecutarPracticasGuiado(lector, estado);
    case '6':
    case 'ejercicios':
    case 'moodle':
    case 'tests':
      anunciarOpcion('6.6', 'Crear ejercicios, tests y Moodle');
      return ejecutarEjerciciosGuiado(lector, estado);
    case '7':
    case 'grafos':
    case 'mapas':
      anunciarOpcion('6.7', 'Crear grafos y mapas del temario');
      return ejecutarGrafosGuiado(lector, estado, 'grafos');
    case '8':
    case 'catalogo':
    case 'catálogo':
      anunciarOpcion('6.8', 'Ver catálogo completo de materiales');
      info(formatearCatalogoGuiado(estado));
      return { tipo: 'continuar' };
    case '9':
    case 'revisar':
    case 'exportar':
    case 'auditar':
      anunciarOpcion('6.9', 'Revisar, exportar o auditar resultados');
      return ejecutarMasAccionesGuiado(lector, estado);
    default:
      aviso('No reconozco esa opción. Escribe un número del 0 al 9.');
      info('Para volver al menú principal, escribe 0 o menu.');
      return { tipo: 'continuar' };
  }
}

export function crearEstadoSesionInicial(cwd = process.cwd()): EstadoSesionInteractiva {
  const estado: EstadoSesionInteractiva = {
    asignaturaId: ASIGNATURA_DEFECTO,
    asignaturaNombre: ASIGNATURA_NOMBRE_DEFECTO,
    idiomaSalida: leerIdiomaSalidaCurso(cwd),
  };
  const rutaConfig = resolve(cwd, 'course.config.yml');
  if (!existsSync(rutaConfig)) return estado;
  try {
    const doc = YAML.parse(readFileSync(rutaConfig, 'utf8')) as {
      readonly asignatura?: { readonly id?: unknown; readonly nombre?: unknown };
      readonly idiomaSalida?: unknown;
    };
    const id = doc.asignatura?.id;
    const nombre = doc.asignatura?.nombre;
    return {
      asignaturaId: typeof id === 'string' && id.length > 0 ? id : estado.asignaturaId,
      asignaturaNombre:
        typeof nombre === 'string' && nombre.length > 0 ? nombre : estado.asignaturaNombre,
      idiomaSalida: idiomaSalidaDesdeValor(doc.idiomaSalida),
    };
  } catch {
    return estado;
  }
}

function actualizarAsignaturaSesion(
  estado: EstadoSesionInteractiva,
  asignaturaId: string,
  asignaturaNombre: string = estado.asignaturaNombre,
): void {
  estado.asignaturaId = asignaturaId;
  estado.asignaturaNombre = asignaturaNombre;
}

function anunciarOpcion(numero: string, titulo: string): void {
  info('');
  info(`Has elegido [${numero}] ${titulo}.`);
}

function esCancelacionInteractiva(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  return error.name === 'AbortError' || (error as { readonly code?: unknown }).code === 'ABORT_ERR';
}

async function ejecutarSetupGuiado(): Promise<ResultadoEntradaInteractiva> {
  const exitCode = await dispatch(['setup']);
  if (exitCode === ExitCode.OK) {
    info('');
    info('Configuración guardada.');
    info('Siguiente paso recomendado: [1] comprobar estado; después [3] crear la asignatura.');
  } else {
    info('');
    info('No se ha completado la configuración. Puedes volver a [2] cuando quieras.');
  }
  return { tipo: 'continuar', exitCode };
}

async function ejecutarStatusGuiado(
  estado: EstadoSesionInteractiva,
): Promise<ResultadoEntradaInteractiva> {
  const resultado = await statusPuro({ perfil: leerPerfilModelosParaStatus() });
  if (resultado.datos !== undefined) {
    info(formatearEstadoGuiado(resultado.datos, estado));
  }
  return { tipo: 'continuar', exitCode: ExitCode.OK };
}

function formatearEstadoGuiado(datos: ReporteEstado, estado: EstadoSesionInteractiva): string {
  const paquetesInstalados = datos.paquetes.filter((p) => p.estado === 'instalado').length;
  const proveedorActivo = leerProveedorActivoPrincipal();
  const estadoClaveActiva =
    proveedorActivo !== undefined ? (datos.claves[proveedorActivo.envVar] ?? 'ausente') : undefined;
  const indices = listarIndicesLocales();
  const indiceActual = rutaIndiceAsignatura(estado.asignaturaId);
  const resumenIndice = leerResumenIndiceAsignatura(estado.asignaturaId);
  const lineas = [
    '',
    'Estado resumido:',
    `  Asignatura actual: ${estado.asignaturaId} (${estado.asignaturaNombre})`,
    `  Versión: ${datos.umbrella.version}`,
    `  Paquetes: ${paquetesInstalados}/${datos.paquetes.length} instalados`,
    proveedorActivo !== undefined
      ? `  Proveedor LLM activo: ${proveedorActivo.proveedor} (${proveedorActivo.modelo})`
      : '  Proveedor LLM activo: no configurado',
    proveedorActivo !== undefined
      ? `  ${proveedorActivo.envVar}: ${estadoClaveActiva ?? 'ausente'}`
      : '  Credenciales LLM: ausentes',
    `  Índice de la asignatura actual: ${existsSync(indiceActual) ? 'OK' : 'no encontrado'}`,
    `  Índices locales: ${indices.length === 0 ? 'ninguno encontrado' : `${indices.length} encontrado(s)`}`,
  ];

  for (const indice of indices.slice(0, 5)) {
    lineas.push(`    - ${indice}`);
  }
  if (indices.length > 5) {
    lineas.push(`    - ... y ${indices.length - 5} más`);
  }
  if (resumenIndice !== undefined) {
    lineas.push(
      '',
      'Detalle del índice actual:',
      `  Fuentes/PDFs: ${String(resumenIndice.fuentes)}`,
      `  Fragmentos: ${String(resumenIndice.chunks)} (${formatearNumero(resumenIndice.mediaCaracteres)} caracteres de media; min ${String(resumenIndice.minCaracteres)}, max ${String(resumenIndice.maxCaracteres)})`,
      `  Partición local: objetivo ${String(CONFIG_INGESTA_LOCAL.tamanoChunk)} caracteres, solape ${String(CONFIG_INGESTA_LOCAL.overlapChunk)}, por página.`,
      `  Localización: ${String(resumenIndice.chunksConPagina)}/${String(resumenIndice.chunks)} con página; ${String(resumenIndice.chunksConParrafo)}/${String(resumenIndice.chunks)} con párrafo/bloque; ${String(resumenIndice.chunksConSeccion)}/${String(resumenIndice.chunks)} con sección.`,
      `  Vectorización: ${String(resumenIndice.chunksVectorizados)}/${String(resumenIndice.chunks)} fragmentos; dimensión store ${String(resumenIndice.embeddingDim)}; modelo ${resumenIndice.modelos.length > 0 ? resumenIndice.modelos.join(', ') : 'pendiente'}.`,
      `  Temas vinculados: ${String(resumenIndice.temas)} tema(s), ${String(resumenIndice.vinculosTemaChunk)} vínculo(s) tema-fragmento.`,
    );
    if (resumenIndice.vinculosTemaChunk > 0) {
      lineas.push('  Estado de temas: hay fragmentos con tema vinculado; las citas lo indicarán.');
    } else {
      lineas.push('  Estado de temas: aún no hay temas vinculados al índice.');
    }
    if (resumenIndice.chunksVectorizados === 0 && resumenIndice.chunks > 0) {
      lineas.push(
        '  Aviso: la ingesta guiada actual crea fragmentos y FTS, pero no ha materializado embeddings vectoriales.',
      );
    }
  }

  lineas.push(
    '',
    ...siguientePasoEstado(estadoClaveActiva ?? 'ausente', existsSync(indiceActual)),
    '',
  );
  return lineas.join('\n');
}

interface ProveedorActivoPrincipal {
  readonly proveedor: string;
  readonly modelo: string;
  readonly envVar: string;
}

function leerProveedorActivoPrincipal(): ProveedorActivoPrincipal | undefined {
  const rutaPerfil = obtenerRutaPerfil();
  if (!existePerfil(rutaPerfil)) return undefined;
  try {
    const perfil = leerPerfil(rutaPerfil);
    const orden = ['nan', 'anthropic', 'openai', 'google', 'ollama-cloud', 'openrouter'] as const;
    for (const proveedor of orden) {
      const cfg = perfil.proveedores[proveedor];
      if (cfg === undefined || !cfg.activo || cfg.env_var_clave === undefined) continue;
      return {
        proveedor,
        modelo: cfg.modelo_default ?? 'modelo por defecto',
        envVar: cfg.env_var_clave,
      };
    }
  } catch {
    return undefined;
  }
  return undefined;
}

function leerPerfilModelosParaStatus(): 'frontier' | 'nan' | 'ollama' | 'hybrid' {
  const rutaPerfil = obtenerRutaPerfil();
  if (!existePerfil(rutaPerfil)) return 'ollama';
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
    return 'ollama';
  } catch {
    return 'ollama';
  }
}

interface ResumenIndiceAsignatura {
  readonly fuentes: number;
  readonly chunks: number;
  readonly chunksConPagina: number;
  readonly chunksConParrafo: number;
  readonly chunksConSeccion: number;
  readonly chunksVectorizados: number;
  readonly embeddingDim: number;
  readonly modelos: readonly string[];
  readonly temas: number;
  readonly vinculosTemaChunk: number;
  readonly mediaCaracteres: number;
  readonly minCaracteres: number;
  readonly maxCaracteres: number;
}

export function leerResumenIndiceAsignatura(
  asignaturaId: string,
  cwd = process.cwd(),
): ResumenIndiceAsignatura | undefined {
  const ruta = rutaIndiceAsignatura(asignaturaId, cwd);
  if (!existsSync(ruta)) return undefined;
  let store: ReturnType<typeof abrirStore> | undefined;
  try {
    store = abrirStore({ ruta, dimEmbeddings: CONFIG_INGESTA_LOCAL.dimEmbeddings });
    const db = store.conexion();
    const metricas = db
      .prepare(
        `SELECT
           COUNT(*) AS chunks,
           SUM(CASE WHEN c.page IS NOT NULL THEN 1 ELSE 0 END) AS chunksConPagina,
           SUM(CASE WHEN json_extract(c.metadata_json, '$.paragraphStart') IS NOT NULL
                     OR json_extract(c.metadata_json, '$.pageBlockIndex') IS NOT NULL
                     OR c.page IS NOT NULL
                    THEN 1 ELSE 0 END) AS chunksConParrafo,
           SUM(CASE WHEN c.section_path IS NOT NULL AND c.section_path <> '' THEN 1 ELSE 0 END) AS chunksConSeccion,
           SUM(CASE WHEN v.chunk_id IS NOT NULL THEN 1 ELSE 0 END) AS chunksVectorizados,
           ROUND(AVG(LENGTH(COALESCE(c.content, ''))), 1) AS mediaCaracteres,
           MIN(LENGTH(COALESCE(c.content, ''))) AS minCaracteres,
           MAX(LENGTH(COALESCE(c.content, ''))) AS maxCaracteres
         FROM chunks c
         LEFT JOIN chunks_vec v ON v.chunk_id = c.id
         WHERE c.asignatura_id = ?`,
      )
      .get(asignaturaId) as {
      chunks: number;
      chunksConPagina: number | null;
      chunksConParrafo: number | null;
      chunksConSeccion: number | null;
      chunksVectorizados: number | null;
      mediaCaracteres: number | null;
      minCaracteres: number | null;
      maxCaracteres: number | null;
    };
    const fuentes = db.prepare('SELECT COUNT(*) AS n FROM sources').get() as { n: number };
    const temas = db.prepare('SELECT COUNT(*) AS n FROM topics').get() as { n: number };
    const vinculos = db.prepare('SELECT COUNT(*) AS n FROM topic_chunks').get() as { n: number };
    const embeddingDim = db.prepare("SELECT value FROM meta WHERE key = 'embedding_dim'").get() as
      | { value: string }
      | undefined;
    const modelos = db
      .prepare(
        'SELECT DISTINCT model_embedding AS modelo FROM chunks WHERE asignatura_id = ? AND model_embedding IS NOT NULL ORDER BY model_embedding',
      )
      .all(asignaturaId) as ReadonlyArray<{ modelo: string }>;
    return {
      fuentes: fuentes.n,
      chunks: metricas.chunks,
      chunksConPagina: metricas.chunksConPagina ?? 0,
      chunksConParrafo: metricas.chunksConParrafo ?? 0,
      chunksConSeccion: metricas.chunksConSeccion ?? 0,
      chunksVectorizados: metricas.chunksVectorizados ?? 0,
      embeddingDim: Number(embeddingDim?.value ?? CONFIG_INGESTA_LOCAL.dimEmbeddings),
      modelos: modelos.map((m) => m.modelo),
      temas: temas.n,
      vinculosTemaChunk: vinculos.n,
      mediaCaracteres: metricas.mediaCaracteres ?? 0,
      minCaracteres: metricas.minCaracteres ?? 0,
      maxCaracteres: metricas.maxCaracteres ?? 0,
    };
  } catch {
    return undefined;
  } finally {
    store?.cerrar();
  }
}

export function formatearNumero(valor: number): string {
  return Number.isInteger(valor) ? String(valor) : valor.toFixed(1);
}

function siguientePasoEstado(
  estadoCredencial: string,
  tieneIndiceActual: boolean,
): readonly string[] {
  if (estadoCredencial !== 'OK') {
    return [
      'Siguiente paso:',
      '  Escribe 2 y pulsa Enter para configurar proveedor, modelo y API key.',
    ];
  }
  if (!tieneIndiceActual) {
    return [
      'Siguiente paso:',
      '  Escribe 4 si quieres ingestar documentos desde cero.',
      '  Escribe 5 solo si ya tienes un store.db preparado.',
    ];
  }
  return [
    'Todo listo.',
    '',
    'Siguiente paso:',
    '  Escribe 7 y pulsa Enter para crear el pack de prácticas/laboratorios por temas.',
    '',
    'También puedes escribir lab para una prueba pequeña, 6 para materiales o 8 para una pregunta citada.',
  ];
}

export function rutaIndiceAsignatura(asignaturaId: string, cwd = process.cwd()): string {
  return resolve(cwd, 'data', 'asignaturas', asignaturaId, 'store.db');
}

function listarIndicesLocales(): readonly string[] {
  const base = resolve(process.cwd(), 'data', 'asignaturas');
  if (!existsSync(base)) return [];
  try {
    return readdirSync(base, { withFileTypes: true })
      .filter((entrada) => entrada.isDirectory())
      .map((entrada) => resolve(base, entrada.name, 'store.db'))
      .filter((ruta) => existsSync(ruta));
  } catch {
    return [];
  }
}

interface IndiceLocalGuiado {
  readonly id: string;
  readonly etiqueta: string;
  readonly detalle: string;
  readonly modificadoMs: number;
}

function listarAsignaturasConIndiceLocal(): readonly IndiceLocalGuiado[] {
  return listarIndicesLocales()
    .map((ruta) => {
      const id = basename(dirname(ruta));
      const modificadoMs = statSync(ruta).mtimeMs;
      return { id, ...inferirEtiquetaIndiceLocal(ruta, id), modificadoMs };
    })
    .filter((item) => item.id.trim().length > 0)
    .sort((a, b) => b.modificadoMs - a.modificadoMs || a.etiqueta.localeCompare(b.etiqueta, 'es'));
}

async function preguntarAsignaturaConIndiceGuiada(
  lector: LectorInteractivo,
  estado: Pick<EstadoSesionInteractiva, 'asignaturaId'>,
): Promise<string | undefined> {
  const indices = listarAsignaturasConIndiceLocal();
  const ids = indices.map((item) => item.id);
  const indiceActual = ids.indexOf(estado.asignaturaId);
  const defecto =
    indices.length > 0 ? String(indiceActual >= 0 ? indiceActual + 1 : 1) : estado.asignaturaId;

  if (indices.length > 0) {
    info('');
    info('Índices de temario encontrados en esta carpeta (asignatura y tema inferidos):');
    for (const [index, indice] of indices.slice(0, 9).entries()) {
      const marca = indice.id === estado.asignaturaId ? ' (actual)' : '';
      info(`  [${String(index + 1)}] ${indice.etiqueta}${marca}`);
      info(`      ${indice.detalle}`);
    }
    if (indices.length > 9) info(`  ... y ${String(indices.length - 9)} más`);
    info('Puedes escribir el número, 0 para volver, o pegar un ID avanzado.');
  }

  while (true) {
    const respuesta = await preguntarConDefecto(
      lector,
      'Número de índice o ID de asignatura',
      defecto,
    );
    if (esSeleccionVolver(respuesta)) return undefined;
    const numero = Number.parseInt(respuesta, 10);
    if (/^\d+$/u.test(respuesta) && ids.length > 0) {
      const id = ids[numero - 1];
      if (id !== undefined) return id;
      aviso(`No hay una asignatura con número ${respuesta}.`);
      continue;
    }
    return respuesta;
  }
}

function inferirEtiquetaIndiceLocal(
  rutaStore: string,
  id: string,
): Omit<IndiceLocalGuiado, 'id' | 'modificadoMs'> {
  let store: ReturnType<typeof abrirStore> | undefined;
  try {
    store = abrirStore({ ruta: rutaStore, dimEmbeddings: CONFIG_INGESTA_LOCAL.dimEmbeddings });
    const db = store.conexion();
    const primerChunk = db
      .prepare(
        `SELECT content
           FROM chunks
          WHERE asignatura_id = ?
          ORDER BY page IS NULL, page, chunk_idx
          LIMIT 1`,
      )
      .get(id) as { content?: string } | undefined;
    const fuentes = db.prepare('SELECT COUNT(*) AS n FROM sources').get() as { n: number };
    const chunks = db
      .prepare('SELECT COUNT(*) AS n FROM chunks WHERE asignatura_id = ?')
      .get(id) as { n: number };
    const figuras = db
      .prepare('SELECT COUNT(*) AS n FROM imagenes WHERE asignatura_id = ?')
      .get(id) as { n: number };
    const fuente = db
      .prepare('SELECT titulo, ruta FROM sources ORDER BY fecha_ingesta DESC LIMIT 1')
      .get() as { titulo?: string | null; ruta?: string | null } | undefined;
    const detectado =
      inferirAsignaturaTemaDesdeTexto(primerChunk?.content ?? '') ??
      inferirAsignaturaTemaDesdeNombre(fuente?.titulo ?? fuente?.ruta ?? '');
    const etiqueta =
      detectado !== undefined
        ? `Asignatura: ${detectado.asignatura} · Tema: ${detectado.tema}`
        : `Asignatura: ${limpiarIdTecnico(id)}`;
    return {
      etiqueta,
      detalle: `${String(fuentes.n)} fuente(s), ${String(chunks.n)} chunk(s), ${String(figuras.n)} figura(s) · índice local detectado`,
    };
  } catch {
    return {
      etiqueta: `Asignatura: ${limpiarIdTecnico(id)}`,
      detalle: 'Índice local detectado',
    };
  } finally {
    store?.cerrar();
  }
}

export function inferirAsignaturaTemaDesdeTexto(
  texto: string,
): { readonly asignatura: string; readonly tema: string } | undefined {
  const limpio = limpiarEspaciosEtiqueta(texto);
  const match = limpio.match(/Tema\s+(\d+)\s+(.+?)\s+Tema\s+\1\.\s+(.+?)(?:\s{2,}|$)/iu);
  if (match?.[1] !== undefined && match[2] !== undefined && match[3] !== undefined) {
    return {
      asignatura: capitalizarEtiqueta(match[2]),
      tema: `Tema ${match[1]}. ${capitalizarEtiqueta(match[3])}`,
    };
  }
  const simple = limpio.match(/(.+?)\s+Tema\s+(\d+)\.\s+(.+?)(?:\s{2,}|$)/iu);
  if (simple?.[1] !== undefined && simple[2] !== undefined && simple[3] !== undefined) {
    return {
      asignatura: capitalizarEtiqueta(simple[1]),
      tema: `Tema ${simple[2]}. ${capitalizarEtiqueta(simple[3])}`,
    };
  }
  return undefined;
}

function inferirAsignaturaTemaDesdeNombre(
  nombre: string,
): { readonly asignatura: string; readonly tema: string } | undefined {
  const base = basename(nombre)
    .replace(/\.[^.]+$/u, '')
    .replace(/^\d+_full_\d+_/u, '')
    .replace(/_esl-ES$/u, '')
    .replace(/_/gu, ' ');
  const match = base.match(/Tema\s+(\d+)\.?\s+(.+)/iu);
  if (match?.[1] === undefined || match[2] === undefined) return undefined;
  return {
    asignatura: 'Temario detectado',
    tema: `Tema ${match[1]}. ${capitalizarEtiqueta(match[2])}`,
  };
}

function limpiarIdTecnico(id: string): string {
  return capitalizarEtiqueta(id.replace(/[-_]+/gu, ' '));
}

function limpiarEspaciosEtiqueta(texto: string): string {
  return texto.replace(/\s+/gu, ' ').trim();
}

function capitalizarEtiqueta(texto: string): string {
  const limpio = limpiarEspaciosEtiqueta(texto);
  if (limpio.length === 0) return limpio;
  return `${limpio.charAt(0).toLocaleUpperCase('es')}${limpio.slice(1)}`;
}

function interpretarRutaPegada(linea: string): RutaPegada | undefined {
  const entrada = limpiarRutaPegada(linea);
  if (entrada.length === 0) return undefined;
  if (/^https?:\/\//iu.test(entrada)) return { tipo: 'temario', ruta: entrada };
  if (/^\/teacher:/iu.test(entrada) || entrada.includes('\0')) return undefined;

  const expandida = expandirHome(entrada);
  const absoluta = resolve(expandida);
  const existe = existsSync(absoluta);
  const pareceRuta =
    existe ||
    entrada === '~' ||
    entrada.startsWith('~/') ||
    entrada.startsWith('./') ||
    entrada.startsWith('../') ||
    entrada.startsWith('/') ||
    /\.(?:pdf|docx?|txt|md|html?|json|db)$/iu.test(entrada);
  if (!pareceRuta) return undefined;

  if (existe) {
    try {
      const stat = statSync(absoluta);
      if (stat.isFile() && basename(absoluta) === 'store.db') {
        return { tipo: 'store', ruta: absoluta };
      }
      if (stat.isDirectory() || stat.isFile()) return { tipo: 'temario', ruta: absoluta };
    } catch {
      return undefined;
    }
  }

  if (basename(absoluta) === 'store.db') return { tipo: 'store', ruta: absoluta };
  return { tipo: 'temario', ruta: absoluta };
}

function limpiarRutaPegada(linea: string): string {
  const recortada = linea.trim();
  const sinComillas =
    (recortada.startsWith('"') && recortada.endsWith('"')) ||
    (recortada.startsWith("'") && recortada.endsWith("'"))
      ? recortada.slice(1, -1)
      : recortada;
  return sinComillas.replace(/\\ /g, ' ');
}

async function ejecutarHandlerGuiado(
  nombre: string,
  args: Readonly<Record<string, unknown>>,
): Promise<ResultadoHandler> {
  try {
    const handler = obtenerHandler(nombre);
    const resultado = await handler(args, dependenciasCli());
    if (!resultado.ok) imprimirResultadoError(resultado);
    return resultado;
  } catch (e: unknown) {
    if (esErrorTipado(e)) {
      const t = traducir(e.codigo);
      imprimirError(t.mensaje);
      aviso(t.accion);
      return { ok: false, exitCode: ExitCode.TYPED_ERROR };
    }
    imprimirError('Se ha producido un error inesperado.');
    aviso('Vuelve a intentarlo o revisa la ruta introducida.');
    return { ok: false, exitCode: ExitCode.INTERNAL_ERROR };
  }
}

export function dependenciasCli() {
  if (process.env['TEACHER_CLI_USE_STUBS'] === '1') return dependenciasStub();
  return dependenciasProd();
}

async function ejecutarConProgreso<T>(
  mensajeInicial: string,
  mensajeProgreso: string,
  trabajo: () => Promise<T>,
): Promise<T> {
  info(mensajeInicial);
  const inicioMs = Date.now();
  let ticks = 0;
  const temporizador = setInterval(() => {
    ticks += 1;
    const segundos = Math.max(1, Math.round((Date.now() - inicioMs) / 1000));
    const sufijo =
      ticks % 3 === 0 ? ' Si el modelo está en cloud, puede tardar varios minutos.' : '';
    info(`${mensajeProgreso} (${String(segundos)} s).${sufijo}`);
  }, INTERVALO_PROGRESO_MS);
  if (typeof temporizador === 'object' && temporizador !== null && 'unref' in temporizador) {
    (temporizador as { unref?: () => void }).unref?.();
  }
  try {
    const resultado = await trabajo();
    info('Terminado.');
    return resultado;
  } finally {
    clearInterval(temporizador);
  }
}

function datosObjeto(datos: unknown): Record<string, unknown> | undefined {
  if (datos !== null && typeof datos === 'object' && !Array.isArray(datos)) {
    return datos as Record<string, unknown>;
  }
  return undefined;
}

function extraerListaStrings(valor: unknown): readonly string[] {
  if (!Array.isArray(valor)) return [];
  return valor.filter((item): item is string => typeof item === 'string');
}

async function ejecutarOnboardGuiado(
  lector: LectorInteractivo,
  estado: EstadoSesionInteractiva,
): Promise<ResultadoEntradaInteractiva> {
  info(lineasCabeceraSubmenu('Crear o seleccionar asignatura', 'Menú principal > [3]').join('\n'));
  info('Este paso crea o actualiza course.config.yml. No ingiere PDFs todavía.');
  info('Pulsa Enter para aceptar los valores sugeridos.');
  const asignaturaId = await preguntarConDefecto(lector, 'ID de asignatura', estado.asignaturaId);
  const asignaturaNombre = await preguntarConDefecto(
    lector,
    'Nombre visible de la asignatura',
    estado.asignaturaNombre,
  );
  info('');
  info('Datos de portada opcionales para HTML y materiales exportados.');
  info('Si los dejas vacíos, no se mostrarán. Escribe - para borrar un valor existente.');
  const presentacionActual = leerPresentacionCurso(process.cwd());
  const institucion = await preguntarOpcionalConDefecto(
    lector,
    'Institución educativa',
    presentacionActual.institucion,
  );
  const docente = await preguntarOpcionalConDefecto(lector, 'Docente', presentacionActual.docente);
  const materia = await preguntarOpcionalConDefecto(
    lector,
    'Materia visible',
    presentacionActual.materia,
  );
  const idiomaSalida = await preguntarIdiomaSalidaGuiado(
    lector,
    estado.idiomaSalida,
    'Menú principal > [3] > Idioma',
  );
  if (idiomaSalida === undefined) {
    info('De acuerdo, no guardo la asignatura todavía.');
    return { tipo: 'continuar' };
  }
  const presentacion = construirPresentacionOpcional({
    ...(institucion !== undefined ? { institucion } : {}),
    ...(docente !== undefined ? { docente } : {}),
    ...(materia !== undefined ? { materia } : {}),
  });
  const resultado = await ejecutarHandlerGuiado('teacher:onboard', {
    asignaturaId,
    asignaturaNombre,
    ...(presentacion !== undefined ? { presentacion } : {}),
    idiomaSalida,
    perfil: 'ollama',
    rutaConfig: resolve(process.cwd(), 'course.config.yml'),
  });
  if (resultado.ok) {
    actualizarAsignaturaSesion(estado, asignaturaId, asignaturaNombre);
    estado.idiomaSalida = idiomaSalida;
    const datos = datosObjeto(resultado.datos);
    const rutaConfig = typeof datos?.['rutaConfig'] === 'string' ? datos['rutaConfig'] : undefined;
    info('');
    info('Asignatura preparada.');
    info(`  ID: ${estado.asignaturaId}`);
    info(`  Nombre: ${estado.asignaturaNombre}`);
    if (presentacion?.institucion !== undefined) info(`  Institución: ${presentacion.institucion}`);
    if (presentacion?.docente !== undefined) info(`  Docente: ${presentacion.docente}`);
    if (presentacion?.materia !== undefined) info(`  Materia: ${presentacion.materia}`);
    info(`  Idioma de salida: ${etiquetaIdiomaSalida(idiomaSalida)}`);
    if (rutaConfig !== undefined) info(`  Configuración: ${rutaConfig}`);
    info('');
    if (existsSync(rutaIndiceAsignatura(estado.asignaturaId))) {
      info('Ya hay índice para esta asignatura.');
      info('');
      info('Siguiente paso:');
      info('  Escribe 1 para comprobarlo.');
      info('  Escribe 7 para crear el pack de prácticas/laboratorios.');
      info('  Escribe 6 para ver qué materiales puede crear teacher.');
    } else {
      info('Ahora falta conectar el temario:');
      info('  [4] si tienes documentos, una carpeta o una URL de temario.');
      info('  [5] solo si ya tienes un store.db creado.');
      info('');
      info('Para tu caso actual, escribe 4 y pega o arrastra la carpeta del temario.');
    }
  }
  return { tipo: 'continuar', exitCode: resultado.exitCode };
}

async function ejecutarPortadaGuiada(
  lector: LectorInteractivo,
  estado: EstadoSesionInteractiva,
): Promise<ResultadoEntradaInteractiva> {
  info(lineasCabeceraSubmenu('Portada docente', 'Menú principal > [1] > Portada').join('\n'));
  const rutaConfig = resolve(process.cwd(), 'course.config.yml');
  if (!existsSync(rutaConfig)) {
    aviso('Todavía no hay course.config.yml en esta carpeta.');
    info('Primero preparo la asignatura y ahí mismo podrás rellenar la portada.');
    return ejecutarOnboardGuiado(lector, estado);
  }

  info('Estos datos solo aparecen en HTML y materiales exportados si los rellenas.');
  info('Pulsa Enter para conservar el valor actual. Escribe - para no mostrar un campo.');
  const actual = leerPresentacionCurso(process.cwd());
  const institucion = await preguntarOpcionalConDefecto(
    lector,
    'Institución educativa',
    actual.institucion,
  );
  const docente = await preguntarOpcionalConDefecto(lector, 'Docente', actual.docente);
  const materia = await preguntarOpcionalConDefecto(lector, 'Materia visible', actual.materia);
  const cambios: ReadonlyArray<readonly [string, string | undefined]> = [
    ['institucion', institucion],
    ['docente', docente],
    ['materia', materia],
  ];
  for (const [clave, valor] of cambios) {
    const resultado = await ejecutarHandlerGuiado('teacher:config', {
      clave,
      valor: valor ?? '',
      rutaConfig,
    });
    if (!resultado.ok) return { tipo: 'continuar', exitCode: resultado.exitCode };
  }
  const nueva = construirPresentacionOpcional({
    ...(institucion !== undefined ? { institucion } : {}),
    ...(docente !== undefined ? { docente } : {}),
    ...(materia !== undefined ? { materia } : {}),
  });
  info('');
  info('Portada docente actualizada.');
  if (nueva === undefined) {
    info('  No se mostrará institución, docente ni materia en los HTML.');
  } else {
    if (nueva.institucion !== undefined) info(`  Institución: ${nueva.institucion}`);
    if (nueva.docente !== undefined) info(`  Docente: ${nueva.docente}`);
    if (nueva.materia !== undefined) info(`  Materia: ${nueva.materia}`);
  }
  info('');
  info('Siguiente paso: exporta o regenera HTML para ver la portada actualizada.');
  return { tipo: 'continuar', exitCode: ExitCode.OK };
}

export async function ejecutarIdiomaSalidaGuiado(
  lector: LectorInteractivo,
  estado: EstadoSesionInteractiva,
): Promise<ResultadoEntradaInteractiva> {
  const rutaConfig = resolve(process.cwd(), 'course.config.yml');
  if (!existsSync(rutaConfig)) {
    aviso('Todavía no hay course.config.yml en esta carpeta.');
    info('Primero crea o selecciona la asignatura con [3]. Ahí también podrás elegir idioma.');
    return { tipo: 'continuar', exitCode: ExitCode.OK };
  }
  const idioma = await preguntarIdiomaSalidaGuiado(
    lector,
    estado.idiomaSalida,
    'Menú principal > [1] > Idioma',
  );
  if (idioma === undefined) return { tipo: 'continuar' };
  const resultado = await ejecutarHandlerGuiado('teacher:config', {
    clave: 'idioma-salida',
    valor: idioma,
    rutaConfig,
  });
  if (!resultado.ok) return { tipo: 'continuar', exitCode: resultado.exitCode };
  estado.idiomaSalida = idioma;
  info('');
  info('Idioma de salida actualizado.');
  info(`  Materiales nuevos: ${etiquetaIdiomaSalida(idioma)}.`);
  info('  Las citas literales del temario seguirán en el idioma original del documento.');
  return { tipo: 'continuar', exitCode: ExitCode.OK };
}

async function preguntarIdiomaSalidaGuiado(
  lector: LectorInteractivo,
  defecto: IdiomaSalida,
  ruta: string,
): Promise<IdiomaSalida | undefined> {
  info(lineasCabeceraSubmenu('Idioma de salida', ruta, 'menu').join('\n'));
  info('Idioma de salida de los materiales nuevos:');
  info('  [1] Español');
  info('  [2] English');
  info('  [0] Volver sin cambiar nada');
  info('Las citas literales se conservan siempre tal como aparecen en el temario.');
  const respuesta = await preguntarConDefecto(
    lector,
    'Idioma > opción (0/1/2, es/en)',
    defecto === 'en' ? '2' : '1',
  );
  const normalizada = respuesta.trim().toLocaleLowerCase('es');
  if (esSeleccionVolver(normalizada)) return undefined;
  if (normalizada === '2') return 'en';
  if (normalizada === '1') return 'es';
  return normalizarIdiomaSalida(normalizada) ?? defecto;
}

async function ejecutarMasAccionesGuiado(
  lector: LectorInteractivo,
  estado: EstadoSesionInteractiva,
): Promise<ResultadoEntradaInteractiva> {
  info(
    [
      ...lineasCabeceraSubmenu('Más acciones', 'Menú principal > [8]', 'menu'),
      'Elige una acción auxiliar. Para materiales docentes vuelve a [6].',
      '',
    ].join('\n'),
  );
  info('  [1] Cambiar idioma de salida');
  info('  [2] Editar portada docente');
  info('  [3] Crear grafos');
  info('  [4] Evaluar o corregir una entrega');
  info('  [5] Exportar materiales');
  info('  [6] Auditar índice, citas y artefactos');
  info('  [7] Rúbricas');
  info('  [8] Curar temas y cobertura');
  info('  [9] Calendario');
  info('  [10] Comprobar actualización');
  info('  [11] Ver ayuda completa');
  info('  [0] Volver');
  const seleccion = await preguntarConDefecto(lector, 'Más acciones > opción (0-11)', '1');
  switch (seleccion.trim().toLocaleLowerCase('es')) {
    case '0':
    case 'volver':
      info(formatearMenuGuiado(estado));
      return { tipo: 'continuar' };
    case '1':
    case 'idioma':
      return ejecutarIdiomaSalidaGuiado(lector, estado);
    case '2':
    case 'portada':
      return ejecutarPortadaGuiada(lector, estado);
    case '3':
    case 'grafos':
      return ejecutarGrafosGuiado(lector, estado, 'grafos');
    case '4':
    case 'evaluar':
      return ejecutarEvaluarGuiado(lector, estado);
    case '5':
    case 'exportar':
      return ejecutarExportarGuiado(lector, estado);
    case '6':
    case 'auditar':
      return ejecutarAuditoriaGuiada(lector, estado);
    case '7':
    case 'rubrica':
    case 'rúbrica':
      return ejecutarRubricaGuiada(lector, estado);
    case '8':
    case 'temas':
    case 'curar':
      return ejecutarCuracionTemasGuiada(lector, estado);
    case '9':
    case 'calendario':
      return ejecutarCalendarioGuiado(lector, estado);
    case '10':
    case 'actualizar':
      return { tipo: 'continuar', exitCode: await ejecutarActualizacionInteractiva(lector) };
    case '11':
    case 'ayuda':
      info(formatearAyudaCli());
      return { tipo: 'continuar' };
    default:
      aviso('No reconozco esa opción. Pulsa Enter para ver el menú o escribe 9.');
      return { tipo: 'continuar' };
  }
}

export async function ejecutarRubricaGuiada(
  lector: LectorInteractivo,
  estado: EstadoSesionInteractiva,
): Promise<ResultadoEntradaInteractiva> {
  info(formatearMenuRubricasGuiado());
  const seleccion = await preguntarConDefecto(lector, 'Rúbricas > opción (0-5)', '1');
  const normalizada = seleccion.trim().toLocaleLowerCase('es');
  if (esSeleccionVolver(seleccion)) return { tipo: 'continuar' };
  const asignaturaId = await preguntarConDefecto(lector, 'ID de asignatura', estado.asignaturaId);
  actualizarAsignaturaSesion(estado, asignaturaId);

  let args: Record<string, unknown> = {
    asignaturaId,
    baseDir: process.cwd(),
  };
  if (normalizada === '2' || normalizada.includes('gener')) {
    const id = await preguntarConDefecto(lector, 'ID de la rúbrica', 'actividad-01');
    const descripcion = await preguntarObligatorio(
      lector,
      'Describe la actividad evaluada',
      'Necesito saber qué actividad, práctica o entrega va a evaluar la rúbrica.',
    );
    if (descripcion === undefined) return { tipo: 'continuar' };
    args = {
      ...args,
      accion: 'generar-asistida',
      id,
      descripcion,
      maxTokensSalida: 131072,
      timeoutMs: 180000,
    };
  } else if (normalizada === '3' || normalizada.includes('export')) {
    const id = await preguntarConDefecto(lector, 'ID de la rúbrica', 'actividad-01');
    const outputPath = await preguntarConDefecto(
      lector,
      'Archivo Markdown de salida',
      join('out', 'rubricas', `${slugArchivo(id)}.md`),
    );
    args = { ...args, accion: 'exportar-md', id, outputPath };
  } else if (normalizada === '4' || normalizada.includes('elimin')) {
    const id = await preguntarConDefecto(lector, 'ID de la rúbrica a eliminar', 'actividad-01');
    if (
      !(await confirmarAccionGuiada(lector, { titulo: 'Eliminar rúbrica' }, [
        `Asignatura: ${asignaturaId}`,
        `Rúbrica: ${id}`,
        'Eliminaré el fichero local de la rúbrica si existe.',
      ]))
    ) {
      info('De acuerdo, no elimino la rúbrica.');
      return { tipo: 'continuar' };
    }
    args = { ...args, accion: 'eliminar', id };
  } else if (normalizada === '5' || normalizada.includes('yaml')) {
    const id = await preguntarConDefecto(lector, 'ID de la rúbrica', 'actividad-01');
    const ficheroYaml = await preguntarObligatorio(
      lector,
      'Ruta del YAML de rúbrica',
      'Necesito el YAML que quieres importar como rúbrica.',
    );
    if (ficheroYaml === undefined) return { tipo: 'continuar' };
    args = { ...args, accion: 'crear', id, ficheroYaml };
  } else {
    args = { ...args, accion: 'listar' };
  }

  const resultado = await ejecutarConProgreso(
    'Voy a trabajar con las rúbricas.',
    'Sigo procesando rúbricas',
    () => ejecutarHandlerGuiado('teacher:rubrica', args),
  );
  imprimirResultadoGuiado(resultado.datos, 'out/rubricas');
  return { tipo: 'continuar', exitCode: resultado.exitCode };
}

export async function ejecutarCuracionTemasGuiada(
  lector: LectorInteractivo,
  estado: EstadoSesionInteractiva,
  preferencia?: string,
): Promise<ResultadoEntradaInteractiva> {
  info(formatearMenuCuracionTemasGuiado());
  const defecto = preferencia === 'review-topics' ? '2' : '1';
  const seleccion = await preguntarConDefecto(lector, 'Curación > opción (0-4)', defecto);
  const normalizada = seleccion.trim().toLocaleLowerCase('es');
  if (esSeleccionVolver(seleccion)) return { tipo: 'continuar' };
  const asignaturaId = await preguntarConDefecto(lector, 'ID de asignatura', estado.asignaturaId);
  actualizarAsignaturaSesion(estado, asignaturaId);

  const comando =
    normalizada === '2' || normalizada.includes('review') || normalizada.includes('revis')
      ? 'teacher:review-topics'
      : normalizada === '3' || normalizada.includes('gap') || normalizada.includes('hueco')
        ? 'teacher:gaps'
        : normalizada === '4' || normalizada.includes('fuente')
          ? 'teacher:verify-sources'
          : 'teacher:propose-topics';

  const resultado = await ejecutarConProgreso(
    'Voy a revisar la organización del temario.',
    'Sigo curando temas y cobertura',
    () => ejecutarHandlerGuiado(comando, { asignaturaId, baseDir: process.cwd() }),
  );
  imprimirResultadoGuiado(resultado.datos, 'out');
  return { tipo: 'continuar', exitCode: resultado.exitCode };
}

export async function ejecutarCalendarioGuiado(
  lector: LectorInteractivo,
  estado: EstadoSesionInteractiva,
  preferencia?: string,
): Promise<ResultadoEntradaInteractiva> {
  info(formatearMenuCalendarioGuiado());
  const defecto =
    preferencia === 'export-ics' ? '3' : preferencia === 'export-calendar' ? '2' : '1';
  const seleccion = await preguntarConDefecto(lector, 'Calendario > opción (0-3)', defecto);
  const normalizada = seleccion.trim().toLocaleLowerCase('es');
  if (esSeleccionVolver(seleccion)) return { tipo: 'continuar' };
  const asignaturaId = await preguntarConDefecto(lector, 'ID de asignatura', estado.asignaturaId);
  actualizarAsignaturaSesion(estado, asignaturaId);

  if (normalizada === '2' || normalizada.includes('yaml')) {
    const resultado = await ejecutarConProgreso(
      'Voy a exportar el calendario del curso.',
      'Sigo exportando calendario',
      () =>
        ejecutarHandlerGuiado('teacher:export-calendar', { asignaturaId, baseDir: process.cwd() }),
    );
    imprimirResultadoGuiado(resultado.datos, 'out/calendar');
    return { tipo: 'continuar', exitCode: resultado.exitCode };
  }

  if (normalizada === '3' || normalizada.includes('ics')) {
    const referencia = await preguntarConDefecto(lector, 'Referencia del calendario', 'calendario');
    const outputDir = await preguntarConDefecto(lector, 'Carpeta de salida', 'out/calendar');
    const resultado = await ejecutarConProgreso(
      'Voy a exportar el calendario a ICS.',
      'Sigo exportando ICS',
      () =>
        ejecutarHandlerGuiado('teacher:export-ics', {
          asignaturaId,
          id: referencia,
          ruta: referencia,
          outputDir,
          baseDir: process.cwd(),
        }),
    );
    imprimirResultadoGuiado(resultado.datos, outputDir);
    return { tipo: 'continuar', exitCode: resultado.exitCode };
  }

  const ruta = await preguntarObligatorio(
    lector,
    'Ruta del calendario ICS/YAML',
    'Necesito el calendario que quieres vincular a los temas.',
  );
  if (ruta === undefined) return { tipo: 'continuar' };
  const resultado = await ejecutarConProgreso(
    'Voy a vincular el calendario con los temas del curso.',
    'Sigo vinculando calendario',
    () =>
      ejecutarHandlerGuiado('teacher:bind-calendar', {
        asignaturaId,
        ruta,
        baseDir: process.cwd(),
      }),
  );
  imprimirResultadoGuiado(resultado.datos, 'out/calendar');
  return { tipo: 'continuar', exitCode: resultado.exitCode };
}

async function ejecutarIngestGuiado(
  lector: LectorInteractivo,
  estado: EstadoSesionInteractiva,
  origenInicial?: string,
): Promise<ResultadoEntradaInteractiva> {
  info(lineasCabeceraSubmenu('Ingestar temario', 'Menú principal > [4]').join('\n'));
  info(
    'Este paso crea el índice desde documentos. Si ya tienes store.db, cancela con Enter y usa [5].',
  );
  const origen =
    origenInicial ??
    (await preguntarOrigenTemarioGuiado(lector, listarCarpetasCandidatasTemario(process.cwd())));
  if (origen === undefined) return { tipo: 'continuar' };
  if (origenInicial !== undefined) {
    info('He detectado una ruta de temario pegada en el menú guiado.');
    info(`  Origen: ${origenInicial}`);
  }
  const asignaturaId = await preguntarConDefecto(lector, 'ID de asignatura', estado.asignaturaId);
  info('');
  try {
    const { crearEmbeddingsRouter } = await import('@uni-686f6c61/teacher-embeddings-router');
    const embeddingsRouter = crearEmbeddingsRouter({
      asignaturaId,
      backendTexto: 'paraphrase-multilingual-MiniLM-L12-v2',
      backendCodigo: 'paraphrase-multilingual-MiniLM-L12-v2',
    });
    const resultado = await ejecutarConProgreso(
      'Voy a crear el store.db: leo documentos, extraigo texto, detecto figuras de PDFs y creo fragmentos verificables.',
      'Sigo ingiriendo el temario',
      () => ingestarTemarioLocal({ origen, asignaturaId, cwd: process.cwd(), embeddingsRouter }),
    );
    actualizarAsignaturaSesion(estado, asignaturaId);
    const sinResultado =
      resultado.archivosProcesados === 0 &&
      resultado.chunksInsertados === 0 &&
      resultado.fuentesSaltadas === 0 &&
      resultado.errores.length > 0;
    info('');
    if (sinResultado) {
      aviso('No he podido crear fragmentos con ese origen.');
    } else if (resultado.chunksInsertados === 0 && resultado.fuentesSaltadas > 0) {
      info('Índice ya actualizado.');
    } else {
      info('Ingesta completada.');
    }
    info('');
    info('Resumen:');
    info(`  Asignatura: ${estado.asignaturaId}`);
    info(`  Origen: ${origen}`);
    info(`  Índice creado: ${resultado.storePath}`);
    info(`  Archivos procesados: ${String(resultado.archivosProcesados)}`);
    info(`  Fragmentos creados: ${String(resultado.chunksInsertados)}`);
    info(`  Figuras únicas detectadas: ${String(resultado.imagenesDetectadas)}`);
    info(`  Figuras descritas con visión: ${String(resultado.imagenesDescritas)}`);
    info(`  Figuras omitidas por no docentes: ${String(resultado.imagenesNoIndexables)}`);
    info(`  Figuras vectorizadas para RAG: ${String(resultado.figurasVectorizadas)}`);
    if (resultado.erroresMultimodal > 0) {
      info(`  Errores multimodales: ${String(resultado.erroresMultimodal)}`);
    }
    const resumenIndice = leerResumenIndiceAsignatura(asignaturaId);
    info(
      `  Partición: objetivo ${String(CONFIG_INGESTA_LOCAL.tamanoChunk)} caracteres, solape ${String(CONFIG_INGESTA_LOCAL.overlapChunk)}, por página.`,
    );
    if (resumenIndice !== undefined) {
      info(
        `  Vectorización: ${String(resumenIndice.chunksVectorizados)}/${String(resumenIndice.chunks)} fragmentos; dimensión store ${String(resumenIndice.embeddingDim)}; modelo ${resumenIndice.modelos.length > 0 ? resumenIndice.modelos.join(', ') : 'pendiente'}.`,
      );
      info(
        `  Temas vinculados: ${String(resumenIndice.temas)} tema(s), ${String(resumenIndice.vinculosTemaChunk)} vínculo(s) tema-fragmento.`,
      );
    }
    if (resultado.fuentesSaltadas > 0) {
      info(`  Fuentes ya existentes omitidas: ${String(resultado.fuentesSaltadas)}`);
    }
    if (resultado.archivosOmitidos > 0) {
      info(`  Archivos no soportados omitidos: ${String(resultado.archivosOmitidos)}`);
    }
    if (resultado.errores.length > 0) {
      info('  Archivos con error:');
      for (const errorArchivo of resultado.errores.slice(0, 5)) {
        info(`    - ${errorArchivo.ruta}: ${errorArchivo.motivo}`);
      }
      if (resultado.errores.length > 5) {
        info(`    - ... y ${String(resultado.errores.length - 5)} más`);
      }
    }
    info('');
    if (resultado.chunksInsertados === 0 && resultado.fuentesSaltadas > 0) {
      info('No se han creado fragmentos nuevos porque esas fuentes ya estaban en el índice.');
      info('');
    }
    if (sinResultado) {
      info('Siguiente paso recomendado: revisa la ruta/URL o usa [5] si ya tienes un store.db.');
      return { tipo: 'continuar', exitCode: ExitCode.TYPED_ERROR };
    }
    imprimirSiguientePasoTrasIndice(asignaturaId);
    return { tipo: 'continuar', exitCode: ExitCode.OK };
  } catch (e: unknown) {
    const mensaje = e instanceof Error ? e.message : String(e);
    aviso(`No he podido ingestar el temario: ${mensaje}`);
    info('Siguiente paso recomendado: revisa la ruta o usa [5] si ya tienes un store.db.');
    return { tipo: 'continuar', exitCode: ExitCode.OK };
  }
}

async function preguntarOrigenTemarioGuiado(
  lector: LectorInteractivo,
  candidatos: readonly CarpetaTemarioCandidata[],
): Promise<string | undefined> {
  if (candidatos.length === 0) {
    info('Pega una carpeta, un documento o una URL. Si es local, puedes arrastrarlo al terminal.');
    return preguntarObligatorio(
      lector,
      'Ruta de carpeta/documento o URL del temario',
      'Sin ruta no hago nada. Siguiente paso recomendado: [4] ingestar documentos o [5] importar store.db.',
    );
  }

  const visibles = candidatos.slice(0, 6);
  info('He encontrado posibles carpetas de temario en esta carpeta:');
  for (const [indice, candidato] of visibles.entries()) {
    const etiqueta = indice === 0 ? ' recomendado' : '';
    info(
      `  [${String(indice + 1)}] ${candidato.nombre}${etiqueta} (${String(candidato.archivosSoportados)} archivo(s) soportado(s))`,
    );
  }
  info('');
  info(
    'Pulsa Enter para usar la recomendada, escribe un número para elegir otra, o pega una ruta/URL.',
  );
  const defecto = visibles[0];
  const respuesta = (
    await lector.question(
      `Selección o ruta del temario (Enter = ${defecto?.nombre ?? 'cancelar'}): `,
    )
  ).trim();
  if (respuesta.length === 0) return defecto?.ruta;
  const numero = Number(respuesta);
  if (Number.isInteger(numero) && numero >= 1 && numero <= visibles.length) {
    return visibles[numero - 1]?.ruta;
  }
  return respuesta;
}

export function listarCarpetasCandidatasTemario(
  baseDir: string,
): readonly CarpetaTemarioCandidata[] {
  if (!existsSync(baseDir)) return [];
  const entradas = leerSubdirectoriosSeguros(baseDir);
  return entradas
    .map((nombre) => {
      const ruta = resolve(baseDir, nombre);
      return {
        ruta,
        nombre,
        archivosSoportados: contarArchivosTemarioSoportados(ruta, 0),
        puntuacion: puntuarNombreCarpetaTemario(nombre),
      };
    })
    .filter((c) => c.puntuacion > 0 || c.archivosSoportados > 0)
    .sort((a, b) => {
      if (b.puntuacion !== a.puntuacion) return b.puntuacion - a.puntuacion;
      if (b.archivosSoportados !== a.archivosSoportados) {
        return b.archivosSoportados - a.archivosSoportados;
      }
      return a.nombre.localeCompare(b.nombre, 'es');
    })
    .slice(0, 12)
    .map(({ ruta, nombre, archivosSoportados }) => ({ ruta, nombre, archivosSoportados }));
}

function leerSubdirectoriosSeguros(baseDir: string): readonly string[] {
  try {
    return readdirSync(baseDir, { withFileTypes: true })
      .filter((entrada) => entrada.isDirectory())
      .map((entrada) => entrada.name)
      .filter((nombre) => !CARPETAS_IGNORADAS_TEMARIO.has(nombre) && !nombre.startsWith('.'));
  } catch {
    return [];
  }
}

function puntuarNombreCarpetaTemario(nombre: string): number {
  const normalizado = nombre
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLocaleLowerCase('es');
  if (/^(temario|apuntes|materiales|material)$/u.test(normalizado)) return 100;
  if (/\btemario\b/u.test(normalizado)) return 90;
  if (/\b(apuntes|materiales|pdfs?|documentos|docs|contenidos?)\b/u.test(normalizado)) return 60;
  return 0;
}

function contarArchivosTemarioSoportados(ruta: string, profundidad: number): number {
  if (profundidad > 4) return 0;
  try {
    const stat = statSync(ruta);
    if (stat.isFile()) return esArchivoTemarioSoportado(ruta) ? 1 : 0;
    if (!stat.isDirectory()) return 0;
    let total = 0;
    for (const entrada of readdirSync(ruta, { withFileTypes: true })) {
      if (entrada.name.startsWith('.') || CARPETAS_IGNORADAS_TEMARIO.has(entrada.name)) continue;
      const rutaHija = resolve(ruta, entrada.name);
      if (entrada.isFile()) total += esArchivoTemarioSoportado(rutaHija) ? 1 : 0;
      if (entrada.isDirectory())
        total += contarArchivosTemarioSoportados(rutaHija, profundidad + 1);
      if (total >= 999) return total;
    }
    return total;
  } catch {
    return 0;
  }
}

function esArchivoTemarioSoportado(ruta: string): boolean {
  return /\.(?:pdf|pptx|ipynb|md|markdown|txt|html?|jsonl?|ndjson|csv|tsv|ya?ml|srt|vtt|tex|tsx?|jsx?|mjs|cjs|py|rs|go)$/iu.test(
    ruta,
  );
}

async function ejecutarImportarStoreGuiado(
  lector: LectorInteractivo,
  estado: EstadoSesionInteractiva,
  rutaStoreInicial?: string,
): Promise<ResultadoEntradaInteractiva> {
  info(lineasCabeceraSubmenu('Importar índice store.db', 'Menú principal > [5]').join('\n'));
  info('Esto copia un índice ya creado a la carpeta que usa teacher en este directorio.');
  if (rutaStoreInicial === undefined) {
    info('Consejo: puedes arrastrar el fichero store.db al terminal para pegar la ruta completa.');
  } else {
    info('He detectado un store.db pegado en el menú guiado.');
    info(`  Origen: ${rutaStoreInicial}`);
  }
  const asignaturaId = await preguntarConDefecto(
    lector,
    'ID de asignatura destino',
    estado.asignaturaId,
  );
  const rutaStore =
    rutaStoreInicial ??
    (await preguntarObligatorio(
      lector,
      'Ruta del store.db existente',
      'Necesito la ruta del store.db para importarlo.',
    ));
  if (rutaStore === undefined) return { tipo: 'continuar' };
  const origen = resolve(expandirHome(rutaStore));
  try {
    if (!existsSync(origen)) {
      aviso(`No existe: ${origen}`);
      return { tipo: 'continuar', exitCode: ExitCode.GENERIC_ERROR };
    }
    const stat = statSync(origen);
    if (!stat.isFile() || basename(origen) !== 'store.db') {
      aviso('La ruta debe apuntar a un fichero llamado store.db.');
      return { tipo: 'continuar', exitCode: ExitCode.GENERIC_ERROR };
    }
    const destino = rutaIndiceAsignatura(asignaturaId);
    mkdirSync(dirname(destino), { recursive: true, mode: 0o755 });
    copyFileSync(origen, destino);
    actualizarAsignaturaSesion(estado, asignaturaId);
    info(`Índice importado en ${destino}`);
    info(`Asignatura actual: ${estado.asignaturaId}`);
    info('');
    imprimirSiguientePasoTrasIndice(asignaturaId);
  } catch (e: unknown) {
    const mensaje = e instanceof Error ? e.message : String(e);
    aviso(`No he podido importar el índice: ${mensaje}`);
    return { tipo: 'continuar', exitCode: ExitCode.GENERIC_ERROR };
  }
  return { tipo: 'continuar', exitCode: ExitCode.OK };
}

async function ejecutarReindexGuiado(
  estado: EstadoSesionInteractiva,
): Promise<ResultadoEntradaInteractiva> {
  info(lineasCabeceraSubmenu('Vectorizar índice', 'Menú principal > reindex').join('\n'));
  const asignaturaId = estado.asignaturaId;
  if (!existsSync(rutaIndiceAsignatura(asignaturaId))) {
    aviso(`No encuentro el índice de "${asignaturaId}".`);
    info('Siguiente paso recomendado: [4] ingestar documentos o [5] importar un store.db.');
    return { tipo: 'continuar', exitCode: ExitCode.OK };
  }
  const antes = leerResumenIndiceAsignatura(asignaturaId);
  if (antes !== undefined && antes.chunks > 0 && antes.chunksVectorizados >= antes.chunks) {
    info('El índice ya está vectorizado.');
    info(
      `  Vectorización: ${String(antes.chunksVectorizados)}/${String(antes.chunks)} fragmentos; dimensión ${String(antes.embeddingDim)}.`,
    );
    imprimirSiguientePasoTrasIndice(asignaturaId);
    return { tipo: 'continuar', exitCode: ExitCode.OK };
  }
  info('Este paso calcula embeddings y activa la búsqueda semántica del temario.');
  info('Puede tardar varios minutos la primera vez porque carga el modelo local.');
  info('');
  const resultado = await ejecutarConProgreso(
    'Voy a vectorizar los fragmentos pendientes del índice.',
    'Sigo vectorizando el índice',
    () =>
      ejecutarHandlerGuiado('teacher:reindex', {
        asignaturaId,
        maxChunks: 10000,
        batchSize: 64,
        baseDir: process.cwd(),
      }),
  );
  const datos = datosObjeto(resultado.datos);
  if (typeof datos?.['detalle'] === 'string') {
    info('');
    info(datos['detalle']);
  }
  if (resultado.ok) {
    const despues = leerResumenIndiceAsignatura(asignaturaId);
    if (despues !== undefined) {
      info('');
      info(
        `Vectorización actual: ${String(despues.chunksVectorizados)}/${String(despues.chunks)} fragmentos; dimensión ${String(despues.embeddingDim)}; modelo ${despues.modelos.length > 0 ? despues.modelos.join(', ') : 'pendiente'}.`,
      );
    }
    imprimirSiguientePasoTrasIndice(asignaturaId);
  }
  return { tipo: 'continuar', exitCode: resultado.exitCode };
}

function imprimirSiguientePasoTrasIndice(asignaturaId: string): void {
  const resumen = leerResumenIndiceAsignatura(asignaturaId);
  info('Siguiente paso:');
  if (resumen !== undefined && resumen.chunks > 0 && resumen.chunksVectorizados < resumen.chunks) {
    info('  Escribe reindex y pulsa Enter para vectorizar el índice y activar búsqueda semántica.');
    info('  Después escribe 7 para crear el pack de prácticas/laboratorios por temas.');
    info('  Para ver otros materiales, escribe 6.');
    return;
  }
  info('  Escribe 7 y pulsa Enter para crear el pack de prácticas/laboratorios por temas.');
  info('  Para ver otros materiales, escribe 6.');
  info('  Para una respuesta citada de prueba, escribe 8.');
}

type IdPaqueteConfigurador = 'todo' | 'clase' | 'evaluacion' | 'practicas' | 'relaciones';
type IdArtefactoConfigurable =
  | 'guion'
  | 'vocabulario'
  | 'bibliografia'
  | 'introductor'
  | 'diapositivas'
  | 'ficha'
  | 'caso'
  | 'dinamizacion'
  | 'simulador'
  | 'errores'
  | 'ejemplos'
  | 'ticket'
  | 'analogias'
  | 'competencias'
  | 'grafo-tema'
  | 'ejercicios'
  | 'laboratorio'
  | 'practicas'
  | 'moodle'
  | 'grafo-curso'
  | 'export-html'
  | 'visor-rag'
  | 'coste';

interface ArtefactoConfigurable {
  readonly id: IdArtefactoConfigurable;
  readonly titulo: string;
  readonly descripcion: string;
  readonly paquetes: readonly IdPaqueteConfigurador[];
  readonly carpeta: string;
}

interface TareaConfigurada {
  readonly nombre: string;
  readonly comando: string;
  readonly args: Readonly<Record<string, unknown>>;
}

interface ContextoConfiguradorMateriales {
  readonly asignaturaId: string;
  readonly temas: readonly string[];
  readonly outputDir: string;
  readonly idiomaSalida: IdiomaSalida;
  readonly maxTokens: number;
  readonly ejerciciosPorTema: number;
}

const ARTEFACTOS_CONFIGURABLES: readonly ArtefactoConfigurable[] = [
  {
    id: 'guion',
    titulo: 'Guion docente',
    descripcion: 'Plan de clase verificable.',
    paquetes: ['todo', 'clase'],
    carpeta: '01-guion-docente',
  },
  {
    id: 'vocabulario',
    titulo: 'Vocabulario',
    descripcion: 'Glosario con definiciones y referencias.',
    paquetes: ['todo', 'clase'],
    carpeta: '02-vocabulario',
  },
  {
    id: 'bibliografia',
    titulo: 'Bibliografía',
    descripcion: 'Fuentes externas relacionadas y verificadas.',
    paquetes: ['todo', 'clase', 'relaciones'],
    carpeta: '03-bibliografia',
  },
  {
    id: 'introductor',
    titulo: 'Introductor al tema',
    descripcion: 'Contexto previo, caso cotidiano y lecturas.',
    paquetes: ['todo', 'clase'],
    carpeta: '04-introductor-tema',
  },
  {
    id: 'diapositivas',
    titulo: 'Diapositivas',
    descripcion: 'Secuencia de clase con notas docentes.',
    paquetes: ['todo', 'clase'],
    carpeta: '05-diapositivas',
  },
  {
    id: 'ficha',
    titulo: 'Ficha de actividad',
    descripcion: 'Actividad breve para el alumnado.',
    paquetes: ['todo', 'clase', 'practicas'],
    carpeta: '06-ficha-actividad',
  },
  {
    id: 'caso',
    titulo: 'Caso docente',
    descripcion: 'Método del caso con preguntas abiertas.',
    paquetes: ['todo', 'clase'],
    carpeta: '07-caso-docente',
  },
  {
    id: 'dinamizacion',
    titulo: 'Preguntas para dinamizar',
    descripcion: 'Preguntas orales para activar conversación.',
    paquetes: ['todo', 'clase'],
    carpeta: '08-preguntas-dinamizar',
  },
  {
    id: 'simulador',
    titulo: 'Simulador',
    descripcion: '10 preguntas que deberían saberse tras el tema.',
    paquetes: ['todo', 'clase', 'evaluacion'],
    carpeta: '09-simulador',
  },
  {
    id: 'errores',
    titulo: 'Errores frecuentes',
    descripcion: 'Malentendidos y correcciones docentes.',
    paquetes: ['todo', 'clase', 'evaluacion'],
    carpeta: '10-errores-frecuentes',
  },
  {
    id: 'ejemplos',
    titulo: 'Ejemplos y contraejemplos',
    descripcion: 'Ejemplos correctos, contraejemplos y casos límite.',
    paquetes: ['todo', 'clase', 'evaluacion'],
    carpeta: '11-ejemplos-contraejemplos',
  },
  {
    id: 'ticket',
    titulo: 'Ticket de salida',
    descripcion: 'Cierre rápido de clase con OK/KO.',
    paquetes: ['todo', 'clase', 'evaluacion'],
    carpeta: '12-ticket-salida',
  },
  {
    id: 'analogias',
    titulo: 'Banco de analogías',
    descripcion: 'Analogías útiles, peligrosas y límites.',
    paquetes: ['todo', 'clase'],
    carpeta: '13-banco-analogias',
  },
  {
    id: 'competencias',
    titulo: 'Matriz de competencias',
    descripcion: 'Resultados, evidencias y evaluación alineados.',
    paquetes: ['todo', 'clase', 'evaluacion', 'relaciones'],
    carpeta: '14-matriz-competencias',
  },
  {
    id: 'grafo-tema',
    titulo: 'Grafo conceptual de tema',
    descripcion: 'Mapa conceptual HTML/GEXF por tema.',
    paquetes: ['todo', 'clase', 'relaciones'],
    carpeta: '15-grafo-conceptual',
  },
  {
    id: 'ejercicios',
    titulo: 'Ejercicios',
    descripcion: 'Tests, abiertas, problemas guiados y código.',
    paquetes: ['todo', 'evaluacion'],
    carpeta: '16-ejercicios',
  },
  {
    id: 'laboratorio',
    titulo: 'Laboratorio por tema',
    descripcion: 'Laboratorio completo diseñado desde cero.',
    paquetes: ['todo', 'practicas'],
    carpeta: '17-laboratorio',
  },
  {
    id: 'practicas',
    titulo: 'Pack de prácticas',
    descripcion: 'Prácticas/laboratorios para varios temas.',
    paquetes: ['todo', 'practicas'],
    carpeta: '02-practicas',
  },
  {
    id: 'moodle',
    titulo: 'Banco Moodle',
    descripcion: 'Preguntas Moodle XML con feedback citado.',
    paquetes: ['todo', 'evaluacion', 'practicas'],
    carpeta: '18-moodle',
  },
  {
    id: 'grafo-curso',
    titulo: 'Grafo global del curso',
    descripcion: 'Relaciones entre temas y conceptos.',
    paquetes: ['todo', 'relaciones'],
    carpeta: '03-grafo-curso',
  },
  {
    id: 'export-html',
    titulo: 'Índice HTML',
    descripcion: 'Navegador HTML de la carpeta generada.',
    paquetes: ['todo'],
    carpeta: '00-html',
  },
  {
    id: 'visor-rag',
    titulo: 'Visor RAG',
    descripcion: 'HTML para ver chunks, figuras, vectores y linaje.',
    paquetes: ['todo', 'relaciones'],
    carpeta: '00-visor-rag',
  },
  {
    id: 'coste',
    titulo: 'Coste y tokens',
    descripcion: 'Informe local de consumo detectado.',
    paquetes: ['todo'],
    carpeta: '00-coste',
  },
];

const PAQUETES_CONFIGURADOR: readonly {
  readonly id: IdPaqueteConfigurador | 'manual';
  readonly titulo: string;
  readonly descripcion: string;
}[] = [
  {
    id: 'todo',
    titulo: 'Todo',
    descripcion: 'Todos los paquetes y artefactos principales.',
  },
  {
    id: 'clase',
    titulo: 'Clase completa',
    descripcion: 'Materiales para preparar e impartir cada tema.',
  },
  {
    id: 'evaluacion',
    titulo: 'Evaluación y repaso',
    descripcion: 'Simulador, tickets, ejercicios, Moodle y evidencias.',
  },
  {
    id: 'practicas',
    titulo: 'Prácticas y laboratorios',
    descripcion: 'Fichas, laboratorios, prácticas y Moodle.',
  },
  {
    id: 'relaciones',
    titulo: 'Relaciones y cobertura',
    descripcion: 'Grafos, bibliografía y matriz de competencias.',
  },
  {
    id: 'manual',
    titulo: 'Selección manual',
    descripcion: 'Elige artefactos concretos por números o rangos.',
  },
];

export function formatearConfiguradorMateriales(): string {
  const e = estiloTerminal();
  return [
    e.titulo('Configurador de materiales'),
    '',
    e.descripcion('Primera decisión: qué paquete quieres. Nada se genera sin confirmar.'),
    '',
    ...PAQUETES_CONFIGURADOR.map(
      (paquete, indice) =>
        `  ${e.numero(`[${String(indice + 1)}]`)} ${paquete.titulo.padEnd(26)} ${e.descripcion(paquete.descripcion)}`,
    ),
    `  ${e.numero('[0]')} Volver sin generar`,
    '',
    e.descripcion(
      'Si eliges [6] Selección manual, te enseñaré la lista de materiales para marcar números o rangos (1-5,8,12).',
    ),
  ].join('\n');
}

export async function ejecutarConfiguradorMaterialesGuiado(
  lector: LectorInteractivo,
  estado: EstadoSesionInteractiva,
): Promise<ResultadoEntradaInteractiva> {
  info(
    [
      ...lineasCabeceraSubmenu('Configurador de materiales', 'Menú principal > [2] > [1]', 'menu'),
      'Puedes generar todos los paquetes o elegir solo los artefactos que necesites.',
      'Antes de generar te mostraré un resumen y podrás cancelar.',
      '',
    ].join('\n'),
  );
  const asignaturaId = await preguntarConDefecto(lector, 'ID de asignatura', estado.asignaturaId);
  actualizarAsignaturaSesion(estado, asignaturaId);
  if (!existsSync(rutaIndiceAsignatura(asignaturaId))) {
    aviso(`No encuentro el índice de "${asignaturaId}".`);
    info('Siguiente paso recomendado: [4] ingestar documentos o [5] importar un store.db.');
    return { tipo: 'continuar', exitCode: ExitCode.OK };
  }

  info('');
  info('Paquetes disponibles:');
  for (const [indice, paquete] of PAQUETES_CONFIGURADOR.entries()) {
    info(`  [${String(indice + 1)}] ${paquete.titulo}`);
    info(`      ${paquete.descripcion}`);
  }
  info('  [0] Volver sin generar');
  const seleccionPaquete = await preguntarConDefecto(
    lector,
    'Configurador > paquete (0-6, Enter = Todo)',
    '1',
  );
  if (esSeleccionVolver(seleccionPaquete)) {
    info('De acuerdo, no genero materiales todavía.');
    return { tipo: 'continuar' };
  }
  const idsSeleccionados = await resolverSeleccionConfigurador(lector, seleccionPaquete);
  if (idsSeleccionados.length === 0) {
    info('De acuerdo, no genero materiales todavía.');
    return { tipo: 'continuar' };
  }

  const temasTexto = await preguntarConDefecto(
    lector,
    'Temas separados por coma',
    'Tema 1,Tema 2,Tema 3,Tema 4,Tema 5,Tema 6,Tema 7,Tema 8,Tema 9,Tema 10',
  );
  const temas = dividirListaTemas(temasTexto);
  const outputDir = await preguntarConDefecto(
    lector,
    'Carpeta de salida',
    join('out', `materiales-${slugArchivo(asignaturaId)}`),
  );
  const idiomaSalida = await preguntarIdiomaSalidaGuiado(
    lector,
    estado.idiomaSalida,
    'Menú principal > [2] > [1] > Idioma',
  );
  if (idiomaSalida === undefined) {
    info('De acuerdo, no genero materiales todavía.');
    return { tipo: 'continuar' };
  }
  estado.idiomaSalida = idiomaSalida;
  const maxTokens = await preguntarNumeroConDefecto(
    lector,
    'Tokens máximos por generación',
    131072,
    256,
    1_000_000,
  );
  const necesitaEjercicios =
    idsSeleccionados.includes('ejercicios') || idsSeleccionados.includes('moodle');
  const ejerciciosPorTema = necesitaEjercicios
    ? await preguntarNumeroConDefecto(lector, 'Ejercicios/preguntas por tema', 10, 1, 50)
    : 10;
  estado.carpetaSalida = outputDir;

  const nombres = idsSeleccionados.map((id) => buscarArtefactoConfigurable(id).titulo);
  if (
    !(await confirmarAccionGuiada(lector, { titulo: 'Generar materiales configurados' }, [
      `Asignatura: ${asignaturaId}`,
      `Temas: ${temas.join(', ')}`,
      `Idioma de salida: ${etiquetaIdiomaSalida(idiomaSalida)}`,
      `Carpeta: ${outputDir}`,
      `Artefactos: ${nombres.join(', ')}`,
      'Ejecutaré solo lo seleccionado. Puedes cancelar ahora si quieres ajustar la lista.',
    ]))
  ) {
    info('De acuerdo, no genero materiales todavía.');
    return { tipo: 'continuar' };
  }

  mkdirSync(resolve(expandirHome(outputDir)), { recursive: true, mode: 0o755 });
  const contexto: ContextoConfiguradorMateriales = {
    asignaturaId,
    temas,
    outputDir,
    idiomaSalida,
    maxTokens,
    ejerciciosPorTema,
  };
  const tareas = crearTareasConfigurador(idsSeleccionados, contexto);
  const archivos: string[] = [];
  const resultado = await ejecutarConProgreso(
    'Voy a generar los materiales seleccionados.',
    'Sigo generando materiales seleccionados',
    async (): Promise<ResultadoHandler> => {
      for (const tarea of tareas) {
        info(`  - ${tarea.nombre}`);
        const r = await ejecutarHandlerGuiado(tarea.comando, tarea.args);
        registrarSalidaPackCompleto(archivos, r.datos);
        if (!r.ok) return r;
      }
      return {
        ok: true,
        exitCode: ExitCode.OK,
        datos: {
          rutaEscrita: resolve(expandirHome(outputDir)),
          formato: 'materiales-configurados',
          archivos: archivos.slice(0, 80),
        },
      };
    },
  );
  if (resultado.ok) {
    imprimirResultadoGuiado(resultado.datos, resolve(expandirHome(outputDir)));
    info('Siguiente paso: escribe exportar o auditar para revisar y compartir la carpeta.');
  }
  return { tipo: 'continuar', exitCode: resultado.exitCode };
}

async function resolverSeleccionConfigurador(
  lector: LectorInteractivo,
  seleccionPaquete: string,
): Promise<readonly IdArtefactoConfigurable[]> {
  const normalizada = seleccionPaquete.trim().toLocaleLowerCase('es');
  const indicePaquete = Number(normalizada);
  const paquete =
    Number.isInteger(indicePaquete) &&
    indicePaquete >= 1 &&
    indicePaquete <= PAQUETES_CONFIGURADOR.length
      ? PAQUETES_CONFIGURADOR[indicePaquete - 1]
      : PAQUETES_CONFIGURADOR.find(
          (candidato) =>
            candidato.id === normalizada ||
            candidato.titulo.toLocaleLowerCase('es') === normalizada,
        );
  if (paquete === undefined) {
    aviso('Selección no reconocida. Usaré selección manual.');
    return preguntarSeleccionManualArtefactos(lector);
  }
  if (paquete.id === 'manual') return preguntarSeleccionManualArtefactos(lector);
  return artefactosDelPaquete(paquete.id);
}

async function preguntarSeleccionManualArtefactos(
  lector: LectorInteractivo,
): Promise<readonly IdArtefactoConfigurable[]> {
  info('');
  info('Artefactos disponibles:');
  for (const [indice, artefacto] of ARTEFACTOS_CONFIGURABLES.entries()) {
    info(`  [${String(indice + 1)}] ${artefacto.titulo}`);
    info(`      ${artefacto.descripcion}`);
  }
  const respuesta = await preguntarConDefecto(
    lector,
    'Artefactos a generar (números, rangos, todo o 0 para volver)',
    'todo',
  );
  if (esSeleccionVolver(respuesta)) return [];
  return resolverSeleccionManualArtefactos(respuesta);
}

function artefactosDelPaquete(paquete: IdPaqueteConfigurador): readonly IdArtefactoConfigurable[] {
  return ARTEFACTOS_CONFIGURABLES.filter((artefacto) => artefacto.paquetes.includes(paquete)).map(
    (artefacto) => artefacto.id,
  );
}

function resolverSeleccionManualArtefactos(entrada: string): readonly IdArtefactoConfigurable[] {
  const texto = entrada.trim().toLocaleLowerCase('es');
  if (texto.length === 0 || texto === 'todo' || texto === 'todos' || texto === 'all') {
    return artefactosDelPaquete('todo');
  }
  const indices = new Set<number>();
  for (const parte of texto.split(',')) {
    const token = parte.trim();
    if (token.length === 0) continue;
    const rango = token.match(/^(\d+)\s*-\s*(\d+)$/u);
    if (rango !== null) {
      const inicio = Number(rango[1]);
      const fin = Number(rango[2]);
      const desde = Math.min(inicio, fin);
      const hasta = Math.max(inicio, fin);
      for (let actual = desde; actual <= hasta; actual++) indices.add(actual);
      continue;
    }
    const numero = Number(token);
    if (Number.isInteger(numero)) {
      indices.add(numero);
      continue;
    }
    const porId = ARTEFACTOS_CONFIGURABLES.find(
      (artefacto) =>
        artefacto.id === token ||
        artefacto.titulo.toLocaleLowerCase('es') === token ||
        slugArchivo(artefacto.titulo) === token,
    );
    if (porId !== undefined) indices.add(ARTEFACTOS_CONFIGURABLES.indexOf(porId) + 1);
  }
  return Array.from(indices)
    .sort((a, b) => a - b)
    .map((indice) => ARTEFACTOS_CONFIGURABLES[indice - 1])
    .filter((artefacto): artefacto is ArtefactoConfigurable => artefacto !== undefined)
    .map((artefacto) => artefacto.id);
}

function crearTareasConfigurador(
  seleccion: readonly IdArtefactoConfigurable[],
  contexto: ContextoConfiguradorMateriales,
): readonly TareaConfigurada[] {
  const tareas: TareaConfigurada[] = [];
  for (const artefacto of ARTEFACTOS_CONFIGURABLES) {
    if (!seleccion.includes(artefacto.id)) continue;
    const tareasArtefacto = crearTareasArtefactoConfigurable(artefacto, contexto);
    tareas.push(...tareasArtefacto);
  }
  return tareas;
}

function crearTareasArtefactoConfigurable(
  artefacto: ArtefactoConfigurable,
  contexto: ContextoConfiguradorMateriales,
): readonly TareaConfigurada[] {
  switch (artefacto.id) {
    case 'practicas':
      return [
        {
          nombre: artefacto.titulo,
          comando: 'teacher:generar-practica',
          args: {
            asignaturaId: contexto.asignaturaId,
            temas: contexto.temas.join(','),
            outputDir: join(contexto.outputDir, artefacto.carpeta),
            idiomaSalida: contexto.idiomaSalida,
            maxTokensSalida: contexto.maxTokens,
            timeoutMs: TIMEOUT_LAB_CLI_DEFECTO_MS,
            baseDir: process.cwd(),
          },
        },
      ];
    case 'grafo-curso':
      return [
        {
          nombre: artefacto.titulo,
          comando: 'teacher:grafo-curso',
          args: {
            asignaturaId: contexto.asignaturaId,
            outputDir: join(contexto.outputDir, artefacto.carpeta),
            idiomaSalida: contexto.idiomaSalida,
            html: true,
            interactivo: true,
            gexf: true,
            baseDir: process.cwd(),
          },
        },
      ];
    case 'export-html':
      return [
        {
          nombre: artefacto.titulo,
          comando: 'teacher:export-html',
          args: {
            asignaturaId: contexto.asignaturaId,
            id: contexto.outputDir,
            ruta: contexto.outputDir,
            origen: contexto.outputDir,
            outputDir: contexto.outputDir,
            idiomaSalida: contexto.idiomaSalida,
            baseDir: process.cwd(),
          },
        },
      ];
    case 'visor-rag':
      return [
        {
          nombre: artefacto.titulo,
          comando: 'teacher:visor-rag',
          args: {
            asignaturaId: contexto.asignaturaId,
            outputDir: join(contexto.outputDir, artefacto.carpeta),
            idiomaSalida: contexto.idiomaSalida,
            baseDir: process.cwd(),
          },
        },
      ];
    case 'coste':
      return [
        {
          nombre: artefacto.titulo,
          comando: 'teacher:cost',
          args: {
            asignaturaId: contexto.asignaturaId,
            ruta: contexto.outputDir,
            origen: contexto.outputDir,
            includeLogs: true,
            idiomaSalida: contexto.idiomaSalida,
            baseDir: process.cwd(),
          },
        },
      ];
    default:
      return contexto.temas.map((tema) =>
        crearTareaArtefactoTemaConfigurable(artefacto, contexto, tema),
      );
  }
}

function crearTareaArtefactoTemaConfigurable(
  artefacto: ArtefactoConfigurable,
  contexto: ContextoConfiguradorMateriales,
  tema: string,
): TareaConfigurada {
  const baseTema = join(contexto.outputDir, '01-temas', slugArchivo(tema));
  const outputDir = join(baseTema, artefacto.carpeta);
  const comun = {
    asignaturaId: contexto.asignaturaId,
    tema,
    outputDir,
    idiomaSalida: contexto.idiomaSalida,
    baseDir: process.cwd(),
  };
  switch (artefacto.id) {
    case 'guion':
      return tareaTema(artefacto, tema, 'teacher:preparar-tema', {
        ...comun,
        html: true,
        maxTokensSalida: contexto.maxTokens,
      });
    case 'vocabulario':
      return tareaTema(artefacto, tema, 'teacher:generar-vocabulario', {
        ...comun,
        html: true,
        maxTokensSalida: contexto.maxTokens,
      });
    case 'bibliografia':
      return tareaTema(artefacto, tema, 'teacher:bibliografia', {
        ...comun,
        maxTokensSalida: contexto.maxTokens,
      });
    case 'introductor':
      return tareaTema(artefacto, tema, 'teacher:introductor-tema', {
        ...comun,
        html: true,
        maxTokensSalida: Math.min(contexto.maxTokens, 65536),
      });
    case 'diapositivas':
      return tareaTema(artefacto, tema, 'teacher:diapositivas', {
        ...comun,
        html: true,
        maxTokensSalida: Math.min(contexto.maxTokens, 131072),
      });
    case 'ficha':
      return tareaTema(artefacto, tema, 'teacher:ficha-actividad', {
        ...comun,
        html: true,
        maxTokensSalida: Math.min(contexto.maxTokens, 65536),
      });
    case 'caso':
      return tareaTema(artefacto, tema, 'teacher:caso', {
        ...comun,
        html: true,
        maxTokensSalida: Math.min(contexto.maxTokens, 131072),
      });
    case 'dinamizacion':
      return tareaTema(artefacto, tema, 'teacher:preguntas-dinamizar', {
        ...comun,
        html: true,
        maxTokensSalida: Math.min(contexto.maxTokens, 65536),
      });
    case 'simulador':
      return tareaTema(artefacto, tema, 'teacher:simulador', {
        ...comun,
        html: true,
        maxTokensSalida: Math.min(contexto.maxTokens, 65536),
      });
    case 'errores':
      return tareaTema(artefacto, tema, 'teacher:errores-frecuentes', {
        ...comun,
        html: true,
        maxTokensSalida: Math.min(contexto.maxTokens, 65536),
      });
    case 'ejemplos':
      return tareaTema(artefacto, tema, 'teacher:ejemplos-contraejemplos', {
        ...comun,
        html: true,
        maxTokensSalida: Math.min(contexto.maxTokens, 65536),
      });
    case 'ticket':
      return tareaTema(artefacto, tema, 'teacher:ticket-salida', {
        ...comun,
        html: true,
        maxTokensSalida: Math.min(contexto.maxTokens, 65536),
      });
    case 'analogias':
      return tareaTema(artefacto, tema, 'teacher:banco-analogias', {
        ...comun,
        html: true,
        maxTokensSalida: Math.min(contexto.maxTokens, 65536),
      });
    case 'competencias':
      return tareaTema(artefacto, tema, 'teacher:matriz-competencias', {
        ...comun,
        html: true,
        maxTokensSalida: Math.min(contexto.maxTokens, 65536),
      });
    case 'grafo-tema':
      return tareaTema(artefacto, tema, 'teacher:grafo-conceptual', {
        ...comun,
        html: true,
        interactivo: true,
        gexf: true,
      });
    case 'ejercicios':
      return tareaTema(artefacto, tema, 'teacher:generar', {
        asignaturaId: contexto.asignaturaId,
        temaFiltro: tema,
        numEjercicios: contexto.ejerciciosPorTema,
        tipos: ['test_opcion_multiple', 'pregunta_abierta', 'problema_calculo', 'ejercicio_codigo'],
        dificultadMin: 2,
        dificultadMax: 5,
        outputDir,
        idiomaSalida: contexto.idiomaSalida,
        maxTokensSalida: contexto.maxTokens,
        timeoutMsPorEjercicio: 180000,
        baseDir: process.cwd(),
      });
    case 'laboratorio':
      return tareaTema(artefacto, tema, 'teacher:generar-laboratorio', {
        ...comun,
        maxTokensSalida: contexto.maxTokens,
        timeoutMs: TIMEOUT_LAB_CLI_DEFECTO_MS,
      });
    case 'moodle':
      return tareaTema(artefacto, tema, 'teacher:export-moodle', {
        ...comun,
        numPreguntas: Math.min(50, contexto.ejerciciosPorTema),
        idiomaSalida: contexto.idiomaSalida,
      });
    case 'practicas':
    case 'grafo-curso':
    case 'export-html':
    case 'visor-rag':
    case 'coste':
      throw new Error(`Artefacto de curso tratado como artefacto de tema: ${artefacto.id}`);
  }
}

function tareaTema(
  artefacto: ArtefactoConfigurable,
  tema: string,
  comando: string,
  args: Readonly<Record<string, unknown>>,
): TareaConfigurada {
  return {
    nombre: `${tema}: ${artefacto.titulo}`,
    comando,
    args,
  };
}

function buscarArtefactoConfigurable(id: IdArtefactoConfigurable): ArtefactoConfigurable {
  const artefacto = ARTEFACTOS_CONFIGURABLES.find((candidato) => candidato.id === id);
  if (artefacto === undefined) throw new Error(`Artefacto configurable no registrado: ${id}`);
  return artefacto;
}

async function ejecutarPackCompletoGuiado(
  lector: LectorInteractivo,
  estado: EstadoSesionInteractiva,
): Promise<ResultadoEntradaInteractiva> {
  info(lineasCabeceraSubmenu('Pack completo de curso', 'Menú principal > [2] > [3]').join('\n'));
  info('Crearé una carpeta completa de curso para revisar y compartir.');
  info(
    'Incluye clases, introductores, diapositivas, fichas, dinamización, simuladores, errores frecuentes, ejemplos, tickets, analogías, competencias, bibliografías, grafos, prácticas, ejercicios, Moodle, HTML y auditoría local.',
  );
  const asignaturaId = await preguntarConDefecto(lector, 'ID de asignatura', estado.asignaturaId);
  actualizarAsignaturaSesion(estado, asignaturaId);
  if (!existsSync(rutaIndiceAsignatura(asignaturaId))) {
    aviso(`No encuentro el índice de "${asignaturaId}".`);
    info('Siguiente paso recomendado: [4] ingestar documentos o [5] importar un store.db.');
    return { tipo: 'continuar', exitCode: ExitCode.OK };
  }
  const temasTexto = await preguntarConDefecto(
    lector,
    'Temas separados por coma',
    'Tema 1,Tema 2,Tema 3,Tema 4,Tema 5,Tema 6,Tema 7,Tema 8,Tema 9,Tema 10',
  );
  const temas = dividirListaTemas(temasTexto);
  const outputDir = await preguntarConDefecto(
    lector,
    'Carpeta de salida',
    join('out', `pack-completo-${slugArchivo(asignaturaId)}`),
  );
  const ejerciciosPorTema = await preguntarNumeroConDefecto(
    lector,
    'Ejercicios por tema',
    10,
    1,
    50,
  );
  const maxTokens = await preguntarNumeroConDefecto(
    lector,
    'Tokens máximos por generación',
    131072,
    256,
    1_000_000,
  );
  estado.carpetaSalida = outputDir;
  if (
    !(await confirmarAccionGuiada(lector, { titulo: 'Crear pack completo' }, [
      `Asignatura: ${asignaturaId}`,
      `Temas: ${temas.join(', ')}`,
      `Idioma de salida: ${etiquetaIdiomaSalida(estado.idiomaSalida)}`,
      `Carpeta: ${outputDir}`,
      `Ejercicios por tema: ${String(ejerciciosPorTema)}`,
      'Haré varias generaciones encadenadas. En cloud puede tardar bastante.',
    ]))
  ) {
    info('De acuerdo, no creo el pack completo todavía.');
    return { tipo: 'continuar' };
  }

  const salida = resolve(expandirHome(outputDir));
  mkdirSync(salida, { recursive: true, mode: 0o755 });
  const archivos: string[] = [];
  const resultado = await ejecutarConProgreso(
    'Voy a crear el pack completo.',
    'Sigo creando el pack completo',
    async (): Promise<ResultadoHandler> => {
      for (const tema of temas) {
        const baseTema = join(outputDir, '01-clases', slugArchivo(tema));
        const tareasTema: ReadonlyArray<readonly [string, string, Record<string, unknown>]> = [
          [
            `${tema}: guion docente`,
            'teacher:preparar-tema',
            {
              asignaturaId,
              tema,
              outputDir: join(baseTema, '01-guion-docente'),
              html: true,
              maxTokensSalida: maxTokens,
              baseDir: process.cwd(),
            },
          ],
          [
            `${tema}: vocabulario`,
            'teacher:generar-vocabulario',
            {
              asignaturaId,
              tema,
              outputDir: join(baseTema, '02-vocabulario'),
              html: true,
              maxTokensSalida: maxTokens,
              baseDir: process.cwd(),
            },
          ],
          [
            `${tema}: bibliografía`,
            'teacher:bibliografia',
            {
              asignaturaId,
              tema,
              outputDir: join(baseTema, '03-bibliografia'),
              maxTokensSalida: maxTokens,
              baseDir: process.cwd(),
            },
          ],
          [
            `${tema}: introductor al tema`,
            'teacher:introductor-tema',
            {
              asignaturaId,
              tema,
              outputDir: join(baseTema, '04-introductor-tema'),
              html: true,
              maxTokensSalida: Math.min(maxTokens, 65536),
              baseDir: process.cwd(),
            },
          ],
          [
            `${tema}: diapositivas`,
            'teacher:diapositivas',
            {
              asignaturaId,
              tema,
              outputDir: join(baseTema, '05-diapositivas'),
              html: true,
              maxTokensSalida: Math.min(maxTokens, 131072),
              baseDir: process.cwd(),
            },
          ],
          [
            `${tema}: ficha de actividad`,
            'teacher:ficha-actividad',
            {
              asignaturaId,
              tema,
              outputDir: join(baseTema, '06-ficha-actividad'),
              html: true,
              maxTokensSalida: Math.min(maxTokens, 65536),
              baseDir: process.cwd(),
            },
          ],
          [
            `${tema}: caso docente`,
            'teacher:caso',
            {
              asignaturaId,
              tema,
              outputDir: join(baseTema, '07-caso-docente'),
              html: true,
              maxTokensSalida: Math.min(maxTokens, 131072),
              baseDir: process.cwd(),
            },
          ],
          [
            `${tema}: preguntas para dinamizar`,
            'teacher:preguntas-dinamizar',
            {
              asignaturaId,
              tema,
              outputDir: join(baseTema, '08-preguntas-dinamizar'),
              html: true,
              maxTokensSalida: Math.min(maxTokens, 65536),
              baseDir: process.cwd(),
            },
          ],
          [
            `${tema}: simulador`,
            'teacher:simulador',
            {
              asignaturaId,
              tema,
              outputDir: join(baseTema, '09-simulador'),
              html: true,
              maxTokensSalida: Math.min(maxTokens, 65536),
              baseDir: process.cwd(),
            },
          ],
          [
            `${tema}: errores frecuentes`,
            'teacher:errores-frecuentes',
            {
              asignaturaId,
              tema,
              outputDir: join(baseTema, '10-errores-frecuentes'),
              html: true,
              maxTokensSalida: Math.min(maxTokens, 65536),
              baseDir: process.cwd(),
            },
          ],
          [
            `${tema}: ejemplos y contraejemplos`,
            'teacher:ejemplos-contraejemplos',
            {
              asignaturaId,
              tema,
              outputDir: join(baseTema, '11-ejemplos-contraejemplos'),
              html: true,
              maxTokensSalida: Math.min(maxTokens, 65536),
              baseDir: process.cwd(),
            },
          ],
          [
            `${tema}: ticket de salida`,
            'teacher:ticket-salida',
            {
              asignaturaId,
              tema,
              outputDir: join(baseTema, '12-ticket-salida'),
              html: true,
              maxTokensSalida: Math.min(maxTokens, 65536),
              baseDir: process.cwd(),
            },
          ],
          [
            `${tema}: banco de analogías`,
            'teacher:banco-analogias',
            {
              asignaturaId,
              tema,
              outputDir: join(baseTema, '13-banco-analogias'),
              html: true,
              maxTokensSalida: Math.min(maxTokens, 65536),
              baseDir: process.cwd(),
            },
          ],
          [
            `${tema}: matriz de competencias`,
            'teacher:matriz-competencias',
            {
              asignaturaId,
              tema,
              outputDir: join(baseTema, '14-matriz-competencias'),
              html: true,
              maxTokensSalida: Math.min(maxTokens, 65536),
              baseDir: process.cwd(),
            },
          ],
          [
            `${tema}: grafo conceptual`,
            'teacher:grafo-conceptual',
            {
              asignaturaId,
              tema,
              outputDir: join(baseTema, '15-grafo-conceptual'),
              html: true,
              interactivo: true,
              gexf: true,
              baseDir: process.cwd(),
            },
          ],
          [
            `${tema}: ejercicios`,
            'teacher:generar',
            {
              asignaturaId,
              temaFiltro: tema,
              numEjercicios: ejerciciosPorTema,
              tipos: [
                'test_opcion_multiple',
                'pregunta_abierta',
                'problema_calculo',
                'ejercicio_codigo',
              ],
              dificultadMin: 2,
              dificultadMax: 5,
              outputDir: join(outputDir, '03-ejercicios', slugArchivo(tema)),
              maxTokensSalida: maxTokens,
              timeoutMsPorEjercicio: 180000,
              baseDir: process.cwd(),
            },
          ],
          [
            `${tema}: Moodle`,
            'teacher:export-moodle',
            {
              asignaturaId,
              tema,
              numPreguntas: Math.min(50, ejerciciosPorTema),
              outputDir: join(outputDir, '04-moodle', slugArchivo(tema)),
              baseDir: process.cwd(),
            },
          ],
        ];
        for (const [nombreTarea, comando, args] of tareasTema) {
          info(`  - ${nombreTarea}`);
          const r = await ejecutarHandlerGuiado(comando, {
            idiomaSalida: estado.idiomaSalida,
            ...args,
          });
          registrarSalidaPackCompleto(archivos, r.datos);
          if (!r.ok) return r;
        }
      }

      const tareasCurso: ReadonlyArray<readonly [string, string, Record<string, unknown>]> = [
        [
          'laboratorios de todos los temas',
          'teacher:generar-practica',
          {
            asignaturaId,
            temas: temas.join(','),
            outputDir: join(outputDir, '02-practicas'),
            maxTokensSalida: maxTokens,
            timeoutMs: TIMEOUT_LAB_CLI_DEFECTO_MS,
            baseDir: process.cwd(),
          },
        ],
        [
          'grafo global de curso',
          'teacher:grafo-curso',
          {
            asignaturaId,
            outputDir: join(outputDir, '05-grafo-curso'),
            html: true,
            interactivo: true,
            gexf: true,
            baseDir: process.cwd(),
          },
        ],
        [
          'índice HTML navegable',
          'teacher:export-html',
          {
            asignaturaId,
            id: outputDir,
            ruta: outputDir,
            origen: outputDir,
            outputDir,
            baseDir: process.cwd(),
          },
        ],
        [
          'informe de coste y tokens',
          'teacher:cost',
          {
            asignaturaId,
            ruta: outputDir,
            origen: outputDir,
            includeLogs: true,
            baseDir: process.cwd(),
          },
        ],
      ];
      for (const [nombreTarea, comando, args] of tareasCurso) {
        info(`  - ${nombreTarea}`);
        const r = await ejecutarHandlerGuiado(comando, {
          idiomaSalida: estado.idiomaSalida,
          ...args,
        });
        registrarSalidaPackCompleto(archivos, r.datos);
        if (!r.ok) return r;
      }

      return {
        ok: true,
        exitCode: ExitCode.OK,
        datos: {
          rutaEscrita: salida,
          formato: 'pack-completo',
          archivos: archivos.slice(0, 40),
        },
      };
    },
  );
  if (resultado.ok) {
    imprimirResultadoGuiado(resultado.datos, salida);
    info('Siguiente paso: escribe auditar para revisar citas, fuentes, cobertura y tokens.');
  }
  return { tipo: 'continuar', exitCode: resultado.exitCode };
}

function dividirListaTemas(temasTexto: string): readonly string[] {
  const temas = temasTexto
    .split(',')
    .map((tema) => tema.trim())
    .filter((tema) => tema.length > 0);
  return temas.length > 0 ? temas : ['Tema 1'];
}

function registrarSalidaPackCompleto(archivos: string[], datos: unknown): void {
  const obj = datosObjeto(datos);
  if (obj === undefined) return;
  const rutaEscrita = obj['rutaEscrita'];
  if (typeof rutaEscrita === 'string') archivos.push(rutaEscrita);
  for (const archivo of extraerListaStrings(obj['archivos'])) {
    archivos.push(archivo);
  }
  const detalle = obj['detalle'];
  if (typeof detalle === 'string') {
    archivos.push(...extraerRutasDetalleSeguimiento(detalle));
  }
}

async function ejecutarClaseGuiada(
  lector: LectorInteractivo,
  estado: EstadoSesionInteractiva,
): Promise<ResultadoEntradaInteractiva> {
  info(lineasCabeceraSubmenu('Clase completa de un tema', 'Menú principal > [2] > [2]').join('\n'));
  info(
    'Prepararemos una clase completa: guion, vocabulario, introductor, diapositivas, ficha, caso, dinamización, simulador, errores, ejemplos, ticket, analogías, competencias, bibliografía y grafo HTML.',
  );
  const asignaturaId = await preguntarConDefecto(lector, 'ID de asignatura', estado.asignaturaId);
  actualizarAsignaturaSesion(estado, asignaturaId);
  if (!existsSync(rutaIndiceAsignatura(asignaturaId))) {
    aviso(`No encuentro el índice de "${asignaturaId}".`);
    info('Siguiente paso recomendado: [4] ingestar documentos o [5] importar un store.db.');
    return { tipo: 'continuar', exitCode: ExitCode.OK };
  }
  const tema = await preguntarConDefecto(lector, 'Tema', 'Tema 1');
  const outputDir = await preguntarConDefecto(
    lector,
    'Carpeta de salida',
    join('out', slugArchivo(`clase-${tema}`)),
  );
  estado.carpetaSalida = outputDir;
  if (
    !(await confirmarAccionGuiada(lector, { titulo: 'Preparar clase completa' }, [
      `Tema: ${tema}`,
      `Idioma de salida: ${etiquetaIdiomaSalida(estado.idiomaSalida)}`,
      `Carpeta: ${outputDir}`,
      'Crearé todos los materiales de aula con HTML cuando el comando lo soporte.',
    ]))
  ) {
    info('De acuerdo, no preparo la clase todavía.');
    return { tipo: 'continuar' };
  }
  const resultado = await ejecutarConProgreso(
    'Voy a preparar la clase completa.',
    'Sigo preparando materiales de clase',
    async () => {
      const tareas: ReadonlyArray<readonly [string, string, Record<string, unknown>]> = [
        [
          'guion docente',
          'teacher:preparar-tema',
          {
            asignaturaId,
            tema,
            outputDir: join(outputDir, '01-guion-docente'),
            html: true,
            maxTokensSalida: 131072,
            baseDir: process.cwd(),
          },
        ],
        [
          'vocabulario',
          'teacher:generar-vocabulario',
          {
            asignaturaId,
            tema,
            outputDir: join(outputDir, '02-vocabulario'),
            html: true,
            maxTokensSalida: 131072,
            baseDir: process.cwd(),
          },
        ],
        [
          'bibliografía',
          'teacher:bibliografia',
          {
            asignaturaId,
            tema,
            outputDir: join(outputDir, '03-bibliografia'),
            maxTokensSalida: 131072,
            baseDir: process.cwd(),
          },
        ],
        [
          'introductor al tema',
          'teacher:introductor-tema',
          {
            asignaturaId,
            tema,
            outputDir: join(outputDir, '04-introductor-tema'),
            html: true,
            maxTokensSalida: 65536,
            baseDir: process.cwd(),
          },
        ],
        [
          'diapositivas',
          'teacher:diapositivas',
          {
            asignaturaId,
            tema,
            outputDir: join(outputDir, '05-diapositivas'),
            html: true,
            maxTokensSalida: 131072,
            baseDir: process.cwd(),
          },
        ],
        [
          'ficha de actividad',
          'teacher:ficha-actividad',
          {
            asignaturaId,
            tema,
            outputDir: join(outputDir, '06-ficha-actividad'),
            html: true,
            maxTokensSalida: 65536,
            baseDir: process.cwd(),
          },
        ],
        [
          'caso docente',
          'teacher:caso',
          {
            asignaturaId,
            tema,
            outputDir: join(outputDir, '07-caso-docente'),
            html: true,
            maxTokensSalida: 65536,
            baseDir: process.cwd(),
          },
        ],
        [
          'preguntas para dinamizar',
          'teacher:preguntas-dinamizar',
          {
            asignaturaId,
            tema,
            outputDir: join(outputDir, '08-preguntas-dinamizar'),
            html: true,
            maxTokensSalida: 65536,
            baseDir: process.cwd(),
          },
        ],
        [
          'simulador',
          'teacher:simulador',
          {
            asignaturaId,
            tema,
            outputDir: join(outputDir, '09-simulador'),
            html: true,
            maxTokensSalida: 65536,
            baseDir: process.cwd(),
          },
        ],
        [
          'errores frecuentes',
          'teacher:errores-frecuentes',
          {
            asignaturaId,
            tema,
            outputDir: join(outputDir, '10-errores-frecuentes'),
            html: true,
            maxTokensSalida: 65536,
            baseDir: process.cwd(),
          },
        ],
        [
          'ejemplos y contraejemplos',
          'teacher:ejemplos-contraejemplos',
          {
            asignaturaId,
            tema,
            outputDir: join(outputDir, '11-ejemplos-contraejemplos'),
            html: true,
            maxTokensSalida: 65536,
            baseDir: process.cwd(),
          },
        ],
        [
          'ticket de salida',
          'teacher:ticket-salida',
          {
            asignaturaId,
            tema,
            outputDir: join(outputDir, '12-ticket-salida'),
            html: true,
            maxTokensSalida: 65536,
            baseDir: process.cwd(),
          },
        ],
        [
          'banco de analogías',
          'teacher:banco-analogias',
          {
            asignaturaId,
            tema,
            outputDir: join(outputDir, '13-banco-analogias'),
            html: true,
            maxTokensSalida: 65536,
            baseDir: process.cwd(),
          },
        ],
        [
          'matriz de competencias',
          'teacher:matriz-competencias',
          {
            asignaturaId,
            tema,
            outputDir: join(outputDir, '14-matriz-competencias'),
            html: true,
            maxTokensSalida: 65536,
            baseDir: process.cwd(),
          },
        ],
        [
          'grafo conceptual',
          'teacher:grafo-conceptual',
          {
            asignaturaId,
            tema,
            outputDir: join(outputDir, '15-grafo-conceptual'),
            html: true,
            interactivo: true,
            gexf: true,
            baseDir: process.cwd(),
          },
        ],
      ];
      for (const [nombreTarea, comando, args] of tareas) {
        info(`  - ${nombreTarea}`);
        const salida = await ejecutarHandlerGuiado(comando, {
          idiomaSalida: estado.idiomaSalida,
          ...args,
        });
        if (!salida.ok) return salida;
      }
      return { ok: true, exitCode: ExitCode.OK, datos: { rutaEscrita: resolve(outputDir) } };
    },
  );
  if (resultado.ok) {
    info('');
    info('Clase preparada.');
    info(`  Carpeta: ${resolve(outputDir)}`);
    info('Siguiente paso: escribe exportar para crear o revisar versiones compartibles.');
  }
  return { tipo: 'continuar', exitCode: resultado.exitCode };
}

export async function ejecutarGrafosGuiado(
  lector: LectorInteractivo,
  estado: EstadoSesionInteractiva,
  preferencia?: string,
): Promise<ResultadoEntradaInteractiva> {
  info(formatearMenuGrafosGuiado());
  const defecto =
    preferencia === 'grafo-curso' ? '2' : preferencia === 'grafo-conceptual' ? '1' : '3';
  const seleccion = await preguntarConDefecto(lector, 'Grafos > opción (0-3)', defecto);
  if (esSeleccionVolver(seleccion)) return { tipo: 'continuar' };
  const seleccionNormalizada = seleccion.trim().toLocaleLowerCase('es');
  const crearTema =
    seleccionNormalizada === '1' ||
    seleccionNormalizada === '3' ||
    seleccionNormalizada.includes('tema') ||
    seleccionNormalizada.includes('amb');
  const crearCurso =
    seleccionNormalizada === '2' ||
    seleccionNormalizada === '3' ||
    seleccionNormalizada.includes('curso') ||
    seleccionNormalizada.includes('global') ||
    seleccionNormalizada.includes('amb');
  if (!crearTema && !crearCurso) {
    aviso('No he entendido la selección. Escribe 1, 2 o 3.');
    return { tipo: 'continuar', exitCode: ExitCode.OK };
  }

  const asignaturaId = await preguntarConDefecto(lector, 'ID de asignatura', estado.asignaturaId);
  actualizarAsignaturaSesion(estado, asignaturaId);
  if (!existsSync(rutaIndiceAsignatura(asignaturaId))) {
    aviso(`No encuentro el índice de "${asignaturaId}".`);
    info('Siguiente paso recomendado: [4] ingestar documentos o [5] importar un store.db.');
    return { tipo: 'continuar', exitCode: ExitCode.OK };
  }

  const tema = crearTema ? await preguntarConDefecto(lector, 'Tema', 'Tema 1') : undefined;
  const outputDir = await preguntarConDefecto(lector, 'Carpeta de salida', 'out/grafos');
  estado.carpetaSalida = outputDir;
  if (
    !(await confirmarAccionGuiada(lector, { titulo: 'Crear grafos y mapas' }, [
      `Asignatura: ${asignaturaId}`,
      crearTema && tema !== undefined ? `Grafo de tema: ${tema}` : 'Grafo de tema: no',
      crearCurso ? 'Grafo global del curso: sí' : 'Grafo global del curso: no',
      `Carpeta: ${outputDir}`,
      'Crearé Markdown/Mermaid, HTML estático, HTML interactivo y GEXF para cada grafo seleccionado.',
    ]))
  ) {
    info('De acuerdo, no creo los grafos todavía.');
    return { tipo: 'continuar' };
  }

  const resultado = await ejecutarConProgreso(
    'Voy a crear los grafos y sus exportaciones.',
    'Sigo creando grafos',
    async () => {
      const tareas: Array<readonly [string, string, Record<string, unknown>]> = [];
      if (crearTema && tema !== undefined) {
        tareas.push([
          `grafo conceptual de ${tema}`,
          'teacher:grafo-conceptual',
          {
            asignaturaId,
            tema,
            outputDir: join(outputDir, slugArchivo(tema)),
            html: true,
            interactivo: true,
            gexf: true,
            baseDir: process.cwd(),
          },
        ]);
      }
      if (crearCurso) {
        tareas.push([
          'grafo global del curso',
          'teacher:grafo-curso',
          {
            asignaturaId,
            outputDir: join(outputDir, 'curso'),
            html: true,
            interactivo: true,
            gexf: true,
            baseDir: process.cwd(),
          },
        ]);
      }

      const archivos: string[] = [];
      for (const [nombreTarea, comando, args] of tareas) {
        info(`  - ${nombreTarea}`);
        const salida = await ejecutarHandlerGuiado(comando, args);
        registrarSalidaPackCompleto(archivos, salida.datos);
        if (!salida.ok) return salida;
      }
      return {
        ok: true,
        exitCode: ExitCode.OK,
        datos: { rutaEscrita: resolve(outputDir), archivos },
      };
    },
  );
  if (resultado.ok) {
    imprimirResultadoArchivosGuiado(resultado.datos, outputDir);
    info(
      'Siguiente paso: abre el HTML estático para revisar o importa el GEXF en Gephi si quieres explorar relaciones.',
    );
  }
  return { tipo: 'continuar', exitCode: resultado.exitCode };
}

async function ejecutarEvaluarGuiado(
  lector: LectorInteractivo,
  estado: EstadoSesionInteractiva,
): Promise<ResultadoEntradaInteractiva> {
  info(lineasCabeceraSubmenu('Evaluar entrega', 'Menú principal > [9] > Evaluar').join('\n'));
  info('Lo más sencillo: pasa una carpeta con entrega, enunciado/actividad y rúbrica si existe.');
  info('Si no hay rúbrica, teacher genera criterios deterministas y devuelve una nota de 0 a 100.');
  const asignaturaId = await preguntarConDefecto(lector, 'ID de asignatura', estado.asignaturaId);
  actualizarAsignaturaSesion(estado, asignaturaId);
  const rutaEntrada = await preguntarObligatorio(
    lector,
    'Carpeta de práctica o fichero de entrega',
    'Necesito una carpeta o una entrega para evaluar.',
  );
  if (rutaEntrada === undefined) return { tipo: 'continuar' };
  const ruta = resolve(expandirHome(rutaEntrada));
  const descripcion = await preguntarConDefecto(
    lector,
    'Descripción breve de la actividad',
    'Actividad evaluable del alumno',
  );
  if (
    !(await confirmarAccionGuiada(lector, { titulo: 'Evaluar entrega' }, [
      `Entrada: ${ruta}`,
      'Buscaré entrega, rúbrica y enunciado cuando estén en la carpeta.',
      'Si falta la rúbrica, crearé criterios explícitos para que la nota sea reproducible.',
    ]))
  ) {
    info('De acuerdo, no evalúo todavía.');
    return { tipo: 'continuar' };
  }
  let args: Record<string, unknown> = {
    asignaturaId,
    descripcion,
    formato: 'md',
    maxTokensCriterio: 131072,
    maxTokensResumen: 131072,
    timeoutMs: 180000,
    baseDir: process.cwd(),
  };
  try {
    const stat = statSync(ruta);
    if (stat.isDirectory()) {
      args = { ...args, carpetaPath: ruta };
    } else {
      args = {
        ...args,
        entregaPath: ruta,
        outputPath: join(dirname(ruta), 'informe-valoracion.md'),
      };
    }
  } catch {
    aviso(`No existe: ${ruta}`);
    return { tipo: 'continuar', exitCode: ExitCode.GENERIC_ERROR };
  }
  const resultado = await ejecutarConProgreso(
    'Voy a evaluar la entrega y generar el informe de valoración.',
    'Sigo evaluando la entrega',
    () => ejecutarHandlerGuiado('teacher:evaluar', args),
  );
  if (resultado.ok) {
    imprimirResultadoArchivosGuiado(resultado.datos, dirname(ruta));
    info('Siguiente paso: revisa el informe y, si procede, ajusta la rúbrica guardada.');
  }
  return { tipo: 'continuar', exitCode: resultado.exitCode };
}

async function ejecutarEjerciciosGuiado(
  lector: LectorInteractivo,
  estado: EstadoSesionInteractiva,
): Promise<ResultadoEntradaInteractiva> {
  info(formatearMenuEjerciciosGuiado(estado));
  const seleccion = await preguntarConDefecto(lector, 'Ejercicios > opción (0-6)', '1');
  if (esSeleccionVolver(seleccion)) return { tipo: 'continuar' };
  const asignaturaId = await preguntarConDefecto(lector, 'ID de asignatura', estado.asignaturaId);
  actualizarAsignaturaSesion(estado, asignaturaId);
  if (!existsSync(rutaIndiceAsignatura(asignaturaId))) {
    aviso(`No encuentro el índice de "${asignaturaId}".`);
    info('Siguiente paso recomendado: [4] ingestar documentos o [5] importar un store.db.');
    return { tipo: 'continuar', exitCode: ExitCode.OK };
  }
  const plan = planEjerciciosGuiado(seleccion);
  if (plan.tipo === 'moodle') {
    return ejecutarMoodleGuiado(lector, estado, asignaturaId);
  }

  const tema = await preguntarConDefecto(lector, 'Tema o filtro del temario', 'Tema 1');
  const numEjercicios = await preguntarNumeroConDefecto(
    lector,
    'Número de ejercicios',
    plan.numEjerciciosDefecto,
    1,
    50,
  );
  const dificultadMin = await preguntarNumeroConDefecto(
    lector,
    'Dificultad mínima universitaria (1-5)',
    2,
    1,
    5,
  );
  const dificultadMax = await preguntarNumeroConDefecto(
    lector,
    'Dificultad máxima universitaria (1-5)',
    5,
    dificultadMin,
    5,
  );
  const outputDir = await preguntarConDefecto(
    lector,
    'Carpeta de salida',
    join('out', slugArchivo(`ejercicios-${tema}`)),
  );
  const maxTokens = await preguntarNumeroConDefecto(
    lector,
    'Tokens máximos de salida por ejercicio',
    131072,
    256,
    1_000_000,
  );
  estado.carpetaSalida = outputDir;

  if (
    !(await confirmarAccionGuiada(lector, { titulo: 'Crear ejercicios' }, [
      `Tipo: ${plan.nombre}`,
      `Tema/filtro: ${tema}`,
      `Idioma de salida: ${etiquetaIdiomaSalida(estado.idiomaSalida)}`,
      `Cantidad: ${String(numEjercicios)}`,
      `Dificultad: ${String(dificultadMin)}-${String(dificultadMax)} sobre 5, para alumnado universitario.`,
      `Carpeta: ${outputDir}`,
      'Crearé enunciados, soluciones/feedback y referencias verificables al temario.',
    ]))
  ) {
    info('De acuerdo, no genero ejercicios todavía.');
    return { tipo: 'continuar' };
  }

  const resultado = await ejecutarConProgreso(
    'Voy a crear ejercicios citados y auditables.',
    'Sigo generando ejercicios',
    () =>
      ejecutarHandlerGuiado('teacher:generar', {
        asignaturaId,
        temaFiltro: tema,
        numEjercicios,
        tipos: plan.tipos,
        dificultadMin,
        dificultadMax,
        idiomaSalida: estado.idiomaSalida,
        outputDir,
        maxTokensSalida: maxTokens,
        timeoutMsPorEjercicio: 180000,
        baseDir: process.cwd(),
      }),
  );
  if (resultado.ok) {
    imprimirResultadoGuiado(resultado.datos, outputDir);
    info('Siguiente paso: escribe exportar para crear HTML, PDF, DOCX o Moodle.');
  }
  return { tipo: 'continuar', exitCode: resultado.exitCode };
}

interface PlanEjerciciosGuiado {
  readonly tipo: 'generar';
  readonly nombre: string;
  readonly tipos: readonly string[];
  readonly numEjerciciosDefecto: number;
}

interface PlanMoodleGuiado {
  readonly tipo: 'moodle';
}

function planEjerciciosGuiado(seleccion: string): PlanEjerciciosGuiado | PlanMoodleGuiado {
  const normalizada = seleccion.trim().toLocaleLowerCase('es');
  if (normalizada === '6' || normalizada.includes('moodle')) return { tipo: 'moodle' };
  if (normalizada === '2' || normalizada.includes('test')) {
    return {
      tipo: 'generar',
      nombre: 'Tests de opción única',
      tipos: ['test_opcion_multiple'],
      numEjerciciosDefecto: 10,
    };
  }
  if (normalizada === '3' || normalizada.includes('abierta')) {
    return {
      tipo: 'generar',
      nombre: 'Preguntas abiertas',
      tipos: ['pregunta_abierta'],
      numEjerciciosDefecto: 10,
    };
  }
  if (normalizada === '4' || normalizada.includes('problema')) {
    return {
      tipo: 'generar',
      nombre: 'Problemas guiados',
      tipos: ['problema_calculo'],
      numEjerciciosDefecto: 10,
    };
  }
  if (normalizada === '5' || normalizada.includes('codigo') || normalizada.includes('código')) {
    return {
      tipo: 'generar',
      nombre: 'Ejercicios aplicados',
      tipos: ['ejercicio_codigo'],
      numEjerciciosDefecto: 10,
    };
  }
  return {
    tipo: 'generar',
    nombre: 'Pack equilibrado',
    tipos: ['test_opcion_multiple', 'pregunta_abierta', 'problema_calculo', 'ejercicio_codigo'],
    numEjerciciosDefecto: 10,
  };
}

async function ejecutarMoodleGuiado(
  lector: LectorInteractivo,
  estado: EstadoSesionInteractiva,
  asignaturaId: string,
): Promise<ResultadoEntradaInteractiva> {
  const tema = await preguntarConDefecto(lector, 'Tema para banco Moodle', 'Tema 1');
  const numPreguntas = await preguntarNumeroConDefecto(
    lector,
    'Número de preguntas Moodle',
    10,
    1,
    50,
  );
  const outputDir = await preguntarConDefecto(lector, 'Carpeta de salida', 'out/moodle');
  estado.carpetaSalida = outputDir;
  if (
    !(await confirmarAccionGuiada(lector, { titulo: 'Crear banco Moodle' }, [
      `Tema: ${tema}`,
      `Idioma de salida: ${etiquetaIdiomaSalida(estado.idiomaSalida)}`,
      `Preguntas: ${String(numPreguntas)}`,
      `Carpeta: ${outputDir}`,
      'Crearé un XML importable con feedback citado.',
    ]))
  ) {
    info('De acuerdo, no creo el banco Moodle todavía.');
    return { tipo: 'continuar' };
  }
  const resultado = await ejecutarConProgreso(
    'Voy a crear el banco Moodle.',
    'Sigo exportando preguntas Moodle',
    () =>
      ejecutarHandlerGuiado('teacher:export-moodle', {
        asignaturaId,
        tema,
        idiomaSalida: estado.idiomaSalida,
        numPreguntas,
        outputDir,
        baseDir: process.cwd(),
      }),
  );
  if (resultado.ok) {
    imprimirResultadoGuiado(resultado.datos, outputDir);
    info('Siguiente paso: importa el XML en Moodle o escribe exportar para otros formatos.');
  }
  return { tipo: 'continuar', exitCode: resultado.exitCode };
}

export function formatearMenuEjerciciosGuiado(
  estado?: Pick<EstadoSesionInteractiva, 'asignaturaId'>,
): string {
  const asignaturaId = estado?.asignaturaId ?? ASIGNATURA_DEFECTO;
  return [
    ...lineasCabeceraSubmenu('Ejercicios y pruebas', 'Menú principal > [3] > [1]', 'menu'),
    'Ejercicios y pruebas que puedes crear',
    '',
    '  [1] Pack equilibrado: tests, preguntas abiertas, problemas guiados y ejercicios aplicados.',
    '  [2] Tests de opción única.',
    '  [3] Preguntas abiertas.',
    '  [4] Problemas guiados.',
    '  [5] Ejercicios aplicados.',
    '  [6] Banco Moodle XML de un tema.',
    '  [0] Volver.',
    '',
    `Asignatura: ${asignaturaId}`,
    'Se pedirá tema, cantidad, dificultad y carpeta de salida.',
  ].join('\n');
}

export function formatearMenuExportacionGuiado(
  estado: Pick<EstadoSesionInteractiva, 'asignaturaId'>,
): string {
  return [
    ...lineasCabeceraSubmenu('Exportaciones', 'Menú principal > [5] > [1] Exportar', 'menu'),
    'Exportaciones disponibles',
    '',
    '  [1] HTML navegable de carpeta o artefacto.',
    '  [2] Markdown estable.',
    '  [3] PDF básico para compartir.',
    '  [4] DOCX editable.',
    '  [5] LaTeX compilable.',
    '  [6] Moodle XML de un tema.',
    '  [7] Calendario ICS.',
    '  [8] Ver índice del temario en navegador (chunks, figuras, vectores y linaje).',
    '  [0] Volver.',
    '',
    `Asignatura: ${estado.asignaturaId}`,
    'Se pedirá ruta o tema, carpeta de salida y confirmación.',
    'El visor RAG crea un index.html local; al terminar puedo abrirlo por ti.',
  ].join('\n');
}

async function ejecutarExportarGuiado(
  lector: LectorInteractivo,
  estado: EstadoSesionInteractiva,
): Promise<ResultadoEntradaInteractiva> {
  info(formatearMenuExportacionGuiado(estado));
  const seleccion = await preguntarConDefecto(lector, 'Formato de exportación (0-8)', '1');
  if (esSeleccionVolver(seleccion)) return { tipo: 'continuar' };
  const asignaturaId = await preguntarAsignaturaConIndiceGuiada(lector, estado);
  if (asignaturaId === undefined) return { tipo: 'continuar' };
  actualizarAsignaturaSesion(estado, asignaturaId);
  const plan = planExportacionGuiado(seleccion);
  if (plan.tipo === 'moodle') return ejecutarMoodleGuiado(lector, estado, asignaturaId);
  if (plan.tipo === 'visor-rag') {
    const outputDir = await preguntarConDefecto(lector, 'Carpeta de salida', 'out/visor-rag');
    estado.carpetaSalida = outputDir;
    if (
      !(await confirmarAccionGuiada(lector, { titulo: 'Crear visor RAG' }, [
        `Asignatura: ${asignaturaId}`,
        `Carpeta de salida: ${outputDir}`,
        plan.detalle,
      ]))
    ) {
      info('De acuerdo, no creo el visor todavía.');
      return { tipo: 'continuar' };
    }
    const resultado = await ejecutarConProgreso(
      'Voy a crear el visor RAG del índice.',
      'Sigo preparando el visor RAG',
      () =>
        ejecutarHandlerGuiado(plan.comando, {
          asignaturaId,
          outputDir,
          baseDir: process.cwd(),
        }),
    );
    if (resultado.ok) {
      imprimirResultadoGuiado(resultado.datos, outputDir);
      await ofrecerAbrirHtmlGuiado(lector, resultado.datos, outputDir);
    }
    return { tipo: 'continuar', exitCode: resultado.exitCode };
  }

  const referenciaDefecto = referenciaExportableDefecto(estado, plan.tipo);
  const referencia = await preguntarConDefecto(lector, plan.promptReferencia, referenciaDefecto);
  const outputDir = await preguntarConDefecto(
    lector,
    'Carpeta de salida',
    carpetaSalidaExportacionDefecto(plan.tipo, referencia),
  );
  estado.carpetaSalida = outputDir;
  if (
    !(await confirmarAccionGuiada(lector, { titulo: `Exportar a ${plan.nombre}` }, [
      `Origen: ${referencia}`,
      `Formato: ${plan.nombre}`,
      `Carpeta de salida: ${outputDir}`,
      plan.detalle,
    ]))
  ) {
    info('De acuerdo, no exporto todavía.');
    return { tipo: 'continuar' };
  }

  const resultado = await ejecutarConProgreso(
    `Voy a exportar a ${plan.nombre}.`,
    'Sigo exportando materiales',
    () =>
      ejecutarHandlerGuiado(plan.comando, {
        asignaturaId,
        id: referencia,
        ruta: referencia,
        origen: referencia,
        artefactoPath: referencia,
        outputDir,
        baseDir: process.cwd(),
      }),
  );
  if (resultado.ok) {
    imprimirResultadoGuiado(resultado.datos, outputDir);
    info(
      'Siguiente paso: abre el archivo exportado o escribe auditar para revisar citas y fuentes.',
    );
  }
  return { tipo: 'continuar', exitCode: resultado.exitCode };
}

type TipoExportacionGuiada = 'html' | 'md' | 'pdf' | 'docx' | 'latex' | 'ics' | 'visor-rag';

interface PlanExportacionGuiada {
  readonly tipo: TipoExportacionGuiada;
  readonly nombre: string;
  readonly comando: string;
  readonly promptReferencia: string;
  readonly detalle: string;
}

interface PlanExportacionMoodle {
  readonly tipo: 'moodle';
}

function planExportacionGuiado(seleccion: string): PlanExportacionGuiada | PlanExportacionMoodle {
  const normalizada = seleccion.trim().toLocaleLowerCase('es');
  if (normalizada === '2' || normalizada.includes('markdown') || normalizada === 'md') {
    return {
      tipo: 'md',
      nombre: 'Markdown',
      comando: 'teacher:export-md',
      promptReferencia: 'Ruta del artefacto JSON/MD',
      detalle: 'Crearé un Markdown estable para revisar, versionar o editar.',
    };
  }
  if (normalizada === '3' || normalizada.includes('pdf')) {
    return {
      tipo: 'pdf',
      nombre: 'PDF',
      comando: 'teacher:export-pdf',
      promptReferencia: 'Ruta del artefacto JSON/MD',
      detalle: 'Crearé un PDF básico, legible y compartible.',
    };
  }
  if (normalizada === '4' || normalizada.includes('docx') || normalizada.includes('word')) {
    return {
      tipo: 'docx',
      nombre: 'DOCX',
      comando: 'teacher:export-docx',
      promptReferencia: 'Ruta del artefacto JSON/MD',
      detalle: 'Crearé un documento editable para Word o LibreOffice.',
    };
  }
  if (normalizada === '5' || normalizada.includes('latex') || normalizada.includes('tex')) {
    return {
      tipo: 'latex',
      nombre: 'LaTeX',
      comando: 'teacher:export-latex',
      promptReferencia: 'Ruta del artefacto JSON/MD',
      detalle: 'Crearé una versión LaTeX compilable.',
    };
  }
  if (normalizada === '6' || normalizada.includes('moodle')) return { tipo: 'moodle' };
  if (normalizada === '7' || normalizada.includes('ics') || normalizada.includes('calendario')) {
    return {
      tipo: 'ics',
      nombre: 'ICS',
      comando: 'teacher:export-ics',
      promptReferencia: 'Referencia del calendario',
      detalle: 'Crearé un fichero de calendario importable.',
    };
  }
  if (
    normalizada === '8' ||
    normalizada.includes('rag') ||
    normalizada.includes('embedding') ||
    normalizada.includes('vector')
  ) {
    return {
      tipo: 'visor-rag',
      nombre: 'Visor RAG',
      comando: 'teacher:visor-rag',
      promptReferencia: '',
      detalle:
        'Crearé un HTML local con chunks, figuras, proyección 2D, referencias y linaje. Al terminar podré abrirlo en el navegador.',
    };
  }
  return {
    tipo: 'html',
    nombre: 'HTML',
    comando: 'teacher:export-html',
    promptReferencia: 'Ruta de carpeta o artefacto',
    detalle: 'Crearé un visor HTML navegable, con Mermaid cuando haya grafos.',
  };
}

function referenciaExportableDefecto(
  estado: Pick<EstadoSesionInteractiva, 'carpetaSalida'>,
  tipo: TipoExportacionGuiada,
): string {
  if (tipo === 'visor-rag') return 'out/visor-rag';
  if (tipo === 'ics') return 'calendario';
  const carpeta = estado.carpetaSalida;
  if (carpeta !== undefined && carpeta.trim().length > 0) {
    const ruta = resolve(expandirHome(carpeta));
    if (tipo === 'html' && existeDirectorio(ruta)) return ruta;
    const candidato = buscarPrimerArtefactoExportable(ruta);
    if (candidato !== undefined) return candidato;
    return carpeta;
  }
  return tipo === 'html' ? 'out' : 'out/labs/lab-01.md';
}

function carpetaSalidaExportacionDefecto(tipo: TipoExportacionGuiada, referencia: string): string {
  if (tipo === 'visor-rag') return 'out/visor-rag';
  const ruta = resolve(expandirHome(referencia));
  if (tipo === 'html' && existeDirectorio(ruta)) return ruta;
  return 'out/exports';
}

function existeDirectorio(ruta: string): boolean {
  try {
    return existsSync(ruta) && statSync(ruta).isDirectory();
  } catch {
    return false;
  }
}

function buscarPrimerArtefactoExportable(ruta: string): string | undefined {
  if (!existsSync(ruta)) return undefined;
  try {
    const stat = statSync(ruta);
    if (stat.isFile()) return ruta;
    if (!stat.isDirectory()) return undefined;
    const candidatos: string[] = [];
    const visitar = (dir: string, profundidad: number): void => {
      if (profundidad > 2 || candidatos.length >= 50) return;
      for (const entrada of readdirSync(dir, { withFileTypes: true })) {
        if (entrada.name.startsWith('.') || entrada.name === 'node_modules') continue;
        const completa = join(dir, entrada.name);
        if (entrada.isDirectory()) {
          visitar(completa, profundidad + 1);
          continue;
        }
        if (!entrada.isFile()) continue;
        if (/\.(?:md|json)$/iu.test(entrada.name)) candidatos.push(completa);
      }
    };
    visitar(ruta, 0);
    return candidatos.sort((a, b) => a.localeCompare(b, 'es'))[0];
  } catch {
    return undefined;
  }
}

export function formatearMenuAuditoriaGuiado(
  estado: Pick<EstadoSesionInteractiva, 'asignaturaId'>,
): string {
  return [
    ...lineasCabeceraSubmenu('Auditoría', 'Menú principal > [9] > Auditar', 'menu'),
    'Auditoría disponible',
    '',
    '  [1] Estado de instalación, credenciales, índice y vectorización.',
    '  [2] Fuentes del temario: páginas, bloques y referencias.',
    '  [3] Citas de un archivo Markdown.',
    '  [4] Coste/tokens y modelos usados en una carpeta.',
    '  [5] Huecos de temario, calendario o prerrequisitos.',
    '  [6] Auditoría completa de carpeta.',
    '  [0] Volver.',
    '',
    `Asignatura auditada por defecto: ${estado.asignaturaId}`,
  ].join('\n');
}

async function ejecutarAuditoriaGuiada(
  lector: LectorInteractivo,
  estado: EstadoSesionInteractiva,
): Promise<ResultadoEntradaInteractiva> {
  info(formatearMenuAuditoriaGuiado(estado));
  const seleccion = await preguntarConDefecto(lector, 'Auditoría > opción (0-6)', '6');
  const normalizada = seleccion.trim().toLocaleLowerCase('es');
  if (esSeleccionVolver(seleccion)) return { tipo: 'continuar' };
  if (normalizada === '1' || normalizada.includes('estado')) {
    return ejecutarStatusGuiado(estado);
  }
  const asignaturaId = await preguntarConDefecto(lector, 'ID de asignatura', estado.asignaturaId);
  actualizarAsignaturaSesion(estado, asignaturaId);
  if (normalizada === '2' || normalizada.includes('fuente')) {
    return ejecutarAuditoriaHandlerGuiado('teacher:verify-sources', {
      asignaturaId,
      baseDir: process.cwd(),
    });
  }
  if (normalizada === '3' || normalizada.includes('cita') || normalizada.includes('refs')) {
    const archivo = await preguntarObligatorio(
      lector,
      'Archivo Markdown a verificar',
      'Necesito un archivo Markdown para verificar sus citas.',
    );
    if (archivo === undefined) return { tipo: 'continuar' };
    return ejecutarAuditoriaHandlerGuiado('teacher:verificar-refs', {
      asignaturaId,
      ruta: archivo,
      baseDir: process.cwd(),
    });
  }
  if (normalizada === '4' || normalizada.includes('cost') || normalizada.includes('token')) {
    const carpeta = await preguntarConDefecto(
      lector,
      'Carpeta de artefactos',
      estado.carpetaSalida ?? 'out',
    );
    estado.carpetaSalida = carpeta;
    return ejecutarAuditoriaHandlerGuiado('teacher:cost', {
      asignaturaId,
      ruta: carpeta,
      origen: carpeta,
      includeLogs: true,
      baseDir: process.cwd(),
    });
  }
  if (normalizada === '5' || normalizada.includes('hueco') || normalizada.includes('gap')) {
    return ejecutarAuditoriaHandlerGuiado('teacher:gaps', {
      asignaturaId,
      baseDir: process.cwd(),
    });
  }

  const carpeta = await preguntarConDefecto(
    lector,
    'Carpeta de artefactos para coste/tokens',
    estado.carpetaSalida ?? 'out',
  );
  estado.carpetaSalida = carpeta;
  if (
    !(await confirmarAccionGuiada(lector, { titulo: 'Auditoría completa' }, [
      `Asignatura: ${asignaturaId}`,
      `Carpeta: ${carpeta}`,
      'Revisaré estado, fuentes, huecos y telemetría local de tokens.',
    ]))
  ) {
    info('De acuerdo, no audito todavía.');
    return { tipo: 'continuar' };
  }

  await ejecutarStatusGuiado(estado);
  const tareas: ReadonlyArray<readonly [string, string, Record<string, unknown>]> = [
    ['Fuentes del temario', 'teacher:verify-sources', { asignaturaId, baseDir: process.cwd() }],
    ['Huecos del curso', 'teacher:gaps', { asignaturaId, baseDir: process.cwd() }],
    [
      'Coste/tokens',
      'teacher:cost',
      {
        asignaturaId,
        ruta: carpeta,
        origen: carpeta,
        includeLogs: true,
        baseDir: process.cwd(),
      },
    ],
  ];
  for (const [nombre, comando, args] of tareas) {
    info('');
    info(`Auditoría: ${nombre}`);
    const r = await ejecutarHandlerGuiado(comando, args);
    imprimirResultadoGuiado(r.datos, carpeta);
    if (!r.ok) return { tipo: 'continuar', exitCode: r.exitCode };
  }
  info('Auditoría completa terminada.');
  return { tipo: 'continuar', exitCode: ExitCode.OK };
}

async function ejecutarAuditoriaHandlerGuiado(
  comando: string,
  args: Readonly<Record<string, unknown>>,
): Promise<ResultadoEntradaInteractiva> {
  const resultado = await ejecutarConProgreso(
    'Voy a ejecutar la auditoría.',
    'Sigo auditando',
    () => ejecutarHandlerGuiado(comando, args),
  );
  imprimirResultadoGuiado(resultado.datos, 'out');
  return { tipo: 'continuar', exitCode: resultado.exitCode };
}

async function ejecutarLaboratorioGuiado(
  lector: LectorInteractivo,
  estado: EstadoSesionInteractiva,
): Promise<ResultadoEntradaInteractiva> {
  info(lineasCabeceraSubmenu('Laboratorio de un tema', 'Menú principal > [6] > [4]').join('\n'));
  info('Crearemos un laboratorio docente completo para un tema concreto.');
  const asignaturaId = await preguntarConDefecto(lector, 'ID de asignatura', estado.asignaturaId);
  actualizarAsignaturaSesion(estado, asignaturaId);
  if (!existsSync(rutaIndiceAsignatura(asignaturaId))) {
    aviso(`No encuentro el índice de "${asignaturaId}".`);
    info(
      'Siguiente paso recomendado: [4] ingestar documentos para esta asignatura, o [5] importar store.db si ya existe.',
    );
    return { tipo: 'continuar', exitCode: ExitCode.OK };
  }
  const tema = await preguntarConDefecto(lector, 'Tema', 'Tema 1');
  const outputDir = await preguntarConDefecto(
    lector,
    'Carpeta de salida',
    join('out', slugArchivo(`lab-${tema}`)),
  );
  const maxTokens = await preguntarNumeroConDefecto(
    lector,
    'Tokens máximos de salida',
    131072,
    256,
    131072,
  );
  if (
    !(await confirmarAccionGuiada(lector, { titulo: 'Generar laboratorio' }, [
      `Tema: ${tema}`,
      `Idioma de salida: ${etiquetaIdiomaSalida(estado.idiomaSalida)}`,
      `Carpeta: ${outputDir}`,
      `Tokens máximos de salida: ${String(maxTokens)}`,
      'Buscaré fragmentos del temario, redactaré la práctica, añadiré solución y referencias verificables.',
    ]))
  ) {
    info('De acuerdo, no genero el laboratorio todavía.');
    return { tipo: 'continuar' };
  }
  info('');
  const resultado = await ejecutarConProgreso(
    'Voy a generar el laboratorio: busco fragmentos, redacto, reviso, audito y reparo si hace falta.',
    'Sigo generando el laboratorio',
    () =>
      ejecutarHandlerGuiado('teacher:generar-laboratorio', {
        tema,
        asignaturaId,
        idiomaSalida: estado.idiomaSalida,
        outputDir,
        maxTokensSalida: maxTokens,
        timeoutMs: TIMEOUT_LAB_CLI_DEFECTO_MS,
        baseDir: process.cwd(),
      }),
  );
  if (resultado.ok) {
    imprimirResultadoArchivosGuiado(resultado.datos, outputDir);
    info('Siguiente paso recomendado: [7] generar prácticas para todos los temas.');
  }
  return { tipo: 'continuar', exitCode: resultado.exitCode };
}

async function ejecutarPracticasGuiado(
  lector: LectorInteractivo,
  estado: EstadoSesionInteractiva,
): Promise<ResultadoEntradaInteractiva> {
  info(lineasCabeceraSubmenu('Prácticas por temas', 'Menú principal > [6] > [5]').join('\n'));
  info('Generaremos prácticas/laboratorios citados para varios temas en una sola pasada.');
  info('Para guion, vocabulario o bibliografía, escribe clase. Para mapas, escribe grafos.');
  const asignaturaId = await preguntarConDefecto(lector, 'ID de asignatura', estado.asignaturaId);
  actualizarAsignaturaSesion(estado, asignaturaId);
  if (!existsSync(rutaIndiceAsignatura(asignaturaId))) {
    aviso(`No encuentro el índice de "${asignaturaId}".`);
    info(
      'Siguiente paso recomendado: [4] ingestar documentos para esta asignatura, o [5] importar store.db si ya existe.',
    );
    return { tipo: 'continuar', exitCode: ExitCode.OK };
  }
  const temas = await preguntarConDefecto(
    lector,
    'Temas separados por coma',
    'Tema 1,Tema 2,Tema 3,Tema 4,Tema 5,Tema 6,Tema 7,Tema 8,Tema 9,Tema 10',
  );
  const outputDir = await preguntarConDefecto(lector, 'Carpeta de salida', 'out/practicas');
  const maxTokens = await preguntarNumeroConDefecto(
    lector,
    'Tokens máximos de salida por tema',
    131072,
    256,
    131072,
  );
  if (
    !(await confirmarAccionGuiada(lector, { titulo: 'Generar pack de prácticas' }, [
      `Asignatura: ${asignaturaId}`,
      `Temas: ${temas}`,
      `Idioma de salida: ${etiquetaIdiomaSalida(estado.idiomaSalida)}`,
      `Carpeta: ${outputDir}`,
      `Tokens máximos de salida por tema: ${String(maxTokens)}`,
      'Crearé laboratorios por tema, índice y auditoría cuando el generador lo soporte.',
    ]))
  ) {
    info('De acuerdo, no genero las prácticas todavía.');
    return { tipo: 'continuar' };
  }
  info('');
  const resultado = await ejecutarConProgreso(
    'Voy a generar las prácticas: haré un laboratorio auditado por cada tema.',
    'Sigo generando prácticas',
    () =>
      ejecutarHandlerGuiado('teacher:generar-practica', {
        asignaturaId,
        temas,
        idiomaSalida: estado.idiomaSalida,
        outputDir,
        maxTokensSalida: maxTokens,
        timeoutMs: TIMEOUT_LAB_CLI_DEFECTO_MS,
        baseDir: process.cwd(),
      }),
  );
  if (resultado.ok) {
    imprimirResultadoArchivosGuiado(resultado.datos, outputDir);
    info('Siguiente paso recomendado: [8] hacer una pregunta citada para validar el RAG.');
  }
  return { tipo: 'continuar', exitCode: resultado.exitCode };
}

async function ejecutarForoGuiado(
  lector: LectorInteractivo,
  estado: EstadoSesionInteractiva,
): Promise<ResultadoEntradaInteractiva> {
  info(lineasCabeceraSubmenu('Pregunta citada al temario', 'Menú principal > [8]').join('\n'));
  info('Escribe una pregunta real. Teacher debe responder con citas verificables del temario.');
  const asignaturaId = await preguntarConDefecto(lector, 'ID de asignatura', estado.asignaturaId);
  actualizarAsignaturaSesion(estado, asignaturaId);
  if (!existsSync(rutaIndiceAsignatura(asignaturaId))) {
    aviso(`No encuentro el índice de "${asignaturaId}".`);
    info(
      'Siguiente paso recomendado: [4] ingestar documentos para esta asignatura, o [5] importar store.db si ya existe.',
    );
    return { tipo: 'continuar', exitCode: ExitCode.OK };
  }
  const pregunta = await preguntarObligatorio(
    lector,
    'Pregunta del alumno/profesor',
    'Necesito una pregunta para buscar en el temario.',
  );
  if (pregunta === undefined) return { tipo: 'continuar' };
  info('');
  const resultado = await ejecutarConProgreso(
    'Voy a buscar contexto y responder con citas verificables.',
    'Sigo buscando y redactando la respuesta citada',
    () =>
      ejecutarHandlerGuiado('teacher:foro', {
        asignaturaId,
        pregunta,
        idiomaSalida: estado.idiomaSalida,
        maxChunksContexto: 64,
        maxTokensSalida: 131072,
        baseDir: process.cwd(),
      }),
  );
  if (resultado.ok) {
    if (typeof resultado.datos === 'string') info(resultado.datos.trim());
    info(
      'Siguiente paso recomendado: si la cita no convence, [6] o [7] regeneran con más contexto.',
    );
  }
  return { tipo: 'continuar', exitCode: resultado.exitCode };
}

function imprimirResultadoArchivosGuiado(datos: unknown, outputDir: string): void {
  const obj = datosObjeto(datos);
  const rutaEscrita = typeof obj?.['rutaEscrita'] === 'string' ? obj['rutaEscrita'] : outputDir;
  const archivos = Array.from(new Set(extraerListaStrings(obj?.['archivos'])));
  info('');
  info('Generación completada.');
  info(`  Carpeta: ${rutaEscrita}`);
  if (archivos.length > 0) {
    info('  Archivos creados:');
    for (const archivo of archivos.slice(0, 8)) {
      info(`    - ${archivo}`);
    }
    if (archivos.length > 8) info(`    - ... y ${archivos.length - 8} más`);
  }
  info('');
}

function imprimirResultadoGuiado(datos: unknown, outputDir: string): void {
  const obj = datosObjeto(datos);
  if (obj !== undefined && typeof obj['rutaEscrita'] === 'string') {
    imprimirResultadoArchivosGuiado(datos, outputDir);
    return;
  }
  if (obj !== undefined && typeof obj['detalle'] === 'string') {
    info('');
    info('Resultado:');
    info(obj['detalle']);
    info('');
    return;
  }
  if (typeof datos === 'string' && datos.trim().length > 0) {
    info('');
    info(datos.trim());
    info('');
    return;
  }
  info('');
  info('Operación completada.');
  info(`  Carpeta: ${outputDir}`);
  info('');
}

async function ofrecerAbrirHtmlGuiado(
  _lector: LectorInteractivo,
  datos: unknown,
  outputDir: string,
): Promise<void> {
  const rutaHtml = rutaHtmlPrincipalDesdeSalida(datos, outputDir);
  if (rutaHtml === undefined) {
    info('Siguiente paso: abre el HTML generado para revisar chunks, figuras y vectores.');
    return;
  }

  info(`HTML listo: ${rutaHtml}`);
  info(`Para abrirlo manualmente: ${comandoAbrirArchivoLocal(rutaHtml)}`);
  info('El visor queda generado para revisarlo cuando quieras.');
}

function rutaHtmlPrincipalDesdeSalida(datos: unknown, outputDir: string): string | undefined {
  const rutas: string[] = [];
  const obj = datosObjeto(datos);
  if (obj !== undefined && typeof obj['rutaEscrita'] === 'string') rutas.push(obj['rutaEscrita']);
  if (obj !== undefined && typeof obj['rutaHtml'] === 'string') rutas.push(obj['rutaHtml']);
  if (obj !== undefined && typeof obj['detalle'] === 'string') {
    rutas.push(...extraerRutasDetalleSeguimiento(obj['detalle']));
  }
  if (typeof datos === 'string') rutas.push(...extraerRutasDetalleSeguimiento(datos));

  const html = rutas.find((ruta) => ruta.trim().toLocaleLowerCase('es').endsWith('.html'));
  if (html !== undefined) return resolve(expandirHome(html));

  const fallback = resolve(expandirHome(outputDir), 'index.html');
  return existsSync(fallback) ? fallback : undefined;
}

function comandoAbrirArchivoLocal(ruta: string): string {
  const entrecomillada = entrecomillarRutaShell(ruta);
  if (process.platform === 'darwin') return `open ${entrecomillada}`;
  if (process.platform === 'linux') return `xdg-open ${entrecomillada}`;
  if (process.platform === 'win32') return `start "" ${entrecomillada}`;
  return entrecomillada;
}

function entrecomillarRutaShell(ruta: string): string {
  return `"${ruta.replace(/(["\\$`])/gu, '\\$1')}"`;
}

async function preguntarConDefecto(
  lector: LectorInteractivo,
  etiqueta: string,
  defecto: string,
): Promise<string> {
  const respuesta = (await lector.question(`${etiqueta} (Enter = ${defecto}): `)).trim();
  if (respuesta.length === 0) return defecto;
  return respuesta;
}

async function preguntarOpcionalConDefecto(
  lector: LectorInteractivo,
  etiqueta: string,
  defecto?: string,
): Promise<string | undefined> {
  const prompt =
    defecto !== undefined && defecto.trim().length > 0
      ? `${etiqueta} (Enter = ${defecto}; - = no mostrar): `
      : `${etiqueta} (opcional; Enter = no mostrar): `;
  const respuesta = (await lector.question(prompt)).trim();
  if (respuesta === '-') return undefined;
  if (respuesta.length === 0) return defecto?.trim().length ? defecto.trim() : undefined;
  return respuesta;
}

function construirPresentacionOpcional(
  presentacion: PresentacionCurso,
): PresentacionCurso | undefined {
  const limpia = {
    ...(presentacion.institucion?.trim() ? { institucion: presentacion.institucion.trim() } : {}),
    ...(presentacion.docente?.trim() ? { docente: presentacion.docente.trim() } : {}),
    ...(presentacion.materia?.trim() ? { materia: presentacion.materia.trim() } : {}),
  };
  return Object.keys(limpia).length > 0 ? limpia : undefined;
}

async function preguntarObligatorio(
  lector: LectorInteractivo,
  etiqueta: string,
  avisoVacio: string,
): Promise<string | undefined> {
  const respuesta = (await lector.question(`${etiqueta} (obligatorio; Enter = cancelar): `)).trim();
  if (respuesta.length === 0) {
    aviso(avisoVacio);
    return undefined;
  }
  return respuesta;
}

async function preguntarNumeroConDefecto(
  lector: LectorInteractivo,
  etiqueta: string,
  defecto: number,
  min: number,
  max: number,
): Promise<number> {
  while (true) {
    const respuesta = (await lector.question(`${etiqueta} (Enter = ${defecto}): `)).trim();
    if (respuesta.length === 0) return defecto;
    const valor = Number(respuesta);
    if (Number.isInteger(valor) && valor >= min && valor <= max) return valor;
    aviso(`Introduce un número entero entre ${String(min)} y ${String(max)}.`);
  }
}

function expandirHome(ruta: string): string {
  if (ruta === '~') return process.env['HOME'] ?? ruta;
  if (ruta.startsWith('~/')) return join(process.env['HOME'] ?? '', ruta.slice(2));
  return ruta;
}

function slugArchivo(texto: string): string {
  return texto
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLocaleLowerCase('es')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
}

/**
 * Submenús de grupo del menú principal rediseñado (auditoría UX
 * 2026-06). Cada grupo reúne asistentes ya existentes con pocas
 * opciones por pantalla y el mismo prompt en todas.
 */
async function ejecutarSubmenuGrupo(
  lector: LectorInteractivo,
  estado: EstadoSesionInteractiva,
  args: {
    readonly titulo: string;
    readonly ruta: string;
    readonly opciones: ReadonlyArray<{
      readonly etiqueta: string;
      readonly detalle: string;
      readonly accion: () => Promise<ResultadoEntradaInteractiva | undefined>;
    }>;
  },
): Promise<ResultadoEntradaInteractiva> {
  const e = estiloTerminal();
  const lineas = [
    ...lineasCabeceraSubmenu(args.titulo, args.ruta, 'menu'),
    '',
    ...args.opciones.map(
      (o, i) =>
        `  ${e.numero(`[${String(i + 1)}]`)} ${o.etiqueta.padEnd(34)} ${e.descripcion(o.detalle)}`,
    ),
    `  ${e.numero('[0]')} Volver al menú principal`,
    '',
  ];
  info(lineas.join('\n'));
  const seleccion = await preguntarConDefecto(lector, '¿Qué eliges? [número] (0 = volver)', '0');
  if (esSeleccionVolver(seleccion)) {
    info(formatearMenuGuiado(estado));
    return { tipo: 'continuar' };
  }
  const indice = Number.parseInt(seleccion.trim(), 10);
  const elegida = args.opciones[indice - 1];
  if (elegida === undefined) {
    aviso(`No reconozco la opción "${seleccion.trim()}". Vuelvo al menú.`);
    info(formatearMenuGuiado(estado));
    return { tipo: 'continuar' };
  }
  const resultado = await elegida.accion();
  return resultado ?? { tipo: 'continuar' };
}

async function ejecutarAsignaturaTemarioGuiado(
  lector: LectorInteractivo,
  estado: EstadoSesionInteractiva,
): Promise<ResultadoEntradaInteractiva> {
  return ejecutarSubmenuGrupo(lector, estado, {
    titulo: 'Mi asignatura y temario',
    ruta: 'Menú principal > [1]',
    opciones: [
      {
        etiqueta: 'Crear o seleccionar asignatura',
        detalle: 'nombre e identificador del curso',
        accion: () => ejecutarOnboardGuiado(lector, estado),
      },
      {
        etiqueta: 'Leer el temario',
        detalle: 'desde tus documentos o una carpeta',
        accion: () => ejecutarIngestGuiado(lector, estado),
      },
      {
        etiqueta: 'Importar un índice ya creado',
        detalle: 'el archivo store.db que te pasen',
        accion: () => ejecutarImportarStoreGuiado(lector, estado),
      },
      {
        etiqueta: 'Activar búsqueda semántica',
        detalle: 'vectorizar el índice del temario',
        accion: () => ejecutarReindexGuiado(estado),
      },
      {
        etiqueta: 'Editar la portada',
        detalle: 'autoría y datos de los documentos',
        accion: () => ejecutarPortadaGuiada(lector, estado),
      },
      {
        etiqueta: 'Idioma de los materiales',
        detalle: 'español o inglés',
        accion: () => ejecutarIdiomaSalidaGuiado(lector, estado),
      },
    ],
  });
}

async function ejecutarEvaluacionGuiada(
  lector: LectorInteractivo,
  estado: EstadoSesionInteractiva,
): Promise<ResultadoEntradaInteractiva> {
  return ejecutarSubmenuGrupo(lector, estado, {
    titulo: 'Ejercicios y evaluación',
    ruta: 'Menú principal > [3]',
    opciones: [
      {
        etiqueta: 'Ejercicios y tests',
        detalle: 'tests, abiertas, problemas, código',
        accion: () => ejecutarEjerciciosGuiado(lector, estado),
      },
      {
        etiqueta: 'Prácticas por temas',
        detalle: 'varias prácticas en una pasada',
        accion: () => ejecutarPracticasGuiado(lector, estado),
      },
      {
        etiqueta: 'Laboratorio de un tema',
        detalle: 'práctica completa con solución',
        accion: () => ejecutarLaboratorioGuiado(lector, estado),
      },
      {
        etiqueta: 'Corregir una entrega',
        detalle: 'evaluar con rúbrica y nota 0-100',
        accion: () => ejecutarEvaluarGuiado(lector, estado),
      },
      {
        etiqueta: 'Rúbricas',
        detalle: 'crear, listar o exportar rúbricas',
        accion: () => ejecutarRubricaGuiada(lector, estado),
      },
    ],
  });
}

async function ejecutarRevisionGuiada(
  lector: LectorInteractivo,
  estado: EstadoSesionInteractiva,
): Promise<ResultadoEntradaInteractiva> {
  return ejecutarSubmenuGrupo(lector, estado, {
    titulo: 'Exportar y revisar',
    ruta: 'Menú principal > [5]',
    opciones: [
      {
        etiqueta: 'Exportar materiales',
        detalle: 'HTML, PDF, Word, LaTeX, Moodle, ICS y visor RAG',
        accion: () => ejecutarExportarGuiado(lector, estado),
      },
      {
        etiqueta: 'Auditar resultados',
        detalle: 'citas, cobertura, costes y OK/KO',
        accion: () => ejecutarAuditoriaGuiada(lector, estado),
      },
    ],
  });
}

async function ejecutarAjustesGuiado(
  lector: LectorInteractivo,
  estado: EstadoSesionInteractiva,
): Promise<ResultadoEntradaInteractiva> {
  return ejecutarSubmenuGrupo(lector, estado, {
    titulo: 'Ajustes',
    ruta: 'Menú principal > [9]',
    opciones: [
      {
        etiqueta: 'Comprobar instalación',
        detalle: 'conexión con la IA e índice',
        accion: () => ejecutarStatusGuiado(estado),
      },
      {
        etiqueta: 'Proveedor y modelo de IA',
        detalle: 'conectar NaN, OpenAI, Claude…',
        accion: async () => {
          info('Te iré preguntando proveedor, modelo y credenciales. Puedes cancelar con Ctrl+C.');
          return ejecutarSetupGuiado();
        },
      },
      {
        etiqueta: 'Idioma de los materiales',
        detalle: 'español o inglés',
        accion: () => ejecutarIdiomaSalidaGuiado(lector, estado),
      },
      {
        etiqueta: 'Buscar actualización',
        detalle: 'instalar una versión nueva',
        accion: async () => ({
          tipo: 'continuar' as const,
          exitCode: await ejecutarActualizacionInteractiva(lector),
        }),
      },
    ],
  });
}
