/**
 * @module @uni-686f6c61/teacher/lib/sugerencias
 *
 * Sugerencias de comandos parecidos ("¿quisiste decir...?") para errores
 * de tecleo (auditoría 2026-06, hallazgo D-10). Distancia de Levenshtein
 * acotada: con 44 comandos el coste es despreciable.
 */

/** Umbral máximo de distancia para considerar dos nombres "parecidos". */
const DISTANCIA_MAXIMA = 3;

/**
 * Devuelve el candidato más parecido a la entrada, o `undefined` si
 * ninguno queda a distancia razonable (proporcional a la longitud).
 */
export function sugerirParecido(
  entrada: string,
  candidatos: ReadonlyArray<string>,
): string | undefined {
  const limpia = entrada.trim().toLocaleLowerCase('es');
  if (limpia.length < 2) return undefined;
  let mejor: { candidato: string; distancia: number } | undefined;
  for (const candidato of candidatos) {
    const d = levenshtein(limpia, candidato.toLocaleLowerCase('es'));
    if (mejor === undefined || d < mejor.distancia) {
      mejor = { candidato, distancia: d };
    }
  }
  if (mejor === undefined) return undefined;
  // Cota adaptativa: para nombres cortos exigimos más cercanía.
  const cota = Math.min(DISTANCIA_MAXIMA, Math.max(1, Math.floor(limpia.length / 3)));
  return mejor.distancia <= cota ? mejor.candidato : undefined;
}

function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;
  let fila = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) {
    const nueva = [i];
    for (let j = 1; j <= n; j++) {
      const coste = a[i - 1] === b[j - 1] ? 0 : 1;
      nueva.push(Math.min((nueva[j - 1] ?? 0) + 1, (fila[j] ?? 0) + 1, (fila[j - 1] ?? 0) + coste));
    }
    fila = nueva;
  }
  return fila[n] ?? Number.MAX_SAFE_INTEGER;
}
