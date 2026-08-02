/**
 * @module @uni-686f6c61/teacher-kb/store/listar-chunks-asignatura
 *
 * Función pública `listarChunksAsignatura` (fase 11 F11-K parte 1).
 *
 * Cierra el gap que `/teacher:generate` arrastraba en F11-CLI: el
 * adaptador productivo necesitaba una API real para obtener los
 * chunks de una asignatura desde el store SQLite. Antes devolvía
 * `[]` siempre y el handler caía en `GEN_CHUNKS_VACIOS` en runtime.
 *
 * Contrato:
 *
 *   - Filtra por `chunks.asignatura_id` (HU-49). Si la columna es
 *     `NULL` (chunks legacy pre-migración 009), no aparecen.
 *   - Defaults: `maxChunks = 200`, `soloValidados = false`.
 *   - `soloValidados: true` excluye chunks con `needs_review = 1`.
 *   - Valida `asignaturaId` con la regex `^[a-zA-Z0-9_-]{1,64}$`
 *     (idéntica a `keystore.ts` HU-49). Defensa antes de tocar SQL.
 *   - Valida `maxChunks > 0`. Cualquier valor ≤ 0 lanza error tipado.
 *
 * SQL parametrizado: el `asignatura_id` se pasa por placeholder
 * (`?`), nunca como interpolación. Defensa contra SQL injection
 * de regalo (la regex ya lo bloquearía).
 *
 * El resultado se devuelve como `ChunkParaGeneracion[]`: forma
 * mínima que el paquete `teacher-generation` espera (`id`, `texto`,
 * `pagina?`, `temaSugerido?`). Si el chunk está vinculado a un tema
 * validado/propuesto en `topic_chunks`, `temaSugerido` usa ese título.
 * Si no, se infiere desde el PDF/fuente para que las citas humanas
 * sigan siendo útiles.
 */

import { basename, extname } from 'node:path';
import { CODIGOS_ERROR, ErrorTipado } from '@uni-686f6c61/core';
import type { Conexion } from './db.js';

const REGEX_ASIGNATURA_ID = /^[a-zA-Z0-9_-]{1,64}$/;
const MAX_CHUNKS_DEFECTO = 200;

/**
 * Forma mínima del chunk consumida por `teacher-generation`.
 * Es deliberadamente más pequeña que `RegistroChunk` para evitar
 * acoplar la generación al esquema interno de la BD.
 */
export interface ChunkParaGeneracion {
  readonly id: string;
  readonly texto: string;
  /** Subtipo del chunk (`text`, `figure_caption`, `code`, ...). */
  readonly contentType?: string;
  readonly pagina?: number;
  readonly temaSugerido?: string;
  readonly temaVinculado?: string;
  readonly fuenteTitulo?: string;
  readonly fuenteRuta?: string;
  readonly parrafoInicio?: number;
  readonly parrafoFin?: number;
  readonly bloquePagina?: number;
  readonly bloquesPagina?: number;
}

export interface OpcionesListarChunks {
  /** Máximo de chunks a devolver. Defecto 200. */
  readonly maxChunks?: number;
  /** Si `true`, excluye chunks con `needs_review = 1`. Defecto `false`. */
  readonly soloValidados?: boolean;
}

interface FilaChunkLista {
  readonly id: string;
  readonly content: string;
  readonly content_type: string | null;
  readonly page: number | null;
  readonly metadata_json: string;
  readonly source_title: string | null;
  readonly source_path: string | null;
  readonly topic_titles: string | null;
  readonly page_block_index: number | null;
  readonly page_block_count: number | null;
}

const SQL_BASE_TODOS = sqlListarChunks(false);
const SQL_BASE_VALIDADOS = sqlListarChunks(true);

function sqlListarChunks(soloValidados: boolean): string {
  const filtroValidados = soloValidados ? 'AND c.needs_review = 0' : '';
  return `
WITH base AS (
  SELECT
    c.id,
    c.content,
    c.content_type,
    c.page,
    c.metadata_json,
    c.source_id,
    c.chunk_idx,
    s.titulo AS source_title,
    s.ruta AS source_path,
    ROW_NUMBER() OVER (
      PARTITION BY c.source_id, COALESCE(c.page, -1)
      ORDER BY c.chunk_idx ASC, c.id ASC
    ) AS page_block_index,
    COUNT(*) OVER (
      PARTITION BY c.source_id, COALESCE(c.page, -1)
    ) AS page_block_count
  FROM chunks c
  LEFT JOIN sources s ON s.id = c.source_id
  WHERE c.asignatura_id = ?
  ${filtroValidados}
  ORDER BY c.id ASC
  LIMIT ?
)
SELECT
  b.id,
  b.content,
  b.content_type,
  b.page,
  b.metadata_json,
  b.source_title,
  b.source_path,
  b.page_block_index,
  b.page_block_count,
  GROUP_CONCAT(DISTINCT t.title) AS topic_titles
FROM base b
LEFT JOIN topic_chunks tc ON tc.chunk_id = b.id
LEFT JOIN topics t ON t.id = tc.topic_id
GROUP BY b.id
ORDER BY b.id ASC
`.trim();
}

/**
 * Lista los chunks de una asignatura para uso del generador de
 * ejercicios (F11-G1) o el corrector (F11-C1 cuando consume
 * contexto).
 *
 * Es `async` para futurabilidad (cifrado en reposo HU-48
 * eventualmente devolverá texto descifrado de forma asíncrona).
 * Hoy la implementación es síncrona internamente.
 */
export async function listarChunksAsignatura(
  conexion: Conexion,
  asignaturaId: string,
  opciones: OpcionesListarChunks = {},
): Promise<ReadonlyArray<ChunkParaGeneracion>> {
  validarAsignaturaId(asignaturaId);
  const maxChunks = opciones.maxChunks ?? MAX_CHUNKS_DEFECTO;
  validarMaxChunks(maxChunks);
  const soloValidados = opciones.soloValidados ?? false;

  const sql = soloValidados ? SQL_BASE_VALIDADOS : SQL_BASE_TODOS;
  const stmt = conexion.prepare(sql);
  const filas = stmt.all(asignaturaId, maxChunks) as ReadonlyArray<FilaChunkLista>;

  return filas.map((f) => {
    const metadata = parsearMetadataChunk(f.metadata_json);
    const temaVinculado = primerTituloTopic(f.topic_titles);
    const fuenteTitulo = inferirTituloFuente(f.source_title, f.source_path);
    const parrafoInicio =
      numeroMetadata(metadata, 'paragraphStart') ?? f.page_block_index ?? undefined;
    const parrafoFin = numeroMetadata(metadata, 'paragraphEnd') ?? parrafoInicio;
    const bloquePagina =
      numeroMetadata(metadata, 'pageBlockIndex') ?? f.page_block_index ?? undefined;
    const bloquesPagina =
      numeroMetadata(metadata, 'pageBlockCount') ?? f.page_block_count ?? undefined;
    const base: {
      id: string;
      texto: string;
      contentType?: string;
      pagina?: number;
      temaSugerido?: string;
      temaVinculado?: string;
      fuenteTitulo?: string;
      fuenteRuta?: string;
      parrafoInicio?: number;
      parrafoFin?: number;
      bloquePagina?: number;
      bloquesPagina?: number;
    } = {
      id: f.id,
      texto: f.content,
    };
    if (f.content_type !== null && f.content_type.trim().length > 0) {
      base.contentType = f.content_type;
    }
    if (f.page !== null) base.pagina = f.page;
    const temaSugerido = temaVinculado ?? fuenteTitulo;
    if (temaSugerido !== undefined) base.temaSugerido = temaSugerido;
    if (temaVinculado !== undefined) base.temaVinculado = temaVinculado;
    if (fuenteTitulo !== undefined) base.fuenteTitulo = fuenteTitulo;
    if (f.source_path !== null && f.source_path.trim().length > 0) base.fuenteRuta = f.source_path;
    if (parrafoInicio !== undefined) base.parrafoInicio = parrafoInicio;
    if (parrafoFin !== undefined) base.parrafoFin = parrafoFin;
    if (bloquePagina !== undefined) base.bloquePagina = bloquePagina;
    if (bloquesPagina !== undefined) base.bloquesPagina = bloquesPagina;
    return base;
  });
}

function inferirTituloFuente(titulo: string | null, ruta: string | null): string | undefined {
  const directo = titulo?.trim();
  if (directo !== undefined && directo.length > 0) return limpiarNombreFuente(directo);
  if (ruta === null || ruta.trim().length === 0) return undefined;
  return limpiarNombreFuente(basename(ruta));
}

function limpiarNombreFuente(nombre: string): string {
  const ext = extname(nombre);
  const sinExt = ext.length > 0 ? nombre.slice(0, -ext.length) : nombre;
  const sinPrefijo = sinExt.replace(/^\d+_full_\d+_/u, '').replace(/_esl-ES$/u, '');
  const normalizado = sinPrefijo.replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim();
  return normalizado.length > 0 ? normalizado : nombre;
}

function primerTituloTopic(topicTitles: string | null): string | undefined {
  if (topicTitles === null || topicTitles.trim().length === 0) return undefined;
  const [primero] = topicTitles
    .split(',')
    .map((t) => t.trim())
    .filter((t) => t.length > 0);
  return primero;
}

function parsearMetadataChunk(json: string): Record<string, unknown> {
  try {
    const parsed = JSON.parse(json) as unknown;
    if (parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  } catch {
    // Metadata corrupta o legacy: ignoramos y usamos los fallbacks SQL.
  }
  return {};
}

function numeroMetadata(
  metadata: Readonly<Record<string, unknown>>,
  clave: string,
): number | undefined {
  const valor = metadata[clave];
  return Number.isInteger(valor) && typeof valor === 'number' && valor > 0 ? valor : undefined;
}

function validarAsignaturaId(asignaturaId: string): void {
  if (!REGEX_ASIGNATURA_ID.test(asignaturaId)) {
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.KB_VALIDATION_ASIGNATURA_ID_INVALIDO,
      mensaje:
        'asignaturaId fuera del formato permitido (regex ^[a-zA-Z0-9_-]{1,64}$). Defensa contra shell injection y AAD swap.',
      metadatos: { campo: 'asignaturaId', valor: asignaturaId },
    });
  }
}

function validarMaxChunks(maxChunks: number): void {
  if (!Number.isInteger(maxChunks) || maxChunks <= 0 || maxChunks > 10000) {
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.KB_VALIDATION_ASIGNATURA_ID_INVALIDO,
      mensaje: `maxChunks debe ser un entero positivo (recibido: ${String(maxChunks)}). Cota dura 10000.`,
      metadatos: { campo: 'maxChunks', valor: maxChunks },
    });
  }
}
