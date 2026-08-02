/**
 * @module @uni-686f6c61/teacher/commands/ingest
 *
 * Handler `/teacher:ingest <ruta|url>`.
 */

import { UrlSchema, validarArg } from '../lib/args.js';
import { resolverPathLectura } from '../lib/paths.js';
import { ejecutarConTraduccion, type ResultadoHandler } from './comun.js';
import type { Dependencias } from './dependencias.js';

export interface ArgsIngest {
  readonly origen: string;
  readonly baseDir: string;
  readonly asignaturaId?: string;
}

function tieneEsquemaUrl(origen: string): boolean {
  return /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(origen);
}

export async function ingestPuro(
  args: ArgsIngest,
  deps: Pick<Dependencias, 'kbIngerir'>,
): Promise<ResultadoHandler> {
  return ejecutarConTraduccion(async () => {
    let rutaResuelta: string;
    if (tieneEsquemaUrl(args.origen)) {
      // Cualquier `esquema://...` se valida como URL. UrlSchema solo
      // admite http/https: file://, ftp://, javascript: se rechazan aquí.
      validarArg(UrlSchema, args.origen);
      rutaResuelta = args.origen;
    } else {
      // Ruta de lectura: el temario puede vivir fuera del directorio del
      // curso (Descargas, Documentos, una memoria USB...).
      rutaResuelta = resolverPathLectura(args.origen, args.baseDir);
    }
    return deps.kbIngerir({
      ruta: rutaResuelta,
      ...(args.asignaturaId !== undefined ? { asignaturaId: args.asignaturaId } : {}),
    });
  });
}

export async function ingest(args: ArgsIngest, deps: Dependencias): Promise<number> {
  const r = await ingestPuro(args, deps);
  return r.exitCode;
}

export default ingest;
