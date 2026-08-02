/**
 * @module @uni-686f6c61/teacher/lib/env
 *
 * Lectura de presencia de claves de API desde `process.env`.
 *
 * Reglas críticas (TM-SLASH-03):
 *  - **Nunca** se devuelve el valor de una clave.
 *  - **Nunca** se enmascara el valor (`sk-...***`): solo `OK` | `ausente`.
 *  - **Nunca** se escribe el valor en disco, log, telemetria o stack trace.
 *
 * Las claves de API solo viven en `process.env`. Si un paquete hijo
 * necesita el valor, lo lee él mismo desde `process.env`.
 */

/**
 * Lista cerrada de claves de API conocidas por la suite.
 *
 * Fase 10 B5 (cierre TD-CRED-01): la clave canónica de Google es
 * `GOOGLE_API_KEY`. El nombre alternativo `GEMINI_API_KEY` (usado por
 * la documentación de Google AI Studio) NO está en la lista canónica,
 * pero se reconoce como fallback con advertencia en el descubridor y el
 * adaptador vision (ver TD-UX-GEMINI-WARN-01).
 */
export const CLAVES_API_CONOCIDAS = [
  'ANTHROPIC_API_KEY',
  'OPENAI_API_KEY',
  'GOOGLE_API_KEY',
  'NAN_API_KEY',
  'VOYAGE_API_KEY',
  'OLLAMA_API_KEY',
] as const;

export type ClaveApi = (typeof CLAVES_API_CONOCIDAS)[number];

/** Estado posible de una clave. Sin enmascarado, sin valor parcial. */
export type EstadoClave = 'OK' | 'ausente';

/** Perfiles de modelos soportados (sincronizado con design 5.3). */
export type PerfilModelos = 'frontier' | 'nan' | 'ollama' | 'hybrid';

/**
 * Comprueba si una clave de API está definida y no es la cadena vacía.
 * Nunca devuelve el valor.
 */
export function obtenerEstadoClave(nombre: ClaveApi): EstadoClave {
  const valor = process.env[nombre];
  if (valor === undefined) return 'ausente';
  if (valor === '') return 'ausente';
  return 'OK';
}

/** Resumen de estado de todas las claves conocidas, sin valores. */
export function resumenClaves(): Record<ClaveApi, EstadoClave> {
  const salida: Partial<Record<ClaveApi, EstadoClave>> = {};
  for (const nombre of CLAVES_API_CONOCIDAS) {
    salida[nombre] = obtenerEstadoClave(nombre);
  }
  return salida as Record<ClaveApi, EstadoClave>;
}

const CLAVES_POR_PERFIL: Readonly<Record<PerfilModelos, readonly ClaveApi[]>> = {
  frontier: ['ANTHROPIC_API_KEY', 'OPENAI_API_KEY', 'GOOGLE_API_KEY', 'VOYAGE_API_KEY'],
  nan: ['NAN_API_KEY'],
  ollama: ['OLLAMA_API_KEY'],
  hybrid: ['ANTHROPIC_API_KEY', 'VOYAGE_API_KEY'],
};

/**
 * Indica si el perfil tiene todas las claves requeridas presentes. No
 * imprime ni devuelve los valores; solo el booleano.
 */
export function tieneClavesParaPerfil(perfil: PerfilModelos): boolean {
  const requeridas = CLAVES_POR_PERFIL[perfil];
  for (const nombre of requeridas) {
    if (obtenerEstadoClave(nombre) === 'ausente') return false;
  }
  return true;
}
