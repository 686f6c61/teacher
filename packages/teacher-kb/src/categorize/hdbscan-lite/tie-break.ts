/**
 * @module @uni-686f6c61/teacher-kb/categorize/hdbscan-lite/tie-break
 *
 * Política única de desempate para HDBSCAN-lite (ADR-016 v2).
 *
 * Determinismo bit a bit: si dos candidatos (aristas, pares) tienen la
 * misma distancia (dentro de tolerancia `EPS_TIE`), el desempate se
 * resuelve por:
 *   1. idxMin ascendente
 *   2. idxMax ascendente
 *
 * Centralizar esta política evita que `mst.ts` y `extract.ts` resuelvan
 * los ties de forma incoherente y rompan el determinismo.
 *
 */

/** Tolerancia para considerar dos distancias iguales. Fijada por arquitectura. */
export const EPS_TIE = 1e-12;

export interface Candidato {
  readonly distancia: number;
  readonly idxMin: number;
  readonly idxMax: number;
}

/**
 * Compara dos candidatos según la política única de desempate.
 *
 *   - Si |a.distancia - b.distancia| > EPS_TIE, gana la menor distancia.
 *   - Si la distancia empata, gana el de menor idxMin.
 *   - Si idxMin empata, gana el de menor idxMax.
 *   - Si todo empata, devuelve 0.
 *
 * @param a - Candidato A.
 * @param b - Candidato B.
 * @returns `-1` si A debe ir antes, `1` si B debe ir antes, `0` si empatan.
 */
export function compararCandidatos(a: Candidato, b: Candidato): -1 | 0 | 1 {
  const dif = a.distancia - b.distancia;
  if (dif < -EPS_TIE) return -1;
  if (dif > EPS_TIE) return 1;
  if (a.idxMin < b.idxMin) return -1;
  if (a.idxMin > b.idxMin) return 1;
  if (a.idxMax < b.idxMax) return -1;
  if (a.idxMax > b.idxMax) return 1;
  return 0;
}
