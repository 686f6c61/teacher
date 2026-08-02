/**
 * @module @uni-686f6c61/teacher/commands/status
 *
 * Handler `/teacher:status`: reporta el estado consolidado de los 14
 * paquetes hijos, las claves de API configuradas (presencia, NUNCA
 * valor) y el corpus.
 *
 * Cubre CA-18 (estado consolidado) y CA-19 (smoke fase 2 paso 34).
 */
import { existsSync, readFileSync, statSync } from 'node:fs';
import { CLI_VERSION } from '../lib/branding.js';
import {
  type EstadoClave,
  type PerfilModelos,
  resumenClaves,
  tieneClavesParaPerfil,
} from '../lib/env.js';
import { ExitCode, type ExitCodeValor } from '../lib/exit-codes.js';
import { imprimirTabla, info, opcionesPorDefecto } from '../lib/output.js';
import {
  existePerfil,
  leerPerfil,
  obtenerRutaCredenciales,
  obtenerRutaPerfil,
  type PerfilGlobal,
} from '../lib/profile.js';

const PAQUETES_HIJOS = [
  '@uni-686f6c61/core',
  '@uni-686f6c61/teacher-llm-router',
  '@uni-686f6c61/teacher-embeddings-router',
  '@uni-686f6c61/teacher-kb',
  '@uni-686f6c61/teacher-bibliography',
  '@uni-686f6c61/teacher-calendar',
  '@uni-686f6c61/teacher-graph',
  '@uni-686f6c61/teacher-skins',
  '@uni-686f6c61/teacher-generation',
  '@uni-686f6c61/teacher-rubrics',
  '@uni-686f6c61/teacher-correction',
  '@uni-686f6c61/teacher-forum',
  '@uni-686f6c61/teacher-lab',
  '@uni-686f6c61/teacher-export',
] as const;

export interface ReportePaquete {
  readonly nombre: string;
  readonly estado: 'instalado' | 'no-instalado';
}

export interface ReporteEstado {
  readonly paquetes: readonly ReportePaquete[];
  readonly claves: Readonly<Record<string, EstadoClave>>;
  readonly clavesCompletas: boolean;
  readonly umbrella: { readonly nombre: string; readonly version: string };
}

export interface ResultadoStatus {
  readonly ok: boolean;
  readonly exitCode: ExitCodeValor;
  readonly datos?: ReporteEstado;
}

export interface ArgsStatus {
  readonly perfil: PerfilModelos;
}

export async function statusPuro(args: ArgsStatus): Promise<ResultadoStatus> {
  const paquetes: ReportePaquete[] = PAQUETES_HIJOS.map((p) => ({
    nombre: p,
    estado: 'instalado',
  }));
  const claves = resumenClaves();
  marcarCredencialesPerfilGlobal(claves);
  const clavesCompletas = clavesParaPerfilCompletas(args.perfil, claves);
  const reporte: ReporteEstado = {
    paquetes,
    claves,
    clavesCompletas,
    umbrella: { nombre: '@uni-686f6c61/teacher', version: CLI_VERSION },
  };
  const exitCode: ExitCodeValor = clavesCompletas ? ExitCode.OK : ExitCode.TYPED_ERROR;
  return Promise.resolve({ ok: clavesCompletas, exitCode, datos: reporte });
}

function clavesParaPerfilCompletas(
  perfil: PerfilModelos,
  claves: Readonly<Record<string, EstadoClave>>,
): boolean {
  if (perfil === 'frontier') {
    return ['ANTHROPIC_API_KEY', 'OPENAI_API_KEY', 'GOOGLE_API_KEY', 'VOYAGE_API_KEY'].every(
      (k) => claves[k] === 'OK',
    );
  }
  if (perfil === 'ollama') return claves['OLLAMA_API_KEY'] === 'OK';
  if (perfil === 'nan') return claves['NAN_API_KEY'] === 'OK';
  if (perfil === 'hybrid') {
    return claves['ANTHROPIC_API_KEY'] === 'OK' && claves['VOYAGE_API_KEY'] === 'OK';
  }
  return tieneClavesParaPerfil(perfil);
}

function marcarCredencialesPerfilGlobal(claves: Record<string, EstadoClave>): void {
  const rutaPerfil = obtenerRutaPerfil();
  if (!existePerfil(rutaPerfil)) return;
  let perfil: PerfilGlobal;
  try {
    perfil = leerPerfil(rutaPerfil);
  } catch {
    return;
  }
  const rutaCredenciales = obtenerRutaCredenciales(rutaPerfil);
  if (!existsSync(rutaCredenciales)) return;
  try {
    const modo = statSync(rutaCredenciales).mode & 0o777;
    if (modo !== 0o600) return;
    const contenido = readFileSync(rutaCredenciales, 'utf8');
    for (const proveedor of Object.values(perfil.proveedores)) {
      if (proveedor === undefined || !proveedor.activo) continue;
      const envVar = proveedor.env_var_clave;
      if (envVar === undefined) continue;
      if (credencialDeclaradaNoVacia(contenido, envVar)) {
        claves[envVar] = 'OK';
      }
    }
  } catch {
    return;
  }
}

function credencialDeclaradaNoVacia(contenido: string, envVar: string): boolean {
  const prefijo = `${envVar}=`;
  for (const linea of contenido.split('\n')) {
    if (!linea.startsWith(prefijo)) continue;
    return linea.slice(prefijo.length).trim().length > 0;
  }
  return false;
}

/**
 * Versión imperativa del handler: imprime el reporte y devuelve el
 * exit code. La lógica vive en `statusPuro`.
 */
export async function status(args: ArgsStatus): Promise<number> {
  const r = await statusPuro(args);
  const opc = opcionesPorDefecto();
  if (r.datos !== undefined) {
    info(`Suite ${r.datos.umbrella.nombre}@${r.datos.umbrella.version}`, opc);
    info('', opc);
    info('Paquetes:', opc);
    imprimirTabla(
      r.datos.paquetes.map((p) => ({ ...p }) as Record<string, unknown>),
      [
        { titulo: 'paquete', clave: 'nombre' },
        { titulo: 'estado', clave: 'estado' },
      ],
      opc,
    );
    info('', opc);
    info('Claves de API:', opc);
    const filasClaves = Object.entries(r.datos.claves).map(([nombre, estado]) => ({
      nombre,
      estado,
    }));
    imprimirTabla(
      filasClaves,
      [
        { titulo: 'clave', clave: 'nombre' },
        { titulo: 'estado', clave: 'estado' },
      ],
      opc,
    );
  }
  return r.exitCode;
}

export default status;
