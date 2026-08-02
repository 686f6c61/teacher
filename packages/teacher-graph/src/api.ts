/**
 * @module @uni-686f6c61/teacher-graph/api
 *
 * Superficie pública del paquete. Re-exporta las funciones principales
 * para que los consumidores tengan un único punto de entrada estable.
 *
 */

export { detectarCiclos, detectarCiclosFiltro } from './ciclos.js';
export { extraerGrafo } from './extract/index.js';
export { renderCurso, renderizarMermaid, renderTema } from './mermaid.js';
export { cargarGrafo, guardarGrafo } from './persistencia.js';
export type { OpcionesSvg } from './render-svg.js';
export { renderizarSvg } from './render-svg.js';
