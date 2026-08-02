/**
 * Helpers de runtime del CLI: asignatura actual, store local y
 * localizadores humanos de chunks. Mantienen fuera del dispatcher la
 * fontanería repetida de `course.config.yml` + `data/asignaturas`.
 */
import { existsSync, readFileSync } from 'node:fs';
import { basename, dirname, extname, resolve } from 'node:path';
import { CODIGOS_ERROR, ErrorTipado } from '@uni-686f6c61/core';
import {
  abrirStore,
  type ChunkParaGeneracion,
  listarChunksAsignatura,
} from '@uni-686f6c61/teacher-kb';
import * as YAML from 'yaml';
import {
  IDIOMA_SALIDA_DEFECTO,
  type IdiomaSalida,
  idiomaSalidaDesdeValor,
} from './idioma-salida.js';
import { CONFIG_INGESTA_LOCAL } from './ingest-real.js';
import { resolverPathSeguro } from './paths.js';

export interface CursoActual {
  readonly asignaturaId: string;
  readonly asignaturaNombre: string;
  readonly idiomaSalida: IdiomaSalida;
}

export interface PresentacionCurso {
  readonly institucion?: string;
  readonly docente?: string;
  readonly materia?: string;
}

export interface StoreCurso {
  readonly store: ReturnType<typeof abrirStore>;
  readonly ruta: string;
}

export const ASIGNATURA_ID_FALLBACK = 'curso-demo';
export const ASIGNATURA_NOMBRE_FALLBACK = 'Mi asignatura';

export function leerCursoActual(cwd = process.cwd()): CursoActual {
  const fallback = {
    asignaturaId: ASIGNATURA_ID_FALLBACK,
    asignaturaNombre: ASIGNATURA_NOMBRE_FALLBACK,
    idiomaSalida: IDIOMA_SALIDA_DEFECTO,
  };
  const rutaConfig = resolve(cwd, 'course.config.yml');
  if (!existsSync(rutaConfig)) return fallback;
  try {
    const doc = YAML.parse(readFileSync(rutaConfig, 'utf8')) as {
      readonly asignatura?: { readonly id?: unknown; readonly nombre?: unknown };
    };
    const id = doc.asignatura?.id;
    const nombre = doc.asignatura?.nombre;
    const idiomaSalida = idiomaSalidaDesdeValor(
      (doc as { readonly idiomaSalida?: unknown }).idiomaSalida,
    );
    return {
      asignaturaId: typeof id === 'string' && id.length > 0 ? id : fallback.asignaturaId,
      asignaturaNombre:
        typeof nombre === 'string' && nombre.length > 0 ? nombre : fallback.asignaturaNombre,
      idiomaSalida,
    };
  } catch {
    return fallback;
  }
}

export function leerIdiomaSalidaCurso(cwd = process.cwd()): IdiomaSalida {
  return leerCursoActual(cwd).idiomaSalida;
}

export function leerAuditoriaDocenteVisibleCurso(cwd = process.cwd()): boolean {
  const rutaConfig = resolve(cwd, 'course.config.yml');
  if (!existsSync(rutaConfig)) return true;
  try {
    const doc = YAML.parse(readFileSync(rutaConfig, 'utf8')) as {
      readonly auditoriaDocente?: { readonly visible?: unknown };
      readonly calidad?: { readonly evaluar?: unknown; readonly mostrarEnMateriales?: unknown };
    };
    const visible = doc.auditoriaDocente?.visible ?? doc.calidad?.mostrarEnMateriales;
    if (typeof visible === 'boolean') return visible;
    if (doc.calidad?.evaluar === false) return false;
    return true;
  } catch {
    return true;
  }
}

function textoPresentacion(valor: unknown): string | undefined {
  if (typeof valor !== 'string') return undefined;
  const limpio = valor.trim();
  return limpio.length > 0 ? limpio : undefined;
}

export function leerPresentacionCurso(cwd = process.cwd()): PresentacionCurso {
  const rutaConfig = resolve(cwd, 'course.config.yml');
  if (!existsSync(rutaConfig)) return {};
  try {
    const doc = YAML.parse(readFileSync(rutaConfig, 'utf8')) as {
      readonly presentacion?: {
        readonly institucion?: unknown;
        readonly docente?: unknown;
        readonly materia?: unknown;
      };
    };
    const presentacion = doc.presentacion;
    if (presentacion === undefined || presentacion === null) return {};
    const institucion = textoPresentacion(presentacion.institucion);
    const docente = textoPresentacion(presentacion.docente);
    const materia = textoPresentacion(presentacion.materia);
    return {
      ...(institucion !== undefined ? { institucion } : {}),
      ...(docente !== undefined ? { docente } : {}),
      ...(materia !== undefined ? { materia } : {}),
    };
  } catch {
    return {};
  }
}

export function resolverAsignaturaId(
  args: Readonly<Record<string, unknown>>,
  cwd = process.cwd(),
): string {
  const directo = args['asignaturaId'];
  if (typeof directo === 'string' && directo.trim().length > 0) return directo.trim();
  return leerCursoActual(cwd).asignaturaId;
}

export function rutaBaseAsignaturas(cwd = process.cwd()): string {
  return resolve(cwd, 'data', 'asignaturas');
}

export function rutaStoreAsignatura(asignaturaId: string, cwd = process.cwd()): string {
  return resolve(rutaBaseAsignaturas(cwd), asignaturaId, 'store.db');
}

export function abrirStoreAsignatura(asignaturaId: string, cwd = process.cwd()): StoreCurso {
  const ruta = rutaStoreAsignatura(asignaturaId, cwd);
  // Primer contacto típico: generar material antes de ingerir. Sin esta
  // comprobación, better-sqlite3 falla con un error críptico de
  // directorio inexistente (auditoría 2026-06, hallazgo D-7).
  if (!existsSync(ruta)) {
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.KB_INDICE_NO_ENCONTRADO,
      mensaje: `no existe el índice de la asignatura "${asignaturaId}" en ${ruta}`,
      metadatos: { asignaturaId, ruta },
    });
  }
  const store = abrirStore({ ruta, dimEmbeddings: CONFIG_INGESTA_LOCAL.dimEmbeddings });
  return { store, ruta };
}

export async function cargarChunksAsignatura(
  asignaturaId: string,
  opciones: { readonly cwd?: string; readonly maxChunks?: number } = {},
): Promise<ReadonlyArray<ChunkParaGeneracion>> {
  const { store } = abrirStoreAsignatura(asignaturaId, opciones.cwd ?? process.cwd());
  try {
    return await listarChunksAsignatura(store.conexion(), asignaturaId, {
      maxChunks: opciones.maxChunks ?? 1000,
    });
  } finally {
    store.cerrar();
  }
}

export function filtrarChunksPorTema<
  T extends {
    readonly temaSugerido?: string;
    readonly temaVinculado?: string;
    readonly fuenteTitulo?: string;
    readonly fuenteRuta?: string;
  },
>(chunks: ReadonlyArray<T>, tema: string): ReadonlyArray<T> {
  if (tema.trim().length === 0) return chunks;
  const filtro = normalizarTextoBusqueda(tema);
  const filtroTemaNumerico = /^tema \d+$/u.test(filtro) ? ` ${filtro} ` : undefined;
  if (filtroTemaNumerico !== undefined) {
    const porFuente = chunks.filter((chunk) =>
      camposFuenteChunk(chunk).some((campo) => ` ${campo} `.includes(filtroTemaNumerico)),
    );
    if (porFuente.length > 0) return porFuente;
  }
  const porTema = chunks.filter((chunk) => {
    const campos = camposBusquedaChunk(chunk);
    if (filtroTemaNumerico !== undefined) {
      return campos.some((campo) => ` ${campo} `.includes(filtroTemaNumerico));
    }
    return campos.some((campo) => campo.includes(filtro));
  });
  return porTema.length > 0 ? porTema : chunks;
}

function camposFuenteChunk(chunk: {
  readonly fuenteTitulo?: string;
  readonly fuenteRuta?: string;
  readonly temaSugerido?: string;
}): readonly string[] {
  return [chunk.fuenteTitulo, chunk.fuenteRuta, chunk.temaSugerido]
    .filter((campo): campo is string => typeof campo === 'string' && campo.trim().length > 0)
    .map(normalizarTextoBusqueda);
}

function camposBusquedaChunk(chunk: {
  readonly temaSugerido?: string;
  readonly temaVinculado?: string;
  readonly fuenteTitulo?: string;
  readonly fuenteRuta?: string;
}): readonly string[] {
  return [chunk.temaSugerido, chunk.temaVinculado, chunk.fuenteTitulo, chunk.fuenteRuta]
    .filter((campo): campo is string => typeof campo === 'string' && campo.trim().length > 0)
    .map(normalizarTextoBusqueda);
}

export function normalizarTextoBusqueda(texto: string): string {
  return texto
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLocaleLowerCase('es')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

export function slugArchivo(texto: string): string {
  const slug = normalizarTextoBusqueda(texto)
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
  return slug.length > 0 ? slug : 'artefacto';
}

export function referenciaExactaChunk(chunk: ChunkParaGeneracion): string {
  const partes: string[] = [];
  let tieneFuente = false;
  if (chunk.fuenteTitulo !== undefined && chunk.fuenteTitulo.trim().length > 0) {
    partes.push(`PDF/Tema: ${chunk.fuenteTitulo.trim()}`);
    tieneFuente = true;
  } else if (chunk.fuenteRuta !== undefined && chunk.fuenteRuta.trim().length > 0) {
    partes.push(`PDF/Tema: ${limpiarNombreFuente(basename(chunk.fuenteRuta))}`);
    tieneFuente = true;
  }
  const tema = chunk.temaVinculado?.trim() ?? chunk.temaSugerido?.trim();
  if (!tieneFuente && tema !== undefined && tema.length > 0) {
    partes.push(`Tema: ${tema}`);
  }
  if (partes.length === 0) partes.push('Temario de la asignatura');
  if (chunk.pagina !== undefined) partes.push(`p. ${String(chunk.pagina)}`);
  const localizador = formatearLocalizadorParrafo(chunk);
  if (localizador !== undefined) partes.push(localizador);
  return partes.join(', ');
}

export function extractoLiteral(texto: string, max = 260): string {
  const limpio = texto.replace(/\s+/g, ' ').trim();
  if (limpio.length <= max) return limpio;
  const cortePunto = limpio.slice(0, max).lastIndexOf('.');
  const corte = cortePunto >= 120 ? cortePunto + 1 : max;
  return limpio.slice(0, corte).trim();
}

/**
 * Resuelve la ruta de salida bajo `baseDir` con la misma defensa path
 * traversal que los handlers F11 (`resolverPathSeguro`). Cierra S-A01 /
 * TM-EXPORT-02: rutas absolutas o con `..` ya no pueden escapar del curso.
 */
export function resolverOutputPath(
  args: Readonly<Record<string, unknown>>,
  baseDir: string,
  nombreDefecto: string,
): string | undefined {
  // `salida` es el alias en castellano que muchos docentes prueban primero.
  const outputPath = args['outputPath'] ?? args['salida'];
  if (typeof outputPath === 'string' && outputPath.trim().length > 0) {
    return resolverPathSeguro(outputPath.trim(), baseDir);
  }
  const outputDir = args['outputDir'] ?? args['dir-salida'] ?? args['dirSalida'];
  if (typeof outputDir === 'string' && outputDir.trim().length > 0) {
    const dirSeguro = resolverPathSeguro(outputDir.trim(), baseDir);
    // El fichero destino puede no existir aún: validamos el directorio y
    // componemos el nombre por defecto sin reintroducir `..` ni absolutas.
    return resolve(dirSeguro, basename(nombreDefecto));
  }
  return undefined;
}

export function asegurarPadre(ruta: string): string {
  return dirname(ruta);
}

function formatearLocalizadorParrafo(chunk: ChunkParaGeneracion): string | undefined {
  if (chunk.parrafoInicio !== undefined && chunk.parrafoFin !== undefined) {
    if (chunk.parrafoInicio === chunk.parrafoFin) return `párr. ${String(chunk.parrafoInicio)}`;
    return `párr. ${String(chunk.parrafoInicio)}-${String(chunk.parrafoFin)}`;
  }
  if (chunk.bloquePagina !== undefined) {
    const total = chunk.bloquesPagina !== undefined ? `/${String(chunk.bloquesPagina)}` : '';
    return `bloque ${String(chunk.bloquePagina)}${total}`;
  }
  return undefined;
}

function limpiarNombreFuente(nombre: string): string {
  const ext = extname(nombre);
  const sinExt = ext.length > 0 ? nombre.slice(0, -ext.length) : nombre;
  const sinPrefijo = sinExt.replace(/^\d+_full_\d+_/u, '').replace(/_esl-ES$/u, '');
  const normalizado = sinPrefijo.replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim();
  return normalizado.length > 0 ? normalizado : nombre;
}
