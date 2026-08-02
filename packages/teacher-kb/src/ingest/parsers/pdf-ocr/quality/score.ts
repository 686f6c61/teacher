/**
 * @module @uni-686f6c61/teacher-kb/ingest/parsers/pdf-ocr/quality/score
 *
 * Puntuación combinada de calidad para una página OCR.
 *
 * Combina tres señales:
 *
 * 1. Entropía Shannon normalizada (`0.45..0.85` → ideal).
 * 2. Ratio de caracteres no alfanuméricos (penaliza > 0.4).
 * 3. Proporción de palabras del idioma dominante presentes en
 *    diccionario.
 *
 * Calidad final = `0.6 * dictRatio + 0.3 * fEntropia + 0.1 * fLimpieza`
 * donde:
 *
 * - `fEntropia ∈ [0..1]` máximo en `0.65` y cero en `0` y `1`.
 * - `fLimpieza = max(0, 1 - 2.5 * ratioNoAlfanumerico)`.
 *
 * Umbral por defecto: 0.60. Por debajo → `needs_review`.
 */

import type { EstadoCalidadPagina, IdiomaOcr } from '../tipos.js';
import { entropiaShannon, ratioNoAlfanumerico } from './entropy.js';
import { detectarIdioma } from './language-detect.js';

export const UMBRAL_CALIDAD_DEFECTO = 0.6;

export interface PuntuacionPagina {
  readonly calidad: number;
  readonly estado: EstadoCalidadPagina;
  readonly idioma: IdiomaOcr;
  readonly senales: Readonly<{
    entropia: number;
    ratioNoAlfanumerico: number;
    dictRatio: number;
  }>;
}

export interface ArgsPuntuar {
  readonly texto: string;
  readonly umbral?: number;
  readonly diccionarios?: Readonly<{
    es?: ReadonlySet<string>;
    en?: ReadonlySet<string>;
    ca?: ReadonlySet<string>;
  }>;
}

function curvaEntropia(h: number): number {
  // Pico en 0.65; cero en 0 y 1. Forma triangular suave.
  if (h <= 0 || h >= 1) return 0;
  const centro = 0.65;
  const distancia = Math.abs(h - centro);
  // Normalizamos: a 0.35 de distancia (h=0.30 o h=1) cae a 0.
  const f = 1 - Math.min(1, distancia / 0.35);
  return f;
}

export async function puntuarPagina(args: ArgsPuntuar): Promise<PuntuacionPagina> {
  const texto = args.texto;
  const umbral = args.umbral ?? UMBRAL_CALIDAD_DEFECTO;
  // Cortocircuito: texto vacío o solo espacios → calidad 0 y
  // needs_review. Evita que la limpieza (1 - 2.5*0 = 1) infle la nota.
  if (texto.trim() === '') {
    return {
      calidad: 0,
      estado: 'needs_review',
      idioma: 'unknown',
      senales: { entropia: 0, ratioNoAlfanumerico: 0, dictRatio: 0 },
    };
  }
  const entropia = entropiaShannon(texto);
  const rna = ratioNoAlfanumerico(texto);
  const deteccion = await detectarIdioma(
    texto,
    args.diccionarios !== undefined ? { diccionarios: args.diccionarios } : {},
  );
  const idioma = deteccion.idioma;
  const dictRatio = idioma === 'unknown' ? 0 : deteccion.proporciones[idioma];
  const fEntropia = curvaEntropia(entropia);
  const fLimpieza = Math.max(0, 1 - 2.5 * rna);
  const calidad = 0.6 * dictRatio + 0.3 * fEntropia + 0.1 * fLimpieza;
  const calidadAcotada = Math.max(0, Math.min(1, calidad));
  const estado: EstadoCalidadPagina = calidadAcotada >= umbral ? 'ok' : 'needs_review';
  return {
    calidad: calidadAcotada,
    estado,
    idioma,
    senales: {
      entropia,
      ratioNoAlfanumerico: rna,
      dictRatio,
    },
  };
}
