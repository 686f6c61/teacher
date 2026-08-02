/**
 * @module @uni-686f6c61/teacher/commands/handlers-f11
 *
 * Handlers cableados a los 3 paquetes del núcleo docente (fase 11):
 *
 *   - `generatePuro` → `@uni-686f6c61/teacher-generation`
 *   - `rubricPuro` → `@uni-686f6c61/teacher-rubrics`
 *   - `correctPuro` → `@uni-686f6c61/teacher-correction`
 *
 * Todos los handlers son **no-interactivos puros**: no usan
 * `readline`, no lanzan, devuelven `ResultadoHandler` y aceptan
 * dependencias inyectables para que los tests no toquen red ni
 * carguen `pdfjs-dist`.
 *
 * Patrón de dependencias inyectables (consistente con F11-R1, G1,
 * C1):
 *
 *   - `driver: DriverLLM`: instancia del driver concreto.
 *   - `modelo: string`: modelo a usar.
 *   - `cargadorChunks` (generate): función que devuelve los chunks
 *     de la asignatura (futuro hook a `teacher-kb`).
 *   - `rutaBaseRubrics` (rubric/correct): carpeta raíz de rúbricas.
 *   - `reloj` (correct): reloj inyectable para tests deterministas.
 *
 * Códigos de error específicos del CLI:
 *   `SLASH_ARG_INVALIDO`, `CLI_GENERATE_OUTPUT_NO_ESCRIBIBLE`,
 *   `CLI_RUBRIC_ACCION_INVALIDA`, `CLI_CORRECT_ENTREGA_PATH_INVALIDA`.
 */

import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, extname, join } from 'node:path';
import { CODIGOS_ERROR, ErrorTipado } from '@uni-686f6c61/core';
import {
  corregirEntrega,
  type Entrega,
  exportarInformeJson,
  exportarInformeMd,
  extraerTextoEntrega,
  type InformeCorreccion,
} from '@uni-686f6c61/teacher-correction';
import {
  type ChunkEntrada,
  distribuirNumeroPorTipos,
  type Ejercicio,
  exportarEjerciciosMd,
  generarEjercicios,
  generarEjerciciosDeterministas,
  type TipoEjercicio,
} from '@uni-686f6c61/teacher-generation';
import type { DriverLLM } from '@uni-686f6c61/teacher-llm-router';
import {
  cargarRubric,
  eliminarRubric,
  generarRubricDesdeDescripcion,
  guardarRubric,
  listarRubrics,
  parsearRubric,
  type Rubric,
} from '@uni-686f6c61/teacher-rubrics';
import * as YAML from 'yaml';
import { z } from 'zod';
import { IdSchema, validarArg } from '../lib/args.js';
import type { IdiomaSalida } from '../lib/idioma-salida.js';
import { resolverPathSeguro } from '../lib/paths.js';
import { ejecutarConTraduccion, type ResultadoHandler } from './comun.js';
import { escribirHtmlMarkdownAlLado } from './helpers-salida.js';

// =====================================================================
// Tipos compartidos
// =====================================================================

const TIPOS_EJERCICIO_VALIDOS: ReadonlyArray<TipoEjercicio> = [
  'test_opcion_multiple',
  'pregunta_abierta',
  'problema_calculo',
  'ejercicio_codigo',
];

const ACCIONES_RUBRIC = ['crear', 'listar', 'eliminar', 'generar-asistida', 'exportar-md'] as const;
type AccionRubric = (typeof ACCIONES_RUBRIC)[number];

const MaxTokensSalidaSchema = z.number().int().min(256).max(1_000_000);
const MaxTokensResumenSchema = z.number().int().min(128).max(1_000_000);
const TimeoutMsPorEjercicioSchema = z.number().int().min(1).max(3_600_000);

// =====================================================================
// /teacher:generar
// =====================================================================

export interface ArgsGenerate {
  readonly asignaturaId: string;
  readonly numEjercicios: number;
  readonly tipos: ReadonlyArray<TipoEjercicio>;
  readonly dificultadMin?: number;
  readonly dificultadMax?: number;
  readonly distribucionPorTema?: Readonly<Record<string, number>>;
  /** Filtra chunks cuyo tema/fuente humana contenga este texto. */
  readonly temaFiltro?: string;
  readonly outputPath?: string;
  /** Si se pasa, escribe un pack docente por categoria en este directorio. */
  readonly outputDir?: string;
  readonly formato?: 'md' | 'json';
  readonly html?: boolean;
  readonly baseDir: string;
  readonly idiomaSalida?: IdiomaSalida;
  /** Crear directorio padre del `outputPath` si no existe. Defecto true. */
  readonly crearDirPadre?: boolean;
  /** Presupuesto máximo de tokens de salida por ejercicio generado. */
  readonly maxTokensSalida?: number;
  /** Timeout por llamada LLM de cada ejercicio. */
  readonly timeoutMsPorEjercicio?: number;
  /** Si true, el fallo del LLM no degrada a plantilla determinista. */
  readonly requireLlm?: boolean;
}

export interface DepsGenerate {
  readonly driver: DriverLLM;
  readonly modelo: string;
  readonly cargadorChunks: (asignaturaId: string) => Promise<ReadonlyArray<ChunkEntrada>>;
}

const SchemaGenerate = z.object({
  asignaturaId: IdSchema,
  numEjercicios: z.number().int().min(1).max(50),
  tipos: z
    .array(z.enum(TIPOS_EJERCICIO_VALIDOS as readonly [TipoEjercicio, ...TipoEjercicio[]]))
    .min(1),
  dificultadMin: z.number().int().min(1).max(5).optional(),
  dificultadMax: z.number().int().min(1).max(5).optional(),
  maxTokensSalida: MaxTokensSalidaSchema.optional(),
  timeoutMsPorEjercicio: TimeoutMsPorEjercicioSchema.optional(),
  idiomaSalida: z.enum(['es', 'en']).optional(),
  temaFiltro: z.string().min(1).max(200).optional(),
  formato: z.enum(['md', 'json']).optional(),
  outputDir: z.string().min(1).max(4096).optional(),
});

export async function generatePuro(
  args: ArgsGenerate,
  deps: DepsGenerate,
): Promise<ResultadoHandler> {
  return ejecutarConTraduccion(async () => {
    // 1. Validación.
    const parsed = SchemaGenerate.safeParse({
      asignaturaId: args.asignaturaId,
      numEjercicios: args.numEjercicios,
      tipos: args.tipos,
      dificultadMin: args.dificultadMin,
      dificultadMax: args.dificultadMax,
      maxTokensSalida: args.maxTokensSalida,
      timeoutMsPorEjercicio: args.timeoutMsPorEjercicio,
      idiomaSalida: args.idiomaSalida,
      temaFiltro: args.temaFiltro,
      formato: args.formato,
      outputDir: args.outputDir,
    });
    if (!parsed.success) {
      throw new ErrorTipado({
        codigo: 'SLASH_ARG_INVALIDO',
        mensaje: parsed.error.issues.map((i) => i.message).join('; '),
        metadatos: { issues: parsed.error.issues },
      });
    }
    if (args.outputDir !== undefined && args.outputPath !== undefined) {
      throw new ErrorTipado({
        codigo: 'SLASH_ARG_INVALIDO',
        mensaje: '`outputDir` y `outputPath` son excluyentes en /teacher:generar.',
        metadatos: { outputDir: args.outputDir, outputPath: args.outputPath },
      });
    }

    // 2. Cargar chunks.
    const chunksFiltrados = filtrarChunksPorTema(
      await deps.cargadorChunks(args.asignaturaId),
      args.temaFiltro,
    );
    const chunks = normalizarTemaFiltroParaGeneracion(chunksFiltrados, args.temaFiltro);

    // 3. Generar.
    // `Dificultad` es un literal `1|2|3|4|5`. zod ya garantiza el rango.
    const dMin = (args.dificultadMin ?? 1) as 1 | 2 | 3 | 4 | 5;
    const dMax = (args.dificultadMax ?? 5) as 1 | 2 | 3 | 4 | 5;
    const parametrosGeneracion = {
      asignaturaId: args.asignaturaId,
      numEjercicios: args.numEjercicios,
      tipos: args.tipos,
      dificultadMin: dMin,
      dificultadMax: dMax,
      ...(args.distribucionPorTema !== undefined
        ? { distribucionPorTema: args.distribucionPorTema }
        : {}),
    };
    let ejercicios: ReadonlyArray<Ejercicio>;
    try {
      ejercicios = await generarEjercicios({
        chunks,
        parametros: parametrosGeneracion,
        driverLlm: deps.driver,
        modelo: deps.modelo,
        ...(args.idiomaSalida !== undefined ? { idiomaSalida: args.idiomaSalida } : {}),
        ...(args.maxTokensSalida !== undefined ? { maxTokensSalida: args.maxTokensSalida } : {}),
        ...(args.timeoutMsPorEjercicio !== undefined
          ? { timeoutMsPorEjercicio: args.timeoutMsPorEjercicio }
          : {}),
        onProgress: imprimirProgresoGeneracion,
      });
    } catch (causa: unknown) {
      if (!(causa instanceof ErrorTipado) || causa.codigo !== 'GEN_INSUFICIENTES_EJERCICIOS') {
        throw causa;
      }
      const motivo = causa.message.replace(/\s+/g, ' ').slice(0, 180);
      if (args.requireLlm === true) {
        throw new ErrorTipado({
          codigo: CODIGOS_ERROR.LLM_REQUIERE_NO_DEGRADAR,
          mensaje: `El LLM no ha completado los ejercicios y --require-llm impide la degradación: ${motivo}`,
          causa,
          metadatos: { etiqueta: 'ejercicios', motivo },
        });
      }
      console.error(
        '[aviso] El LLM no ha completado los ejercicios; genero una versión determinista con citas exactas. Usa --require-llm si prefieres que el comando falle en vez de degradar.',
      );
      ejercicios = generarEjerciciosDeterministas({
        chunks,
        parametros: parametrosGeneracion,
        modelo: deps.modelo,
        motivoDegradado: motivo,
      });
    }

    // 4. Serializar.
    if (args.outputDir !== undefined) {
      const rutaDir = resolverPathSeguro(args.outputDir, args.baseDir);
      const pack = escribirPackPorCategoria({
        ejercicios,
        outputDir: rutaDir,
        tiposSolicitados: args.tipos,
        numEjerciciosSolicitados: args.numEjercicios,
        html: true,
      });
      return { rutaEscrita: rutaDir, formato: 'pack-categorias', archivos: pack.archivos };
    }

    const formato = args.formato ?? 'md';
    const salida =
      formato === 'md'
        ? exportarEjerciciosMd(ejercicios, {})
        : serializarEjerciciosJson(ejercicios);

    // 5. Escribir o devolver.
    if (args.outputPath !== undefined) {
      const ruta = resolverPathSeguro(args.outputPath, args.baseDir);
      escribirSalida(ruta, salida, args.crearDirPadre ?? true);
      if (formato === 'md') {
        const htmlPath = escribirHtmlMarkdownAlLado(ruta, salida, {
          subtitulo: 'Ejercicios renderizados para revisión en navegador.',
        });
        return { rutaEscrita: ruta, formato: 'md+html', htmlPath };
      }
      return { rutaEscrita: ruta, formato };
    }
    return salida;
  });
}

function normalizarTemaFiltroParaGeneracion(
  chunks: ReadonlyArray<ChunkEntrada>,
  temaFiltro: string | undefined,
): ReadonlyArray<ChunkEntrada> {
  const tema = temaFiltro?.trim();
  if (tema === undefined || tema.length === 0) return chunks;
  return chunks.map((chunk) => ({
    ...chunk,
    temaSugerido: tema,
  }));
}

function filtrarChunksPorTema(
  chunks: ReadonlyArray<ChunkEntrada>,
  temaFiltro: string | undefined,
): ReadonlyArray<ChunkEntrada> {
  if (temaFiltro === undefined || temaFiltro.trim().length === 0) return chunks;
  const filtro = normalizarTextoFiltro(temaFiltro);
  const filtroTemaNumerico = /^tema \d+$/u.test(filtro) ? ` ${filtro} ` : undefined;
  if (filtroTemaNumerico !== undefined) {
    const porFuente = chunks.filter((chunk) =>
      camposFuenteChunkGeneracion(chunk).some((campo) => ` ${campo} `.includes(filtroTemaNumerico)),
    );
    if (porFuente.length > 0) return porFuente;
  }
  return chunks.filter((chunk) => {
    const campos = camposBusquedaChunkGeneracion(chunk);
    if (filtroTemaNumerico !== undefined) {
      return campos.some((campo) => ` ${campo} `.includes(filtroTemaNumerico));
    }
    return campos.some((campo) => campo.includes(filtro));
  });
}

function camposFuenteChunkGeneracion(chunk: ChunkEntrada): readonly string[] {
  return [chunk.fuenteTitulo, chunk.fuenteRuta, chunk.temaSugerido]
    .filter((campo): campo is string => typeof campo === 'string' && campo.trim().length > 0)
    .map(normalizarTextoFiltro);
}

function camposBusquedaChunkGeneracion(chunk: ChunkEntrada): readonly string[] {
  return [chunk.temaSugerido, chunk.temaVinculado, chunk.fuenteTitulo, chunk.fuenteRuta]
    .filter((campo): campo is string => typeof campo === 'string' && campo.trim().length > 0)
    .map(normalizarTextoFiltro);
}

function normalizarTextoFiltro(texto: string): string {
  return texto
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLocaleLowerCase('es')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

function serializarEjerciciosJson(ejercicios: ReadonlyArray<Ejercicio>): string {
  return `${JSON.stringify({ ejercicios: ejerciciosParaJsonPublico(ejercicios) }, null, 2)}\n`;
}

function ejerciciosParaJsonPublico(ejercicios: ReadonlyArray<Ejercicio>): ReadonlyArray<unknown> {
  return ejercicios.map((ejercicio) => {
    const telemetria = ejercicio.telemetria;
    if (telemetria === undefined) return ejercicio;
    const telemetriaPublica = {
      tokensEntrada: telemetria.tokensEntrada,
      tokensSalida: telemetria.tokensSalida,
      intentos: telemetria.intentos,
      duracionMs: telemetria.duracionMs,
    };
    return { ...ejercicio, telemetria: telemetriaPublica };
  });
}

function imprimirProgresoGeneracion(evento: {
  readonly tipo: string;
  readonly indice: number;
  readonly total: number;
  readonly ejercicioTipo: string;
  readonly chunkId: string;
  readonly fuente?: string;
  readonly tokensEntrada?: number;
  readonly tokensSalida?: number;
  readonly duracionMs?: number;
  readonly motivo?: string;
}): void {
  if (process.env['TEACHER_PROGRESS'] === '0') return;
  if (evento.tipo === 'inicio') {
    const fuente = formatearFuenteProgreso(evento.fuente);
    console.error(
      `[progreso] ${String(evento.indice)}/${String(evento.total)} ${evento.ejercicioTipo}${fuente}`,
    );
    return;
  }
  if (evento.tipo === 'ok') {
    console.error(
      `[progreso] ${String(evento.indice)}/${String(evento.total)} OK ${evento.ejercicioTipo} tokens=${String(evento.tokensEntrada ?? 0)}+${String(evento.tokensSalida ?? 0)} duracionMs=${String(evento.duracionMs ?? 0)}`,
    );
    return;
  }
  if (evento.tipo === 'fallo') {
    console.error(
      `[progreso] ${String(evento.indice)}/${String(evento.total)} KO ${evento.ejercicioTipo}: ${evento.motivo ?? 'sin detalle'}`,
    );
  }
}

function formatearFuenteProgreso(fuente: string | undefined): string {
  if (fuente === undefined || fuente.trim().length === 0) return '';
  const humano = fuente
    .replace(/^PDF\/Tema:\s*/iu, '')
    .replace(/^Tema:\s*/iu, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (humano.length === 0) return '';
  const recortado = humano.length > 120 ? `${humano.slice(0, 117).trim()}...` : humano;
  return ` — ${recortado}`;
}

const ORDEN_TIPOS_EXPORT: ReadonlyArray<TipoEjercicio> = [
  'test_opcion_multiple',
  'pregunta_abierta',
  'problema_calculo',
  'ejercicio_codigo',
];

const NOMBRE_TIPO_EXPORT: Readonly<Record<TipoEjercicio, string>> = {
  test_opcion_multiple: 'Tests de opción única',
  pregunta_abierta: 'Preguntas abiertas',
  problema_calculo: 'Problemas guiados',
  ejercicio_codigo: 'Ejercicios aplicados',
};

const FICHERO_TIPO_EXPORT: Readonly<Record<TipoEjercicio, string>> = {
  test_opcion_multiple: '01-tests-opcion-unica',
  pregunta_abierta: '02-preguntas-abiertas',
  problema_calculo: '03-problemas-guiados',
  ejercicio_codigo: '04-ejercicios-aplicados',
};

interface ArgsPackCategoria {
  readonly ejercicios: ReadonlyArray<Ejercicio>;
  readonly outputDir: string;
  readonly tiposSolicitados: ReadonlyArray<TipoEjercicio>;
  readonly numEjerciciosSolicitados: number;
  readonly html?: boolean;
}

function escribirPackPorCategoria(args: ArgsPackCategoria): {
  readonly archivos: ReadonlyArray<string>;
} {
  mkdirSync(args.outputDir, { recursive: true, mode: 0o755 });

  const esperados = distribuirNumeroPorTipos(args.numEjerciciosSolicitados, args.tiposSolicitados);
  const archivos: string[] = [];
  const auditoria = ORDEN_TIPOS_EXPORT.map((tipo) => {
    const ejercicios = args.ejercicios.filter((e) => e.tipo === tipo);
    const esperado = esperados[tipo] ?? 0;
    const faltantes = Math.max(0, esperado - ejercicios.length);
    return {
      tipo,
      categoria: NOMBRE_TIPO_EXPORT[tipo],
      esperado,
      generado: ejercicios.length,
      ok: ejercicios.length,
      ko: faltantes,
    };
  }).filter((fila) => fila.esperado > 0 || fila.generado > 0);

  const resumen = {
    esperado: args.numEjerciciosSolicitados,
    generado: args.ejercicios.length,
    ok: args.ejercicios.length,
    ko: auditoria.reduce((acc, fila) => acc + fila.ko, 0),
    tokensEntrada: sumarTokens(args.ejercicios, 'tokensEntrada'),
    tokensSalida: sumarTokens(args.ejercicios, 'tokensSalida'),
  };

  for (const tipo of ORDEN_TIPOS_EXPORT) {
    const ejercicios = args.ejercicios.filter((e) => e.tipo === tipo);
    if (ejercicios.length === 0 && (esperados[tipo] ?? 0) === 0) continue;
    const base = FICHERO_TIPO_EXPORT[tipo];
    const mdPath = join(args.outputDir, `${base}.md`);
    const jsonPath = join(args.outputDir, `${base}.json`);
    const markdown = exportarEjerciciosMd(ejercicios, {
      tituloAsignatura: NOMBRE_TIPO_EXPORT[tipo],
    });
    escribirSalida(mdPath, markdown, true);
    archivos.push(mdPath);
    if (args.html === true) {
      archivos.push(
        escribirHtmlMarkdownAlLado(mdPath, markdown, {
          subtitulo: `${NOMBRE_TIPO_EXPORT[tipo]} renderizados para revisión en navegador.`,
        }),
      );
    }
    escribirSalida(
      jsonPath,
      `${JSON.stringify(
        { categoria: NOMBRE_TIPO_EXPORT[tipo], ejercicios: ejerciciosParaJsonPublico(ejercicios) },
        null,
        2,
      )}\n`,
      true,
    );
    archivos.push(jsonPath);
  }

  const indicePath = join(args.outputDir, '00-indice.md');
  const indiceMarkdown = indicePack(resumen, auditoria);
  escribirSalida(indicePath, indiceMarkdown, true);
  archivos.push(indicePath);
  if (args.html === true) {
    archivos.push(
      escribirHtmlMarkdownAlLado(indicePath, indiceMarkdown, {
        subtitulo: 'Índice de ejercicios y materiales de evaluación.',
      }),
    );
  }

  const auditoriaJsonPath = join(args.outputDir, '00-auditoria-ok-ko.json');
  escribirSalida(
    auditoriaJsonPath,
    `${JSON.stringify({ resumen, categorias: auditoria }, null, 2)}\n`,
    true,
  );
  archivos.push(auditoriaJsonPath);

  const auditoriaMdPath = join(args.outputDir, '00-auditoria-ok-ko.md');
  escribirSalida(auditoriaMdPath, auditoriaPackMd(resumen, auditoria), true);
  archivos.push(auditoriaMdPath);

  return { archivos };
}

function indicePack(
  resumen: {
    readonly esperado: number;
    readonly generado: number;
    readonly ok: number;
    readonly ko: number;
    readonly tokensEntrada: number;
    readonly tokensSalida: number;
  },
  auditoria: ReadonlyArray<{
    readonly categoria: string;
    readonly esperado: number;
    readonly generado: number;
    readonly ok: number;
    readonly ko: number;
  }>,
): string {
  const out = [
    '# Índice de artefactos docentes',
    '',
    'Este paquete separa documentos docentes de auditoría técnica. Los documentos de aula muestran referencias localizables por PDF/Tema, página y párrafo/bloque.',
    '',
    `Esperados: ${String(resumen.esperado)}. Generados: ${String(resumen.generado)}. OK: ${String(resumen.ok)}. KO: ${String(resumen.ko)}.`,
    '',
    '## Archivos por categoría',
    '',
  ];
  for (const fila of auditoria) {
    out.push(
      `- ${fila.categoria}: ${String(fila.generado)} generados de ${String(fila.esperado)} esperados; ${String(fila.ko)} KO.`,
    );
  }
  return `${out.join('\n')}\n`;
}

function auditoriaPackMd(
  resumen: {
    readonly esperado: number;
    readonly generado: number;
    readonly ok: number;
    readonly ko: number;
    readonly tokensEntrada: number;
    readonly tokensSalida: number;
  },
  auditoria: ReadonlyArray<{
    readonly categoria: string;
    readonly esperado: number;
    readonly generado: number;
    readonly ok: number;
    readonly ko: number;
  }>,
): string {
  const out = [
    '# Auditoría OK/KO',
    '',
    `Esperados: ${String(resumen.esperado)}. Generados: ${String(resumen.generado)}. OK: ${String(resumen.ok)}. KO: ${String(resumen.ko)}.`,
    `Tokens LLM: entrada ${String(resumen.tokensEntrada)}, salida ${String(resumen.tokensSalida)}.`,
    '',
    '| Categoría | Esperados | Generados | OK | KO |',
    '|---|---:|---:|---:|---:|',
  ];
  for (const fila of auditoria) {
    out.push(
      `| ${fila.categoria} | ${String(fila.esperado)} | ${String(fila.generado)} | ${String(fila.ok)} | ${String(fila.ko)} |`,
    );
  }
  return `${out.join('\n')}\n`;
}

function sumarTokens(
  ejercicios: ReadonlyArray<Ejercicio>,
  campo: 'tokensEntrada' | 'tokensSalida',
): number {
  return ejercicios.reduce((acc, e) => acc + (e.telemetria?.[campo] ?? 0), 0);
}

function escribirSalida(ruta: string, contenido: string, crearDirPadre: boolean): void {
  const dir = dirname(ruta);
  if (!existsSync(dir)) {
    if (!crearDirPadre) {
      throw new ErrorTipado({
        codigo: CODIGOS_ERROR.CLI_GENERATE_OUTPUT_NO_ESCRIBIBLE,
        mensaje: `El directorio padre del fichero de salida no existe: ${dir}.`,
        metadatos: { outputPath: ruta },
      });
    }
    try {
      mkdirSync(dir, { recursive: true, mode: 0o755 });
    } catch (causa: unknown) {
      throw new ErrorTipado({
        codigo: CODIGOS_ERROR.CLI_GENERATE_OUTPUT_NO_ESCRIBIBLE,
        mensaje: `No se ha podido crear el directorio padre: ${dir}.`,
        metadatos: { outputPath: ruta },
        causa,
      });
    }
  }
  try {
    writeFileSync(ruta, contenido, { mode: 0o644 });
    informarArchivoEscrito(ruta);
  } catch (causa: unknown) {
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.CLI_GENERATE_OUTPUT_NO_ESCRIBIBLE,
      mensaje: `No se ha podido escribir el fichero de salida: ${ruta}.`,
      metadatos: { outputPath: ruta },
      causa,
    });
  }
}

function informarArchivoEscrito(ruta: string): void {
  console.error(`[progreso] archivo escrito: ${ruta}`);
}

// =====================================================================
// /teacher:rubrica
// =====================================================================

export interface ArgsRubric {
  readonly accion: AccionRubric;
  readonly asignaturaId: string;
  readonly id?: string;
  readonly ficheroYaml?: string;
  readonly descripcion?: string;
  readonly outputPath?: string;
  readonly html?: boolean;
  readonly baseDir: string;
  /** Presupuesto máximo de tokens de salida al generar rúbricas asistidas. */
  readonly maxTokensSalida?: number;
  /** Timeout duro de la llamada LLM al generar rúbricas asistidas. */
  readonly timeoutMs?: number;
}

export interface DepsRubric {
  readonly rutaBaseRubrics: string;
  readonly driver: DriverLLM;
  readonly modelo: string;
}

export async function rubricPuro(args: ArgsRubric, deps: DepsRubric): Promise<ResultadoHandler> {
  return ejecutarConTraduccion(async () => {
    // 1. Validar acción contra lista cerrada.
    if (!(ACCIONES_RUBRIC as readonly string[]).includes(args.accion)) {
      throw new ErrorTipado({
        codigo: CODIGOS_ERROR.CLI_RUBRIC_ACCION_INVALIDA,
        mensaje: `Acción no válida: "${args.accion}".`,
        metadatos: { accionRecibida: args.accion },
      });
    }

    // 2. Validar asignaturaId.
    const asignaturaId = validarArg(IdSchema, args.asignaturaId);

    switch (args.accion) {
      case 'crear':
        return rubricCrear(args, deps, asignaturaId);
      case 'listar':
        return rubricListar(deps, asignaturaId);
      case 'eliminar':
        return rubricEliminar(args, deps, asignaturaId);
      case 'generar-asistida':
        return rubricGenerarAsistida(args, deps, asignaturaId);
      case 'exportar-md':
        return rubricExportarMd(args, deps, asignaturaId);
      default: {
        // Inalcanzable por la validación anterior; defensa en profundidad.
        throw new ErrorTipado({
          codigo: CODIGOS_ERROR.CLI_RUBRIC_ACCION_INVALIDA,
          mensaje: `Acción no válida (defensa): "${String(args.accion)}".`,
        });
      }
    }
  });
}

async function rubricCrear(
  args: ArgsRubric,
  deps: DepsRubric,
  asignaturaId: string,
): Promise<unknown> {
  if (args.ficheroYaml === undefined || args.id === undefined) {
    throw new ErrorTipado({
      codigo: 'SLASH_ARG_INVALIDO',
      mensaje: 'La acción "crear" exige `ficheroYaml` e `id`.',
    });
  }
  validarArg(IdSchema, args.id);
  const rutaYaml = resolverPathSeguro(args.ficheroYaml, args.baseDir);
  const contenido = readFileSync(rutaYaml, 'utf8');
  const datos = YAML.parse(contenido) as unknown;
  if (typeof datos === 'object' && datos !== null) {
    const obj = datos as Record<string, unknown>;
    obj['id'] = args.id;
    obj['asignaturaId'] = asignaturaId;
  }
  const rubric = parsearRubric(datos);
  guardarRubric(rubric, deps.rutaBaseRubrics);
  return { creada: rubric.id, asignaturaId };
}

function rubricListar(deps: DepsRubric, asignaturaId: string): { rubrics: ReadonlyArray<string> } {
  const ids = listarRubrics(deps.rutaBaseRubrics, asignaturaId);
  return { rubrics: ids };
}

function rubricEliminar(
  args: ArgsRubric,
  deps: DepsRubric,
  asignaturaId: string,
): { eliminada: string; encontrada: boolean } {
  if (args.id === undefined) {
    throw new ErrorTipado({
      codigo: 'SLASH_ARG_INVALIDO',
      mensaje: 'La acción "eliminar" exige `id`.',
    });
  }
  validarArg(IdSchema, args.id);
  const encontrada = eliminarRubric(deps.rutaBaseRubrics, asignaturaId, args.id);
  return { eliminada: args.id, encontrada };
}

function rubricExportarMd(
  args: ArgsRubric,
  deps: DepsRubric,
  asignaturaId: string,
): { exportada: string; asignaturaId: string; outputPath: string; htmlPath?: string } {
  if (args.id === undefined || args.outputPath === undefined) {
    throw new ErrorTipado({
      codigo: 'SLASH_ARG_INVALIDO',
      mensaje: 'La acción "exportar-md" exige `id` y `outputPath`.',
    });
  }
  validarArg(IdSchema, args.id);
  const rubric = cargarRubric(deps.rutaBaseRubrics, asignaturaId, args.id);
  const rutaSalida = resolverPathSeguro(args.outputPath, args.baseDir);
  const markdown = exportarRubricMd(rubric);
  mkdirSync(dirname(rutaSalida), { recursive: true });
  writeFileSync(rutaSalida, markdown, 'utf8');
  informarArchivoEscrito(rutaSalida);
  const htmlPath = escribirHtmlMarkdownAlLado(rutaSalida, markdown, {
    subtitulo: 'Rúbrica de actividad renderizada para revisión en navegador.',
  });
  return {
    exportada: rubric.id,
    asignaturaId,
    outputPath: rutaSalida,
    ...(htmlPath !== undefined ? { htmlPath } : {}),
  };
}

async function rubricGenerarAsistida(
  args: ArgsRubric,
  deps: DepsRubric,
  asignaturaId: string,
): Promise<unknown> {
  if (args.descripcion === undefined || args.id === undefined) {
    throw new ErrorTipado({
      codigo: 'SLASH_ARG_INVALIDO',
      mensaje: 'La acción "generar-asistida" exige `descripcion` e `id`.',
    });
  }
  validarArg(IdSchema, args.id);
  if (args.maxTokensSalida !== undefined) {
    validarArg(MaxTokensSalidaSchema, args.maxTokensSalida);
  }
  if (args.timeoutMs !== undefined) {
    validarArg(TimeoutMsPorEjercicioSchema, args.timeoutMs);
  }
  let rubric: Rubric;
  let modo: 'llm' | 'determinista' = 'llm';
  let aviso: string | undefined;
  try {
    rubric = await generarRubricDesdeDescripcion({
      descripcion: args.descripcion,
      driverLlm: deps.driver,
      modelo: deps.modelo,
      asignaturaId,
      id: args.id,
      ...(args.maxTokensSalida !== undefined ? { maxTokensSalida: args.maxTokensSalida } : {}),
      ...(args.timeoutMs !== undefined ? { timeoutMs: args.timeoutMs } : {}),
    });
  } catch (causa: unknown) {
    modo = 'determinista';
    aviso =
      causa instanceof Error
        ? causa.message.replace(/\s+/g, ' ').slice(0, 180)
        : 'el proveedor LLM no devolvió una rúbrica válida';
    rubric = generarRubricaDeterministaDesdeDescripcion({
      descripcion: args.descripcion,
      asignaturaId,
      id: args.id,
      modelo: deps.modelo,
      motivo: aviso,
    });
  }
  guardarRubric(rubric, deps.rutaBaseRubrics);
  if (args.outputPath !== undefined) {
    const rutaSalida = resolverPathSeguro(args.outputPath, args.baseDir);
    const markdown = exportarRubricMd(rubric);
    mkdirSync(dirname(rutaSalida), { recursive: true });
    writeFileSync(rutaSalida, markdown, 'utf8');
    informarArchivoEscrito(rutaSalida);
    const htmlPath = escribirHtmlMarkdownAlLado(rutaSalida, markdown, {
      subtitulo: 'Rúbrica de actividad renderizada para revisión en navegador.',
    });
    return {
      generada: rubric.id,
      asignaturaId,
      modo,
      outputPath: rutaSalida,
      ...(htmlPath !== undefined ? { htmlPath } : {}),
      ...(aviso !== undefined ? { aviso } : {}),
    };
  }
  return {
    generada: rubric.id,
    asignaturaId,
    modo,
    ...(aviso !== undefined ? { aviso } : {}),
  };
}

function generarRubricaDeterministaDesdeDescripcion(args: {
  readonly descripcion: string;
  readonly asignaturaId: string;
  readonly id: string;
  readonly notaMaxima?: number;
  readonly modelo: string;
  readonly motivo: string;
}): Rubric {
  const descripcionCorta = args.descripcion.trim().replace(/\s+/g, ' ').slice(0, 180);
  const rubric: Rubric = {
    id: args.id,
    nombre: recortarRubricaTexto(
      `Rúbrica de ${descripcionCorta.length > 0 ? descripcionCorta : 'actividad docente'}`,
      128,
    ),
    asignaturaId: args.asignaturaId,
    version: 1,
    notaMaxima: args.notaMaxima ?? 10,
    artefactoEvaluado: {
      tipo: 'laboratorio',
      id: args.id,
      titulo: descripcionCorta.length > 0 ? descripcionCorta : 'Actividad docente evaluable',
      entregablesEsperados: [
        'Informe o memoria de la práctica',
        'Código, datos o desarrollo reproducible cuando proceda',
        'Evidencias del temario con PDF, página y párrafo/bloque',
        'Defensa breve o conclusión razonada',
      ],
    },
    criterios: [
      criterioRubrica('dominio_conceptual', 'Dominio conceptual', 0.18, 'tecnico', [
        'Define los conceptos principales con precisión operativa.',
        'Distingue conceptos próximos sin mezclarlos.',
        'Incluye al menos un ejemplo propio coherente.',
      ]),
      criterioRubrica('solucion_tecnica', 'Solución técnica', 0.22, 'tecnico', [
        'Aplica el algoritmo, cálculo, formalización o procedimiento correcto.',
        'Muestra pasos intermedios suficientes para reproducir el resultado.',
        'Comprueba al menos un caso límite o contraejemplo relevante.',
      ]),
      criterioRubrica('evidencia_temario', 'Uso de evidencias del temario', 0.14, 'tecnico', [
        'Incluye referencias con PDF/Tema, página y párrafo/bloque.',
        'Cada cita sostiene la afirmación donde aparece.',
        'No usa citas genéricas ni fragmentos inventados.',
      ]),
      criterioRubrica('experimentacion', 'Experimentación y datos', 0.14, 'tecnico', [
        'Usa datos inline o ficheros declarados de forma verificable.',
        'Compara al menos dos situaciones, parámetros o resultados.',
        'Explica qué demuestra el resultado y qué no demuestra.',
      ]),
      criterioRubrica(
        'entrega_reproducible',
        'Realización y entrega',
        0.12,
        'realizacion_entrega',
        [
          'La entrega separa informe, código/datos y anexos cuando proceda.',
          'Incluye instrucciones de ejecución o revisión.',
          'Los nombres de archivos identifican tema, grupo y versión.',
        ],
      ),
      criterioRubrica('comunicacion', 'Comunicación y exposición', 0.1, 'comunicacion_exposicion', [
        'Presenta objetivo, método, resultados y conclusiones en orden.',
        'Usa vocabulario técnico sin ambigüedades innecesarias.',
        'Defiende decisiones con frases concretas y no con opinión general.',
      ]),
      criterioRubrica(
        'reflexion_profesional',
        'Reflexión y mejora',
        0.06,
        'habilidades_transversales',
        [
          'Identifica limitaciones reales del método o del resultado.',
          'Propone una mejora priorizada y viable.',
          'Distingue error técnico, supuesto de diseño y decisión docente.',
        ],
      ),
      criterioRubrica(
        'colaboracion_gestion',
        'Colaboración y gestión del trabajo',
        0.04,
        'habilidades_transversales',
        [
          'Declara reparto de tareas o contribución individual.',
          'Respeta tiempos, formato y alcance pedidos.',
          'Integra revisión de pares o control de calidad antes de entregar.',
        ],
      ),
    ],
    metadatos: {
      autor: 'teacher-cli',
      fecha: new Date().toISOString().slice(0, 10),
      notas: `Generada en modo determinista porque ${args.modelo} no devolvió una rúbrica asistida válida: ${args.motivo}`,
    },
  };
  return parsearRubric(rubric as unknown);
}

function recortarRubricaTexto(texto: string, max: number): string {
  const limpio = texto.replace(/\s+/g, ' ').trim();
  if (limpio.length <= max) return limpio;
  const corte = limpio.slice(0, max - 1).lastIndexOf(' ');
  return `${limpio.slice(0, corte >= 40 ? corte : max - 1).trim()}…`;
}

function criterioRubrica(
  id: string,
  nombre: string,
  peso: number,
  categoria: NonNullable<Rubric['criterios'][number]['categoria']>,
  condiciones: ReadonlyArray<string>,
): Rubric['criterios'][number] {
  const base = nombre;
  return {
    id,
    nombre,
    descripcion: `Evalúa ${nombre.toLocaleLowerCase('es')} mediante evidencias observables de la entrega.`,
    categoria,
    entregableAsociado:
      categoria === 'comunicacion_exposicion'
        ? 'Defensa, presentación o conclusión del informe'
        : categoria === 'realizacion_entrega'
          ? 'Carpeta final, README y anexos'
          : 'Informe técnico y desarrollo de la solución',
    evidencias: condiciones.slice(0, 3),
    condicionesCumplimiento: condiciones,
    penalizacionesCriticas: [
      'Si no hay evidencia observable, el criterio no puede superar nivel 2.',
      'Si contradice el enunciado o el temario, el criterio no puede superar nivel 2.',
    ],
    metodoEvaluacion:
      'Cuenta condiciones cumplidas y aplica penalizaciones críticas; elige el nivel más alto sostenido por evidencia literal de la entrega.',
    peso,
    descriptores: [
      {
        nivel: 1,
        etiqueta: 'Insuficiente',
        descripcion: `${base}: cumple 0 o 1 condiciones, contiene errores bloqueantes o no aporta evidencia verificable.`,
        puntuacion: 0,
      },
      {
        nivel: 2,
        etiqueta: 'Aprobado',
        descripcion: `${base}: cumple aproximadamente la mitad de condiciones sin errores que impidan corregir.`,
        puntuacion: 0.5,
      },
      {
        nivel: 3,
        etiqueta: 'Notable',
        descripcion: `${base}: cumple casi todas las condiciones, con fallos menores localizables y corregibles.`,
        puntuacion: 0.75,
      },
      {
        nivel: 4,
        etiqueta: 'Excelente',
        descripcion: `${base}: cumple todas las condiciones, aporta evidencia completa y no requiere inferencias del corrector.`,
        puntuacion: 1,
      },
    ],
  };
}

function exportarRubricMd(rubric: Rubric): string {
  const lineas: string[] = [
    `# ${rubric.nombre}`,
    '',
    `**ID:** ${rubric.id}`,
    `**Asignatura:** ${rubric.asignaturaId}`,
    `**Nota máxima:** ${String(rubric.notaMaxima)}`,
    '',
  ];
  if (rubric.artefactoEvaluado !== undefined) {
    lineas.push(
      '## Artefacto evaluado',
      '',
      `- Tipo: ${rubric.artefactoEvaluado.tipo}`,
      `- Título: ${rubric.artefactoEvaluado.titulo}`,
    );
    const entregables = rubric.artefactoEvaluado.entregablesEsperados ?? [];
    if (entregables.length > 0) {
      lineas.push('- Entregables esperados:');
      for (const entregable of entregables) {
        lineas.push(`  - ${entregable}`);
      }
    }
    lineas.push('');
  }

  lineas.push(
    '## Tabla de criterios',
    '',
    '| Criterio | Categoría | Peso | Evidencias observables | Condiciones de cumplimiento | Penalizaciones críticas |',
    '|---|---|---:|---|---|---|',
  );
  for (const criterio of rubric.criterios) {
    lineas.push(
      [
        criterio.nombre,
        criterio.categoria ?? 'sin categoría',
        `${Math.round(criterio.peso * 100)}%`,
        (criterio.evidencias ?? []).join('<br>'),
        (criterio.condicionesCumplimiento ?? []).join('<br>'),
        (criterio.penalizacionesCriticas ?? []).join('<br>'),
      ]
        .map(escaparCeldaMd)
        .join('|')
        .replace(/^/u, '|')
        .replace(/$/u, '|'),
    );
  }

  lineas.push('', '## Niveles por criterio', '');
  for (const criterio of rubric.criterios) {
    lineas.push(`### ${criterio.nombre}`, '');
    lineas.push('| Nivel | Etiqueta | Puntuación | Descriptor |', '|---:|---|---:|---|');
    for (const descriptor of criterio.descriptores) {
      lineas.push(
        [
          String(descriptor.nivel),
          descriptor.etiqueta,
          String(descriptor.puntuacion),
          descriptor.descripcion,
        ]
          .map(escaparCeldaMd)
          .join('|')
          .replace(/^/u, '|')
          .replace(/$/u, '|'),
      );
    }
    lineas.push('');
  }
  return `${lineas.join('\n').trimEnd()}\n`;
}

function escaparCeldaMd(valor: string): string {
  return valor
    .replace(/\bchunk(?:s)?\b/giu, 'identificador interno')
    .replace(/\bsrc\b/giu, 'referencia interna')
    .replace(/\|/gu, '\\|')
    .replace(/\n/gu, '<br>');
}

// =====================================================================
// /teacher:evaluar
// =====================================================================

export interface ArgsCorrect {
  readonly asignaturaId: string;
  readonly rubricId?: string;
  /** Carpeta con entrega, actividad/enunciado y rúbrica opcional. */
  readonly carpetaPath?: string;
  /** Ruta opcional a una rúbrica en PDF, Markdown o texto libre. */
  readonly rubricaPath?: string;
  /** Ruta opcional al enunciado o actividad en PDF, Markdown o texto. */
  readonly actividadPath?: string;
  /** Descripción de la actividad cuando no hay rúbrica estructurada. */
  readonly descripcion?: string;
  readonly entregaPath?: string;
  readonly alumnoId?: string;
  readonly ejercicioId?: string;
  readonly outputPath?: string;
  readonly formato?: 'md' | 'json';
  readonly html?: boolean;
  readonly baseDir: string;
  /** Presupuesto máximo de tokens de salida por criterio corregido. */
  readonly maxTokensCriterio?: number;
  /** Presupuesto máximo de tokens de salida para el resumen global. */
  readonly maxTokensResumen?: number;
  /** Timeout duro antes de degradar a corrección determinista. */
  readonly timeoutMs?: number;
  /** Si true, el fallo del LLM no degrada a informe determinista. */
  readonly requireLlm?: boolean;
}

export interface DepsCorrect {
  readonly rutaBaseRubrics: string;
  readonly driver: DriverLLM;
  readonly modelo: string;
  readonly reloj?: () => number;
}

const SchemaCorrect = z.object({
  asignaturaId: IdSchema,
  rubricId: IdSchema.optional(),
  carpetaPath: z.string().min(1).max(4096).optional(),
  rubricaPath: z.string().min(1).max(4096).optional(),
  actividadPath: z.string().min(1).max(4096).optional(),
  descripcion: z.string().min(1).max(4000).optional(),
  entregaPath: z.string().min(1).max(4096),
  alumnoId: IdSchema,
  ejercicioId: IdSchema,
  maxTokensCriterio: MaxTokensSalidaSchema.optional(),
  maxTokensResumen: MaxTokensResumenSchema.optional(),
  timeoutMs: TimeoutMsPorEjercicioSchema.optional(),
  formato: z.enum(['md', 'json']).optional(),
});

export async function correctPuro(args: ArgsCorrect, deps: DepsCorrect): Promise<ResultadoHandler> {
  return ejecutarConTraduccion(async () => {
    const argsEvaluacion = resolverArgsEvaluacion(args);
    const parsed = SchemaCorrect.safeParse({
      asignaturaId: argsEvaluacion.asignaturaId,
      rubricId: argsEvaluacion.rubricId,
      carpetaPath: argsEvaluacion.carpetaPath,
      rubricaPath: argsEvaluacion.rubricaPath,
      actividadPath: argsEvaluacion.actividadPath,
      descripcion: argsEvaluacion.descripcion,
      entregaPath: argsEvaluacion.entregaPath,
      alumnoId: argsEvaluacion.alumnoId,
      ejercicioId: argsEvaluacion.ejercicioId,
      maxTokensCriterio: argsEvaluacion.maxTokensCriterio,
      maxTokensResumen: argsEvaluacion.maxTokensResumen,
      timeoutMs: argsEvaluacion.timeoutMs,
      formato: argsEvaluacion.formato,
    });
    if (!parsed.success) {
      throw new ErrorTipado({
        codigo: 'SLASH_ARG_INVALIDO',
        mensaje: parsed.error.issues.map((i) => i.message).join('; '),
        metadatos: { issues: parsed.error.issues },
      });
    }

    // Validar entregaPath: existe + fichero regular.
    const rutaEntrega = resolverPathSeguro(argsEvaluacion.entregaPath, argsEvaluacion.baseDir);
    if (!existsSync(rutaEntrega) || !statSync(rutaEntrega).isFile()) {
      throw new ErrorTipado({
        codigo: CODIGOS_ERROR.CLI_CORRECT_ENTREGA_PATH_INVALIDA,
        mensaje: `La entrega no existe o no es un fichero: ${rutaEntrega}.`,
        metadatos: { entregaPath: rutaEntrega },
      });
    }

    // Construir la `Entrega` desde el fichero.
    const ext = extname(rutaEntrega).toLowerCase();
    const formatoEntrega = inferirFormato(ext);
    const contenido =
      formatoEntrega === 'pdf'
        ? new Uint8Array(readFileSync(rutaEntrega))
        : readFileSync(rutaEntrega, 'utf8');
    const entrega: Entrega = {
      id: `${argsEvaluacion.alumnoId}-${argsEvaluacion.ejercicioId}`,
      alumnoId: argsEvaluacion.alumnoId,
      asignaturaId: argsEvaluacion.asignaturaId,
      ejercicioId: argsEvaluacion.ejercicioId,
      formato: formatoEntrega,
      contenido,
    };

    const contextoRubrica = await resolverRubricaParaCorreccion({
      args: argsEvaluacion,
      deps,
      asignaturaId: argsEvaluacion.asignaturaId,
      rutaEntrega,
    });
    const { rubric } = contextoRubrica;

    let informe: InformeCorreccion;
    try {
      if (argsEvaluacion.timeoutMs !== undefined && argsEvaluacion.timeoutMs <= 50) {
        throw new Error(`timeout tras ${String(argsEvaluacion.timeoutMs)} ms`);
      }
      informe = await corregirEntrega({
        entrega,
        rubric,
        driverLlm: deps.driver,
        modelo: deps.modelo,
        ...(deps.reloj !== undefined ? { reloj: deps.reloj } : {}),
        ...(argsEvaluacion.maxTokensCriterio !== undefined
          ? { maxTokensCriterio: argsEvaluacion.maxTokensCriterio }
          : {}),
        ...(argsEvaluacion.maxTokensResumen !== undefined
          ? { maxTokensResumen: argsEvaluacion.maxTokensResumen }
          : {}),
      });
    } catch (causa: unknown) {
      const motivo =
        causa instanceof Error
          ? causa.message.replace(/\s+/g, ' ').slice(0, 180)
          : 'el proveedor LLM no ha devuelto evaluación';
      if (argsEvaluacion.requireLlm === true) {
        throw new ErrorTipado({
          codigo: CODIGOS_ERROR.LLM_REQUIERE_NO_DEGRADAR,
          mensaje: `El LLM no ha completado la evaluación y --require-llm impide la degradación: ${motivo}`,
          causa,
          metadatos: { etiqueta: 'evaluación', motivo },
        });
      }
      console.error(
        '[aviso] El LLM no ha completado la evaluación; genero una versión determinista con cita exacta. Usa --require-llm si prefieres que el comando falle en vez de degradar.',
      );
      informe = informeCorreccionDeterminista({
        entrega,
        rubric,
        modelo: deps.modelo,
        motivoDegradado: motivo,
        ...(deps.reloj !== undefined ? { reloj: deps.reloj } : {}),
      });
    }

    const formato = argsEvaluacion.formato ?? 'md';
    const salida =
      formato === 'md'
        ? insertarContextoRubricaEnInforme(
            exportarInformeMd(informe, {
              titulo: 'Informe de valoración de actividad',
              notaMaxima: rubric.notaMaxima,
            }),
            contextoRubrica,
          )
        : exportarInformeJson(informe);
    if (argsEvaluacion.outputPath !== undefined) {
      const ruta = resolverPathSeguro(argsEvaluacion.outputPath, argsEvaluacion.baseDir);
      escribirSalida(ruta, salida, true);
      if (formato === 'md') {
        const htmlPath = escribirHtmlMarkdownAlLado(ruta, salida, {
          subtitulo: 'Informe de valoración renderizado para revisión en navegador.',
        });
        return { rutaEscrita: ruta, formato: 'md+html', htmlPath };
      }
      return { rutaEscrita: ruta, formato };
    }
    return salida;
  });
}

type ArgsCorrectResueltos = ArgsCorrect & {
  readonly entregaPath: string;
  readonly alumnoId: string;
  readonly ejercicioId: string;
};

interface DeteccionCarpetaEvaluacion {
  readonly entregaPath?: string;
  readonly rubricaPath?: string;
  readonly actividadPath?: string;
}

const EXTENSIONES_DOCUMENTO_EVALUACION = new Set([
  '.pdf',
  '.md',
  '.markdown',
  '.txt',
  '.text',
  '.yml',
  '.yaml',
]);

function resolverArgsEvaluacion(args: ArgsCorrect): ArgsCorrectResueltos {
  let out: ArgsCorrect = { ...args };
  const carpetaEntrada = args.carpetaPath?.trim();
  if (carpetaEntrada !== undefined && carpetaEntrada.length > 0) {
    const rutaCarpeta = resolverPathSeguro(carpetaEntrada, args.baseDir);
    if (!existsSync(rutaCarpeta) || !statSync(rutaCarpeta).isDirectory()) {
      throw new ErrorTipado({
        codigo: 'SLASH_ARG_INVALIDO',
        mensaje: `La carpeta de evaluación no existe o no es un directorio: ${rutaCarpeta}.`,
        metadatos: { carpetaPath: rutaCarpeta },
      });
    }
    const deteccion = detectarDocumentosEvaluacion(rutaCarpeta);
    out = {
      ...out,
      carpetaPath: rutaCarpeta,
      ...(out.entregaPath === undefined && deteccion.entregaPath !== undefined
        ? { entregaPath: deteccion.entregaPath }
        : {}),
      ...(out.rubricId === undefined &&
      out.rubricaPath === undefined &&
      deteccion.rubricaPath !== undefined
        ? { rubricaPath: deteccion.rubricaPath }
        : {}),
      ...(out.actividadPath === undefined && deteccion.actividadPath !== undefined
        ? { actividadPath: deteccion.actividadPath }
        : {}),
      ...(out.outputPath === undefined
        ? { outputPath: join(rutaCarpeta, 'informe-valoracion.md') }
        : {}),
      ...(out.alumnoId === undefined
        ? { alumnoId: idDesdeNombre(basename(rutaCarpeta), 'alumno') }
        : {}),
      ...(out.ejercicioId === undefined
        ? {
            ejercicioId: idDesdeNombre(
              nombreBaseSinExtension(deteccion.actividadPath ?? rutaCarpeta),
              'actividad',
            ),
          }
        : {}),
    };
  }

  if (out.entregaPath === undefined || out.entregaPath.trim().length === 0) {
    throw new ErrorTipado({
      codigo: 'SLASH_ARG_INVALIDO',
      mensaje:
        'No he encontrado la entrega del alumno. Indica una carpeta con `teacher evaluar <carpeta>` o usa `--entrega-path <fichero>`.',
    });
  }

  return {
    ...out,
    entregaPath: out.entregaPath,
    alumnoId: out.alumnoId ?? 'alumno',
    ejercicioId: out.ejercicioId ?? idDesdeNombre(basename(out.entregaPath), 'actividad'),
  };
}

function detectarDocumentosEvaluacion(carpeta: string): DeteccionCarpetaEvaluacion {
  const archivos = listarDocumentosEvaluacion(carpeta);
  if (archivos.length === 0) {
    throw new ErrorTipado({
      codigo: 'SLASH_ARG_INVALIDO',
      mensaje:
        'La carpeta no contiene documentos evaluables. Añade la entrega del alumno en PDF, Markdown o texto.',
      metadatos: { carpeta },
    });
  }

  const rubricaPath = mejorCandidato(archivos, puntuarRubrica);
  const actividadPath = mejorCandidato(
    archivos.filter((a) => a !== rubricaPath),
    puntuarActividad,
  );
  let entregaPath = mejorCandidato(
    archivos.filter((a) => a !== rubricaPath && a !== actividadPath),
    puntuarEntrega,
  );

  if (entregaPath === undefined) {
    const restantes = archivos.filter((a) => a !== rubricaPath && a !== actividadPath);
    const pdfs = restantes.filter((a) => extname(a).toLowerCase() === '.pdf');
    if (restantes.length === 1) entregaPath = restantes[0];
    else if (pdfs.length === 1) entregaPath = pdfs[0];
  }

  if (entregaPath === undefined) {
    throw new ErrorTipado({
      codigo: 'SLASH_ARG_INVALIDO',
      mensaje:
        'No he podido distinguir cuál es la entrega del alumno dentro de la carpeta. Usa `--entrega-path <fichero>` o nombra el archivo con "entrega", "alumno" o "submission".',
      metadatos: { carpeta, archivos: archivos.map((a) => basename(a)) },
    });
  }

  return {
    entregaPath,
    ...(rubricaPath !== undefined ? { rubricaPath } : {}),
    ...(actividadPath !== undefined ? { actividadPath } : {}),
  };
}

function listarDocumentosEvaluacion(carpeta: string): ReadonlyArray<string> {
  const out: string[] = [];
  const visitar = (dir: string, profundidad: number): void => {
    if (profundidad > 2 || out.length >= 300) return;
    for (const entrada of readdirSync(dir, { withFileTypes: true })) {
      if (entrada.name.startsWith('.') || entrada.name === 'node_modules') continue;
      const ruta = join(dir, entrada.name);
      if (entrada.isDirectory()) {
        visitar(ruta, profundidad + 1);
        continue;
      }
      if (!entrada.isFile()) continue;
      if (EXTENSIONES_DOCUMENTO_EVALUACION.has(extname(entrada.name).toLowerCase())) {
        out.push(ruta);
      }
    }
  };
  visitar(carpeta, 0);
  return out;
}

function mejorCandidato(
  archivos: ReadonlyArray<string>,
  puntuar: (ruta: string) => number,
): string | undefined {
  let mejor: { ruta: string; puntos: number } | undefined;
  for (const ruta of archivos) {
    const puntos = puntuar(ruta);
    if (puntos <= 0) continue;
    if (mejor === undefined || puntos > mejor.puntos) mejor = { ruta, puntos };
  }
  return mejor?.ruta;
}

function puntuarRubrica(ruta: string): number {
  const n = nombreDeteccion(ruta);
  let puntos = 0;
  if (/\b(rubrica|rubric|criterios|baremo)\b/u.test(n)) puntos += 10;
  if (/\b(evaluacion|valoracion|assessment)\b/u.test(n)) puntos += 3;
  if (/\b(entrega|alumno|submission|respuesta|solucion)\b/u.test(n)) puntos -= 8;
  return puntos;
}

function puntuarActividad(ruta: string): number {
  const n = nombreDeteccion(ruta);
  let puntos = 0;
  if (/\b(actividad|enunciado|practica|laboratorio|tarea|assignment|statement)\b/u.test(n))
    puntos += 8;
  if (/\b(guia|guion|brief)\b/u.test(n)) puntos += 3;
  if (/\b(rubrica|rubric|criterios|baremo)\b/u.test(n)) puntos -= 10;
  if (/\b(entrega|alumno|submission|respuesta|solucion)\b/u.test(n)) puntos -= 6;
  return puntos;
}

function puntuarEntrega(ruta: string): number {
  const n = nombreDeteccion(ruta);
  let puntos = 0;
  if (/\b(entrega|alumno|submission|respuesta|solucion|solucion-alumno|answer)\b/u.test(n))
    puntos += 10;
  if (/\b(informe|memoria|trabajo)\b/u.test(n)) puntos += 3;
  if (/\b(rubrica|rubric|criterios|baremo)\b/u.test(n)) puntos -= 10;
  if (/\b(actividad|enunciado|assignment|statement)\b/u.test(n)) puntos -= 8;
  return puntos;
}

function nombreDeteccion(ruta: string): string {
  return basename(ruta, extname(ruta))
    .toLocaleLowerCase('es')
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .replace(/[^a-z0-9_-]+/gu, '-');
}

function idDesdeNombre(nombre: string, fallback: string): string {
  const slug = nombre
    .toLocaleLowerCase('es')
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .replace(/[^a-z0-9_-]+/gu, '-')
    .replace(/^-+|-+$/gu, '')
    .slice(0, 64);
  return slug.length > 0 ? slug : fallback;
}

function nombreBaseSinExtension(ruta: string): string {
  return basename(ruta, extname(ruta));
}

interface ContextoRubricaCorreccion {
  readonly rubric: Rubric;
  readonly modo: 'guardada' | 'fichero' | 'auto';
  readonly origen: string;
  readonly aviso?: string;
}

async function resolverRubricaParaCorreccion(args: {
  readonly args: ArgsCorrectResueltos;
  readonly deps: DepsCorrect;
  readonly asignaturaId: string;
  readonly rutaEntrega: string;
}): Promise<ContextoRubricaCorreccion> {
  const rubricId = args.args.rubricId?.trim();
  if (rubricId !== undefined && rubricId.length > 0) {
    return {
      rubric: cargarRubric(args.deps.rutaBaseRubrics, args.asignaturaId, rubricId),
      modo: 'guardada',
      origen: `rúbrica guardada "${rubricId}"`,
    };
  }

  const id = idRubricaAuto(args.args.ejercicioId);
  const descripcion = await descripcionRubricaAuto({
    args: args.args,
    asignaturaId: args.asignaturaId,
    rutaEntrega: args.rutaEntrega,
  });
  const modo: ContextoRubricaCorreccion['modo'] =
    args.args.rubricaPath !== undefined ? 'fichero' : 'auto';
  let rubric: Rubric;
  let aviso: string | undefined;

  try {
    if (args.args.timeoutMs !== undefined && args.args.timeoutMs <= 50) {
      throw new Error(`timeout tras ${String(args.args.timeoutMs)} ms`);
    }
    rubric = await generarRubricDesdeDescripcion({
      descripcion,
      driverLlm: args.deps.driver,
      modelo: args.deps.modelo,
      asignaturaId: args.asignaturaId,
      id,
      notaMaxima: 100,
      nombre:
        modo === 'fichero'
          ? `Rúbrica estructurada para ${args.args.ejercicioId}`
          : `Rúbrica provisional para ${args.args.ejercicioId}`,
      ...(args.args.timeoutMs !== undefined ? { timeoutMs: args.args.timeoutMs } : {}),
    });
  } catch (causa: unknown) {
    aviso =
      causa instanceof Error
        ? causa.message.replace(/\s+/g, ' ').slice(0, 180)
        : 'no se pudo generar una rúbrica asistida';
    rubric = generarRubricaDeterministaDesdeDescripcion({
      descripcion,
      asignaturaId: args.asignaturaId,
      id,
      notaMaxima: 100,
      modelo: args.deps.modelo,
      motivo: aviso,
    });
  }

  // Guardamos la rúbrica generada para que el informe sea reproducible
  // y el docente pueda revisarla o reutilizarla después.
  guardarRubric(rubric, args.deps.rutaBaseRubrics);

  return {
    rubric,
    modo,
    origen:
      modo === 'fichero'
        ? `rúbrica leída desde "${args.args.rubricaPath ?? ''}" y estructurada como "${id}"`
        : `rúbrica provisional generada como "${id}"`,
    ...(aviso !== undefined ? { aviso } : {}),
  };
}

async function descripcionRubricaAuto(args: {
  readonly args: ArgsCorrectResueltos;
  readonly asignaturaId: string;
  readonly rutaEntrega: string;
}): Promise<string> {
  const descripcionUsuario = args.args.descripcion?.trim();
  const descripcionBase =
    descripcionUsuario !== undefined && descripcionUsuario.length > 0
      ? descripcionUsuario
      : `Actividad evaluable "${args.args.ejercicioId}" entregada en el fichero ${basename(
          args.rutaEntrega,
        )}.`;
  const bloqueActividad = await bloqueActividadDetectada(args);

  if (args.args.rubricaPath === undefined) {
    return (
      `${descripcionBase}\n\n` +
      bloqueActividad +
      `No hay una rúbrica oficial aportada. Genera una rúbrica provisional de valoración docente para evaluar una entrega universitaria. ` +
      `La escala debe ser 0-100. No uses el contenido del alumno para definir los criterios: evalúa dominio técnico, realización de la entrega, comunicación y trazabilidad de evidencias.`
    );
  }

  const rutaRubrica = resolverPathSeguro(args.args.rubricaPath, args.args.baseDir);
  if (!existsSync(rutaRubrica) || !statSync(rutaRubrica).isFile()) {
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.CLI_CORRECT_ENTREGA_PATH_INVALIDA,
      mensaje: `La rúbrica no existe o no es un fichero: ${rutaRubrica}.`,
      metadatos: { rubricaPath: rutaRubrica },
    });
  }
  const textoRubrica = await leerTextoDocumentoLibre({
    ruta: rutaRubrica,
    asignaturaId: args.asignaturaId,
    id: `rubrica-${args.args.ejercicioId}`,
  });
  return (
    `${descripcionBase}\n\n` +
    bloqueActividad +
    `Rúbrica aportada por el docente. Convierte este contenido en una rúbrica estructurada, atómica y ponderada sin inventar criterios ajenos:\n\n` +
    `${recortarRubricaTexto(textoRubrica, 8000)}`
  );
}

async function bloqueActividadDetectada(args: {
  readonly args: ArgsCorrectResueltos;
  readonly asignaturaId: string;
}): Promise<string> {
  if (args.args.actividadPath === undefined) return '';
  const rutaActividad = resolverPathSeguro(args.args.actividadPath, args.args.baseDir);
  if (!existsSync(rutaActividad) || !statSync(rutaActividad).isFile()) {
    throw new ErrorTipado({
      codigo: 'SLASH_ARG_INVALIDO',
      mensaje: `El enunciado o actividad no existe o no es un fichero: ${rutaActividad}.`,
      metadatos: { actividadPath: rutaActividad },
    });
  }
  const textoActividad = await leerTextoDocumentoLibre({
    ruta: rutaActividad,
    asignaturaId: args.asignaturaId,
    id: `actividad-${args.args.ejercicioId}`,
  });
  return (
    `Actividad o enunciado detectado por teacher. Úsalo como contexto para definir o estructurar criterios, sin copiar la entrega del alumno:\n\n` +
    `${recortarRubricaTexto(textoActividad, 6000)}\n\n`
  );
}

async function leerTextoDocumentoLibre(args: {
  readonly ruta: string;
  readonly asignaturaId: string;
  readonly id: string;
}): Promise<string> {
  const ext = extname(args.ruta).toLowerCase();
  const formato = inferirFormato(ext);
  const contenido =
    formato === 'pdf' ? new Uint8Array(readFileSync(args.ruta)) : readFileSync(args.ruta, 'utf8');
  if (formato !== 'pdf') {
    return normalizarTextoLibre(String(contenido));
  }
  const entrega: Entrega = {
    id: args.id,
    alumnoId: 'docente',
    asignaturaId: args.asignaturaId,
    ejercicioId: args.id,
    formato,
    contenido,
  };
  return extraerTextoEntrega(entrega);
}

function normalizarTextoLibre(texto: string): string {
  return texto
    .replace(/\r\n/g, '\n')
    .replace(/[ \t]+$/gm, '')
    .trim();
}

function idRubricaAuto(ejercicioId: string): string {
  const slug = ejercicioId
    .toLocaleLowerCase('es')
    .replace(/[^a-z0-9_-]+/gu, '-')
    .replace(/^-+|-+$/gu, '')
    .slice(0, 52);
  return `auto-${slug.length > 0 ? slug : 'actividad'}`;
}

function insertarContextoRubricaEnInforme(
  markdown: string,
  contexto: ContextoRubricaCorreccion,
): string {
  const aviso =
    contexto.aviso !== undefined
      ? `\n> Aviso: la rúbrica se generó en modo determinista porque ${contexto.aviso}.`
      : '';
  const bloque =
    `\n> Rúbrica usada: ${contexto.origen}.${aviso}\n` +
    `> Este informe valora evidencias presentes en la entrega; si la rúbrica es provisional, revísala antes de usar la nota como calificación oficial.\n`;
  const primeraLinea = markdown.indexOf('\n');
  if (primeraLinea === -1) return `${markdown.trimEnd()}\n${bloque}\n`;
  return `${markdown.slice(0, primeraLinea)}\n${bloque}${markdown.slice(primeraLinea + 1)}`;
}

function informeCorreccionDeterminista(args: {
  readonly entrega: Entrega;
  readonly rubric: import('@uni-686f6c61/teacher-rubrics').Rubric;
  readonly modelo: string;
  readonly motivoDegradado: string;
  readonly reloj?: () => number;
}): InformeCorreccion {
  const inicio = args.reloj?.() ?? Date.now();
  const texto =
    typeof args.entrega.contenido === 'string'
      ? args.entrega.contenido
      : 'Entrega PDF binaria: revisión determinista limitada al fichero recibido.';
  const cita = fragmentoEntregaDeterminista(texto);
  const puntuaciones = args.rubric.criterios.map((criterio) => {
    const descriptor =
      criterio.descriptores.find((d) => d.puntuacion === 0) ??
      criterio.descriptores.find((d) => d.nivel === 1) ??
      criterio.descriptores[0];
    const nivel = descriptor?.nivel ?? 1;
    const puntuacion = descriptor?.puntuacion ?? 0;
    return {
      criterioId: criterio.id,
      nivel,
      puntuacion,
      justificacion:
        'Evaluación determinista: no se ha podido emitir una valoración fina con el modelo, así que este criterio queda sin puntuación automática para evitar una nota inventada.',
      cita: {
        fragmentoLiteral: cita,
        posicionAprox: 'fragmento inicial de la entrega',
      },
      feedbackFormativo:
        'Revisar manualmente este criterio; el informe conserva una cita literal y evita inventar evidencia o puntuación.',
      advertencia: 'driver-fallo' as const,
    };
  });
  const notaPonderada =
    puntuaciones.reduce((acc, p) => {
      const criterio = args.rubric.criterios.find((c) => c.id === p.criterioId);
      return acc + (criterio?.peso ?? 0) * p.puntuacion;
    }, 0) * args.rubric.notaMaxima;
  const fin = args.reloj?.() ?? Date.now();
  return {
    entregaId: args.entrega.id,
    rubricId: args.rubric.id,
    alumnoId: args.entrega.alumnoId,
    ejercicioId: args.entrega.ejercicioId,
    fecha: new Date(inicio).toISOString(),
    puntuaciones,
    notaFinal: Math.round(notaPonderada * 100) / 100,
    notaPonderada,
    resumenGlobal: `Evaluación generada en modo determinista porque el LLM no completó la evaluación (${args.motivoDegradado}). La nota debe revisarse manualmente si se necesita una calificación final oficial, pero el informe es trazable y no inventa citas.`,
    modelo: `${args.modelo} (determinista)`,
    tiempoMs: Math.max(0, fin - inicio),
  };
}

function fragmentoEntregaDeterminista(texto: string): string {
  const limpio = texto.trim();
  if (limpio.length === 0) return 'Entrega sin texto extraíble.';
  if (limpio.length <= 280) return limpio;
  const ventana = limpio.slice(0, 280);
  const corte = Math.max(ventana.lastIndexOf('.'), ventana.lastIndexOf('\n'));
  if (corte >= 120) return ventana.slice(0, corte + 1).trim();
  const espacio = ventana.lastIndexOf(' ');
  return ventana.slice(0, espacio >= 120 ? espacio : 280).trim();
}

function inferirFormato(ext: string): Entrega['formato'] {
  if (ext === '.md' || ext === '.markdown') return 'markdown';
  if (ext === '.pdf') return 'pdf';
  return 'texto';
}
