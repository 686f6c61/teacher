/**
 * @module @uni-686f6c61/teacher-kb/skin-in-the-game/sandbox
 *
 * Sandbox aislado para ejecutar verificadores de codigo (HU-43.b/HU-43.f).
 *
 * Traduce literal ADR-017 v2 (modelo de aislamiento) + ADR-029 (jerarquia
 * `unshare -rn` -> `firejail --net=none` -> fallback) + las 20 sugerencias
 * del threat model `threat-model-hu43.md`.
 *
 * Reglas duras:
 *   - `shell: false` invariante; asserto al inicio de `ejecutarEnSandbox`.
 *   - Env minimal whitelist (PATH, HOME=tmpdir, TMPDIR=tmpdir, LANG,
 *     LC_ALL, NODE_ENV='production', PYTHONDONTWRITEBYTECODE=1,
 *     PYTHONUNBUFFERED=1). Nada heredado del padre.
 *   - PATH absoluto: el binario se resuelve con `which`/realpath antes
 *     del spawn (V-03).
 *   - tmpdir efimero `mkdtempSync` con prefijo `uni686-sandbox-` y modo
 *     0o700; cleanup `rmSync({ recursive, force })` en `finally` (V-13).
 *   - Captura stdout/stderr con cota dura 1 MiB; al exceder, SIGKILL +
 *     `KB_SKIN_OUTPUT_DEMASIADO_GRANDE` (V-18).
 *   - Timeout SIGTERM + refuerzo SIGKILL a +5 s (V-06).
 *   - prlimit Linux: `--as=256MiB --cpu=10 --nofile=64 --fsize=10MiB`
 *     (V-05, V-07).
 *   - unshare -rn (no `--net` solo) en Ubuntu 26.04 LTS; si falla,
 *     fallback firejail; si falla, `aislamiento='minimo'` (V-08).
 *   - Detectar runtime al cargar (singleton lazy con cache); DI privada
 *     para tests (parametro `_runtime`).
 *
 */

import { spawn, spawnSync } from 'node:child_process';
import { chmodSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CODIGOS_ERROR, ErrorTipado } from '@uni-686f6c61/core';

// ---------------------------------------------------------------------------
// Tipos publicos
// ---------------------------------------------------------------------------

/** Nivel de aislamiento detectado para la invocacion (campo del registro). */
export type NivelAislamiento = 'fuerte' | 'medio' | 'minimo';

/** Mecanismo de aislamiento de red efectivo. */
export type MecanismoRed = 'unshare' | 'firejail' | 'ninguno';

/** Mecanismo de limites de recursos efectivo. */
export type MecanismoRlimit = 'prlimit' | 'ninguno';

/** Override explicito del modo de red. `auto` aplica jerarquia ADR-029. */
export type ModoRed = 'auto' | 'unshare' | 'firejail' | 'none';

export interface ArgsSandbox {
  /** Binario a ejecutar. Se resuelve a ruta absoluta antes del spawn. */
  readonly cmd: string;
  /** argv del comando. Sin shell metacharacters; se pasa tal cual. */
  readonly args: ReadonlyArray<string>;
  /** Si se pasa, se escribe al stdin del child y se cierra. */
  readonly stdin?: string;
  /** Timeout duro de pared, ms. Cota [500, 60000]. */
  readonly timeoutMs: number;
  /** Memoria maxima (RSS via prlimit --as), bytes. Defecto 256 MiB. */
  readonly maxMemoriaBytes?: number;
  /** CPU maxima, segundos. Defecto ceil(timeoutMs/1000)+2. */
  readonly maxCpuSegundos?: number;
  /** Descriptores maximos, prlimit --nofile. Defecto 64. */
  readonly maxNofile?: number;
  /** Tamano max de fichero, prlimit --fsize. Defecto 10 MiB. */
  readonly maxFsizeBytes?: number;
  /** Cota dura por flujo (stdout/stderr), bytes. Defecto 1 MiB. */
  readonly maxOutputBytes?: number;
  /** Override del modo de red. Defecto 'auto'. */
  readonly forzarAislamiento?: ModoRed;
}

export interface ResultadoSandbox {
  readonly stdout: string;
  readonly stderr: string;
  /** -1 si SIGKILL/SIGTERM por timeout o por cota. */
  readonly codigoSalida: number;
  /**
   * Senal recibida si el child murio por senal.
   *
   * Nota: puede ser `null` incluso cuando `killedPorTimeout=true`. Esto ocurre
   * si el proceso termino por su cuenta justo en la ventana entre el SIGTERM
   * (envia el padre al expirar timeout) y el SIGKILL (envia el padre +5s
   * despues como gracia). Para detectar fiablemente terminacion por timeout,
   * usa siempre `killedPorTimeout`, no `senal`.
   */
  readonly senal: NodeJS.Signals | null;
  readonly tiempoMs: number;
  readonly aislamiento: NivelAislamiento;
  readonly mecanismoRed: MecanismoRed;
  readonly mecanismoRlimit: MecanismoRlimit;
  readonly stdoutTruncado: boolean;
  readonly stderrTruncado: boolean;
  /** `true` si el child fue matado por exceder timeout de pared. */
  readonly killedPorTimeout: boolean;
  /** `true` si el child fue matado por exceder cota stdout/stderr. */
  readonly killedPorOutput: boolean;
}

export interface RutasBinarios {
  readonly unshare?: string;
  readonly firejail?: string;
  readonly prlimit?: string;
  readonly python3?: string;
  readonly node?: string;
  readonly bash?: string;
}

export interface RuntimeDetectado {
  readonly unshareDisponible: boolean;
  readonly firejailDisponible: boolean;
  readonly prlimitDisponible: boolean;
  readonly python3Disponible: boolean;
  readonly nodeDisponible: boolean;
  readonly bashDisponible: boolean;
  /** Rutas absolutas resueltas de los binarios disponibles. */
  readonly rutas: RutasBinarios;
  /** Nivel global detectado al arranque. */
  readonly nivelBase: NivelAislamiento;
}

// ---------------------------------------------------------------------------
// Constantes
// ---------------------------------------------------------------------------

const TIMEOUT_MIN_MS = 500;
const TIMEOUT_MAX_MS = 60_000;
const MAX_OUTPUT_DEFECTO = 1_048_576; // 1 MiB
const MAX_MEMORIA_DEFECTO = 256 * 1024 * 1024; // 256 MiB
const MAX_NOFILE_DEFECTO = 64;
const MAX_FSIZE_DEFECTO = 10 * 1024 * 1024; // 10 MiB
const PREFIJO_TMPDIR = 'uni686-sandbox-';
const REFUERZO_SIGKILL_MS = 5_000;

// ---------------------------------------------------------------------------
// Deteccion runtime (singleton lazy con cache)
// ---------------------------------------------------------------------------

let runtimeCacheado: RuntimeDetectado | undefined;

/**
 * Detecta binarios disponibles en el sistema. Llamadas posteriores
 * devuelven la cache. Para tests, usar `_resetRuntimeCache()` privada.
 */
export function detectarRuntime(): RuntimeDetectado {
  if (runtimeCacheado !== undefined) return runtimeCacheado;
  runtimeCacheado = detectarRuntimeReal();
  return runtimeCacheado;
}

/** Solo para tests; resetea la cache de runtime detectado. */
export function _resetRuntimeCacheParaTests(): void {
  runtimeCacheado = undefined;
}

function detectarRuntimeReal(): RuntimeDetectado {
  const intentar = (cmd: string, args: ReadonlyArray<string>): string | undefined => {
    try {
      const r = spawnSync(cmd, [...args], {
        stdio: 'ignore',
        timeout: 1_500,
        shell: false,
      });
      if (r.status === 0) {
        try {
          return realpathSync(resolverRutaAbsolutaSync(cmd));
        } catch {
          return undefined;
        }
      }
      return undefined;
    } catch {
      return undefined;
    }
  };

  const rutas: {
    unshare?: string;
    firejail?: string;
    prlimit?: string;
    python3?: string;
    node?: string;
    bash?: string;
  } = {};
  const linux = process.platform === 'linux';

  let unshareUsable = false;
  if (linux) {
    // Verificacion experimental: `unshare -rn true` con user namespace.
    // En Ubuntu 26.04 LTS, `unshare --net` solo falla sin -r.
    try {
      const r = spawnSync('/usr/bin/unshare', ['-rn', 'true'], {
        stdio: 'ignore',
        timeout: 1_500,
        shell: false,
      });
      unshareUsable = r.status === 0;
      if (unshareUsable) {
        rutas.unshare = '/usr/bin/unshare';
      }
    } catch {
      unshareUsable = false;
    }
  }

  const firejailRuta = intentar('firejail', ['--version']);
  if (firejailRuta !== undefined) rutas.firejail = firejailRuta;

  let prlimitUsable = false;
  if (linux) {
    const r = intentar('prlimit', ['--version']);
    if (r !== undefined) {
      rutas.prlimit = r;
      prlimitUsable = true;
    }
  }

  const python3Ruta = intentar('python3', ['--version']);
  if (python3Ruta !== undefined) rutas.python3 = python3Ruta;

  const nodeRuta = intentar('node', ['--version']);
  if (nodeRuta !== undefined) rutas.node = nodeRuta;

  const bashRuta = intentar('bash', ['-c', 'exit 0']);
  if (bashRuta !== undefined) rutas.bash = bashRuta;

  // 'medio'/'fuerte' exigen aislamiento de red (unshare o firejail):
  // sin red aislada el nivel base queda en 'minimo' aunque exista
  // prlimit (coherente con componerArgv; hallazgo I-3).
  const redAislable = unshareUsable || firejailRuta !== undefined;
  let nivelBase: NivelAislamiento;
  if (prlimitUsable && redAislable) {
    nivelBase = 'fuerte';
  } else if (redAislable) {
    nivelBase = 'medio';
  } else {
    nivelBase = 'minimo';
  }

  return {
    unshareDisponible: unshareUsable,
    firejailDisponible: firejailRuta !== undefined,
    prlimitDisponible: prlimitUsable,
    python3Disponible: python3Ruta !== undefined,
    nodeDisponible: nodeRuta !== undefined,
    bashDisponible: bashRuta !== undefined,
    rutas,
    nivelBase,
  };
}

/**
 * Resuelve ruta absoluta de un binario por `which`. Si falla, devuelve
 * el nombre original (que ya puede ser absoluto). Usado para tests y
 * para mecanismos auxiliares.
 */
function resolverRutaAbsolutaSync(cmd: string): string {
  if (cmd.startsWith('/')) return cmd;
  // En Ubuntu/Debian, `which` esta en /usr/bin/which.
  try {
    const r = spawnSync('/usr/bin/which', [cmd], { encoding: 'utf8', shell: false });
    if (r.status === 0) {
      const linea = (r.stdout ?? '').trim().split('\n')[0];
      if (linea !== undefined && linea !== '') return linea;
    }
  } catch {
    /* ignored */
  }
  return cmd;
}

// ---------------------------------------------------------------------------
// Env minimal + limites
// ---------------------------------------------------------------------------

/**
 * Env minimal whitelist para el subproceso. Nada del padre se hereda.
 * `HOME=$cwd` y `TMPDIR=$cwd` para que el child tenga su propio sandbox
 * de ficheros temporales (V-02, V-09).
 */
function construirEnvMinimo(cwd: string): Readonly<Record<string, string>> {
  return Object.freeze({
    PATH: '/usr/bin:/bin',
    HOME: cwd,
    TMPDIR: cwd,
    LANG: 'C.UTF-8',
    LC_ALL: 'C.UTF-8',
    NODE_ENV: 'production',
    PYTHONDONTWRITEBYTECODE: '1',
    PYTHONUNBUFFERED: '1',
  });
}

interface LimitesResueltos {
  readonly maxMemoriaBytes: number;
  readonly maxCpuSegundos: number;
  readonly maxNofile: number;
  readonly maxFsizeBytes: number;
  readonly maxOutputBytes: number;
}

function resolverLimites(args: ArgsSandbox): LimitesResueltos {
  const timeoutSegundos = Math.ceil(args.timeoutMs / 1000);
  return {
    maxMemoriaBytes: args.maxMemoriaBytes ?? MAX_MEMORIA_DEFECTO,
    maxCpuSegundos: args.maxCpuSegundos ?? timeoutSegundos + 2,
    maxNofile: args.maxNofile ?? MAX_NOFILE_DEFECTO,
    maxFsizeBytes: args.maxFsizeBytes ?? MAX_FSIZE_DEFECTO,
    maxOutputBytes: args.maxOutputBytes ?? MAX_OUTPUT_DEFECTO,
  };
}

// ---------------------------------------------------------------------------
// Compositor argv
// ---------------------------------------------------------------------------

interface ArgvCompuesto {
  readonly cmd: string;
  readonly argv: ReadonlyArray<string>;
  readonly aislamiento: NivelAislamiento;
  readonly mecanismoRed: MecanismoRed;
  readonly mecanismoRlimit: MecanismoRlimit;
}

function resolverModoRedEfectivo(
  modo: ModoRed,
  rt: RuntimeDetectado,
): { mecanismo: MecanismoRed; failFast: boolean } {
  if (modo === 'none') return { mecanismo: 'ninguno', failFast: false };
  if (modo === 'unshare') {
    if (!rt.unshareDisponible) return { mecanismo: 'ninguno', failFast: true };
    return { mecanismo: 'unshare', failFast: false };
  }
  if (modo === 'firejail') {
    if (!rt.firejailDisponible) return { mecanismo: 'ninguno', failFast: true };
    return { mecanismo: 'firejail', failFast: false };
  }
  // auto
  if (rt.unshareDisponible) return { mecanismo: 'unshare', failFast: false };
  if (rt.firejailDisponible) return { mecanismo: 'firejail', failFast: false };
  return { mecanismo: 'ninguno', failFast: false };
}

/**
 * Compone el argv en capas (red -> rlimit -> cmd real). Devuelve la
 * primera capa como `cmd` y el resto como `argv` para `spawn`.
 *
 * @internal Exportado para tests adversariales.
 */
export function componerArgv(
  cmd: string,
  args: ReadonlyArray<string>,
  rt: RuntimeDetectado,
  modo: ModoRed,
  limites: LimitesResueltos,
  /**
   * Directorio temporal del sandbox. Si se pasa y el mecanismo es
   * firejail, se añade `--private=<cwd>` para aislar el filesystem
   * del resto del home del usuario (S-A03).
   */
  cwdPrivado?: string,
): ArgvCompuesto {
  const interior: string[] = [];
  let mecanismoRlimit: MecanismoRlimit = 'ninguno';

  if (rt.prlimitDisponible) {
    interior.push(
      rt.rutas.prlimit ?? '/usr/bin/prlimit',
      `--as=${limites.maxMemoriaBytes}`,
      `--cpu=${limites.maxCpuSegundos}`,
      `--nofile=${limites.maxNofile}`,
      `--fsize=${limites.maxFsizeBytes}`,
      '--',
    );
    mecanismoRlimit = 'prlimit';
  }

  // Resolver ruta absoluta del comando real (V-03)
  const cmdAbsoluto = cmd.startsWith('/') ? cmd : resolverRutaAbsolutaSync(cmd);
  interior.push(cmdAbsoluto, ...args);

  const efectivo = resolverModoRedEfectivo(modo, rt);
  if (efectivo.failFast) {
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.KB_SKIN_NETWORK_ISOLATION_PARCIAL,
      mensaje: `aislamiento de red solicitado (${modo}) no disponible en este sistema`,
      metadatos: { modoSolicitado: modo },
    });
  }

  if (efectivo.mecanismo === 'unshare') {
    const ruta = rt.rutas.unshare ?? '/usr/bin/unshare';
    return {
      cmd: ruta,
      argv: ['-rn', ...interior],
      aislamiento: mecanismoRlimit === 'prlimit' ? 'fuerte' : 'medio',
      mecanismoRed: 'unshare',
      mecanismoRlimit,
    };
  }
  if (efectivo.mecanismo === 'firejail') {
    const ruta = rt.rutas.firejail ?? '/usr/bin/firejail';
    const flagsFirejail = ['--quiet', '--net=none'];
    // Aislamiento de FS: el proceso solo ve el tmpdir del sandbox.
    if (cwdPrivado !== undefined && cwdPrivado.length > 0) {
      flagsFirejail.push(`--private=${cwdPrivado}`);
    }
    return {
      cmd: ruta,
      argv: [...flagsFirejail, '--', ...interior],
      aislamiento: mecanismoRlimit === 'prlimit' ? 'fuerte' : 'medio',
      mecanismoRed: 'firejail',
      mecanismoRlimit,
    };
  }
  // Sin aislamiento de red el nivel NUNCA supera 'minimo', haya o no
  // prlimit: limitar recursos no impide que código no confiable lea
  // ficheros del usuario y los exfiltre por red. 'medio'/'fuerte'
  // implican siempre red aislada y son los únicos niveles que
  // `aseverarAislamientoSuficiente` acepta para ejecutar código
  // (auditoría 2026-06, hallazgo I-3).
  const head = interior[0];
  if (head === undefined) {
    throw new Error('componerArgv: pila interior vacia (bug)');
  }
  return {
    cmd: head,
    argv: interior.slice(1),
    aislamiento: 'minimo',
    mecanismoRed: 'ninguno',
    mecanismoRlimit,
  };
}

// ---------------------------------------------------------------------------
// Captura con cota
// ---------------------------------------------------------------------------

interface CapturaConCota {
  readonly texto: Promise<string>;
  /** Mutable: el productor lo lee tras `end`. */
  readonly estado: { truncado: boolean };
}

function capturaConCota(
  flujo: NodeJS.ReadableStream,
  maxBytes: number,
  onExceso: () => void,
): CapturaConCota {
  let acumulado = 0;
  const partes: Buffer[] = [];
  const estado = { truncado: false };
  const texto = new Promise<string>((resolve, reject) => {
    flujo.on('data', (chunk: Buffer) => {
      if (estado.truncado) return;
      const restante = maxBytes - acumulado;
      if (chunk.length > restante) {
        if (restante > 0) partes.push(chunk.subarray(0, restante));
        acumulado = maxBytes;
        estado.truncado = true;
        try {
          onExceso();
        } catch {
          /* ignored */
        }
      } else {
        partes.push(chunk);
        acumulado += chunk.length;
      }
    });
    flujo.once('end', () => {
      resolve(stripAnsi(Buffer.concat(partes).toString('utf8')));
    });
    flujo.once('error', (err) => reject(err));
  });
  return { texto, estado };
}

/** Elimina secuencias ANSI escape (V-18) antes de persistir evidence. */
function stripAnsi(s: string): string {
  // Construir patrones referenciando ESC (0x1b) por codepoint para que el
  // fuente no contenga caracteres de control literales.
  const ESC = String.fromCharCode(27);
  // CSI: ESC [ params letra final (cota 32 chars).
  const reCsi = new RegExp(`${ESC}\\[[0-9;?]{0,32}[ -/]*[@-~]`, 'g');
  // OSC: ESC ] ... BEL (0x07) o ST (ESC + barra). Cota 256.
  const reOsc = new RegExp(`${ESC}\\][^\\x07\\x1b]{0,256}(\\x07|${ESC}\\\\)`, 'g');
  // ESC residual.
  const reLone = new RegExp(ESC, 'g');
  return s.replace(reCsi, '').replace(reOsc, '').replace(reLone, '');
}

// ---------------------------------------------------------------------------
// API publica
// ---------------------------------------------------------------------------

/**
 * Ejecuta un comando en sandbox aislado. No usa shell, no hereda env del
 * padre, aplica limites de recursos y captura output con cota dura.
 *
 * @param args Parametros de ejecucion (cmd, args, stdin, limites).
 * @param _runtime Solo para tests; inyecta runtime detectado a mano.
 * @throws ErrorTipado KB_SKIN_NETWORK_ISOLATION_PARCIAL si se fuerza un
 *   mecanismo no disponible.
 * @throws ErrorTipado KB_SKIN_OUTPUT_DEMASIADO_GRANDE si stdout/stderr
 *   excede `maxOutputBytes`.
 */
export async function ejecutarEnSandbox(
  args: ArgsSandbox,
  _runtime?: RuntimeDetectado,
): Promise<ResultadoSandbox> {
  // Asserto duro: spawn shell:false invariante (V-16, V-17).
  // No se construye spawn de otra manera en este modulo.
  if (!Number.isFinite(args.timeoutMs)) {
    throw new RangeError(`timeoutMs no es numero finito: ${String(args.timeoutMs)}`);
  }
  if (args.timeoutMs < TIMEOUT_MIN_MS || args.timeoutMs > TIMEOUT_MAX_MS) {
    throw new RangeError(
      `timeoutMs fuera de rango [${TIMEOUT_MIN_MS}, ${TIMEOUT_MAX_MS}]: ${args.timeoutMs}`,
    );
  }

  const rt = _runtime ?? detectarRuntime();
  // mkdtempSync crea con 0700 por defecto desde Node 18; reforzamos
  // explicitamente con chmodSync 0o700 (V-14: idempotente sobre el path
  // recien creado, sin ventana TOCTOU significativa al ser propio).
  const cwd = mkdtempSync(join(tmpdir(), PREFIJO_TMPDIR));
  try {
    chmodSync(cwd, 0o700);
  } catch {
    /* best-effort */
  }
  const envMin = construirEnvMinimo(cwd);
  const limites = resolverLimites(args);
  const compuesto = componerArgv(
    args.cmd,
    args.args,
    rt,
    args.forzarAislamiento ?? 'auto',
    limites,
    cwd,
  );

  const inicio = Date.now();
  let killedPorTimeout = false;
  let killedPorOutput = false;

  try {
    const proc = spawn(compuesto.cmd, [...compuesto.argv], {
      cwd,
      env: { ...envMin },
      stdio: ['pipe', 'pipe', 'pipe'],
      shell: false, // invariante; nunca cambia. V-16.
      detached: false,
      windowsHide: true,
    });

    // stdin: escribir y cerrar; si no hay, cerrar directamente.
    if (proc.stdin !== null) {
      if (typeof args.stdin === 'string') {
        proc.stdin.end(args.stdin, 'utf8');
      } else {
        proc.stdin.end();
      }
    }

    const matarPorOutput = (): void => {
      killedPorOutput = true;
      if (!proc.killed) {
        proc.kill('SIGKILL');
      }
    };

    if (proc.stdout === null || proc.stderr === null) {
      throw new Error('spawn no devolvio stdout/stderr (bug interno)');
    }
    const capStdout = capturaConCota(proc.stdout, limites.maxOutputBytes, matarPorOutput);
    const capStderr = capturaConCota(proc.stderr, limites.maxOutputBytes, matarPorOutput);

    // Timeout primario SIGTERM + refuerzo SIGKILL +5s (V-06).
    const timerTerm = setTimeout(() => {
      killedPorTimeout = true;
      if (!proc.killed) proc.kill('SIGTERM');
    }, args.timeoutMs);
    timerTerm.unref();

    const timerKill = setTimeout(() => {
      if (!proc.killed) proc.kill('SIGKILL');
    }, args.timeoutMs + REFUERZO_SIGKILL_MS);
    timerKill.unref();

    const { codigoSalida, senal } = await new Promise<{
      codigoSalida: number;
      senal: NodeJS.Signals | null;
    }>((resolve) => {
      proc.once('exit', (code, sig) => {
        resolve({ codigoSalida: code ?? -1, senal: sig });
      });
      proc.once('error', () => {
        resolve({ codigoSalida: -1, senal: null });
      });
    });
    clearTimeout(timerTerm);
    clearTimeout(timerKill);

    const stdout = await capStdout.texto;
    const stderr = await capStderr.texto;

    if (killedPorOutput) {
      // V-18: cota excedida -> lanzar codigo tipado.
      throw new ErrorTipado({
        codigo: CODIGOS_ERROR.KB_SKIN_OUTPUT_DEMASIADO_GRANDE,
        mensaje: `stdout/stderr excedio cota ${limites.maxOutputBytes} bytes; subproceso matado`,
        metadatos: {
          stdoutBytes: stdout.length,
          stderrBytes: stderr.length,
          limite: limites.maxOutputBytes,
        },
      });
    }

    return {
      stdout,
      stderr,
      codigoSalida: killedPorTimeout ? -1 : codigoSalida,
      senal,
      tiempoMs: Date.now() - inicio,
      aislamiento: compuesto.aislamiento,
      mecanismoRed: compuesto.mecanismoRed,
      mecanismoRlimit: compuesto.mecanismoRlimit,
      stdoutTruncado: capStdout.estado.truncado,
      stderrTruncado: capStderr.estado.truncado,
      killedPorTimeout,
      killedPorOutput,
    };
  } finally {
    // V-13: rmSync recursive force; no sigue symlinks por defecto en Node.
    try {
      rmSync(cwd, { recursive: true, force: true, maxRetries: 3 });
    } catch {
      /* best-effort */
    }
  }
}

/**
 * Comprueba si el lenguaje solicitado puede ejecutarse con el nivel de
 * aislamiento detectado. Fail-loud (§6 threat model):
 *   - `minimo` rechaza `code` (python/bash/js/ts).
 *   - `medio` o `fuerte` aceptan todos los soportados.
 *
 * @throws ErrorTipado KB_SKIN_AISLAMIENTO_INSUFICIENTE si no procede.
 */
export function aseverarAislamientoSuficiente(nivel: NivelAislamiento, lenguaje: string): void {
  if (nivel === 'minimo') {
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.KB_SKIN_AISLAMIENTO_INSUFICIENTE,
      mensaje: `aislamiento 'minimo' insuficiente para lenguaje ${lenguaje}; requiere prlimit o unshare`,
      metadatos: { nivel, lenguaje },
    });
  }
}
