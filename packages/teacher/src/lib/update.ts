/**
 * @module @uni-686f6c61/teacher/lib/update
 *
 * Comprobación y actualización guiada del CLI. No ejecuta shell: descarga el
 * instalador oficial del repo a un fichero temporal y lo lanza con `bash`.
 */

import { createHash } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { ejecutarProcesoSinShell } from '@uni-686f6c61/core';
import { CLI_VERSION, GITHUB_OWNER, GITHUB_REPO } from './branding.js';

const GITHUB_API_LATEST_RELEASE = `https://api.github.com/repos/${GITHUB_OWNER}/${GITHUB_REPO}/releases/latest`;
const UPDATE_CACHE_TTL_MS = 12 * 60 * 60 * 1000;
const FETCH_TIMEOUT_MS = 2500;

/**
 * URL del instalador anclada al tag de la release (nunca a `main`).
 * Evita que un auto-update a vX.Y.Z ejecute un script de la rama en
 * movimiento.
 */
export function urlInstaladorParaTag(tagName: string): string {
  const tag = validarTagRelease(tagName);
  return `https://raw.githubusercontent.com/${GITHUB_OWNER}/${GITHUB_REPO}/${tag}/install-from-github.sh`;
}

/** SHA-256 hex del contenido del instalador (auditoría local / futuro pin). */
export function hashSha256Instalador(script: string): string {
  return createHash('sha256').update(script, 'utf8').digest('hex');
}

export interface EstadoActualizacionOk {
  readonly ok: true;
  readonly versionActual: string;
  readonly ultimaVersion: string;
  readonly tagName: string;
  readonly htmlUrl: string;
  readonly disponible: boolean;
  readonly fuente: 'cache' | 'github';
}

export interface EstadoActualizacionError {
  readonly ok: false;
  readonly versionActual: string;
  readonly mensaje: string;
}

export type EstadoActualizacion = EstadoActualizacionOk | EstadoActualizacionError;

export interface OpcionesComprobarActualizacion {
  readonly versionActual?: string;
  readonly fetch?: typeof globalThis.fetch;
  readonly forzar?: boolean;
  readonly usarCache?: boolean;
  readonly cachePath?: string;
  readonly ahora?: () => number;
  readonly timeoutMs?: number;
}

export interface OpcionesInstalarActualizacion {
  readonly fetch?: typeof globalThis.fetch;
  readonly timeoutMs?: number;
  readonly stdio?: 'inherit' | 'pipe';
}

interface CacheActualizacion {
  readonly checkedAt: number;
  readonly ultimaVersion: string;
  readonly tagName: string;
  readonly htmlUrl: string;
}

interface RespuestaGitHubRelease {
  readonly tag_name?: unknown;
  readonly html_url?: unknown;
}

export function rutaCacheActualizacion(): string {
  return join(homedir(), '.config', 'teacher-cli', 'update-check.json');
}

export function normalizarVersion(version: string): string | undefined {
  const limpia = version.trim().replace(/^v/u, '');
  const match = /^(\d+)\.(\d+)\.(\d+)(?:[-+].*)?$/u.exec(limpia);
  if (match === null) return undefined;
  return `${match[1]}.${match[2]}.${match[3]}`;
}

export function compararVersiones(a: string, b: string): -1 | 0 | 1 {
  const va = normalizarVersion(a);
  const vb = normalizarVersion(b);
  if (va === undefined || vb === undefined) return 0;
  const partesA = va.split('.').map((n) => Number(n));
  const partesB = vb.split('.').map((n) => Number(n));
  for (let i = 0; i < 3; i++) {
    const pa = partesA[i] ?? 0;
    const pb = partesB[i] ?? 0;
    if (pa < pb) return -1;
    if (pa > pb) return 1;
  }
  return 0;
}

export async function comprobarActualizacion(
  opciones: OpcionesComprobarActualizacion = {},
): Promise<EstadoActualizacion> {
  const versionActual = opciones.versionActual ?? CLI_VERSION;
  const ahora = opciones.ahora ?? Date.now;
  const cachePath = opciones.cachePath ?? rutaCacheActualizacion();
  const usarCache = opciones.usarCache !== false;
  const forzar = opciones.forzar === true;

  if (usarCache && !forzar) {
    const cache = leerCacheActualizacion(cachePath);
    if (cache !== undefined && ahora() - cache.checkedAt < UPDATE_CACHE_TTL_MS) {
      return estadoDesdeRelease(versionActual, cache, 'cache');
    }
  }

  try {
    const release = await obtenerUltimaReleaseGitHub({
      fetch: opciones.fetch,
      timeoutMs: opciones.timeoutMs,
    });
    escribirCacheActualizacion(cachePath, { ...release, checkedAt: ahora() });
    return estadoDesdeRelease(versionActual, release, 'github');
  } catch (e: unknown) {
    return {
      ok: false,
      versionActual,
      mensaje: e instanceof Error ? e.message : 'No se pudo comprobar la última release.',
    };
  }
}

export async function instalarActualizacionDesdeGithub(
  estado: EstadoActualizacionOk,
  opciones: OpcionesInstalarActualizacion = {},
): Promise<number> {
  if (!estado.disponible) return 0;
  const tagSeguro = validarTagRelease(estado.tagName);
  const fetchImpl = opciones.fetch ?? globalThis.fetch;
  const timeoutMs = opciones.timeoutMs ?? 15_000;
  const installerUrl = urlInstaladorParaTag(tagSeguro);
  const script = await descargarTextoConTimeout(fetchImpl, installerUrl, timeoutMs);
  validarScriptInstalador(script);
  // Hash disponible para auditoría; cosign/attestations quedan como residual.
  void hashSha256Instalador(script);

  const dirTemporal = join(tmpdir(), `teacher-update-${process.pid}-${Date.now()}`);
  mkdirSync(dirTemporal, { recursive: true, mode: 0o700 });
  const scriptPath = join(dirTemporal, 'install-from-github.sh');
  writeFileSync(scriptPath, script, { mode: 0o700 });
  chmodSync(scriptPath, 0o700);

  try {
    return await ejecutarProcesoSinShell('bash', [scriptPath, '--yes', '--ref', tagSeguro], {
      stdio: opciones.stdio ?? 'inherit',
      env: { ...process.env, TEACHER_NO_UPDATE_CHECK: '1' },
    });
  } finally {
    rmSync(dirTemporal, { recursive: true, force: true });
  }
}

/** Solo tags semver `vX.Y.Z` o `X.Y.Z` (evita inyección de ref git arbitraria). */
export function validarTagRelease(tagName: string): string {
  const limpio = tagName.trim();
  if (!/^v?\d+\.\d+\.\d+$/u.test(limpio)) {
    throw new Error(`Tag de release no válido para auto-actualización: ${tagName}`);
  }
  return limpio;
}

/**
 * Validación de forma del instalador (S-M01). Sin firma cosign aún; exige
 * shebang bash, marcadores del script oficial y tamaño acotado.
 * El script se descarga del tag de la release (no de `main`).
 */
export function validarScriptInstalador(script: string): void {
  const MAX_BYTES = 256 * 1024;
  if (script.length === 0 || script.length > MAX_BYTES) {
    throw new Error('El instalador descargado tiene un tamaño inesperado.');
  }
  if (!script.startsWith('#!/usr/bin/env bash') && !script.startsWith('#!/bin/bash')) {
    throw new Error('El instalador descargado no empieza con shebang bash.');
  }
  if (!script.includes('install-from-github.sh')) {
    throw new Error('El instalador descargado no tiene el formato esperado.');
  }
  if (!script.includes('REPO_URL=') || !script.includes('teacher-cli')) {
    throw new Error('El instalador descargado no parece el oficial de teacher-cli.');
  }
  // Rechazar metacaracteres nulos o wrappers obvios de pipe-to-shell externos.
  if (script.includes('\0')) {
    throw new Error('El instalador descargado contiene bytes nulos.');
  }
  // Evitar pipe-to-shell a hosts ajenos al repo oficial.
  if (/curl\s+[^\n|]*\|\s*(?:ba)?sh/iu.test(script) && !script.includes(GITHUB_OWNER)) {
    throw new Error('El instalador descargado contiene un pipe-to-shell no reconocido.');
  }
}

function estadoDesdeRelease(
  versionActual: string,
  release: Omit<CacheActualizacion, 'checkedAt'>,
  fuente: 'cache' | 'github',
): EstadoActualizacionOk {
  return {
    ok: true,
    versionActual,
    ultimaVersion: release.ultimaVersion,
    tagName: release.tagName,
    htmlUrl: release.htmlUrl,
    disponible: compararVersiones(versionActual, release.ultimaVersion) < 0,
    fuente,
  };
}

async function obtenerUltimaReleaseGitHub(opciones: {
  readonly fetch?: typeof globalThis.fetch | undefined;
  readonly timeoutMs?: number | undefined;
}): Promise<Omit<CacheActualizacion, 'checkedAt'>> {
  const fetchImpl = opciones.fetch ?? globalThis.fetch;
  const respuesta = await descargarJsonConTimeout<RespuestaGitHubRelease>(
    fetchImpl,
    GITHUB_API_LATEST_RELEASE,
    opciones.timeoutMs ?? FETCH_TIMEOUT_MS,
  );
  const tagName = typeof respuesta.tag_name === 'string' ? respuesta.tag_name : '';
  const htmlUrl = typeof respuesta.html_url === 'string' ? respuesta.html_url : '';
  const ultimaVersion = normalizarVersion(tagName);
  if (ultimaVersion === undefined || htmlUrl.length === 0) {
    throw new Error('La respuesta de GitHub Releases no incluye una versión válida.');
  }
  // Normaliza el tag a la forma canónica validada (rechaza tags no semver).
  const tagSeguro = validarTagRelease(tagName);
  return { ultimaVersion, tagName: tagSeguro, htmlUrl };
}

async function descargarJsonConTimeout<T>(
  fetchImpl: typeof globalThis.fetch,
  url: string,
  timeoutMs: number,
): Promise<T> {
  const texto = await descargarTextoConTimeout(fetchImpl, url, timeoutMs, 'application/json');
  return JSON.parse(texto) as T;
}

async function descargarTextoConTimeout(
  fetchImpl: typeof globalThis.fetch,
  url: string,
  timeoutMs: number,
  accept = 'text/plain',
): Promise<string> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const respuesta = await fetchImpl(url, {
      headers: cabecerasGitHub(accept),
      signal: controller.signal,
    });
    if (!respuesta.ok) {
      const pista =
        respuesta.status === 404
          ? ' Posibles causas: el repositorio aún no tiene releases publicadas, o es privado (define GITHUB_TOKEN o GH_TOKEN con permiso de lectura).'
          : respuesta.status === 403
            ? ' Posible causa: límite de peticiones de GitHub; espera unos minutos o define GITHUB_TOKEN.'
            : '';
      throw new Error(`GitHub respondió HTTP ${String(respuesta.status)}.${pista}`);
    }
    return await respuesta.text();
  } finally {
    clearTimeout(timeout);
  }
}

function cabecerasGitHub(accept: string): Record<string, string> {
  const headers: Record<string, string> = {
    Accept: accept,
    'User-Agent': `${GITHUB_OWNER}-${GITHUB_REPO}/${CLI_VERSION}`,
  };
  const token = (process.env['GITHUB_TOKEN'] ?? process.env['GH_TOKEN'] ?? '').trim();
  if (token.length > 0) headers['Authorization'] = `Bearer ${token}`;
  return headers;
}

function leerCacheActualizacion(cachePath: string): CacheActualizacion | undefined {
  if (!existsSync(cachePath)) return undefined;
  try {
    const parsed = JSON.parse(readFileSync(cachePath, 'utf8')) as Partial<CacheActualizacion>;
    if (
      typeof parsed.checkedAt !== 'number' ||
      typeof parsed.ultimaVersion !== 'string' ||
      typeof parsed.tagName !== 'string' ||
      typeof parsed.htmlUrl !== 'string'
    ) {
      return undefined;
    }
    return {
      checkedAt: parsed.checkedAt,
      ultimaVersion: parsed.ultimaVersion,
      tagName: parsed.tagName,
      htmlUrl: parsed.htmlUrl,
    };
  } catch {
    return undefined;
  }
}

function escribirCacheActualizacion(cachePath: string, cache: CacheActualizacion): void {
  try {
    mkdirSync(dirname(cachePath), { recursive: true, mode: 0o700 });
    writeFileSync(cachePath, `${JSON.stringify(cache, null, 2)}\n`, { mode: 0o600 });
  } catch {
    // La caché no debe impedir el arranque del CLI.
  }
}
