/**
 * @module @uni-686f6c61/teacher-kb/ingest/parsers/pptx/detect-libreoffice
 *
 * Detección runtime de LibreOffice headless (HU-32, TM2-18).
 *
 * Política:
 *  1. Probar `libreoffice --version` y `soffice --version` en orden.
 *  2. Parsear la primera línea (formato típico:
 *     `LibreOffice 24.8.4.2 50(Build:2)`).
 *  3. Exigir versión >= 24.8.4 (CVE-2024-12425 + CVE-2024-12426). Si la
 *     versión es inferior se propaga `KB_CONVERSION_PPTX_FALLO` con
 *     subcódigo `LIBREOFFICE_VERSION_UNSUPPORTED` y mensaje que cita los
 *     CVEs.
 *  4. Si ningún candidato existe (ENOENT) se propaga
 *     `KB_CONVERSION_PPTX_FALLO` con subcódigo `LIBREOFFICE_NOT_FOUND` y
 *     un `hint` específico por SO en los metadatos.
 *
 * Seguridad: usamos `spawn(comando, argv[], {stdio:'pipe'})` SIN shell.
 * Los argumentos se pasan como array separado, lo que descarta cualquier
 * vector de inyección de comandos. El binario solo se invoca con la
 * bandera `--version`; no se concatena entrada de usuario.
 */

import * as procesoHijo from 'node:child_process';
import { CODIGOS_ERROR, ErrorTipado } from '@uni-686f6c61/core';
import { hintInstalacionLibreOffice } from './hints-instalacion.js';
import {
  type DependenciasDetectar,
  type DeteccionLibreOffice,
  LIBREOFFICE_VERSION_MINIMA,
  type PlataformaSO,
  type ProcesoSpawnLike,
  type SpawnLike,
  type VersionLibreOffice,
} from './tipos.js';

const CANDIDATOS_DEFECTO_POSIX: ReadonlyArray<string> = ['libreoffice', 'soffice'];
const CANDIDATOS_DEFECTO_WIN32: ReadonlyArray<string> = ['soffice', 'libreoffice'];

const REGEX_VERSION = /(\d+)\.(\d+)\.(\d+)/;

/**
 * Adaptador del `spawn` nativo (sin shell) a nuestro `SpawnLike`.
 * Nunca se invoca con `shell: true`.
 */
const SPAWN_NATIVO_TIPADO: SpawnLike = (comando, args, opciones): ProcesoSpawnLike =>
  procesoHijo.spawn(comando, [...args], {
    cwd: opciones.cwd,
    env: opciones.env,
    stdio: opciones.stdio ?? 'pipe',
    shell: false,
  });

interface Componentes3 {
  readonly mayor: number;
  readonly menor: number;
  readonly patch: number;
}

function partirVersion(version: string): Componentes3 | undefined {
  const m = REGEX_VERSION.exec(version);
  if (m === null) return undefined;
  const [, mayorStr, menorStr, patchStr] = m;
  if (mayorStr === undefined || menorStr === undefined || patchStr === undefined) {
    return undefined;
  }
  return {
    mayor: Number.parseInt(mayorStr, 10),
    menor: Number.parseInt(menorStr, 10),
    patch: Number.parseInt(patchStr, 10),
  };
}

function comparar(a: Componentes3, b: Componentes3): number {
  if (a.mayor !== b.mayor) return a.mayor - b.mayor;
  if (a.menor !== b.menor) return a.menor - b.menor;
  return a.patch - b.patch;
}

/**
 * Parsea una línea cruda de `libreoffice --version` y decide si la
 * versión es segura. Devuelve siempre una `VersionLibreOffice` válida;
 * si no encuentra patrón de versión, lanza `ErrorTipado` con código
 * `LIBREOFFICE_VERSION_UNSUPPORTED` (la situación se discrimina más
 * tarde en `detectarLibreOffice`).
 *
 * @throws ErrorTipado con `LIBREOFFICE_VERSION_UNSUPPORTED` si no se
 *   puede extraer una versión semántica.
 */
export function parsearVersionLibreOffice(salida: string): VersionLibreOffice {
  const primeraLinea = salida.split(/\r?\n/, 1)[0] ?? '';
  const partes = partirVersion(primeraLinea);
  if (partes === undefined) {
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.LIBREOFFICE_VERSION_UNSUPPORTED,
      mensaje:
        `No se ha podido extraer la versión de LibreOffice de "${primeraLinea}". ` +
        'Esperado patrón "LibreOffice X.Y.Z...".',
      metadatos: { raw: primeraLinea },
    });
  }
  const minimo = partirVersion(LIBREOFFICE_VERSION_MINIMA);
  if (minimo === undefined) {
    // Invariante: la constante interna debe parsearse. Defensa.
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.LIBREOFFICE_VERSION_UNSUPPORTED,
      mensaje: 'Versión mínima interna malformada.',
      metadatos: { constante: LIBREOFFICE_VERSION_MINIMA },
    });
  }
  const esSegura = comparar(partes, minimo) >= 0;
  return {
    version: `${partes.mayor}.${partes.menor}.${partes.patch}`,
    esSegura,
    raw: primeraLinea,
  };
}

function candidatosPorPlataforma(
  plataforma: PlataformaSO,
  override: ReadonlyArray<string> | undefined,
): ReadonlyArray<string> {
  if (override !== undefined) return override;
  return plataforma === 'win32' ? CANDIDATOS_DEFECTO_WIN32 : CANDIDATOS_DEFECTO_POSIX;
}

interface SalidaProceso {
  readonly stdout: string;
  readonly stderr: string;
  readonly exitCode: number | null;
  readonly errorSpawn: Error | undefined;
}

async function leerStream(stream: NodeJS.ReadableStream | null | undefined): Promise<string> {
  if (stream === null || stream === undefined) return '';
  let texto = '';
  for await (const chunk of stream) {
    texto += typeof chunk === 'string' ? chunk : (chunk as Buffer).toString('utf8');
  }
  return texto;
}

async function ejecutarVersion(spawn: SpawnLike, comando: string): Promise<SalidaProceso> {
  return new Promise<SalidaProceso>((resolve) => {
    let proceso: ProcesoSpawnLike;
    try {
      proceso = spawn(comando, ['--version'], { stdio: 'pipe' });
    } catch (err) {
      resolve({
        stdout: '',
        stderr: '',
        exitCode: null,
        errorSpawn: err instanceof Error ? err : new Error(String(err)),
      });
      return;
    }
    let errorEmitido: Error | undefined;
    const stdoutP = leerStream(proceso.stdout).catch(() => '');
    const stderrP = leerStream(proceso.stderr).catch(() => '');
    proceso.on('error', (err) => {
      errorEmitido = err;
    });
    proceso.on('exit', async (code) => {
      const [stdout, stderr] = await Promise.all([stdoutP, stderrP]);
      if (errorEmitido !== undefined) {
        resolve({ stdout, stderr, exitCode: code, errorSpawn: errorEmitido });
        return;
      }
      resolve({ stdout, stderr, exitCode: code, errorSpawn: undefined });
    });
  });
}

function lanzarNotFound(plataforma: PlataformaSO, intentos: ReadonlyArray<string>): never {
  const hint = hintInstalacionLibreOffice(plataforma);
  throw new ErrorTipado({
    codigo: CODIGOS_ERROR.KB_CONVERSION_PPTX_FALLO,
    mensaje: `LibreOffice no se ha encontrado en el PATH. ${hint}`,
    metadatos: {
      razon: 'LIBREOFFICE_NOT_FOUND',
      hint,
      plataforma,
      candidatos: [...intentos],
    },
  });
}

function lanzarVersionInsegura(version: VersionLibreOffice, comando: string): never {
  throw new ErrorTipado({
    codigo: CODIGOS_ERROR.KB_CONVERSION_PPTX_FALLO,
    mensaje:
      `LibreOffice versión insegura (${version.version}). Actualizar a ` +
      `>=${LIBREOFFICE_VERSION_MINIMA}. Vulnerable a CVE-2024-12425/CVE-2024-12426.`,
    metadatos: {
      razon: 'LIBREOFFICE_VERSION_UNSUPPORTED',
      versionDetectada: version.version,
      versionMinima: LIBREOFFICE_VERSION_MINIMA,
      cves: ['CVE-2024-12425', 'CVE-2024-12426'],
      comando,
      raw: version.raw,
    },
  });
}

/**
 * Detecta el binario de LibreOffice instalado y comprueba la versión
 * mínima de seguridad. Lanza `ErrorTipado` con `KB_CONVERSION_PPTX_FALLO`
 * en cualquier rama de fallo, con `metadatos.razon` discriminando.
 *
 * @example
 * const det = await detectarLibreOffice();
 * // det.comando -> 'libreoffice' | 'soffice'
 * // det.version.version -> '24.8.4'
 */
export async function detectarLibreOffice(
  deps: DependenciasDetectar = {},
): Promise<DeteccionLibreOffice> {
  const spawn = deps.spawn ?? SPAWN_NATIVO_TIPADO;
  const plataforma = deps.plataforma ?? (process.platform as PlataformaSO);
  const candidatos = candidatosPorPlataforma(plataforma, deps.candidatos);

  for (const comando of candidatos) {
    const salida = await ejecutarVersion(spawn, comando);
    if (salida.errorSpawn !== undefined) {
      // ENOENT u otro fallo al lanzar el proceso -> probamos el siguiente.
      continue;
    }
    if (salida.exitCode !== 0) {
      continue;
    }
    let version: VersionLibreOffice;
    try {
      version = parsearVersionLibreOffice(salida.stdout || salida.stderr);
    } catch {
      // Salida no parseable de un comando "homónimo": pasamos al siguiente.
      continue;
    }
    if (!version.esSegura) {
      lanzarVersionInsegura(version, comando);
    }
    return { comando, version };
  }

  lanzarNotFound(plataforma, candidatos);
}
