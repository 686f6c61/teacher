/**
 * @module @uni-686f6c61/teacher/lib/setup-sigint
 *
 * Handler SIGINT con limpieza para `/teacher:setup` (fase 10 B4,
 * cierre TD-UX-CANCELACION-01).
 *
 * Cuando el profesor pulsa Ctrl+C en mitad del wizard:
 *   1. Cierra el lector `readline` para evitar zombi.
 *   2. Borra ficheros `.tmp.<pid>.<ts>.*` huérfanos en `dirPerfil`
 *      (los crea `escribirPerfilAtomico` antes del `rename` final;
 *      si el wizard se cancela entre `write` y `rename`, quedarían
 *      sin limpiar).
 *   3. Imprime mensaje claro.
 *   4. Sale con `exit(130)` (convención SIGINT).
 *
 * Diseño totalmente inyectable: `lector`, `escribir`, `exit` se pasan
 * por dependencia. El `commands/setup.ts` registra el handler como
 * `process.once('SIGINT', accion)` antes de `ejecutarSetup` y lo
 * desregistra en `finally` para no afectar a otros usos del proceso.
 */

import { readdirSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import type { LectorPrompts } from './cli-prompts.js';

/**
 * Patrón de ficheros temporales del wizard:
 *   `.tmp.<pid>.<timestamp>.<resto>`
 *
 * El test `setup.test.ts` ya verifica que `escribirPerfilAtomico` usa
 * este shape. La regex es defensiva: exige al menos pid + ts.
 */
const REGEX_TMP = /^\.tmp\.\d+\.\d+/;

export interface OpcionesAccionCancelacion {
  /** Lector de prompts a cerrar al recibir SIGINT. */
  readonly lector: LectorPrompts;
  /** Directorio donde buscar y borrar ficheros temporales. */
  readonly dirPerfil: string;
  /** Función para emitir mensajes al usuario. Defecto stdout. */
  readonly escribir?: (linea: string) => void;
  /** Función para terminar el proceso. Defecto `process.exit`. */
  readonly exit?: (code: number) => void;
}

/**
 * Construye una acción idempotente para SIGINT. La acción NO se
 * registra automáticamente; el caller hace
 * `process.once('SIGINT', accion)`.
 */
export function crearAccionCancelacionSIGINT(opciones: OpcionesAccionCancelacion): () => void {
  const escribir =
    opciones.escribir ??
    ((s: string) => {
      process.stdout.write(`${s}\n`);
    });
  const exit =
    opciones.exit ??
    ((c: number) => {
      process.exit(c);
    });
  return () => {
    // 1. Cierra readline (best-effort).
    try {
      opciones.lector.close();
    } catch {
      // No bloquea el flujo de salida.
    }
    // 2. Borra ficheros temporales huérfanos.
    try {
      const entradas = readdirSync(opciones.dirPerfil);
      for (const nombre of entradas) {
        if (REGEX_TMP.test(nombre)) {
          try {
            unlinkSync(join(opciones.dirPerfil, nombre));
          } catch {
            // best-effort: si no podemos borrar, no abortamos la salida.
          }
        }
      }
    } catch {
      // dirPerfil podría no existir (test); best-effort.
    }
    // 3. Mensaje claro.
    escribir('');
    escribir('Configuración cancelada (Ctrl+C). No se han escrito ficheros del perfil.');
    // 4. Exit code 130 (convención SIGINT).
    exit(130);
  };
}
