/**
 * @module @uni-686f6c61/teacher-embeddings-router/backends/transformers-local
 *
 * Backend local con `@huggingface/transformers@4.2.0` (ADR-012).
 *
 * Whitelist estricta (ADR-012 v1.1, cierre TM1-07): solo se permite
 * descargar y ejecutar uno de estos tres model ids:
 *
 *   Xenova/paraphrase-multilingual-MiniLM-L12-v2
 *   Xenova/bge-m3
 *   Xenova/jina-embeddings-v2-base-code
 *
 * Cualquier otro id se rechaza al construir el backend con
 * `ErrorTipado(EMB_MODELO_NO_PERMITIDO)` —antes de tocar la red ni
 * disco.
 *
 */

import { CODIGOS_ERROR, ErrorTipado } from '@uni-686f6c61/core';
import type {
  ArgsEmbeddear,
  BackendEmbeddings,
  BackendEmbeddingsId,
  RespuestaEmbeddings,
} from './base.js';
import { MODELOS_TRANSFORMERS_LOCAL_PERMITIDOS } from './whitelist.js';

const MAPA_ID: ReadonlyMap<string, BackendEmbeddingsId> = new Map([
  ['Xenova/paraphrase-multilingual-MiniLM-L12-v2', 'paraphrase-multilingual-MiniLM-L12-v2'],
  ['Xenova/bge-m3', 'bge-m3'],
  // bge-m3 también lo soporta esta ruta, pero el id canónico se mantiene.
]);

export interface OpcionesTransformersLocal {
  readonly modelo: string;
  /** Inyectable para tests: un mock que evita la descarga real del modelo. */
  readonly pipelineFactory?: (
    tarea: 'feature-extraction',
    modelo: string,
  ) => Promise<PipelineExtractor>;
}

/** Subconjunto del extractor: callable que devuelve un tensor con `.data` y `.dims`. */
export type PipelineExtractor = (
  texto: ReadonlyArray<string>,
  opciones: { pooling: 'mean'; normalize: boolean },
) => Promise<{ data: Float32Array | number[]; dims: number[] }>;

function verificarWhitelist(modelo: string): void {
  if (!MODELOS_TRANSFORMERS_LOCAL_PERMITIDOS.has(modelo)) {
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.EMB_MODELO_NO_PERMITIDO,
      mensaje:
        `El modelo "${modelo}" no está en la whitelist de Transformers.js. ` +
        'Permitidos: ' +
        [...MODELOS_TRANSFORMERS_LOCAL_PERMITIDOS].join(', '),
      metadatos: { modelo, permitidos: [...MODELOS_TRANSFORMERS_LOCAL_PERMITIDOS] },
    });
  }
}

async function pipelineOficial(
  tarea: 'feature-extraction',
  modelo: string,
): Promise<PipelineExtractor> {
  let mod: { pipeline?: (t: string, m: string) => Promise<PipelineExtractor> };
  try {
    mod = (await import('@huggingface/transformers')) as typeof mod;
  } catch (causa: unknown) {
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.EMB_PROVEEDOR_FALLO,
      mensaje:
        'El backend local transformers-local requiere el extra opcional ' +
        '`@huggingface/transformers`. Instálalo junto a teacher o cambia a ' +
        'un backend remoto de embeddings.',
      metadatos: {
        proveedor: 'transformers-local',
        paqueteOpcional: '@huggingface/transformers',
      },
      causa,
    });
  }
  if (mod.pipeline === undefined) {
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.EMB_PROVEEDOR_FALLO,
      mensaje: 'No se ha podido cargar @huggingface/transformers',
      metadatos: { proveedor: 'transformers-local' },
    });
  }
  return mod.pipeline(tarea, modelo);
}

export function crearBackendTransformersLocal(
  opciones: OpcionesTransformersLocal,
): BackendEmbeddings {
  verificarWhitelist(opciones.modelo);
  const factory = opciones.pipelineFactory ?? pipelineOficial;
  let extractorPromesa: Promise<PipelineExtractor> | undefined;
  function obtenerExtractor(): Promise<PipelineExtractor> {
    if (extractorPromesa === undefined) {
      extractorPromesa = factory('feature-extraction', opciones.modelo);
    }
    return extractorPromesa;
  }

  const idCanonico: BackendEmbeddingsId =
    MAPA_ID.get(opciones.modelo) ?? 'paraphrase-multilingual-MiniLM-L12-v2';
  const ventanaChars = VENTANA_CHARS_POR_MODELO.get(opciones.modelo) ?? VENTANA_CHARS_DEFECTO;
  return {
    id: idCanonico,
    familias: ['text', 'code'],
    async embeddear(args: ArgsEmbeddear): Promise<RespuestaEmbeddings> {
      const extractor = await obtenerExtractor();
      // V-1 (auditoría 2026-06): el tokenizador trunca en silencio los
      // textos que exceden la ventana del modelo (128 tokens en MiniLM),
      // dejando invisible para la búsqueda el final de cada chunk. Se
      // trocea cada texto largo en ventanas que sí caben y se agrega el
      // vector medio (renormalizado) de sus ventanas.
      const planes = args.textos.map((texto) => trocearPorVentana(texto, ventanaChars));
      const ventanas = planes.flat();
      const salida = await extractor(ventanas, { pooling: 'mean', normalize: true });
      const dims = salida.dims;
      const dim = dims[dims.length - 1] ?? 0;
      const data = Array.from(salida.data) as number[];
      const vectoresVentana: number[][] = [];
      const totalVectores = data.length / dim;
      for (let i = 0; i < totalVectores; i++) {
        vectoresVentana.push(data.slice(i * dim, (i + 1) * dim));
      }
      const vectores: number[][] = [];
      let cursor = 0;
      for (const plan of planes) {
        const propios = vectoresVentana.slice(cursor, cursor + plan.length);
        cursor += plan.length;
        vectores.push(agregarVectores(propios, dim));
      }
      return {
        vectores,
        modelo: opciones.modelo,
        dim,
        generadoEn: new Date().toISOString(),
        familia: args.familia,
        proveedor: idCanonico,
      };
    },
  };
}

/**
 * Ventana máxima en caracteres por modelo. Aproximación conservadora:
 * el español ronda 3,5-4 caracteres por token.
 *
 *   - MiniLM L12 v2: max_seq_length = 128 tokens -> ~440 caracteres.
 *   - bge-m3 y jina-v2: 8192 tokens -> sin troceo práctico (24k chars).
 */
const VENTANA_CHARS_POR_MODELO: ReadonlyMap<string, number> = new Map([
  ['Xenova/paraphrase-multilingual-MiniLM-L12-v2', 440],
  ['Xenova/bge-m3', 24_000],
  ['Xenova/jina-embeddings-v2-base-code', 24_000],
]);
const VENTANA_CHARS_DEFECTO = 440;
const SOLAPE_VENTANA_CHARS = 60;

/**
 * Trocea un texto en ventanas de como máximo `maxChars` con solape,
 * cortando en frontera de palabra cuando es posible. Un texto que cabe
 * entero se devuelve tal cual (sin coste extra).
 */
function trocearPorVentana(texto: string, maxChars: number): string[] {
  if (texto.length <= maxChars) return [texto];
  const ventanas: string[] = [];
  let inicio = 0;
  while (inicio < texto.length) {
    let fin = Math.min(inicio + maxChars, texto.length);
    if (fin < texto.length) {
      const ultimoEspacio = texto.lastIndexOf(' ', fin);
      if (ultimoEspacio > inicio + Math.floor(maxChars / 2)) fin = ultimoEspacio;
    }
    ventanas.push(texto.slice(inicio, fin));
    if (fin >= texto.length) break;
    inicio = Math.max(fin - SOLAPE_VENTANA_CHARS, inicio + 1);
  }
  return ventanas;
}

/** Media de los vectores de ventana, renormalizada a norma 1. */
function agregarVectores(vectores: ReadonlyArray<ReadonlyArray<number>>, dim: number): number[] {
  const primero = vectores[0];
  if (vectores.length === 1 && primero !== undefined) return [...primero];
  const media = new Array<number>(dim).fill(0);
  for (const v of vectores) {
    for (let j = 0; j < dim; j++) media[j] = (media[j] ?? 0) + (v[j] ?? 0);
  }
  let suma = 0;
  for (let j = 0; j < dim; j++) {
    media[j] = (media[j] ?? 0) / vectores.length;
    suma += (media[j] ?? 0) * (media[j] ?? 0);
  }
  const norma = Math.sqrt(suma);
  if (norma > 0) {
    for (let j = 0; j < dim; j++) media[j] = (media[j] ?? 0) / norma;
  }
  return media;
}
