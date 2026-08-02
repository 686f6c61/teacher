/**
 * @module @uni-686f6c61/teacher-kb/ingest/parsers/pptx/tipos
 *
 * Tipos públicos del parser PPTX (HU-32). Se aíslan en este archivo
 * para evitar dependencias cíclicas entre `index.ts`, `detect-libreoffice.ts`
 * y `convert.ts`.
 *
 */

/**
 * Plataforma normalizada del sistema operativo. Usa los valores que
 * devuelve `process.platform` en Node, restringidos al subconjunto que
 * documentamos en los mensajes de instalación.
 */
export type PlataformaSO = 'linux' | 'darwin' | 'win32' | (string & {});

/**
 * Versión mínima EXIGIDA de LibreOffice para evitar CVE-2024-12425 y
 * CVE-2024-12426 (https://www.libreoffice.org/about-us/security/advisories/).
 */
export const LIBREOFFICE_VERSION_MINIMA = '24.8.4' as const;

/**
 * Timeout duro para la conversión PPTX → PDF, en milisegundos. Si el
 * proceso de LibreOffice tarda más, se envía SIGTERM y, 5 s después, SIGKILL.
 */
export const TIMEOUT_CONVERSION_MS = 120_000 as const;

/**
 * Hueco entre SIGTERM y SIGKILL (ms) cuando expira el timeout. Se
 * exporta como constante para que los tests puedan inyectar un valor
 * más corto sin esperar 5 segundos reales.
 */
export const GRACIA_SIGKILL_MS = 5_000 as const;

/**
 * Información parseada de la salida de `libreoffice --version`.
 */
export interface VersionLibreOffice {
  /** Versión completa en formato semver de tres componentes (p. ej. `24.8.4`). */
  readonly version: string;
  /** Si la versión es >= {@link LIBREOFFICE_VERSION_MINIMA}. */
  readonly esSegura: boolean;
  /** Línea cruda devuelta por el binario (para diagnóstico). */
  readonly raw: string;
}

/**
 * Resultado de la detección de LibreOffice en el sistema.
 */
export interface DeteccionLibreOffice {
  /** Comando ejecutable (`libreoffice` o `soffice`) listo para spawn. */
  readonly comando: string;
  /** Versión parseada. */
  readonly version: VersionLibreOffice;
}

/**
 * Resultado de la conversión PPTX → PDF.
 */
export interface ResultadoConversionPptx {
  /** Ruta absoluta al PDF resultante en el sandbox temporal. */
  readonly rutaPdf: string;
  /** Directorio sandbox creado (el llamador puede leerlo antes del cleanup). */
  readonly tmpdir: string;
  /** Cleanup explícito del sandbox; idempotente. */
  cleanup(): Promise<void>;
}

/**
 * Opciones de la conversión PPTX → PDF. Todas las dependencias
 * "infectables" (spawn, fs, env, plataforma) son inyectables para tests.
 */
export interface OpcionesConvertirPptx {
  /** Buffer del fichero PPTX original. */
  readonly datos: Uint8Array;
  /** Resultado de `detectarLibreOffice` (override permitido en tests). */
  readonly deteccion?: DeteccionLibreOffice;
  /** Timeout en ms (override de {@link TIMEOUT_CONVERSION_MS}). */
  readonly timeoutMs?: number;
  /** Plataforma a tratar (override de `process.platform`). */
  readonly plataforma?: PlataformaSO;
  /** Hook para spawning del proceso; por defecto usa `node:child_process`. */
  readonly spawn?: SpawnLike;
  /** Hook para inspeccionar si `unshare --net` está disponible (Linux). */
  readonly tieneUnshareNet?: () => boolean;
  /** Logger para advertencias no bloqueantes (p. ej. unshare ausente). */
  readonly logger?: { warn: (mensaje: string) => void };
  /**
   * Gracia entre SIGTERM y SIGKILL en ms cuando expira el timeout.
   * Solo se usa para tests; producción aplica {@link GRACIA_SIGKILL_MS}.
   */
  readonly graciaSigkillMs?: number;
}

/**
 * Contrato mínimo de `spawn` que necesitamos. Coincide con la firma
 * relevante de `node:child_process.spawn`.
 */
export type SpawnLike = (
  comando: string,
  args: ReadonlyArray<string>,
  opciones: {
    readonly cwd?: string;
    readonly env?: NodeJS.ProcessEnv;
    readonly stdio?: 'ignore' | 'pipe';
  },
) => ProcesoSpawnLike;

/**
 * Subconjunto del `ChildProcess` que usa el módulo de conversión.
 */
export interface ProcesoSpawnLike {
  readonly stdout?: NodeJS.ReadableStream | null;
  readonly stderr?: NodeJS.ReadableStream | null;
  readonly pid?: number | undefined;
  on(evento: 'exit', cb: (code: number | null, signal: NodeJS.Signals | null) => void): this;
  on(evento: 'error', cb: (err: Error) => void): this;
  kill(signal?: NodeJS.Signals): boolean;
}

/**
 * Contrato mínimo de la detección de LibreOffice. Permite inyectar un
 * detector falso en tests del `convert`.
 */
export interface DependenciasDetectar {
  /** Hook spawn (por defecto `node:child_process.spawn`). */
  readonly spawn?: SpawnLike;
  /** Plataforma a tratar (override de `process.platform`). */
  readonly plataforma?: PlataformaSO;
  /** Lista de comandos a probar en orden (override del defecto por SO). */
  readonly candidatos?: ReadonlyArray<string>;
}
