/**
 * @module @uni-686f6c61/teacher/commands/comun
 *
 * Utilidades compartidas por los handlers de slash commands.
 */
import { esErrorTipado } from '@uni-686f6c61/core';
import { ExitCode, type ExitCodeValor } from '../lib/exit-codes.js';
import { traducir } from '../lib/i18n-errors.js';
import { aviso, error as imprimirError, opcionesPorDefecto } from '../lib/output.js';

export interface ResultadoHandler<T = unknown> {
  readonly ok: boolean;
  readonly exitCode: ExitCodeValor;
  readonly datos?: T;
  readonly error?: {
    readonly codigo: string;
    readonly mensaje: string;
    readonly accion: string;
    /**
     * Detalle técnico del error original (nombre, mensaje y primera línea
     * útil del stack). No se muestra por defecto; el CLI lo imprime solo
     * con `--verbose`.
     */
    readonly detalle?: string;
  };
}

/**
 * Envuelve la ejecución de un handler puro y traduce errores tipados.
 * Devuelve siempre `ResultadoHandler`, nunca lanza.
 */
export async function ejecutarConTraduccion<T>(fn: () => Promise<T>): Promise<ResultadoHandler<T>> {
  try {
    const datos = await fn();
    return { ok: true, exitCode: ExitCode.OK, datos };
  } catch (e: unknown) {
    if (esErrorTipado(e)) {
      const traduccion = traducir(e.codigo);
      return {
        ok: false,
        exitCode: ExitCode.TYPED_ERROR,
        error: { codigo: e.codigo, mensaje: traduccion.mensaje, accion: traduccion.accion },
      };
    }
    return {
      ok: false,
      exitCode: ExitCode.INTERNAL_ERROR,
      error: {
        codigo: 'INTERNAL',
        mensaje: 'Se ha producido un error inesperado.',
        accion: 'Reinténtalo con --verbose para más detalle.',
        detalle: detalleTecnico(e),
      },
    };
  }
}

/** Resume el error original en una línea apta para `--verbose`. */
function detalleTecnico(e: unknown): string {
  if (e instanceof Error) {
    const primeraLineaStack = e.stack
      ?.split('\n')
      .map((l) => l.trim())
      .find((l) => l.startsWith('at '));
    const ubicacion = primeraLineaStack !== undefined ? ` (${primeraLineaStack})` : '';
    return `${e.name}: ${e.message}${ubicacion}`;
  }
  return String(e);
}

export function imprimirResultadoError(r: ResultadoHandler): void {
  if (r.ok || r.error === undefined) return;
  const opc = opcionesPorDefecto();
  imprimirError(r.error.mensaje, opc);
  aviso(r.error.accion, opc);
}
