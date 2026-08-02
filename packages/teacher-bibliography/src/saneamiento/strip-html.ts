/**
 * @module @uni-686f6c61/teacher-bibliography/saneamiento/strip-html
 *
 * Saneador TM2-17 (strip HTML) para campos textuales cacheados. Cumple la
 * condición 3 del threat model (TM-BIB-04): los campos `titulo`,
 * `autores[].apellido`, `journal`, etc. se sanean ANTES de guardar en la
 * caché — defensa en profundidad para que un consumidor downstream
 * (Markdown→HTML, web del curso) no convierta un título hostil en XSS.
 *
 * Comportamiento:
 *   1. Elimina `<script>...</script>` y `<style>...</style>` con su
 *      contenido (no se preserva el texto interior; es ruido al fin).
 *   2. Elimina cualquier otra etiqueta `<...>` conservando el texto que
 *      contiene.
 *   3. Decodifica las entidades HTML más comunes (`&amp;`, `&lt;`,
 *      `&gt;`, `&quot;`, `&#39;`, `&nbsp;`).
 *   4. Sustituye CR/LF/TAB por espacio.
 *   5. Colapsa espacios múltiples.
 *   6. Aplica longitud máxima (`limite`) con elipsis Unicode `…`.
 *
 * Función pura, sin I/O, sin estado.
 */

const ENTIDADES: ReadonlyArray<readonly [RegExp, string]> = [
  [/&amp;/g, '&'],
  [/&lt;/g, '<'],
  [/&gt;/g, '>'],
  [/&quot;/g, '"'],
  [/&#39;/g, "'"],
  [/&apos;/g, "'"],
  [/&nbsp;/g, ' '],
];

/**
 * Devuelve `entrada` con HTML eliminado, entidades decodificadas, control
 * chars sustituidos por espacio y, si `limite` se indica, recortado a
 * `limite` caracteres con elipsis.
 *
 * @param entrada Texto potencialmente hostil del proveedor externo.
 * @param limite Longitud máxima en caracteres (UTF-16). 0 = sin límite.
 */
export function stripHtml(entrada: string, limite = 0): string {
  if (entrada.length === 0) return '';
  // 1. Eliminar <script> y <style> con contenido.
  let limpio = entrada
    .replace(/<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi, '')
    .replace(/<style\b[^<]*(?:(?!<\/style>)<[^<]*)*<\/style>/gi, '');
  // 2. Eliminar el resto de tags `<...>` conservando texto interior.
  limpio = limpio.replace(/<[^>]*>/g, '');
  // 3. Decodificar entidades comunes.
  for (const [regex, char] of ENTIDADES) {
    limpio = limpio.replace(regex, char);
  }
  // 3.b Eliminar caracteres `<` y `>` residuales (defensa belt-and-braces).
  limpio = limpio.replace(/[<>]/g, '');
  // 4. CR/LF/TAB → espacio (TM-BIB-11: defensa anti-CRLF al cachear).
  limpio = limpio.replace(/[\r\n\t]+/g, ' ');
  // 5. Colapsar espacios múltiples.
  limpio = limpio.replace(/\s+/g, ' ').trim();
  // 6. Aplicar límite con elipsis.
  if (limite > 0 && limpio.length > limite) {
    return `${limpio.slice(0, limite - 1)}…`;
  }
  return limpio;
}

/**
 * Helpers de longitud máxima por campo (PRD §5 y threat model §3):
 * titulo ≤ 1024, autor (apellido o iniciales) ≤ 256, journal/editorial ≤ 512.
 */
export const LIMITES_CAMPOS = {
  titulo: 1024,
  autorApellido: 256,
  autorIniciales: 64,
  journal: 512,
  editorial: 512,
  abstract: 4096,
} as const;
