/**
 * @module @uni-686f6c61/teacher-graph/extract/contrastes
 *
 * Detector heurístico de aristas `kind='contrasta_con'`. Marcadores:
 *
 *   - "X, a diferencia de Y, ..."
 *   - "X contrasta con Y"
 *   - "X frente a Y"
 */

import type { AristaConcepto } from '../model.js';
import type { ChunkConTexto } from './tipos.js';

const PATRON_A_DIFERENCIA_DE =
  /\b([A-Za-zÁÉÍÓÚáéíóúÑñ][\wÁÉÍÓÚáéíóúÑñ -]{2,40}?)[,]?\s+a\s+diferencia\s+de\s+([A-Za-zÁÉÍÓÚáéíóúÑñ][\wÁÉÍÓÚáéíóúÑñ -]{2,40}?)\b/giu;
const PATRON_CONTRASTA_CON =
  /\b([A-Za-zÁÉÍÓÚáéíóúÑñ][\wÁÉÍÓÚáéíóúÑñ -]{2,40}?)\s+contrasta\s+con\s+([A-Za-zÁÉÍÓÚáéíóúÑñ][\wÁÉÍÓÚáéíóúÑñ -]{2,40}?)\b/giu;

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

/** Detecta aristas `kind='contrasta_con'`. */
export function detectarContrastes(
  chunks: ReadonlyArray<ChunkConTexto>,
): ReadonlyArray<AristaConcepto> {
  const out: AristaConcepto[] = [];
  for (const chunk of chunks) {
    for (const patron of [PATRON_A_DIFERENCIA_DE, PATRON_CONTRASTA_CON]) {
      const coincidencias = [...chunk.contenido.matchAll(patron)];
      for (const captura of coincidencias) {
        const grupoA = captura[1];
        const grupoB = captura[2];
        if (grupoA === undefined || grupoB === undefined) continue;
        const source = slug(grupoA);
        const target = slug(grupoB);
        if (source.length === 0 || target.length === 0 || source === target) continue;
        out.push({ source, target, kind: 'contrasta_con', score: 1 });
      }
    }
  }
  return out;
}
