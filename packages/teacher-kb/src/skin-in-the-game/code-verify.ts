/**
 * @module @uni-686f6c61/teacher-kb/skin-in-the-game/code-verify
 *
 * Verificador de codigo. Despacha por lenguaje sobre `ejecutarEnSandbox`.
 *
 *   - TS/JS: node --input-type=module via stdin.
 *   - Python: python3 -I -B -E -S via stdin.
 *   - Bash: bash -s via stdin. Deshabilitado por defecto; opt-in
 *     explicito con `permitirBash: true` (ADR-031, §6 threat model).
 *
 * Politica fail-loud:
 *   - Si `aislamiento='minimo'`, lanza KB_SKIN_AISLAMIENTO_INSUFICIENTE.
 *   - Si lenguaje no soportado, devuelve resultado con codigo
 *     KB_SKIN_LENGUAJE_NO_SOPORTADO sin spawnear.
 *
 */

import { CODIGOS_ERROR, type CodigoError, esErrorTipado } from '@uni-686f6c61/core';
import {
  aseverarAislamientoSuficiente,
  detectarRuntime,
  ejecutarEnSandbox,
  type RuntimeDetectado,
} from './sandbox.js';

export type LenguajeCodigo =
  | 'ts'
  | 'typescript'
  | 'js'
  | 'javascript'
  | 'python'
  | 'py'
  | 'bash'
  | 'sh';

export interface ArgsVerificarCodigo {
  readonly lenguaje: LenguajeCodigo;
  readonly codigo: string;
  readonly stdin?: string;
  /** Si se pasa, se compara con stdout tras strip de trailing newlines. */
  readonly expectedOutput?: string;
  /** Habilita explicitamente bash. Por defecto se rechaza. */
  readonly permitirBash?: boolean;
  /** Timeout duro (ms). Defecto 8_000. */
  readonly timeoutMs?: number;
  /** Inyectable para tests; defecto `detectarRuntime()`. */
  readonly _runtime?: RuntimeDetectado;
}

export interface ResultadoCodigo {
  readonly ok: boolean;
  readonly stdout: string;
  readonly stderr: string;
  readonly exitCode: number;
  readonly tiempoMs: number;
  /** Presente si se paso `expectedOutput`. */
  readonly comparacion?: 'igual' | 'difiere';
  readonly codigo?: CodigoError;
  readonly mensaje?: string;
}

const TIMEOUT_DEFECTO_MS = 8_000;

interface PlanEjecucion {
  readonly cmd: string;
  readonly args: ReadonlyArray<string>;
  readonly entrada: string;
  /**
   * Memoria virtual minima requerida por el runtime para arrancar
   * (V8 reserva un CodeRange amplio antes de ejecutar nada).
   */
  readonly maxMemoriaBytes: number;
}

/** Limites de memoria virtual por familia de runtime. */
const MEMORIA_NODE = 2 * 1024 * 1024 * 1024; // 2 GiB
const MEMORIA_PYTHON = 512 * 1024 * 1024; // 512 MiB
const MEMORIA_BASH = 256 * 1024 * 1024; // 256 MiB

function planParaLenguaje(
  lenguaje: LenguajeCodigo,
  codigo: string,
  stdin: string | undefined,
  permitirBash: boolean,
  rt: RuntimeDetectado,
): PlanEjecucion | { error: CodigoError; mensaje: string } {
  const norm = lenguaje.toLowerCase();
  if (norm === 'ts' || norm === 'typescript' || norm === 'js' || norm === 'javascript') {
    const nodeBin = rt.rutas.node ?? '/usr/bin/node';
    return {
      cmd: nodeBin,
      args: ['--input-type=module', '-'],
      entrada: stdin !== undefined ? `${codigo}\n${stdin}` : codigo,
      maxMemoriaBytes: MEMORIA_NODE,
    };
  }
  if (norm === 'python' || norm === 'py') {
    if (!rt.python3Disponible) {
      return {
        error: CODIGOS_ERROR.KB_SKIN_PYTHON_NO_DISPONIBLE,
        mensaje: 'python3 no esta disponible en el PATH del sandbox',
      };
    }
    const pythonBin = rt.rutas.python3 ?? '/usr/bin/python3';
    return {
      cmd: pythonBin,
      args: ['-I', '-B', '-E', '-S', '-'],
      entrada: stdin !== undefined ? `${codigo}\n${stdin}` : codigo,
      maxMemoriaBytes: MEMORIA_PYTHON,
    };
  }
  if (norm === 'bash' || norm === 'sh') {
    if (!permitirBash) {
      return {
        error: CODIGOS_ERROR.KB_SKIN_LENGUAJE_NO_SOPORTADO,
        mensaje: 'bash deshabilitado por defecto; activar con permitirBash: true',
      };
    }
    if (!rt.bashDisponible) {
      return {
        error: CODIGOS_ERROR.KB_SKIN_LENGUAJE_NO_SOPORTADO,
        mensaje: 'bash no esta disponible en el PATH del sandbox',
      };
    }
    const bashBin = rt.rutas.bash ?? '/usr/bin/bash';
    return {
      cmd: bashBin,
      args: ['-s'],
      entrada: stdin !== undefined ? `${codigo}\n${stdin}` : codigo,
      maxMemoriaBytes: MEMORIA_BASH,
    };
  }
  return {
    error: CODIGOS_ERROR.KB_SKIN_LENGUAJE_NO_SOPORTADO,
    mensaje: `lenguaje no soportado: ${lenguaje}`,
  };
}

/**
 * Ejecuta un fragmento de codigo en el sandbox y devuelve un resultado
 * tipado. No lanza salvo por aislamiento insuficiente o por argumentos
 * obviamente invalidos (lenguaje vacio, codigo no string).
 *
 * @param args - parametros del codigo (lenguaje, codigo, stdin, etc.).
 * @returns Resultado tipado con `ok`, stdout, stderr, exitCode.
 */
export async function verificarCodigo(args: ArgsVerificarCodigo): Promise<ResultadoCodigo> {
  if (typeof args.codigo !== 'string') {
    throw new TypeError(`verificarCodigo: codigo debe ser string, recibido ${typeof args.codigo}`);
  }
  const rt = args._runtime ?? detectarRuntime();
  const lenguajeNorm = (args.lenguaje ?? '').toString().toLowerCase();
  const plan = planParaLenguaje(
    args.lenguaje,
    args.codigo,
    args.stdin,
    args.permitirBash === true,
    rt,
  );
  if ('error' in plan) {
    return {
      ok: false,
      stdout: '',
      stderr: '',
      exitCode: -1,
      tiempoMs: 0,
      codigo: plan.error,
      mensaje: plan.mensaje,
    };
  }

  // Asercion de aislamiento tras planificar: los lenguajes no soportados
  // deben devolverse como tales sin quedar ocultos por el estado del host.
  if (rt.nivelBase === 'minimo') {
    try {
      aseverarAislamientoSuficiente(rt.nivelBase, lenguajeNorm);
    } catch (err) {
      if (esErrorTipado(err)) {
        return {
          ok: false,
          stdout: '',
          stderr: '',
          exitCode: -1,
          tiempoMs: 0,
          codigo: err.codigo,
          mensaje: err.message,
        };
      }
      throw err;
    }
  }

  const timeoutMs = args.timeoutMs ?? TIMEOUT_DEFECTO_MS;
  try {
    const r = await ejecutarEnSandbox({
      cmd: plan.cmd,
      args: plan.args,
      stdin: plan.entrada,
      timeoutMs,
      maxMemoriaBytes: plan.maxMemoriaBytes,
    });
    const okBasico = r.codigoSalida === 0 && !r.killedPorTimeout && !r.killedPorOutput;
    let comparacion: ResultadoCodigo['comparacion'];
    let okFinal = okBasico;
    if (args.expectedOutput !== undefined) {
      const esperado = args.expectedOutput.replace(/\s+$/g, '');
      const real = r.stdout.replace(/\s+$/g, '');
      comparacion = esperado === real ? 'igual' : 'difiere';
      okFinal = okBasico && comparacion === 'igual';
    }
    const codigoMaybe = r.killedPorTimeout ? CODIGOS_ERROR.KB_SKIN_TIMEOUT : undefined;
    return {
      ok: okFinal,
      stdout: r.stdout,
      stderr: r.stderr,
      exitCode: r.codigoSalida,
      tiempoMs: r.tiempoMs,
      ...(comparacion !== undefined ? { comparacion } : {}),
      ...(codigoMaybe !== undefined ? { codigo: codigoMaybe } : {}),
    };
  } catch (err) {
    if (esErrorTipado(err)) {
      return {
        ok: false,
        stdout: '',
        stderr: err.message,
        exitCode: -1,
        tiempoMs: 0,
        codigo: err.codigo,
        mensaje: err.message,
      };
    }
    throw err;
  }
}
