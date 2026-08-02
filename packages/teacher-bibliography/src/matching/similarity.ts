/**
 * @module @uni-686f6c61/teacher-bibliography/matching/similarity
 *
 * Levenshtein O(min(m, n)) en memoria y helpers de normalización para la
 * coincidencia OpenAlex (D-5 del architecture, condición ninguna del
 * threat model — pero base del flujo de matching).
 *
 * Implementación propia (~30 LoC). Sin dependencias externas.
 *
 * `coincide(busqueda, candidato)` devuelve `true` cuando:
 *   1. levenshtein(normalizarTitulo(busqueda), normalizarTitulo(candidato)) ≤ 3
 *   2. y existe al menos un apellido en común (normalizado).
 *
 * Tolerante a typos (3 ediciones) pero no a títulos truncados.
 */

import type { MetadataReferencia } from '../tipos.js';

/**
 * Distancia de Levenshtein con array de dos filas (memoria O(min(m, n))).
 * Función pura.
 */
export function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  if (a.length === 0) return b.length;
  if (b.length === 0) return a.length;
  // Garantizamos que `corta` es la cadena menor para acotar memoria a O(min(m,n)).
  const [larga, corta] = a.length >= b.length ? [a, b] : [b, a];
  let filaPrev = new Array<number>(corta.length + 1);
  let filaActual = new Array<number>(corta.length + 1);
  for (let i = 0; i <= corta.length; i += 1) filaPrev[i] = i;
  for (let i = 1; i <= larga.length; i += 1) {
    filaActual[0] = i;
    for (let j = 1; j <= corta.length; j += 1) {
      const coste = larga.charAt(i - 1) === corta.charAt(j - 1) ? 0 : 1;
      const insertar = (filaActual[j - 1] ?? 0) + 1;
      const borrar = (filaPrev[j] ?? 0) + 1;
      const sustituir = (filaPrev[j - 1] ?? 0) + coste;
      filaActual[j] = Math.min(insertar, borrar, sustituir);
    }
    [filaPrev, filaActual] = [filaActual, filaPrev];
  }
  return filaPrev[corta.length] ?? 0;
}

/**
 * Pasa el título a minúsculas, quita diacríticos y signos de puntuación
 * (`.,;:!?¿¡-_()[]{}"'`+...), colapsa espacios múltiples y recorta
 * extremos. Resultado canónico para comparar con Levenshtein.
 */
export function normalizarTitulo(titulo: string): string {
  const sinDiacriticos = titulo.normalize('NFD').replace(/[̀-ͯ]/g, '');
  const limpio = sinDiacriticos
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return limpio;
}

/**
 * Extrae el primer apellido normalizado a partir de una cadena que puede
 * estar en formato "Apellido, Nombre" o "Nombre Apellido". Devuelve la
 * cadena en minúsculas sin diacríticos.
 */
export function apellidoDe(autor: string): string {
  const limpio = autor.trim();
  if (limpio.length === 0) return '';
  let principal: string;
  if (limpio.includes(',')) {
    principal = limpio.split(',')[0] ?? '';
  } else {
    const partes = limpio.split(/\s+/);
    principal = partes[partes.length - 1] ?? '';
  }
  return principal.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
}

/**
 * Decide si un resultado de OpenAlex coincide con una búsqueda por título
 * y autores. Implementa la regla D-5: distancia ≤ 3 sobre títulos
 * normalizados y al menos un apellido en común.
 */
export function coincide(
  busqueda: { readonly titulo: string; readonly autores: ReadonlyArray<string> },
  candidato: Pick<MetadataReferencia, 'titulo' | 'autores'>,
): boolean {
  const tituloBusqueda = normalizarTitulo(busqueda.titulo);
  const tituloCandidato = normalizarTitulo(candidato.titulo);
  if (levenshtein(tituloBusqueda, tituloCandidato) > 3) return false;
  const apellidosBusqueda = new Set(
    busqueda.autores.map((a) => apellidoDe(a)).filter((a) => a.length > 0),
  );
  for (const aut of candidato.autores) {
    if (apellidosBusqueda.has(apellidoDe(aut.apellido))) return true;
  }
  return false;
}
