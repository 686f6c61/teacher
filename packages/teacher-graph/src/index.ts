/**
 * @module @uni-686f6c61/teacher-graph
 *
 * Grafo conceptual tipado: intra-tema (conceptos y sus relaciones dentro de
 * un tema) e inter-curso (prerequisitos detectados automáticamente entre
 * temas). Las aristas se infieren por overlap de términos y retrieval cruzado
 * sobre la base de conocimiento.
 *
 * Depende de `@uni-686f6c61/core` y de `@uni-686f6c61/teacher-kb`.
 *
 */

/** Nombre canónico del paquete. */
export const PACKAGE_NAME = '@uni-686f6c61/teacher-graph' as const;

/** Versión del paquete. */
export const PACKAGE_VERSION = '0.6.0' as const;

// Análisis estructural
export {
  cadenasPrereqProfundas,
  nodosHuerfanos,
  nodosSobreConectados,
} from './analisis.js';
// API pública (api.ts)
export {
  cargarGrafo,
  detectarCiclos,
  detectarCiclosFiltro,
  extraerGrafo,
  guardarGrafo,
  type OpcionesSvg,
  renderCurso,
  renderizarMermaid,
  renderizarSvg,
  renderTema,
} from './api.js';
// Mermaid escape (público para tests downstream)
export { escapeMermaidLabel } from './mermaid.js';
// Modelo de dominio
export type { AristaConcepto, AristaKind, Ciclo, Concepto, Grafo } from './model.js';
export {
  ARISTA_KINDS_VALIDOS,
  esArista,
  esConcepto,
  LIMITES,
  validarArista,
  validarConcepto,
  validarGrafo,
  validarIdRegex,
} from './model.js';

// Persistencia de bajo nivel (para tests y aplicaciones avanzadas)
export {
  type AristaPersistible,
  borrarGrafoTema,
  cargarAristasTema,
  cargarNodosTema,
  existeGrafoTema,
  insertarAristas,
  insertarNodos,
} from './store/concept-graph.js';

// Migración
export {
  aplicarMigracion008,
  sqlMigracion008,
  sqlRollbackMigracion008,
  VERSIONES_SCHEMA,
} from './store/migrations.js';
