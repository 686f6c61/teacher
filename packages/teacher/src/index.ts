/**
 * @module @uni-686f6c61/teacher
 *
 * Paquete umbrella de la suite. Expone el dispatcher, la whitelist de
 * handlers y el punto de entrada CLI directo.
 *
 * @see docs/development.md
 * @see docs/guides/pi-dev.md
 */

import { CLI_VERSION, PACKAGE_NAME } from './lib/branding.js';

export { PACKAGE_NAME };
export const PACKAGE_VERSION = CLI_VERSION;

// API pública del paquete umbrella
export { dispatch } from './cli.js';
export type { ApiHija, Dependencias, ResumenEjecucion } from './commands/dependencias.js';
export { dependenciasStub } from './commands/dependencias.js';
export { dependenciasProd } from './commands/dependencias-prod.js';
export type { HandlerPuro } from './commands/index.js';
export {
  type ArgsSetup,
  configPuro,
  type DatosNoInteractivos,
  ejecutarSetupHandler,
  HANDLERS,
  ingestPuro,
  obtenerHandler,
  onboardPuro,
  statusPuro,
} from './commands/index.js';
export {
  IdSchema,
  parsearFlags,
  RutaSchema,
  TemaSchema,
  UrlSchema,
  validarArg,
} from './lib/args.js';
export {
  ASCII_OWNER,
  CLI_TAGLINE,
  CLI_VERSION,
  formatearMarcaCli,
  GITHUB_OWNER,
  GITHUB_REPO,
} from './lib/branding.js';
export type { ConfigCurso } from './lib/config.js';
export {
  CLAVES_PROHIBIDAS_EN_CONFIG,
  ConfigSchema,
  esClaveProhibida,
  escribirConfigConBackup,
  leerConfig,
} from './lib/config.js';
export type { ClaveApi, EstadoClave, PerfilModelos } from './lib/env.js';
export {
  CLAVES_API_CONOCIDAS,
  obtenerEstadoClave,
  resumenClaves,
  tieneClavesParaPerfil,
} from './lib/env.js';
export type { ExitCodeValor } from './lib/exit-codes.js';
export { ExitCode } from './lib/exit-codes.js';
export type { EntradaI18n } from './lib/i18n-errors.js';
export { I18N_ERRORS, traducir } from './lib/i18n-errors.js';
export type { ConfigInicial, OpcionesOnboardScript, ResultadoOnboard } from './lib/onboard.js';
export {
  construirYamlConfig,
  ejecutarOnboardScript,
  generarLineasExport,
} from './lib/onboard.js';
export type { ColumnaTabla, OpcionesOutput } from './lib/output.js';
export {
  aviso,
  color,
  error,
  exito,
  formatearTabla,
  info,
  opcionesPorDefecto,
  sanitizarParaTty,
} from './lib/output.js';
export { LONGITUD_MAXIMA_RUTA, resolverPathSeguro } from './lib/paths.js';
export type { NombreComando, Workflow } from './lib/workflows-schema.js';
export {
  NOMBRES_COMANDO_VALIDOS,
  WorkflowSchema,
} from './lib/workflows-schema.js';

/**
 * Objeto `handlers` consumido por workflows YAML vía `handler.export`
 * (ver workflows-schema.ts). Las claves del objeto coinciden con la
 * parte final del campo `export` del YAML (`handlers.ingest`,
 * `handlers.status`, etc.).
 */
import { obtenerHandler as _obtenerHandler } from './commands/index.js';
import { NOMBRES_COMANDO_VALIDOS } from './lib/workflows-schema.js';

function nombrePropiedad(comando: string): string {
  // 'teacher:propose-topics' -> 'proposeTopics'
  const sufijo = comando.replace(/^teacher:/, '');
  return sufijo
    .split('-')
    .map((p, i) => (i === 0 ? p : p.charAt(0).toUpperCase() + p.slice(1)))
    .join('');
}

export const handlers = Object.freeze(
  Object.fromEntries(
    NOMBRES_COMANDO_VALIDOS.map((nombre) => [nombrePropiedad(nombre), _obtenerHandler(nombre)]),
  ),
);
