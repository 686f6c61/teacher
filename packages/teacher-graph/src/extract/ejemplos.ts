/**
 * @module @uni-686f6c61/teacher-graph/extract/ejemplos
 *
 * Detector heurístico de aristas `kind='ejemplo_de'`. Marcadores:
 *
 *   - "X es un ejemplo de Y"
 *   - "por ejemplo, X" (sin par claro: candidato genérico, descartado)
 *
 * Solo emite aristas cuando el patrón captura source Y target.
 */

import type { AristaConcepto } from '../model.js';
import type { ChunkConTexto } from './tipos.js';

const PATRON_ES_EJEMPLO_DE =
  /\b([A-Za-zÁÉÍÓÚáéíóúÑñ][\wÁÉÍÓÚáéíóúÑñ -]{2,40}?)\s+es\s+un\s+ejemplo\s+de\s+([A-Za-zÁÉÍÓÚáéíóúÑñ][\wÁÉÍÓÚáéíóúÑñ -]{2,40}?)\b/giu;

function slug(label: string): string {
  return label
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
}

/** Detecta aristas `kind='ejemplo_de'`. */
export function detectarEjemplos(
  chunks: ReadonlyArray<ChunkConTexto>,
): ReadonlyArray<AristaConcepto> {
  const out: AristaConcepto[] = [];
  for (const chunk of chunks) {
    const coincidencias = [...chunk.contenido.matchAll(PATRON_ES_EJEMPLO_DE)];
    for (const captura of coincidencias) {
      const grupoA = captura[1];
      const grupoB = captura[2];
      if (grupoA === undefined || grupoB === undefined) continue;
      const source = slug(grupoA);
      const target = slug(grupoB);
      if (source.length === 0 || target.length === 0 || source === target) continue;
      out.push({ source, target, kind: 'ejemplo_de', score: 1 });
    }
  }
  return out;
}
