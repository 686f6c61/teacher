/**
 * @module @uni-686f6c61/teacher/commands/config
 *
 * Handler `/teacher:config` -- edición asistida de course.config.yml.
 *
 * Cubre CA-15 (validación zod estricta) y CA-16 (rechazo de claves de
 * API en el fichero).
 */

import { ErrorTipado } from '@uni-686f6c61/core';
import * as YAML from 'yaml';
import {
  CLAVES_PROHIBIDAS_EN_CONFIG,
  ConfigSchema,
  esClaveProhibida,
  escribirConfigConBackup,
  leerConfig,
} from '../lib/config.js';
import { ejecutarConTraduccion, type ResultadoHandler } from './comun.js';

export interface ArgsConfig {
  readonly clave: string;
  readonly valor: string;
  readonly rutaConfig: string;
}

function rutaClaveConfig(clave: string): readonly string[] {
  const limpia = clave.trim();
  if (limpia === 'institucion' || limpia === 'institución') return ['presentacion', 'institucion'];
  if (limpia === 'docente') return ['presentacion', 'docente'];
  if (limpia === 'materia') return ['presentacion', 'materia'];
  if (
    limpia === 'idioma-salida' ||
    limpia === 'idiomaSalida' ||
    limpia === 'language' ||
    limpia === 'output-language'
  )
    return ['idiomaSalida'];
  return limpia
    .split('.')
    .map((parte) => parte.trim())
    .filter(Boolean);
}

function asignarClaveConfig(
  obj: Record<string, unknown>,
  ruta: readonly string[],
  valor: string,
): Record<string, unknown> {
  if (ruta.length === 0) return obj;
  if (ruta.length === 1) return { ...obj, [ruta[0] as string]: valor };
  const copia: Record<string, unknown> = { ...obj };
  let actual: Record<string, unknown> = copia;
  for (const segmento of ruta.slice(0, -1)) {
    const previo = actual[segmento];
    const siguiente =
      previo !== null && typeof previo === 'object' && !Array.isArray(previo)
        ? { ...(previo as Record<string, unknown>) }
        : {};
    actual[segmento] = siguiente;
    actual = siguiente;
  }
  actual[ruta[ruta.length - 1] as string] = valor;
  return copia;
}

function resumirIssuesZod(
  issues: ReadonlyArray<{ path: ReadonlyArray<PropertyKey>; message: string }>,
): string {
  return issues
    .slice(0, 5)
    .map((issue) => {
      const ruta = issue.path.length > 0 ? issue.path.map(String).join('.') : '(raíz)';
      return `${ruta}: ${issue.message}`;
    })
    .join('; ');
}

/**
 * Valida `course.config.yml` sin modificarlo (`teacher config --check`).
 */
export async function configCheckPuro(rutaConfig: string): Promise<ResultadoHandler> {
  return ejecutarConTraduccion(async () => {
    const cfg = leerConfig(rutaConfig);
    return Promise.resolve({
      ok: true as const,
      perfil: cfg.perfil,
      asignaturaId: cfg.asignatura.id,
      rutaConfig,
    });
  });
}

export async function configPuro(args: ArgsConfig): Promise<ResultadoHandler> {
  return ejecutarConTraduccion(async () => {
    if (esClaveProhibida(args.clave)) {
      throw new ErrorTipado({
        codigo: 'CFG_INVALID',
        mensaje: `La clave "${args.clave}" no se guarda en course.config.yml.`,
        metadatos: { clavesProhibidas: CLAVES_PROHIBIDAS_EN_CONFIG },
      });
    }
    const actual = leerConfig(args.rutaConfig);
    const mod = asignarClaveConfig({ ...actual }, rutaClaveConfig(args.clave), args.valor);
    const validado = ConfigSchema.safeParse(mod);
    if (!validado.success) {
      const detalle = resumirIssuesZod(validado.error.issues);
      throw new ErrorTipado({
        codigo: 'CFG_INVALID',
        mensaje: `La modificación no supera la validación de esquema: ${detalle}`,
        metadatos: { issues: validado.error.issues },
      });
    }
    const yaml = YAML.stringify(validado.data);
    return Promise.resolve(escribirConfigConBackup(args.rutaConfig, yaml));
  });
}

export default configPuro;
