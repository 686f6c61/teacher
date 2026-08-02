/**
 * @module @uni-686f6c61/teacher/lib/profile
 *
 * Perfil global del profesor para el wizard `/teacher:setup` de primer
 * uso. El perfil vive en `XDG_CONFIG_HOME/teacher-cli/profile.yml`
 * (fallback `$HOME/.config/teacher-cli/profile.yml`).
 *
 * Reglas duras:
 *
 *   1. **CA-22 sigue vigente.** El YAML del perfil NUNCA contiene el
 *      valor de una API key. Sólo el **nombre** de la variable de
 *      entorno donde leer la clave (`env_var_clave`). Las credenciales
 *      reales viajan a un fichero adyacente `credentials.env` con
 *      permisos 0600 y parser estricto (KEY=value, sin comillas, sin
 *      expansión, sin saltos de línea en el valor).
 *   2. Esquema zod estricto (`strict()`): rechaza campos desconocidos.
 *      Defensa adicional contra claves prohibidas por patrón
 *      `*_API_KEY`, `*_TOKEN`, `*_SECRET`, `*_PASSWORD`, `api_key`,
 *      `clave` y similares en cualquier nivel del documento.
 *   3. Escritura atómica: write a `.tmp` con `fsync` y rename. Permisos
 *      `0o600` enforced tras escribir.
 *   4. Directorio padre se crea con permisos `0o700` si no existe.
 *
 * Nota técnica (D-extra del bloque 1): la env var de Google que usa el
 * driver real (`packages/teacher-llm-router/src/drivers/google.ts`) es
 * `GOOGLE_API_KEY`. El módulo `packages/teacher/src/lib/env.ts` declara
 * `GEMINI_API_KEY` en su lista cerrada. El wizard usa `GOOGLE_API_KEY`
 * (consistente con el driver). Deuda técnica TD-CRED-01 abierta para
 * unificar ambas listas en una fase posterior.
 *
 */

import {
  chmodSync,
  closeSync,
  copyFileSync,
  existsSync,
  fsyncSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { ErrorTipado } from '@uni-686f6c61/core';
import * as YAML from 'yaml';
import { z } from 'zod';

// ---------------------------------------------------------------------------
// Patrones prohibidos: defensa en profundidad contra credenciales en el YAML.
// ---------------------------------------------------------------------------

const PATRONES_PROHIBIDOS: ReadonlyArray<RegExp> = [
  /^api[_-]?key$/i,
  /^secret$/i,
  /^password$/i,
  /^token$/i,
  /_api_key$/i,
  /_token$/i,
  /_secret$/i,
  /_password$/i,
];

function esClaveProhibida(clave: string): boolean {
  return PATRONES_PROHIBIDOS.some((re) => re.test(clave));
}

/**
 * Recorre recursivamente un valor y lanza si encuentra una clave de
 * objeto que case con `PATRONES_PROHIBIDOS`.
 */
function exigirSinClavesProhibidas(valor: unknown, ruta: string): void {
  if (valor === null || typeof valor !== 'object') return;
  if (Array.isArray(valor)) {
    for (let i = 0; i < valor.length; i++) {
      exigirSinClavesProhibidas(valor[i], `${ruta}[${i}]`);
    }
    return;
  }
  for (const [k, v] of Object.entries(valor as Record<string, unknown>)) {
    if (esClaveProhibida(k)) {
      throw new ErrorTipado({
        codigo: 'CFG_INVALID',
        mensaje:
          `Clave prohibida en profile.yml: "${k}" en ${ruta}. ` +
          'Las credenciales no pueden vivir en el perfil; usa env_var_clave para apuntar a la env var.',
        metadatos: { campo: k, ruta },
      });
    }
    exigirSinClavesProhibidas(v, `${ruta}.${k}`);
  }
}

// ---------------------------------------------------------------------------
// Esquema zod del perfil
// ---------------------------------------------------------------------------

const ProveedorPerfilSchema = z
  .object({
    activo: z.boolean(),
    modelo_default: z.string().min(1).max(128).optional(),
    base_url: z.string().url().max(512).optional(),
    env_var_clave: z
      .string()
      .regex(/^[A-Z_][A-Z0-9_]*$/, {
        message: 'env_var_clave debe ser un identificador de env var (mayúsculas + _).',
      })
      .max(64)
      .optional(),
  })
  .strict()
  .refine(
    (p) => {
      if (p.activo && (p.env_var_clave === undefined || p.env_var_clave === '')) return false;
      return true;
    },
    { message: 'Un proveedor activo debe declarar env_var_clave.' },
  );

const ProfesorSchema = z
  .object({
    nombre: z.string().min(1).max(128),
    idioma: z.enum(['es-ES']).default('es-ES'),
  })
  .strict();

const PdfsSchema = z
  .object({
    raiz: z.string().min(1).max(4096).optional(),
  })
  .strict();

const CifradoReposoSchema = z
  .object({
    activado: z.boolean(),
    parametros_keystore_alias: z.string().min(1).max(128).optional(),
  })
  .strict();

// Mapa proveedor → configuración. Todas las claves son opcionales: un
// profesor puede tener uno o varios proveedores activos. Validamos que
// ninguna clave caiga fuera de la lista cerrada con un refinement.
const ProveedoresMapaSchema = z
  .object({
    'ollama-cloud': ProveedorPerfilSchema.optional(),
    anthropic: ProveedorPerfilSchema.optional(),
    openai: ProveedorPerfilSchema.optional(),
    google: ProveedorPerfilSchema.optional(),
    nan: ProveedorPerfilSchema.optional(),
    openrouter: ProveedorPerfilSchema.optional(),
  })
  .strict();

export const PerfilGlobalSchema = z
  .object({
    version: z.literal(1),
    profesor: ProfesorSchema,
    pdfs: PdfsSchema.optional(),
    proveedores: ProveedoresMapaSchema,
    cifrado_reposo: CifradoReposoSchema,
  })
  .strict();

export type PerfilGlobal = z.infer<typeof PerfilGlobalSchema>;

export type ProveedorPerfil = z.infer<typeof ProveedorPerfilSchema>;

export type CifradoReposo = z.infer<typeof CifradoReposoSchema>;

// ---------------------------------------------------------------------------
// Rutas
// ---------------------------------------------------------------------------

export const CONFIG_DIR_NAME = 'teacher-cli';
const LEGACY_CONFIG_DIR_NAME = 'uni-686f6c61';

function copiarFicheroLegacySiHaceFalta(origen: string, destino: string, modo: number): void {
  if (!existsSync(origen) || existsSync(destino)) return;
  copyFileSync(origen, destino);
  chmodSync(destino, modo);
}

function migrarConfiguracionLegacySiHaceFalta(rutaPerfilLegacy: string, rutaPerfil: string): void {
  if (existsSync(rutaPerfil) || !existsSync(rutaPerfilLegacy)) return;

  try {
    mkdirSync(dirname(rutaPerfil), { recursive: true, mode: 0o700 });
    copiarFicheroLegacySiHaceFalta(rutaPerfilLegacy, rutaPerfil, 0o600);
    copiarFicheroLegacySiHaceFalta(
      obtenerRutaCredenciales(rutaPerfilLegacy),
      obtenerRutaCredenciales(rutaPerfil),
      0o600,
    );
  } catch {
    // Migración best-effort: si el sistema de ficheros no permite copiar,
    // el flujo normal de setup podrá crear un perfil nuevo en la ruta actual.
  }
}

export function obtenerRutaPerfil(): string {
  const xdg = process.env['XDG_CONFIG_HOME'];
  const base = xdg !== undefined && xdg !== '' ? xdg : join(homedir(), '.config');
  const rutaPerfil = join(base, CONFIG_DIR_NAME, 'profile.yml');
  const rutaPerfilLegacy = join(base, LEGACY_CONFIG_DIR_NAME, 'profile.yml');
  migrarConfiguracionLegacySiHaceFalta(rutaPerfilLegacy, rutaPerfil);
  return rutaPerfil;
}

export function obtenerRutaCredenciales(rutaPerfil: string): string {
  return join(dirname(rutaPerfil), 'credentials.env');
}

// ---------------------------------------------------------------------------
// Lectura y existencia
// ---------------------------------------------------------------------------

export function existePerfil(rutaPerfil: string): boolean {
  return existsSync(rutaPerfil);
}

export function leerPerfil(rutaPerfil: string): PerfilGlobal {
  let crudo: string;
  try {
    crudo = readFileSync(rutaPerfil, 'utf8');
  } catch (causa: unknown) {
    throw new ErrorTipado({
      codigo: 'CFG_INVALID',
      mensaje: `No se ha podido leer el perfil en ${rutaPerfil}.`,
      causa,
    });
  }
  let parseado: unknown;
  try {
    parseado = YAML.parse(crudo);
  } catch (causa: unknown) {
    throw new ErrorTipado({
      codigo: 'CFG_INVALID',
      mensaje: 'El perfil no es YAML válido.',
      causa,
    });
  }
  exigirSinClavesProhibidas(parseado, 'raiz');
  const resultado = PerfilGlobalSchema.safeParse(parseado);
  if (!resultado.success) {
    throw new ErrorTipado({
      codigo: 'CFG_INVALID',
      mensaje: 'El perfil no supera la validación de esquema.',
      metadatos: {
        errores: resultado.error.issues.map((e) => `${e.path.join('.')}: ${e.message}`),
      },
    });
  }
  return resultado.data;
}

// ---------------------------------------------------------------------------
// Escritura atómica
// ---------------------------------------------------------------------------

function escribirAtomico(ruta: string, contenido: string, modo: number): void {
  const dir = dirname(ruta);
  if (!existsSync(dir)) {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
  }
  const tmp = `${ruta}.tmp.${process.pid}.${Date.now()}`;
  writeFileSync(tmp, contenido, { mode: modo });
  const fd = openSync(tmp, 'r+');
  try {
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
  renameSync(tmp, ruta);
  chmodSync(ruta, modo);
}

export function escribirPerfilAtomico(rutaPerfil: string, perfil: PerfilGlobal): void {
  exigirSinClavesProhibidas(perfil, 'raiz');
  const parsed = PerfilGlobalSchema.parse(perfil);
  const yaml = YAML.stringify(parsed);
  escribirAtomico(rutaPerfil, yaml, 0o600);
}

// ---------------------------------------------------------------------------
// credentials.env
// ---------------------------------------------------------------------------

const REGEX_NOMBRE_ENV = /^[A-Z_][A-Z0-9_]*$/;

function validarValorCredencial(valor: string): void {
  if (valor.length === 0) {
    throw new ErrorTipado({
      codigo: 'CFG_INVALID',
      mensaje: 'Valor de credencial vacío.',
    });
  }
  if (/[\n\r]/.test(valor)) {
    throw new ErrorTipado({
      codigo: 'CFG_INVALID',
      mensaje: 'Valor de credencial contiene saltos de línea.',
    });
  }
  if (/\$\(|`/.test(valor)) {
    throw new ErrorTipado({
      codigo: 'CFG_INVALID',
      mensaje: 'Valor de credencial contiene un patrón de expansión.',
    });
  }
}

export function escribirCredencialesAtomico(
  rutaCredenciales: string,
  mapaEnv: Readonly<Record<string, string>>,
): void {
  const lineas: string[] = [];
  for (const [clave, valor] of Object.entries(mapaEnv)) {
    if (!REGEX_NOMBRE_ENV.test(clave)) {
      throw new ErrorTipado({
        codigo: 'CFG_INVALID',
        mensaje: `Nombre de env var inválido: "${clave}". Patrón exigido [A-Z_][A-Z0-9_]*.`,
        metadatos: { clave },
      });
    }
    validarValorCredencial(valor);
    lineas.push(`${clave}=${valor}`);
  }
  const contenido = `# Credenciales generadas por /teacher:setup. Permisos 0600. No editar a mano sin actualizar profile.yml.\n${lineas.join('\n')}\n`;
  escribirAtomico(rutaCredenciales, contenido, 0o600);
}

// ---------------------------------------------------------------------------
// cargarCredenciales
// ---------------------------------------------------------------------------

export interface ResultadoCargaCredenciales {
  readonly cargadas: number;
  readonly ignoradas: ReadonlyArray<string>;
}

export function cargarCredenciales(rutaPerfil: string): ResultadoCargaCredenciales {
  const perfil = leerPerfil(rutaPerfil);
  const declaradas = new Set<string>();
  for (const prov of Object.values(perfil.proveedores)) {
    if (prov === undefined) continue;
    if (prov.activo && prov.env_var_clave !== undefined) {
      declaradas.add(prov.env_var_clave);
    }
  }
  const rutaCreds = obtenerRutaCredenciales(rutaPerfil);
  if (!existsSync(rutaCreds)) {
    return { cargadas: 0, ignoradas: [] };
  }
  const stat = statSync(rutaCreds);
  const modo = stat.mode & 0o777;
  if (modo !== 0o600) {
    throw new ErrorTipado({
      codigo: 'CFG_INVALID',
      mensaje: `credentials.env tiene permisos inseguros (${modo.toString(8)}, esperado 600).`,
      metadatos: { modo: modo.toString(8) },
    });
  }
  const crudo = readFileSync(rutaCreds, 'utf8');
  const lineas = crudo.split('\n');
  const ignoradas: string[] = [];
  let cargadas = 0;
  for (let i = 0; i < lineas.length; i++) {
    const linea = lineas[i] ?? '';
    if (linea.length === 0) continue;
    if (linea.startsWith('#')) continue;
    const m = /^([A-Z_][A-Z0-9_]*)=(.*)$/.exec(linea);
    if (m === null) {
      throw new ErrorTipado({
        codigo: 'CFG_INVALID',
        mensaje: `credentials.env línea ${String(i + 1)} no cumple el formato KEY=value.`,
        metadatos: { numeroLinea: i + 1 },
      });
    }
    const clave = m[1] as string;
    const valor = m[2] as string;
    if (valor.startsWith('"') || valor.startsWith("'")) {
      throw new ErrorTipado({
        codigo: 'CFG_INVALID',
        mensaje: `credentials.env línea ${String(i + 1)}: el valor no debe ir entre comillas.`,
        metadatos: { numeroLinea: i + 1 },
      });
    }
    if (/\$\(|`/.test(valor)) {
      throw new ErrorTipado({
        codigo: 'CFG_INVALID',
        mensaje: `credentials.env línea ${String(i + 1)}: el valor contiene un patrón de expansión.`,
        metadatos: { numeroLinea: i + 1 },
      });
    }
    if (declaradas.has(clave)) {
      process.env[clave] = valor;
      cargadas += 1;
    } else {
      ignoradas.push(clave);
    }
  }
  return { cargadas, ignoradas };
}
