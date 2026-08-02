/**
 * @module @uni-686f6c61/teacher-kb/ingest/parsers/pdf-ocr/quality/entropy
 *
 * Entropía Shannon a nivel de carácter, normalizada a `[0..1]`.
 *
 * El cálculo asume el alfabeto latino extendido (los caracteres no
 * aparecidos cuentan como frecuencia 0). El valor crudo se divide por
 * `log2(N)` donde `N` es el número de símbolos distintos vistos, de
 * forma que un texto perfectamente uniforme en `N` símbolos vale 1.
 *
 * Heurística usada por `quality/score.ts`:
 *
 * - Entropía muy baja (≤ 0.10): texto degenerado (ruido constante).
 * - Entropía muy alta (≥ 0.95): texto pseudoaleatorio (basura OCR).
 * - Entropía intermedia (0.45..0.85): texto natural en latín.
 *
 * Esta función no es un sustituto de un modelo de lenguaje; solo
 * descarta los dos extremos más obvios.
 */

export function entropiaShannon(texto: string): number {
  if (texto.length === 0) return 0;
  const conteos = new Map<string, number>();
  for (const c of texto) {
    conteos.set(c, (conteos.get(c) ?? 0) + 1);
  }
  if (conteos.size <= 1) return 0;
  const total = texto.length;
  let h = 0;
  for (const n of conteos.values()) {
    const p = n / total;
    h -= p * Math.log2(p);
  }
  const max = Math.log2(conteos.size);
  if (max === 0) return 0;
  return h / max;
}

/**
 * Penalización por exceso de caracteres no alfanuméricos. Tesseract sobre
 * páginas degradadas produce mucho símbolo `~`, `^`, `|`, etc. Un ratio
 * de no-alfanuméricos > 0.4 es un indicador fuerte de basura.
 */
export function ratioNoAlfanumerico(texto: string): number {
  if (texto.length === 0) return 0;
  let cuenta = 0;
  for (const c of texto) {
    // Letras latinas extendidas + dígitos + espacios habituales.
    if (!/[\p{L}\p{N}\s.,;:¿?¡!()'"«»\-—–]/u.test(c)) {
      cuenta++;
    }
  }
  return cuenta / texto.length;
}
