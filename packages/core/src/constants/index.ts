/**
 * @module @uni-686f6c61/core/constants
 *
 * Constantes compartidas del monorepo: tipos MIME soportados por el
 * pipeline de ingesta y versión del schema de tipos.
 *
 * Cualquier paquete que necesite saber qué MIME admite el sistema
 * o qué versión de tipos consume debe leer estas constantes (HU-18).
 *
 */

/**
 * Lista cerrada de tipos MIME que el pipeline acepta como fuentes de
 * conocimiento. Cualquier extensión obliga a tocar este fichero y a
 * revisar el contrato de los paquetes consumidores.
 */
export const MIME_SOPORTADOS: ReadonlyArray<string> = [
  'application/pdf',
  'image/jpeg',
  'image/png',
  'text/markdown',
  'text/plain',
  'text/x-yaml',
  'text/calendar',
  'application/x-ipynb+json',
] as const;

/**
 * Comprueba si un tipo MIME está en la lista de los aceptados por el pipeline.
 *
 * @param mime - Tipo MIME a comprobar, ej. `"application/pdf"`.
 * @returns `true` si el MIME está soportado.
 *
 * @example
 * esMimeSoportado('application/pdf'); // true
 * esMimeSoportado('video/mp4');       // false
 */
export function esMimeSoportado(mime: string): boolean {
  return MIME_SOPORTADOS.includes(mime);
}

/**
 * Versión del esquema de tipos del dominio (`Tema`, `Sesion`,
 * `Manifiesto`, etc.). Independiente de la versión del schema Zod de
 * `course.config.yml` (que vive en `ProfesorConfig.schema_version`).
 */
export const SCHEMA_VERSION_TIPOS = '1.0' as const;
