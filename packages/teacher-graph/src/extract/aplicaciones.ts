/**
 * @module @uni-686f6c61/teacher-graph/extract/aplicaciones
 *
 * Detector heurístico de aristas `kind='aplicacion_de'`. Marcadores:
 *
 *   - "X se aplica en Y"
 *   - "aplicación de X en Y"
 */

import type { AristaConcepto } from '../model.js';
import type { ChunkConTexto } from './tipos.js';

const PATRON_SE_APLICA_EN =
  /\b([A-Za-zÁÉÍÓÚáéíóúÑñ][\wÁÉÍÓÚáéíóúÑñ -]{2,40}?)\s+se\s+aplica\s+en\s+([A-Za-zÁÉÍÓÚáéíóúÑñ][\wÁÉÍÓÚáéíóúÑñ -]{2,40}?)\b/giu;
const PATRON_APLICACION_DE =
  /\baplicaci[oó]n\s+de\s+([A-Za-zÁÉÍÓÚáéíóúÑñ][\wÁÉÍÓÚáéíóúÑñ -]{2,40}?)\s+en\s+([A-Za-zÁÉÍÓÚáéíóúÑñ][\wÁÉÍÓÚáéíóúÑñ -]{2,40}?)\b/giu;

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

/** Detecta aristas `kind='aplicacion_de'`. */
export function detectarAplicaciones(
  chunks: ReadonlyArray<ChunkConTexto>,
): ReadonlyArray<AristaConcepto> {
  const out: AristaConcepto[] = [];
  for (const chunk of chunks) {
    for (const patron of [PATRON_SE_APLICA_EN, PATRON_APLICACION_DE]) {
      const coincidencias = [...chunk.contenido.matchAll(patron)];
      for (const captura of coincidencias) {
        const grupoA = captura[1];
        const grupoB = captura[2];
        if (grupoA === undefined || grupoB === undefined) continue;
        const source = slug(grupoA);
        const target = slug(grupoB);
        if (source.length === 0 || target.length === 0 || source === target) continue;
        out.push({ source, target, kind: 'aplicacion_de', score: 1 });
      }
    }
  }
  return out;
}
