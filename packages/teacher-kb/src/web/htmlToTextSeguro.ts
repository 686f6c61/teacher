/**
 * @module @uni-686f6c61/teacher-kb/web/htmlToTextSeguro
 *
 * Wrapper aislante de `html-to-text@10.0.0` (ADR-036). Reglas:
 *   - Elimina `<script>`, `<style>`, `<iframe>`, `<noscript>`, `<svg>`,
 *     `<object>`, `<embed>`, `<form>`, `<input>`.
 *   - Sin imágenes, sin URLs absolutas como texto colateral.
 *   - Preserva jerarquía básica (h1-h6, p, li, ul, ol, blockquote, pre).
 *   - Trunca a `limiteCaracteres` con elipsis cuando se excede.
 *
 * Aislamiento: ningún consumidor del paquete importa `html-to-text`
 * directamente. Si la dep se sustituye (parse5 + extractor propio), solo
 * este fichero cambia.
 */

/// <reference path="./html-to-text.d.ts" />

import { convert } from 'html-to-text';

export interface OpcionesHtmlToText {
  /** Si se define, trunca el texto resultante. Defecto: sin truncado. */
  readonly limiteCaracteres?: number;
}

export function htmlToTextSeguro(html: string, opciones?: OpcionesHtmlToText): string {
  if (typeof html !== 'string' || html.length === 0) return '';
  const texto: string = convert(html, {
    wordwrap: false,
    preserveNewlines: false,
    selectors: [
      { selector: 'script', format: 'skip' },
      { selector: 'style', format: 'skip' },
      { selector: 'iframe', format: 'skip' },
      { selector: 'noscript', format: 'skip' },
      { selector: 'svg', format: 'skip' },
      { selector: 'object', format: 'skip' },
      { selector: 'embed', format: 'skip' },
      { selector: 'form', format: 'skip' },
      { selector: 'input', format: 'skip' },
      { selector: 'img', format: 'skip' },
      // Enlaces como solo texto (sin URL colateral).
      { selector: 'a', options: { ignoreHref: true } },
      // Encabezados sin transformación a mayúsculas; preservamos el
      // texto literal del autor (RAE: títulos en minúsculas).
      { selector: 'h1', options: { uppercase: false } },
      { selector: 'h2', options: { uppercase: false } },
      { selector: 'h3', options: { uppercase: false } },
      { selector: 'h4', options: { uppercase: false } },
      { selector: 'h5', options: { uppercase: false } },
      { selector: 'h6', options: { uppercase: false } },
    ],
    limits: {
      maxInputLength: 5_000_000,
    },
  });
  const limite = opciones?.limiteCaracteres;
  if (typeof limite === 'number' && texto.length > limite) {
    return `${texto.slice(0, limite)}…`;
  }
  return texto;
}
