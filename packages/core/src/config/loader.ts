/**
 * @module @uni-686f6c61/core/config/loader
 *
 * Carga y valida `course.config.yml`. Devuelve un `ProfesorConfig`
 * tipado o lanza `ErrorTipado(CFG_INVALID)` con metadatos detallados
 * (lista de issues Zod) si el documento no cumple el schema.
 *
 * Uso típico:
 *
 *     const cfg = await cargarConfig('./course.config.yml');
 *     // cfg.perfil, cfg.modelos, cfg.limites.presupuesto_usd_max...
 *
 * Implementación:
 * 1. Lectura del fichero con `fs/promises` en UTF-8.
 * 2. Parseo del YAML con `yaml.parse` (modo `safe` por defecto en v2.x).
 * 3. Validación con `ProfesorConfigSchema.safeParse` o
 *    `ProfesorConfigSchema.passthrough().safeParse` si `strict===false`.
 * 4. Si hay error: `ErrorTipado` con código `CFG_INVALID` y `metadatos.issues`.
 *
 */

import { readFile, stat } from 'node:fs/promises';
import { parse as parseYaml } from 'yaml';
import { CODIGOS_ERROR } from '../errors/codigos.js';
import { ErrorTipado } from '../errors/errores.js';
import type { ProfesorConfig } from '../types/config.js';
import { ProfesorConfigSchema } from './schema.js';

export interface OpcionesCargarConfig {
  /** Si `false`, acepta campos desconocidos a nivel raíz (passthrough). Defecto `true`. */
  readonly strict?: boolean;
}

/**
 * Cota dura sobre el tamaño del documento de configuración (SF1-05).
 *
 * La superficie de ataque que cubre esta cota es un documento YAML
 * patológicamente grande (varios MiB de relleno, alias recursivos
 * compatibles con yaml@2.x, o repeticiones masivas) capaz de agotar
 * heap del proceso antes incluso de que el parser detecte el problema.
 *
 * 1 MiB es holgado para una configuración legítima: el schema completo
 * con todos los modelos custom no llega a 4 KiB en la práctica.
 *
 * El límite se aplica dos veces para defensa en profundidad:
 * 1. En `cargarConfig` mediante `fs.stat` antes de `readFile`, para
 *    evitar materializar bytes innecesarios.
 * 2. En `parsearConfig` sobre `Buffer.byteLength(yaml)`, para que la
 *    variante in-memory respete la misma cota.
 */
export const TAMANO_MAXIMO_CONFIG_BYTES = 1048576 as const;

/**
 * Carga el YAML desde una ruta y lo valida contra el schema.
 * Lanza `ErrorTipado(CFG_INVALID)` si el documento no cumple,
 * o `ErrorTipado(CONFIG_TOO_LARGE)` si supera 1 MiB.
 */
export async function cargarConfig(
  ruta: string,
  opciones: OpcionesCargarConfig = {},
): Promise<ProfesorConfig> {
  const info = await stat(ruta);
  if (info.size > TAMANO_MAXIMO_CONFIG_BYTES) {
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.CONFIG_TOO_LARGE,
      mensaje: `Documento de configuración demasiado grande: ${info.size} bytes (máximo ${TAMANO_MAXIMO_CONFIG_BYTES})`,
      metadatos: {
        ruta,
        tamanoBytes: info.size,
        limiteBytes: TAMANO_MAXIMO_CONFIG_BYTES,
      },
    });
  }
  const raw = await readFile(ruta, 'utf8');
  return parsearConfig(raw, ruta, opciones);
}

/**
 * Variante síncrona-en-spirit: valida una cadena YAML ya cargada.
 * Útil en tests, herramientas CLI que reciben el YAML por stdin y
 * para escenarios donde la lectura del fichero no es responsabilidad
 * de este módulo.
 */
export function parsearConfig(
  yaml: string,
  rutaOrigen?: string,
  opciones: OpcionesCargarConfig = {},
): ProfesorConfig {
  const tamanoBytes = Buffer.byteLength(yaml, 'utf8');
  if (tamanoBytes > TAMANO_MAXIMO_CONFIG_BYTES) {
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.CONFIG_TOO_LARGE,
      mensaje: `Documento de configuración demasiado grande: ${tamanoBytes} bytes (máximo ${TAMANO_MAXIMO_CONFIG_BYTES})`,
      metadatos:
        rutaOrigen !== undefined
          ? { ruta: rutaOrigen, tamanoBytes, limiteBytes: TAMANO_MAXIMO_CONFIG_BYTES }
          : { tamanoBytes, limiteBytes: TAMANO_MAXIMO_CONFIG_BYTES },
    });
  }
  let documento: unknown;
  try {
    documento = parseYaml(yaml);
  } catch (causa: unknown) {
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.CFG_INVALID,
      mensaje: 'YAML no parseable',
      causa,
      metadatos: rutaOrigen !== undefined ? { ruta: rutaOrigen } : {},
    });
  }

  // El schema base ya es `.strict()`. Para non-strict aplicamos
  // `.passthrough()` que admite campos extra a nivel raíz manteniendo
  // las validaciones internas intactas (HU-27 criterio 5).
  const strict = opciones.strict ?? true;
  const schema = strict ? ProfesorConfigSchema : ProfesorConfigSchema.passthrough();
  const resultado = schema.safeParse(documento);
  if (!resultado.success) {
    const issues = resultado.error.issues.map((i) => ({
      path: i.path.join('.'),
      message: i.message,
      code: i.code,
    }));
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.CFG_INVALID,
      mensaje: `course.config.yml inválido: ${issues.length} problema(s) encontrados`,
      metadatos: rutaOrigen !== undefined ? { ruta: rutaOrigen, issues } : { issues },
    });
  }
  return resultado.data;
}
