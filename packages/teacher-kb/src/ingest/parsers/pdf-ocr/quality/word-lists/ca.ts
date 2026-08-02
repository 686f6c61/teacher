/**
 * @module @uni-686f6c61/teacher-kb/ingest/parsers/pdf-ocr/quality/word-lists/ca
 *
 * Wrapper sobre la lista embebida de catalán (CC0). A diferencia de los
 * wrappers `es` y `en` no carga un módulo externo: la lista está
 * embebida en `diccionario-catalan.ts`.
 */

import { cargarPalabrasCa as cargar } from '../../diccionario-catalan.js';

export async function cargarPalabrasCa(): Promise<ReadonlySet<string>> {
  return cargar();
}
