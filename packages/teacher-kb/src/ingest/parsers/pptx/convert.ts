/**
 * @module @uni-686f6c61/teacher-kb/ingest/parsers/pptx/convert
 *
 * Conversión PPTX → PDF mediante LibreOffice headless en un sandbox
 * temporal (HU-32, TM2-18 mitigations).
 *
 * Mitigaciones aplicadas:
 *  - Sandbox `mkdtempSync` con permisos `0o700` (POSIX).
 *  - Cleanup en `finally` con `rmSync(recursive, force, maxRetries=3)`.
 *  - Variables de entorno saneadas: solo `PATH`, `HOME=<tmpdir>`,
 *    `TMPDIR=<tmpdir>`, `LANG`. Sin `AWS_*`/`GOOGLE_*`/`ANTHROPIC_*`/etc.
 *  - `spawn` sin shell, argv como array; sin concatenación de strings.
 *  - Timeout duro 120 s. SIGTERM al expirar; SIGKILL 5 s más tarde.
 *  - En Linux con `unshare` disponible, el comando se envuelve en
 *    `unshare -n` para denegar acceso a la red durante la conversión.
 *  - Versión insegura del binario se rechaza ANTES de ejecutar (defensa
 *    en profundidad sobre el resultado de `detectarLibreOffice`).
 *
 * Devuelve un `ResultadoConversionPptx` que expone la ruta al PDF y un
 * `cleanup()` idempotente; el llamador es responsable de invocarlo en
 * `finally` (lo hace `parsearPptx` por nosotros).
 */

import * as procesoHijo from 'node:child_process';
import { chmodSync, existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { CODIGOS_ERROR, ErrorTipado } from '@uni-686f6c61/core';
import {
  GRACIA_SIGKILL_MS,
  type OpcionesConvertirPptx,
  type PlataformaSO,
  type ProcesoSpawnLike,
  type ResultadoConversionPptx,
  type SpawnLike,
  TIMEOUT_CONVERSION_MS,
} from './tipos.js';

const SPAWN_NATIVO_TIPADO: SpawnLike = (comando, args, opciones): ProcesoSpawnLike =>
  procesoHijo.spawn(comando, [...args], {
    cwd: opciones.cwd,
    env: opciones.env,
    stdio: opciones.stdio ?? 'pipe',
    shell: false,
  });

const PREFIJOS_ENV_PROHIBIDOS: ReadonlyArray<string> = [
  'AWS_',
  'GOOGLE_',
  'ANTHROPIC_',
  'OPENAI_',
  'OPENROUTER_',
  'VOYAGE',
  'HF_',
  'HUGGINGFACE',
  'AZURE_',
];

function tieneUnshareNetPorDefecto(): boolean {
  try {
    const r = procesoHijo.spawnSync('unshare', ['--help'], { stdio: 'ignore', shell: false });
    return r.status === 0;
  } catch {
    return false;
  }
}

function envSaneado(tmpdirSandbox: string): NodeJS.ProcessEnv {
  // PATH y LANG se permiten porque son inocuos y LibreOffice los necesita
  // para localizar libs propias y la locale.
  const PATH = process.env['PATH'] ?? '';
  const LANG = process.env['LANG'] ?? 'C.UTF-8';
  // Defensa adicional: si alguna variable inocua suena a credencial,
  // la filtramos.
  const env: NodeJS.ProcessEnv = {
    PATH,
    HOME: tmpdirSandbox,
    TMPDIR: tmpdirSandbox,
    LANG,
  };
  return env;
}

function entornoNoContieneSensibles(env: NodeJS.ProcessEnv): boolean {
  for (const clave of Object.keys(env)) {
    for (const prefijo of PREFIJOS_ENV_PROHIBIDOS) {
      if (clave.startsWith(prefijo)) return false;
    }
  }
  return true;
}

function crearSandbox(): string {
  const dir = mkdtempSync(path.join(tmpdir(), 'kb-pptx-'));
  if (process.platform !== 'win32') {
    chmodSync(dir, 0o700);
  }
  return dir;
}

function rutaPdfEsperada(tmpdirSandbox: string, basename: string): string {
  return path.join(tmpdirSandbox, `${basename}.pdf`);
}

function fabricarCleanup(tmpdirSandbox: string): () => Promise<void> {
  let yaLimpiado = false;
  return async (): Promise<void> => {
    if (yaLimpiado) return;
    yaLimpiado = true;
    try {
      rmSync(tmpdirSandbox, { recursive: true, force: true, maxRetries: 3 });
    } catch {
      // Cleanup best-effort; no propagamos el error.
    }
  };
}

interface ResultadoSpawnSpawn {
  readonly exitCode: number | null;
  readonly signal: NodeJS.Signals | null;
  readonly stderr: string;
  readonly errorSpawn: Error | undefined;
  readonly timeoutDisparado: boolean;
}

async function leerStreamCompleto(s: NodeJS.ReadableStream | null | undefined): Promise<string> {
  if (s === null || s === undefined) return '';
  let texto = '';
  try {
    for await (const chunk of s) {
      texto += typeof chunk === 'string' ? chunk : (chunk as Buffer).toString('utf8');
    }
  } catch {
    // ignore
  }
  return texto;
}

async function ejecutarConTimeout(args: {
  readonly spawn: SpawnLike;
  readonly comando: string;
  readonly argv: ReadonlyArray<string>;
  readonly env: NodeJS.ProcessEnv;
  readonly cwd: string;
  readonly timeoutMs: number;
  readonly graciaSigkillMs: number;
}): Promise<ResultadoSpawnSpawn> {
  return new Promise<ResultadoSpawnSpawn>((resolve) => {
    let proceso: ProcesoSpawnLike;
    try {
      proceso = args.spawn(args.comando, args.argv, {
        cwd: args.cwd,
        env: args.env,
        stdio: 'pipe',
      });
    } catch (err) {
      resolve({
        exitCode: null,
        signal: null,
        stderr: '',
        errorSpawn: err instanceof Error ? err : new Error(String(err)),
        timeoutDisparado: false,
      });
      return;
    }

    let errorEmitido: Error | undefined;
    let timeoutDisparado = false;
    let resuelto = false;

    const stderrP = leerStreamCompleto(proceso.stderr);
    // stdout no se usa pero se drena para evitar pipe lleno.
    void leerStreamCompleto(proceso.stdout);

    const timerKill = setTimeout(() => {
      timeoutDisparado = true;
      proceso.kill('SIGTERM');
      setTimeout(() => {
        if (!resuelto) {
          proceso.kill('SIGKILL');
        }
      }, args.graciaSigkillMs);
    }, args.timeoutMs);

    proceso.on('error', (err) => {
      errorEmitido = err;
    });

    proceso.on('exit', async (code, signal) => {
      if (resuelto) return;
      resuelto = true;
      clearTimeout(timerKill);
      const stderr = await stderrP;
      resolve({
        exitCode: code,
        signal,
        stderr,
        errorSpawn: errorEmitido,
        timeoutDisparado,
      });
    });
  });
}

function lanzarFallo(
  razon: string,
  detalles: Readonly<Record<string, unknown>>,
  mensaje: string,
): never {
  throw new ErrorTipado({
    codigo: CODIGOS_ERROR.KB_CONVERSION_PPTX_FALLO,
    mensaje,
    metadatos: { razon, ...detalles },
  });
}

/**
 * Firma ZIP local file header: `PK\x03\x04` (RFC PKWARE APPNOTE 4.3.7).
 * Cualquier fichero PPTX válido es un contenedor ZIP y empieza con
 * estos cuatro bytes. Verificarlos antes de invocar LibreOffice es una
 * defensa en profundidad sobre el `--safe-mode`: bloqueamos cualquier
 * payload que no sea un ZIP antes de tocar el binario externo.
 */
const FIRMA_ZIP: ReadonlyArray<number> = [0x50, 0x4b, 0x03, 0x04];

function tieneMagicBytesZip(datos: Uint8Array): boolean {
  if (datos.byteLength < FIRMA_ZIP.length) return false;
  for (let i = 0; i < FIRMA_ZIP.length; i++) {
    if (datos[i] !== FIRMA_ZIP[i]) return false;
  }
  return true;
}

function construirArgvLibreOffice(outdir: string, rutaPptx: string): ReadonlyArray<string> {
  return [
    '--norestore',
    '--nofirststartwizard',
    '--nologo',
    '--headless',
    '--safe-mode',
    '--convert-to',
    'pdf',
    '--outdir',
    outdir,
    rutaPptx,
  ];
}

/**
 * Convierte un buffer PPTX a PDF en un sandbox temporal con LibreOffice
 * headless. El resultado incluye la ruta al PDF y un cleanup explícito.
 *
 * @throws ErrorTipado KB_CONVERSION_PPTX_FALLO en cualquier rama de
 *   fallo (versión insegura, spawn error, timeout, exit != 0, PDF no
 *   generado). El `metadatos.razon` discrimina la causa.
 */
export async function convertirPptxAPdf(
  opciones: OpcionesConvertirPptx,
): Promise<ResultadoConversionPptx> {
  if (opciones.deteccion === undefined) {
    lanzarFallo(
      'DETECCION_REQUERIDA',
      {},
      'convertirPptxAPdf exige una deteccion previa de LibreOffice; el llamador debe inyectarla.',
    );
  }
  if (!opciones.deteccion.version.esSegura) {
    lanzarFallo(
      'LIBREOFFICE_VERSION_UNSUPPORTED',
      {
        versionDetectada: opciones.deteccion.version.version,
        raw: opciones.deteccion.version.raw,
      },
      `Rechazo de versión insegura ${opciones.deteccion.version.version}: no se ejecuta la conversión.`,
    );
  }

  // Defensa en profundidad TM2-18: rechazamos buffers que no sean un
  // ZIP válido antes de tocar disco o el binario externo. Un PPTX es
  // siempre un contenedor ZIP (Open Packaging Conventions); todo lo
  // que no empiece por PK\x03\x04 es payload sospechoso.
  if (!tieneMagicBytesZip(opciones.datos)) {
    lanzarFallo(
      'MAGIC_BYTES_INVALIDOS',
      {
        tamanoBytes: opciones.datos.byteLength,
        primerosBytes: Array.from(opciones.datos.slice(0, 4)),
      },
      'El buffer recibido no comienza con la firma ZIP (PK\\x03\\x04). PPTX inválido.',
    );
  }

  const plataforma: PlataformaSO = opciones.plataforma ?? (process.platform as PlataformaSO);
  const timeoutMs = opciones.timeoutMs ?? TIMEOUT_CONVERSION_MS;
  const graciaSigkillMs = opciones.graciaSigkillMs ?? GRACIA_SIGKILL_MS;
  const spawn = opciones.spawn ?? SPAWN_NATIVO_TIPADO;
  const tieneUnshareNet = opciones.tieneUnshareNet ?? tieneUnshareNetPorDefecto;
  const logger = opciones.logger ?? { warn: (): void => undefined };

  const tmpdirSandbox = crearSandbox();
  const cleanup = fabricarCleanup(tmpdirSandbox);

  try {
    const basename = 'entrada';
    const rutaPptx = path.join(tmpdirSandbox, `${basename}.pptx`);
    writeFileSync(rutaPptx, Buffer.from(opciones.datos));

    const env = envSaneado(tmpdirSandbox);
    if (!entornoNoContieneSensibles(env)) {
      // Invariante defensivo: la lista blanca interna no debe casar
      // ningún prefijo prohibido. Si ocurre es un bug.
      await cleanup();
      lanzarFallo(
        'ENV_SANITIZACION_BUG',
        {},
        'Saneado de entorno no consistente con la lista negra de prefijos sensibles.',
      );
    }

    let comandoEfectivo = opciones.deteccion.comando;
    let argvEfectivo = construirArgvLibreOffice(tmpdirSandbox, rutaPptx);
    if (plataforma === 'linux') {
      if (tieneUnshareNet()) {
        argvEfectivo = ['-n', comandoEfectivo, ...argvEfectivo];
        comandoEfectivo = 'unshare';
      } else {
        logger.warn(
          'unshare --net no disponible: la conversión PPTX se ejecuta SIN aislamiento de red. ' +
            'Instala util-linux para reforzar la mitigación TM2-18.',
        );
      }
    }

    const resultado = await ejecutarConTimeout({
      spawn,
      comando: comandoEfectivo,
      argv: argvEfectivo,
      env,
      cwd: tmpdirSandbox,
      timeoutMs,
      graciaSigkillMs,
    });

    if (resultado.timeoutDisparado) {
      await cleanup();
      lanzarFallo(
        'TIMEOUT',
        { timeoutMs, signal: resultado.signal, stderr: resultado.stderr.slice(0, 1024) },
        `LibreOffice excedió el timeout de ${timeoutMs} ms y fue terminado.`,
      );
    }
    if (resultado.errorSpawn !== undefined) {
      await cleanup();
      lanzarFallo(
        'SPAWN_ERROR',
        { causaTipo: resultado.errorSpawn.constructor.name },
        `No se pudo lanzar el binario de LibreOffice: ${resultado.errorSpawn.message}.`,
      );
    }
    if (resultado.exitCode !== 0) {
      await cleanup();
      lanzarFallo(
        'EXIT_NON_ZERO',
        {
          exitCode: resultado.exitCode,
          signal: resultado.signal,
          stderr: resultado.stderr.slice(0, 1024),
        },
        `LibreOffice terminó con exit ${resultado.exitCode ?? 'null'} (signal=${resultado.signal ?? 'null'}).`,
      );
    }

    const rutaPdf = rutaPdfEsperada(tmpdirSandbox, basename);
    if (!existsSync(rutaPdf)) {
      await cleanup();
      lanzarFallo(
        'PDF_NO_GENERADO',
        { rutaPdfEsperada: rutaPdf, stderr: resultado.stderr.slice(0, 1024) },
        'LibreOffice no generó el PDF esperado en el outdir del sandbox.',
      );
    }

    return {
      rutaPdf,
      tmpdir: tmpdirSandbox,
      cleanup,
    };
  } catch (err) {
    // Garantiza limpieza en cualquier rama de fallo distinta a las que
    // ya invocaron cleanup arriba. cleanup es idempotente.
    await cleanup();
    throw err;
  }
}
