/**
 * @module @uni-686f6c61/teacher-kb/ingest/parsers/pdf-ocr/quality/word-lists/en
 *
 * Wrapper sobre `an-array-of-english-words@2.0.0` (MIT). Devuelve un
 * `Set` para lookup O(1) y memoiza la lectura.
 */

let cache: ReadonlySet<string> | undefined;

export async function cargarPalabrasEn(): Promise<ReadonlySet<string>> {
  if (cache !== undefined) return cache;
  const mod = (await import('an-array-of-english-words')) as
    | { default?: ReadonlyArray<string> }
    | ReadonlyArray<string>;
  const lista: ReadonlyArray<string> = Array.isArray(mod)
    ? mod
    : ((mod as { default?: ReadonlyArray<string> }).default ?? []);
  const set = new Set(lista.map((p) => p.toLowerCase()));
  cache = set;
  return set;
}

/** Override de la caché para tests. */
export function _establecerCacheEnTest(valor: ReadonlySet<string> | undefined): void {
  cache = valor;
}
