/**
 * @module @uni-686f6c61/teacher/lib/paths
 *
 * Resolución segura de rutas para los handlers de slash commands. Cierra
 * TM-SLASH-01 (path traversal) y la cota de longitud TM-SLASH-08.
 *
 * La función `resolverPathSeguro(ruta, baseDir)` ejecuta la cadena de
 * comprobaciones del threat model en este orden:
 *   1. Tipo y no vacío.
 *   2. Longitud máxima 4096 bytes (UTF-16 code units).
 *   3. Rechazo de caracteres de control (`\x00-\x1F`) y `DEL` (`\x7F`).
 *   4. Resolución con `path.resolve` + `path.normalize` (colapsa `..`/`.`).
 *   5. `realpathSync` si la ruta existe (defensa contra symlinks).
 *   6. Verificación de que la ruta resuelta queda bajo `baseDir`.
 *   7. Verificación de que la ruta no apunta a un prefijo reservado del
 *      sistema (`/etc`, `/proc`, `/sys`, `/dev`, `/root`, `~/.ssh`,
 *      `~/.aws`, `~/.gnupg`).
 *
 * Lanza `ErrorTipado` con uno de los códigos `KB_PATH_*` en caso de
 * fallo. Nunca toca disco si la entrada falla los pasos 1-3.
 */
import { existsSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, normalize, relative, resolve, sep } from 'node:path';
import { ErrorTipado } from '@uni-686f6c61/core';

/** Longitud máxima de una ruta aceptada en argumentos (TM-SLASH-08). */
export const LONGITUD_MAXIMA_RUTA = 4096;

const PREFIJOS_RESERVADOS_LINUX: readonly string[] = [
  '/etc',
  '/proc',
  '/sys',
  '/dev',
  '/root',
  '/boot',
];

function prefijosReservadosHome(): readonly string[] {
  const home = homedir();
  return [`${home}/.ssh`, `${home}/.aws`, `${home}/.gnupg`, `${home}/.config/gcloud`];
}

function tieneCaracterDeControl(texto: string): boolean {
  for (let i = 0; i < texto.length; i++) {
    const codigo = texto.charCodeAt(i);
    if ((codigo >= 0 && codigo <= 0x1f) || codigo === 0x7f) return true;
  }
  return false;
}

function contieneTraversalRelativo(ruta: string): boolean {
  if (isAbsolute(ruta) || ruta === '~' || ruta.startsWith('~/')) return false;
  return ruta.split(/[\\/]+/u).includes('..');
}

function caeBajo(ruta: string, base: string): boolean {
  const rel = relative(base, ruta);
  if (rel === '') return true;
  if (rel.startsWith('..')) return false;
  if (isAbsolute(rel)) return false;
  return !rel.split(sep).includes('..');
}

function esRutaReservada(rutaAbsoluta: string): boolean {
  const candidatos = [...PREFIJOS_RESERVADOS_LINUX, ...prefijosReservadosHome()];
  for (const prefijo of candidatos) {
    if (rutaAbsoluta === prefijo) return true;
    if (rutaAbsoluta.startsWith(`${prefijo}${sep}`)) return true;
  }
  return false;
}

function realpathSiExiste(ruta: string): string {
  if (!existsSync(ruta)) return ruta;
  try {
    return realpathSync(ruta);
  } catch {
    // Si falla realpath (permisos, race), seguimos con la ruta normalizada.
    return ruta;
  }
}

/**
 * Normaliza y valida una ruta de SOLO LECTURA (origen de ingesta,
 * calendario a vincular, fichero a verificar). A diferencia de
 * `resolverPathSeguro`, NO exige que la ruta caiga bajo `baseDir`: el
 * temario del profesor vive legítimamente en Descargas, Documentos o
 * cualquier carpeta del disco (auditoría 2026-06, hallazgo D-5).
 *
 * Mantiene el resto de la cadena defensiva: longitud, caracteres de
 * control y ubicaciones reservadas del sistema. Expande `~` al home.
 *
 * @param ruta -- ruta de entrada (relativa al cwd, absoluta o con `~`).
 * @param baseDir -- base para resolver rutas relativas.
 * @returns la ruta absoluta normalizada (con symlinks resueltos si existe).
 * @throws `ErrorTipado` con código `KB_PATH_INVALID` o `KB_PATH_RESERVED`.
 */
export function resolverPathLectura(ruta: string, baseDir: string): string {
  if (typeof ruta !== 'string' || ruta.length === 0) {
    throw new ErrorTipado({
      codigo: 'KB_PATH_INVALID',
      mensaje: 'La ruta indicada está vacía.',
    });
  }
  if (ruta.length > LONGITUD_MAXIMA_RUTA) {
    throw new ErrorTipado({
      codigo: 'KB_PATH_INVALID',
      mensaje: `La ruta supera el máximo permitido (${String(LONGITUD_MAXIMA_RUTA)} caracteres).`,
    });
  }
  if (tieneCaracterDeControl(ruta)) {
    throw new ErrorTipado({
      codigo: 'KB_PATH_INVALID',
      mensaje: 'La ruta contiene caracteres de control no permitidos.',
    });
  }
  if (contieneTraversalRelativo(ruta)) {
    throw new ErrorTipado({
      codigo: 'KB_PATH_OUTSIDE_CWD',
      mensaje: 'La ruta relativa no puede contener segmentos "..".',
    });
  }
  const home = homedir();
  const expandida = ruta === '~' ? home : ruta.startsWith('~/') ? `${home}${ruta.slice(1)}` : ruta;
  const candidata = isAbsolute(expandida)
    ? normalize(expandida)
    : normalize(resolve(resolve(baseDir), expandida));
  if (esRutaReservada(candidata)) {
    throw new ErrorTipado({
      codigo: 'KB_PATH_RESERVED',
      mensaje: 'La ruta apunta a una ubicación reservada del sistema.',
    });
  }
  const resuelta = realpathSiExiste(candidata);
  if (esRutaReservada(resuelta)) {
    throw new ErrorTipado({
      codigo: 'KB_PATH_RESERVED',
      mensaje: 'La ruta apunta a una ubicación reservada del sistema.',
    });
  }
  return resuelta;
}

/**
 * Normaliza y valida una ruta del profesor, garantizando que queda
 * bajo `baseDir` y fuera de rutas reservadas.
 *
 * @param ruta -- ruta de entrada (relativa al cwd o absoluta).
 * @param baseDir -- directorio raíz permitido, típicamente `process.cwd()`.
 * @returns la ruta absoluta normalizada (con symlinks resueltos si existe).
 * @throws `ErrorTipado` con código `KB_PATH_INVALID`, `KB_PATH_OUTSIDE_CWD`
 *   o `KB_PATH_RESERVED`.
 */
export function resolverPathSeguro(ruta: string, baseDir: string): string {
  if (typeof ruta !== 'string' || ruta.length === 0) {
    throw new ErrorTipado({
      codigo: 'KB_PATH_INVALID',
      mensaje: 'La ruta indicada está vacía.',
    });
  }
  if (ruta.length > LONGITUD_MAXIMA_RUTA) {
    throw new ErrorTipado({
      codigo: 'KB_PATH_INVALID',
      mensaje: `La ruta supera el máximo permitido (${String(LONGITUD_MAXIMA_RUTA)} caracteres).`,
    });
  }
  if (tieneCaracterDeControl(ruta)) {
    throw new ErrorTipado({
      codigo: 'KB_PATH_INVALID',
      mensaje: 'La ruta contiene caracteres de control no permitidos.',
    });
  }

  const baseAbsoluta = resolve(baseDir);
  const baseResuelta = realpathSiExiste(baseAbsoluta);
  const candidata = isAbsolute(ruta) ? normalize(ruta) : normalize(resolve(baseAbsoluta, ruta));

  // Comprobamos reserva antes de realpath: si el usuario apunta directamente
  // a `/etc/passwd`, no queremos seguir el symlink y leakear el realpath.
  if (esRutaReservada(candidata)) {
    throw new ErrorTipado({
      codigo: 'KB_PATH_RESERVED',
      mensaje: 'La ruta apunta a una ubicación reservada del sistema.',
    });
  }

  const resuelta = realpathSiExiste(candidata);

  if (esRutaReservada(resuelta)) {
    throw new ErrorTipado({
      codigo: 'KB_PATH_RESERVED',
      mensaje: 'La ruta apunta a una ubicación reservada del sistema.',
    });
  }

  // En macOS `/var` suele apuntar a `/private/var`: una ruta existente puede
  // resolverse físicamente bajo una base distinta aunque sea el mismo árbol.
  if (!caeBajo(resuelta, baseAbsoluta) && !caeBajo(resuelta, baseResuelta)) {
    throw new ErrorTipado({
      codigo: 'KB_PATH_OUTSIDE_CWD',
      mensaje: 'La ruta queda fuera del directorio del curso.',
    });
  }

  return resuelta;
}
