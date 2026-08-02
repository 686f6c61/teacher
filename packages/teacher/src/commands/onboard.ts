/**
 * @module @uni-686f6c61/teacher/commands/onboard
 *
 * Handler `/teacher:onboard`. Wrapper alrededor de
 * `lib/onboard.ejecutarOnboardScript`.
 *
 * Fase 10 B3 (cierre TD-ONBOARD-CLI-01): `perfil` ahora es opcional
 * cuando se proporciona `rutaPerfilGlobal`. La librería ya soportaba
 * la inferencia desde fase 9; aquí extendemos el handler para que
 * acepte la misma flexibilidad.
 */

import type { PerfilModelos } from '../lib/env.js';
import type { IdiomaSalida } from '../lib/idioma-salida.js';
import {
  ejecutarOnboardScript,
  type PresentacionConfig,
  type ResultadoOnboard,
} from '../lib/onboard.js';
import { ejecutarConTraduccion, type ResultadoHandler } from './comun.js';

export interface ArgsOnboard {
  readonly asignaturaId: string;
  readonly asignaturaNombre: string;
  /**
   * Perfil de modelos. Opcional desde fase 10 B3: si se omite y se
   * pasa `rutaPerfilGlobal`, se infiere desde `profile.yml`. Si se
   * pasa, tiene prioridad sobre la inferencia.
   */
  readonly perfil?: PerfilModelos;
  readonly rutaConfig: string;
  readonly idiomaSalida?: IdiomaSalida;
  readonly presentacion?: PresentacionConfig;
  readonly cancelar?: boolean;
  /**
   * Fase 9: ruta del `profile.yml` global. Si se proporciona, se usa
   * para inferir el perfil cuando `perfil` no se especifica.
   */
  readonly rutaPerfilGlobal?: string;
  /**
   * Fase 9: override explícito de `pdfs.path` (toma prioridad sobre
   * la raíz global del perfil).
   */
  readonly pdfsPathOverride?: string;
}

export async function onboardPuro(args: ArgsOnboard): Promise<ResultadoHandler<ResultadoOnboard>> {
  return ejecutarConTraduccion(async () =>
    Promise.resolve(
      ejecutarOnboardScript({
        asignaturaId: args.asignaturaId,
        asignaturaNombre: args.asignaturaNombre,
        idioma: 'es-ES',
        ...(args.idiomaSalida !== undefined ? { idiomaSalida: args.idiomaSalida } : {}),
        rutaConfig: args.rutaConfig,
        ...(args.presentacion !== undefined ? { presentacion: args.presentacion } : {}),
        ...(args.perfil !== undefined ? { perfil: args.perfil } : {}),
        ...(args.cancelar !== undefined ? { cancelar: args.cancelar } : {}),
        ...(args.rutaPerfilGlobal !== undefined ? { rutaPerfilGlobal: args.rutaPerfilGlobal } : {}),
        ...(args.pdfsPathOverride !== undefined ? { pdfsPathOverride: args.pdfsPathOverride } : {}),
      }),
    ),
  );
}

export default onboardPuro;
