/**
 * @module @uni-686f6c61/teacher-kb/ingest/parsers/pdf-ocr/quality/language-detect
 *
 * Detección de idioma por porcentaje de palabras presentes en los
 * diccionarios `es`, `en` y `ca`. No usa modelos n-gram ni redes: solo
 * cuenta solapamiento contra el vocabulario.
 *
 * Algoritmo:
 *
 * 1. Tokeniza el texto en palabras alfabéticas (ignora dígitos y
 *    puntuación).
 * 2. Para cada idioma, calcula la proporción de tokens encontrados en
 *    su diccionario.
 * 3. Devuelve el idioma con mayor proporción, siempre que supere un
 *    suelo mínimo (`UMBRAL_DETECCION_MINIMO`). Si todas caen por
 *    debajo, devuelve `'unknown'`.
 *
 * Empates: prioridad alfabética `ca > en > es` para reproducibilidad.
 * El sesgo en empates es irrelevante en la práctica porque el solape
 * entre idiomas es bajo en textos universitarios de ≥ 100 caracteres.
 */

import type { IdiomaOcr } from '../tipos.js';
import { cargarPalabrasCa } from './word-lists/ca.js';
import { cargarPalabrasEn } from './word-lists/en.js';
import { cargarPalabrasEs } from './word-lists/es.js';

export const UMBRAL_DETECCION_MINIMO = 0.1;

export interface ResultadoDeteccion {
  readonly idioma: IdiomaOcr;
  readonly proporciones: Readonly<{
    es: number;
    en: number;
    ca: number;
  }>;
  /** Tokens contados (palabras alfabéticas, no espacios). */
  readonly totalTokens: number;
}

function tokenizar(texto: string): ReadonlyArray<string> {
  const tokens: string[] = [];
  for (const m of texto.toLowerCase().matchAll(/[\p{L}]+/gu)) {
    if (m[0].length >= 2) tokens.push(m[0]);
  }
  return tokens;
}

function proporcion(tokens: ReadonlyArray<string>, diccionario: ReadonlySet<string>): number {
  if (tokens.length === 0) return 0;
  let aciertos = 0;
  for (const t of tokens) {
    if (diccionario.has(t)) aciertos++;
  }
  return aciertos / tokens.length;
}

export interface ArgsDeteccion {
  /** Diccionarios inyectables para tests. */
  readonly diccionarios?: Readonly<{
    es?: ReadonlySet<string>;
    en?: ReadonlySet<string>;
    ca?: ReadonlySet<string>;
  }>;
}

export async function detectarIdioma(
  texto: string,
  args: ArgsDeteccion = {},
): Promise<ResultadoDeteccion> {
  const dic = args.diccionarios ?? {};
  const [es, en, ca] = await Promise.all([
    dic.es !== undefined ? Promise.resolve(dic.es) : cargarPalabrasEs(),
    dic.en !== undefined ? Promise.resolve(dic.en) : cargarPalabrasEn(),
    dic.ca !== undefined ? Promise.resolve(dic.ca) : cargarPalabrasCa(),
  ]);
  const tokens = tokenizar(texto);
  const pEs = proporcion(tokens, es);
  const pEn = proporcion(tokens, en);
  const pCa = proporcion(tokens, ca);
  // Selección con prioridad alfabética en caso de empate (ca > en > es).
  const candidatos: ReadonlyArray<{ id: IdiomaOcr; p: number }> = [
    { id: 'ca', p: pCa },
    { id: 'en', p: pEn },
    { id: 'es', p: pEs },
  ];
  let ganadorId: IdiomaOcr = 'ca';
  let ganadorP = pCa;
  for (const c of candidatos) {
    if (c.p > ganadorP) {
      ganadorId = c.id;
      ganadorP = c.p;
    }
  }
  const idioma: IdiomaOcr = ganadorP >= UMBRAL_DETECCION_MINIMO ? ganadorId : 'unknown';
  return {
    idioma,
    proporciones: { es: pEs, en: pEn, ca: pCa },
    totalTokens: tokens.length,
  };
}
