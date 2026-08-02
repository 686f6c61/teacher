/**
 * @module @uni-686f6c61/teacher/lib/onboard
 *
 * Máquina de estados del asistente `/teacher:onboard`. Cubre CA-20
 * (flujo), CA-21 (cancelación segura) y CA-22 (no persistencia de
 * claves de API en disco bajo ninguna circunstancia).
 *
 * Fase 9: integración con el perfil global del profesor
 * (`profile.yml`). Cuando el caller pasa `rutaPerfilGlobal`:
 *
 *   - Se exige que el perfil global exista (o se lanza
 *     `KB_ONBOARD_PERFIL_GLOBAL_AUSENTE`).
 *   - Si el caller no pasa `perfil` explícito, se infiere del primer
 *     proveedor activo en el perfil global:
 *       Sólo NaN                          -> 'nan'.
 *       Anthropic/OpenAI/OpenRouter/Google -> 'frontier'.
 *       Sólo Ollama Cloud                  -> 'ollama'.
 *       Frontier + Ollama Cloud            -> 'hybrid'.
 *   - Si `perfil.pdfs.raiz` está definido y existe, se compone
 *     `pdfs.path = ${raiz}/${asignaturaId}/` y se crea la carpeta con
 *     permisos `0700`.
 *   - Si `pdfsPathOverride` se pasa explícito, gana sobre la raíz
 *     global (override por asignatura).
 *   - Si `credentials.env` adyacente al perfil existe pero con
 *     permisos != 0600, se emite advertencia (no rompe el onboard).
 *
 * **Retrocompatibilidad estricta**: si el caller NO pasa
 * `rutaPerfilGlobal`, ninguna de las reglas anteriores se aplica y
 * `ejecutarOnboardScript` se comporta bit a bit como antes.
 */

import { existsSync, mkdirSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { CODIGOS_ERROR, ErrorTipado } from '@uni-686f6c61/core';
import * as YAML from 'yaml';
import { esClaveProhibida, escribirConfigConBackup } from './config.js';
import type { PerfilModelos } from './env.js';
import type { IdiomaSalida } from './idioma-salida.js';
import {
  existePerfil,
  leerPerfil,
  obtenerRutaCredenciales,
  type PerfilGlobal,
  type ProveedorPerfil,
} from './profile.js';

export interface ConfigInicial {
  readonly asignaturaId: string;
  readonly asignaturaNombre: string;
  readonly perfil: PerfilModelos;
  readonly idioma: 'es-ES';
  readonly idiomaSalida?: IdiomaSalida;
  readonly presentacion?: PresentacionConfig;
  /** Evaluación de calidad por rúbrica al generar (plan calidad 2026-06). */
  readonly calidadEvaluar?: boolean;
  /** Sólo se incluye en el YAML cuando está definido (fase 9). */
  readonly pdfsPath?: string;
}

export interface PresentacionConfig {
  readonly institucion?: string;
  readonly docente?: string;
  readonly materia?: string;
}

const RE_ID = /^[a-zA-Z0-9_-]{1,64}$/;

const PROVEEDORES_FRONTIER: ReadonlyArray<keyof PerfilGlobal['proveedores']> = [
  'anthropic',
  'openai',
  'google',
  'openrouter',
];

interface ObjetoYamlBase {
  schemaVersion: '1';
  asignatura: { id: string; nombre: string };
  presentacion?: PresentacionConfig;
  idioma: 'es-ES';
  idiomaSalida?: IdiomaSalida;
  perfil: PerfilModelos;
  calidad?: { evaluar: boolean };
}

interface ObjetoYamlConPdfs extends ObjetoYamlBase {
  pdfs: { path: string };
}

function construirObjetoYaml(cfg: ConfigInicial): ObjetoYamlBase | ObjetoYamlConPdfs {
  const base: ObjetoYamlBase = {
    schemaVersion: '1',
    asignatura: { id: cfg.asignaturaId, nombre: cfg.asignaturaNombre },
    idioma: cfg.idioma,
    idiomaSalida: cfg.idiomaSalida ?? 'es',
    perfil: cfg.perfil,
    // Visible y editable: el docente puede poner evaluar: false.
    calidad: { evaluar: cfg.calidadEvaluar ?? true },
  };
  const presentacion = normalizarPresentacionConfig(cfg.presentacion);
  if (presentacion !== undefined) {
    base.presentacion = presentacion;
  }
  if (cfg.pdfsPath !== undefined) {
    return { ...base, pdfs: { path: cfg.pdfsPath } };
  }
  return base;
}

function limpiarCampoPresentacion(valor: string | undefined): string | undefined {
  const limpio = valor?.trim();
  return limpio !== undefined && limpio.length > 0 ? limpio : undefined;
}

function normalizarPresentacionConfig(
  presentacion: PresentacionConfig | undefined,
): PresentacionConfig | undefined {
  if (presentacion === undefined) return undefined;
  const institucion = limpiarCampoPresentacion(presentacion.institucion);
  const docente = limpiarCampoPresentacion(presentacion.docente);
  const materia = limpiarCampoPresentacion(presentacion.materia);
  const normalizada: PresentacionConfig = {
    ...(institucion !== undefined ? { institucion } : {}),
    ...(docente !== undefined ? { docente } : {}),
    ...(materia !== undefined ? { materia } : {}),
  };
  return Object.keys(normalizada).length > 0 ? normalizada : undefined;
}

export function construirYamlConfig(cfg: ConfigInicial): string {
  if (!RE_ID.test(cfg.asignaturaId)) {
    throw new ErrorTipado({
      codigo: 'KB_VALIDATION_ASIGNATURA_ID_INVALIDO',
      mensaje: 'Identificador de asignatura inválido.',
    });
  }
  const obj = construirObjetoYaml(cfg);
  // Defensa en profundidad: si por error apareciera una clave prohibida
  // (no debería con la firma `ConfigInicial`), la filtramos antes del dump.
  for (const k of Object.keys(obj)) {
    if (esClaveProhibida(k)) {
      throw new ErrorTipado({
        codigo: 'CFG_INVALID',
        mensaje: 'Clave prohibida en course.config.yml.',
      });
    }
  }
  return YAML.stringify(obj);
}

const CLAVES_POR_PERFIL_EXPORT: Readonly<Record<PerfilModelos, readonly string[]>> = {
  // Fase 10 B5 (cierre TD-CRED-01): canónica `GOOGLE_API_KEY`. El
  // nombre `GEMINI_API_KEY` queda como fallback con aviso en runtime
  // (ver discovery/google.ts y drivers/vision-google.ts).
  frontier: ['ANTHROPIC_API_KEY', 'OPENAI_API_KEY', 'GOOGLE_API_KEY', 'VOYAGE_API_KEY'],
  nan: ['NAN_API_KEY'],
  ollama: ['OLLAMA_API_KEY'],
  hybrid: ['ANTHROPIC_API_KEY', 'VOYAGE_API_KEY'],
};

/**
 * Devuelve las líneas `export ...` para que el profesor las copie a su
 * shell. **Nunca** incluye valores reales: solo los nombres y un
 * placeholder. Sin este detalle se filtrarían claves.
 */
export function generarLineasExport(
  perfil: PerfilModelos,
  env: Readonly<Record<string, string | undefined>> = process.env,
): readonly string[] {
  const claves = CLAVES_POR_PERFIL_EXPORT[perfil];
  // Solo se sugieren las claves que faltan: sugerir exportar una clave
  // que ya está definida confunde (auditoría 2026-06, hallazgo D-8).
  return claves
    .filter((c) => env[c] === undefined || env[c] === '')
    .map((c) => `export ${c}=<tu_clave_aqui>`);
}

export interface ResultadoOnboard {
  readonly configEscrita: boolean;
  readonly rutaConfig: string;
  readonly lineasExport: readonly string[];
  /** Fase 9: avisos no bloqueantes (pdfs no configurados, credentials sin permisos, override de perfil, etc.). */
  readonly advertencias?: ReadonlyArray<string>;
}

export interface OpcionesOnboardScript {
  readonly asignaturaId: string;
  readonly asignaturaNombre: string;
  readonly idioma: 'es-ES';
  readonly idiomaSalida?: IdiomaSalida;
  readonly presentacion?: PresentacionConfig;
  readonly rutaConfig: string;
  /** Si es `true`, no escribe nada (simula Ctrl-C / cancelación). */
  readonly cancelar?: boolean;
  /**
   * Perfil de modelos. Opcional desde fase 9: si no se pasa y existe
   * `rutaPerfilGlobal`, se infiere desde los proveedores activos.
   */
  readonly perfil?: PerfilModelos;
  /**
   * Fase 9: ruta del `profile.yml` global. Cuando se pasa, activa el
   * camino nuevo (lectura del perfil, inferencia, pdfs.raiz, etc.).
   * Cuando se omite, `ejecutarOnboardScript` mantiene su
   * comportamiento bit a bit anterior.
   */
  readonly rutaPerfilGlobal?: string;
  /**
   * Fase 9: override explícito de `pdfs.path`. Gana sobre la raíz
   * global del perfil. Si está definido, se usa tal cual sin
   * combinar con `asignaturaId`.
   */
  readonly pdfsPathOverride?: string;
}

// ---------------------------------------------------------------------------
// Inferencia de perfil desde proveedores activos
// ---------------------------------------------------------------------------

function listarProveedoresActivos(perfil: PerfilGlobal): ReadonlyArray<string> {
  const activos: string[] = [];
  for (const clave of Object.keys(perfil.proveedores) as ReadonlyArray<
    keyof PerfilGlobal['proveedores']
  >) {
    const prov: ProveedorPerfil | undefined = perfil.proveedores[clave];
    if (prov?.activo === true) {
      activos.push(clave);
    }
  }
  return activos;
}

function inferirPerfilDesdeActivos(activos: ReadonlyArray<string>): PerfilModelos {
  const tieneFrontier = activos.some((a) =>
    (PROVEEDORES_FRONTIER as ReadonlyArray<string>).includes(a),
  );
  const tieneNan = activos.includes('nan');
  const tieneOllama = activos.includes('ollama-cloud');
  if (tieneNan) return 'nan';
  if (tieneFrontier && tieneOllama) return 'hybrid';
  if (tieneFrontier) return 'frontier';
  if (tieneOllama) return 'ollama';
  // Defensa: por construcción ya hemos validado que hay al menos uno.
  return 'frontier';
}

// ---------------------------------------------------------------------------
// Carpeta PDFs: validación de raíz y composición de path por asignatura
// ---------------------------------------------------------------------------

function rutaEsDirectorioAccesible(ruta: string): boolean {
  try {
    const stat = statSync(ruta);
    return stat.isDirectory();
  } catch {
    return false;
  }
}

interface ResultadoCarpetaPdfs {
  readonly pdfsPath: string | undefined;
  readonly advertencia: string | undefined;
}

function resolverPdfs(
  perfil: PerfilGlobal,
  asignaturaId: string,
  override: string | undefined,
): ResultadoCarpetaPdfs {
  if (override !== undefined && override.length > 0) {
    // Override por asignatura: el caller asume la responsabilidad de
    // que la ruta exista; no la creamos.
    return { pdfsPath: override, advertencia: undefined };
  }
  const raiz = perfil.pdfs?.raiz;
  if (raiz === undefined || raiz.length === 0) {
    return {
      pdfsPath: undefined,
      advertencia:
        'No se ha configurado carpeta de PDFs para la asignatura. Usa `/teacher:config` para definirla o re-ejecuta `/teacher:setup`.',
    };
  }
  if (!rutaEsDirectorioAccesible(raiz)) {
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.KB_ONBOARD_RUTA_PDFS_RAIZ_NO_ACCESIBLE,
      mensaje: `La raíz de PDFs declarada en el perfil global no es accesible: ${raiz}.`,
      metadatos: { raiz },
    });
  }
  const carpeta = join(raiz, asignaturaId);
  if (!existsSync(carpeta)) {
    mkdirSync(carpeta, { recursive: true, mode: 0o700 });
  }
  return { pdfsPath: carpeta, advertencia: undefined };
}

// ---------------------------------------------------------------------------
// credentials.env: verificación de permisos (warning, no bloqueante)
// ---------------------------------------------------------------------------

function verificarCredencialesPermisos(rutaPerfil: string): string | undefined {
  const rutaCreds = obtenerRutaCredenciales(rutaPerfil);
  if (!existsSync(rutaCreds)) return undefined;
  let modo: number;
  try {
    modo = statSync(rutaCreds).mode & 0o777;
  } catch {
    return undefined;
  }
  if (modo !== 0o600) {
    return `credentials.env tiene permisos ${modo.toString(8)} en lugar de 600; se omite su carga. Ejecuta \`chmod 0600 ${rutaCreds}\` o re-ejecuta /teacher:setup.`;
  }
  return undefined;
}

// ---------------------------------------------------------------------------
// Entrypoint
// ---------------------------------------------------------------------------

/**
 * Ejecuta el onboarding de forma no interactiva. Útil para tests y
 * smoke. La versión interactiva se compone alrededor de esta función.
 */
export function ejecutarOnboardScript(opts: OpcionesOnboardScript): ResultadoOnboard {
  if (opts.cancelar === true) {
    // Camino de cancelación: no se ejecuta ningún paso. Inferimos el
    // perfil sólo si está disponible para devolver lineasExport
    // consistentes con el camino antiguo.
    const perfilParaExport = opts.perfil ?? 'frontier';
    return {
      configEscrita: false,
      rutaConfig: opts.rutaConfig,
      lineasExport: generarLineasExport(perfilParaExport),
    };
  }

  // ----- Camino retrocompatible (sin perfil global) -----
  if (opts.rutaPerfilGlobal === undefined) {
    if (opts.perfil === undefined) {
      // Sin perfil global y sin perfil explícito: no podemos inferir.
      throw new ErrorTipado({
        codigo: CODIGOS_ERROR.KB_ONBOARD_PERFIL_GLOBAL_AUSENTE,
        mensaje:
          'No se ha indicado `perfil` ni `rutaPerfilGlobal`. Ejecuta `/teacher:setup` o invoca onboard con un `perfil` explícito.',
      });
    }
    const yaml = construirYamlConfig({
      asignaturaId: opts.asignaturaId,
      asignaturaNombre: opts.asignaturaNombre,
      perfil: opts.perfil,
      idioma: opts.idioma,
      ...(opts.presentacion !== undefined ? { presentacion: opts.presentacion } : {}),
    });
    escribirConfigConBackup(opts.rutaConfig, yaml);
    return {
      configEscrita: true,
      rutaConfig: opts.rutaConfig,
      lineasExport: generarLineasExport(opts.perfil),
    };
  }

  // ----- Camino nuevo (perfil global presente) -----
  const advertencias: string[] = [];

  if (!existePerfil(opts.rutaPerfilGlobal)) {
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.KB_ONBOARD_PERFIL_GLOBAL_AUSENTE,
      mensaje: `No se encuentra el perfil global en ${opts.rutaPerfilGlobal}. Ejecuta /teacher:setup primero.`,
      metadatos: { ruta: opts.rutaPerfilGlobal },
    });
  }
  const perfilGlobal = leerPerfil(opts.rutaPerfilGlobal);

  // Inferencia de perfil de modelos.
  const activos = listarProveedoresActivos(perfilGlobal);
  if (activos.length === 0) {
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.KB_ONBOARD_PERFIL_GLOBAL_SIN_PROVEEDORES,
      mensaje: 'El perfil global no tiene proveedores activos.',
      metadatos: { ruta: opts.rutaPerfilGlobal },
    });
  }
  const perfilInferido = inferirPerfilDesdeActivos(activos);
  let perfilFinal: PerfilModelos;
  if (opts.perfil !== undefined && opts.perfil !== perfilInferido) {
    perfilFinal = opts.perfil;
    advertencias.push(
      `Se está aplicando un override explícito de perfil: el perfil solicitado es "${opts.perfil}" mientras que el inferido sería "${perfilInferido}".`,
    );
  } else {
    perfilFinal = opts.perfil ?? perfilInferido;
  }

  // Resolución de carpeta PDFs.
  const pdfs = resolverPdfs(perfilGlobal, opts.asignaturaId, opts.pdfsPathOverride);
  if (pdfs.advertencia !== undefined) {
    advertencias.push(pdfs.advertencia);
  }

  // Verificación de credentials.env (warning).
  const avisoCreds = verificarCredencialesPermisos(opts.rutaPerfilGlobal);
  if (avisoCreds !== undefined) {
    advertencias.push(avisoCreds);
  }

  // Composición del YAML y escritura.
  const yaml = construirYamlConfig({
    asignaturaId: opts.asignaturaId,
    asignaturaNombre: opts.asignaturaNombre,
    perfil: perfilFinal,
    idioma: opts.idioma,
    ...(opts.presentacion !== undefined ? { presentacion: opts.presentacion } : {}),
    ...(pdfs.pdfsPath !== undefined ? { pdfsPath: pdfs.pdfsPath } : {}),
  });
  const dirConfig = dirname(opts.rutaConfig);
  if (!existsSync(dirConfig)) {
    mkdirSync(dirConfig, { recursive: true, mode: 0o700 });
  }
  escribirConfigConBackup(opts.rutaConfig, yaml);

  return {
    configEscrita: true,
    rutaConfig: opts.rutaConfig,
    lineasExport: generarLineasExport(perfilFinal),
    advertencias,
  };
}
