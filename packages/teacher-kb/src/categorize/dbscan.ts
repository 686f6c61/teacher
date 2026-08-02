/**
 * @module @uni-686f6c61/teacher-kb/categorize/dbscan
 *
 * Barrel del adaptador DBSCAN (ADR-016 v2). La implementación real vive
 * en `categorize/dbscan/dbscan.ts` y carga `density-clustering@1.3.0`
 * dinámicamente.
 */

export type { ParametrosDbscan, PuntoDbscan, SalidaDbscan } from './dbscan/dbscan.js';
export { clusterizarDbscan } from './dbscan/dbscan.js';
