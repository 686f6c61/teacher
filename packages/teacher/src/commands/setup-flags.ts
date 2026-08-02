/**
 * @module @uni-686f6c61/teacher/commands/setup-flags
 *
 * Modo no interactivo de `teacher setup` vía flags (auditoría 2026-06,
 * MF-2):
 *
 *   teacher setup --proveedor nan --modelo qwen3.6
 *
 * La API key NUNCA viaja como flag (quedaría en el historial de shell y
 * en la lista de procesos): se lee de la variable de entorno canónica
 * del proveedor. El resto de la lógica reutiliza el camino
 * `noInteractivo` ya validado de `ejecutarSetupHandler`.
 */
import { CODIGOS_ERROR, ErrorTipado } from '@uni-686f6c61/core';
import type { ArgsSetup } from './setup.js';

const ENV_VAR_POR_PROVEEDOR: Readonly<Record<string, string>> = {
  anthropic: 'ANTHROPIC_API_KEY',
  openai: 'OPENAI_API_KEY',
  google: 'GOOGLE_API_KEY',
  nan: 'NAN_API_KEY',
  openrouter: 'OPENROUTER_API_KEY',
  'ollama-cloud': 'OLLAMA_API_KEY',
};

/**
 * Si los flags traen `--proveedor`, construye los `ArgsSetup` del modo
 * no interactivo; si no, devuelve los args originales (wizard).
 *
 * @throws ErrorTipado SLASH_ARG_INVALIDO si el proveedor no existe o
 *   falta `--modelo`; MISSING_API_KEY si la variable de entorno del
 *   proveedor no está definida.
 */
export function construirArgsSetupDesdeFlags(
  args: Readonly<Record<string, unknown>>,
  env: Readonly<Record<string, string | undefined>>,
): ArgsSetup {
  const proveedor = typeof args['proveedor'] === 'string' ? args['proveedor'].trim() : undefined;
  if (proveedor === undefined || proveedor.length === 0) {
    return args as unknown as ArgsSetup;
  }
  const envVar = ENV_VAR_POR_PROVEEDOR[proveedor];
  if (envVar === undefined) {
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.SLASH_ARG_INVALIDO,
      mensaje: `proveedor desconocido "${proveedor}"; válidos: ${Object.keys(ENV_VAR_POR_PROVEEDOR).join(', ')}`,
      metadatos: { proveedor },
    });
  }
  const modelo = typeof args['modelo'] === 'string' ? args['modelo'].trim() : undefined;
  if (modelo === undefined || modelo.length === 0) {
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.SLASH_ARG_INVALIDO,
      mensaje: 'el modo no interactivo exige --modelo <id> junto a --proveedor',
      metadatos: { proveedor },
    });
  }
  const apiKey = env[envVar];
  if (apiKey === undefined || apiKey.trim().length === 0) {
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.MISSING_API_KEY,
      mensaje: `falta la variable de entorno ${envVar} con la clave de "${proveedor}"; expórtala antes de ejecutar el setup no interactivo`,
      metadatos: { proveedor, envVar },
    });
  }
  const nombreProfesor =
    typeof args['nombreProfesor'] === 'string' && args['nombreProfesor'].trim().length >= 2
      ? args['nombreProfesor'].trim()
      : undefined;
  return {
    ...(args as unknown as ArgsSetup),
    noInteractivo: true,
    datosNoInteractivo: {
      proveedores: [proveedor as never],
      apiKeys: { [proveedor]: apiKey },
      modelos: { [proveedor]: modelo },
      guardarCredenciales: true,
      activarCifrado: false,
      ...(nombreProfesor !== undefined ? { nombreProfesor } : {}),
    },
  };
}
