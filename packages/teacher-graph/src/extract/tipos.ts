/**
 * @module @uni-686f6c61/teacher-graph/extract/tipos
 *
 * Tipos compartidos por los detectores heurísticos. Un `ChunkConTexto`
 * representa una unidad mínima de texto del tema con un id estable. Los
 * detectores son funciones puras que reciben esta lista y devuelven
 * aristas o conceptos candidatos.
 */

export interface ChunkConTexto {
  readonly id: string;
  readonly contenido: string;
}
