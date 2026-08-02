/**
 * @module @uni-686f6c61/teacher-rubrics/store
 *
 * Persistencia YAML de rúbricas (fase 11 F11-R1).
 *
 * Layout en disco:
 *   `<rutaBase>/<asignaturaId>/rubrics/<id>.yml`  (permisos 0o644)
 *   `<rutaBase>/<asignaturaId>/rubrics/`          (permisos 0o755)
 *
 * Escritura ATÓMICA: `write` a `.tmp.<pid>.<ts>` + `rename`. Si el
 * proceso muere entre `write` y `rename`, el fichero final queda
 * intacto y el `.tmp` huérfano se limpia con el handler SIGINT del
 * wizard (fase 10 B4 — `setup-sigint.ts`).
 *
 * Toda lectura pasa por `parsearRubric` (schema.ts) y devuelve
 * objetos ya validados. Errores se emiten como `ErrorTipado` con
 * códigos `RUBRIC_*` específicos.
 */

import {
  closeSync,
  existsSync,
  fsyncSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeSync,
} from 'node:fs';
import { join } from 'node:path';
import { CODIGOS_ERROR, ErrorTipado } from '@uni-686f6c61/core';
import * as YAML from 'yaml';
import { parsearRubric } from './schema.js';
import type { Rubric } from './types.js';

const REGEX_ID = /^[a-z0-9_-]{1,64}$/;
const REGEX_ASIGNATURA_ID = /^[a-zA-Z0-9_-]{1,64}$/;

function validarId(valor: string, campo: 'id' | 'asignaturaId'): void {
  const regex = campo === 'asignaturaId' ? REGEX_ASIGNATURA_ID : REGEX_ID;
  if (!regex.test(valor)) {
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.RUBRIC_ID_INVALIDO,
      mensaje: `${campo} inválido: "${valor}".`,
      metadatos: { campo, valor, regex: regex.source },
    });
  }
}

/** Compone la ruta canónica de una rúbrica. */
export function rutaRubric(rutaBase: string, asignaturaId: string, id: string): string {
  return join(rutaBase, asignaturaId, 'rubrics', `${id}.yml`);
}

/** Compone el directorio padre de las rúbricas de una asignatura. */
export function dirRubrics(rutaBase: string, asignaturaId: string): string {
  return join(rutaBase, asignaturaId, 'rubrics');
}

/**
 * Guarda una rúbrica en YAML. Valida con `parsearRubric` antes de
 * escribir (rechaza rúbricas malformadas sin tocar disco).
 *
 * @throws `ErrorTipado(RUBRIC_*)` si la rúbrica no valida.
 */
export function guardarRubric(rubric: Rubric, rutaBase: string): void {
  const validada = parsearRubric(rubric as unknown);
  const dir = dirRubrics(rutaBase, validada.asignaturaId);
  mkdirSync(dir, { recursive: true, mode: 0o755 });
  const rutaFinal = rutaRubric(rutaBase, validada.asignaturaId, validada.id);
  const rutaTmp = `${rutaFinal}.tmp.${String(process.pid)}.${String(Date.now())}`;
  const yamlTexto = YAML.stringify(validada, { sortMapEntries: false, lineWidth: 0 });
  // Escritura atómica: write + fsync + rename.
  const fd = openSync(rutaTmp, 'w', 0o644);
  try {
    writeSync(fd, yamlTexto);
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
  renameSync(rutaTmp, rutaFinal);
}

/**
 * Carga y valida una rúbrica desde disco.
 *
 * @throws `ErrorTipado(RUBRIC_ID_INVALIDO)` si los ids no cumplen el regex.
 * @throws `ErrorTipado(RUBRIC_NO_ENCONTRADA)` si el fichero no existe.
 * @throws `ErrorTipado(RUBRIC_*)` si el YAML no cumple el esquema.
 */
export function cargarRubric(rutaBase: string, asignaturaId: string, id: string): Rubric {
  validarId(asignaturaId, 'asignaturaId');
  validarId(id, 'id');
  const ruta = rutaRubric(rutaBase, asignaturaId, id);
  if (!existsSync(ruta)) {
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.RUBRIC_NO_ENCONTRADA,
      mensaje: `Rúbrica no encontrada en disco: ${ruta}`,
      metadatos: { rutaBuscada: ruta, asignaturaId, id },
    });
  }
  let texto: string;
  try {
    texto = readFileSync(ruta, 'utf8');
  } catch (causa: unknown) {
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.RUBRIC_NO_ENCONTRADA,
      mensaje: `No se ha podido leer la rúbrica en ${ruta}.`,
      metadatos: { rutaBuscada: ruta, asignaturaId, id },
      causa,
    });
  }
  let parseado: unknown;
  try {
    parseado = YAML.parse(texto);
  } catch (causa: unknown) {
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.RUBRIC_DESCRIPTORES_INCOMPLETOS,
      mensaje: `YAML inválido en ${ruta}.`,
      metadatos: { rutaBuscada: ruta, motivo: 'yaml-malformado' },
      causa,
    });
  }
  return parsearRubric(parseado);
}

/**
 * Devuelve los ids de las rúbricas presentes en
 * `<rutaBase>/<asignaturaId>/rubrics/` ordenados alfabéticamente.
 * Si el directorio no existe, devuelve `[]`.
 */
export function listarRubrics(rutaBase: string, asignaturaId: string): ReadonlyArray<string> {
  validarId(asignaturaId, 'asignaturaId');
  const dir = dirRubrics(rutaBase, asignaturaId);
  if (!existsSync(dir)) return [];
  const entradas = readdirSync(dir);
  const ids: string[] = [];
  for (const nombre of entradas) {
    if (!nombre.endsWith('.yml')) continue;
    const id = nombre.slice(0, -'.yml'.length);
    if (REGEX_ID.test(id)) ids.push(id);
  }
  ids.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  return ids;
}

/**
 * Elimina una rúbrica del disco. Idempotente: si el fichero NO
 * existe, devuelve `false` sin lanzar. Si lo borra, devuelve `true`.
 *
 * @throws `ErrorTipado(RUBRIC_ID_INVALIDO)` si los ids son inválidos.
 */
export function eliminarRubric(rutaBase: string, asignaturaId: string, id: string): boolean {
  validarId(asignaturaId, 'asignaturaId');
  validarId(id, 'id');
  const ruta = rutaRubric(rutaBase, asignaturaId, id);
  if (!existsSync(ruta)) return false;
  unlinkSync(ruta);
  return true;
}
