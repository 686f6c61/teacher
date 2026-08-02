/**
 * @module @uni-686f6c61/teacher/commands/calidad
 *
 * Comando `teacher calidad <ruta.md>` (plan de calidad 2026-06):
 * evalúa un artefacto ya generado contra su rúbrica (nota 0-100 con
 * desglose) y, si su telemetría tiene linaje, verifica la fidelidad a
 * los fragmentos del temario que lo alimentaron. Acepta también una
 * carpeta: evalúa todos los .md y muestra el agregado.
 */

import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { basename, extname, join, resolve } from 'node:path';
import '../lib/calidad-reglas.js';
import { evaluarCalidad, type ResultadoCalidad } from '../lib/calidad.js';
import { abrirStoreAsignatura, resolverAsignaturaId } from '../lib/course-runtime.js';
import { verificarFidelidad } from '../lib/fidelidad.js';
import { crearDriverLlmDesdePerfil } from '../lib/llm-runtime.js';
import type { LinajeChunk } from '../lib/materiales-docentes.js';
import { obtenerRutaPerfil } from '../lib/profile.js';
import { cargarRubricas } from '../lib/rubricas.js';
import { ejecutarConTraduccion, type ResultadoHandler } from './comun.js';

const TIMEOUT_CALIDAD_MS = 240_000;

/** Infiere el tipo de artefacto desde el nombre del fichero. */
export function inferirTipoArtefacto(ruta: string): string | undefined {
  const nombreOriginal = basename(ruta).toLocaleLowerCase('es');
  const nombre = nombreOriginal.replace(/^\d+[-_]/u, '');
  if (/^(index|00-indice|00-auditoria)/u.test(nombreOriginal)) return undefined;
  if (nombre.includes('tests-opcion')) return 'test-opcion-unica';
  if (nombre.includes('ejercicios')) return 'ejercicios';
  if (nombre.includes('laboratorio') && !nombre.includes('auditoria')) return 'laboratorio';
  if (nombre.includes('moodle')) return 'banco-moodle';
  if (nombre.includes('grafo-conceptual')) return 'grafo-conceptual';
  const tipos = [...cargarRubricas().keys()].sort((a, b) => b.length - a.length);
  return (
    tipos.find((t) => nombre.startsWith(t)) ??
    (nombre.startsWith('guion') ? 'guion-docente' : undefined)
  );
}

interface EvaluacionFichero {
  readonly fichero: string;
  readonly tipo: string;
  readonly nota: number;
  readonly fiel?: boolean | undefined;
  readonly detalle: ReadonlyArray<string>;
}

async function evaluarFichero(
  ruta: string,
  asignaturaId: string | undefined,
  baseDir: string,
  driver: ReturnType<typeof crearDriverLlmDesdePerfil>,
): Promise<EvaluacionFichero | undefined> {
  const tipo = inferirTipoArtefacto(ruta);
  if (tipo === undefined) return undefined;
  const markdown = readFileSync(ruta, 'utf8');
  const resultado: ResultadoCalidad = await evaluarCalidad({
    tipo,
    markdown,
    driver: driver.driver,
    modelo: driver.modelo,
    timeoutMs: TIMEOUT_CALIDAD_MS,
  });
  const detalle: string[] = resultado.criterios
    .filter((c) => c.estado !== 'ok')
    .map((c) => `  - [${c.estado}] ${c.id}${c.motivo !== undefined ? `: ${c.motivo}` : ''}`);
  // Fidelidad: solo si hay linaje en la telemetría y store accesible.
  let fiel: boolean | undefined;
  const rutaTelemetria = cambiarExtensionArtefacto(ruta, '.telemetria.json');
  if (existsSync(rutaTelemetria) && asignaturaId !== undefined) {
    try {
      const telemetria = JSON.parse(readFileSync(rutaTelemetria, 'utf8')) as {
        linaje?: LinajeChunk[];
      };
      if (Array.isArray(telemetria.linaje) && telemetria.linaje.length > 0) {
        const { store } = abrirStoreAsignatura(asignaturaId, baseDir);
        try {
          const textos = new Map<string, string>();
          const consulta = store.conexion().prepare('SELECT id, content FROM chunks WHERE id = ?');
          for (const l of telemetria.linaje) {
            const fila = consulta.get(l.chunk) as { content?: string } | undefined;
            if (fila?.content !== undefined) textos.set(l.chunk, fila.content);
          }
          const fidelidad = await verificarFidelidad({
            markdown,
            linaje: telemetria.linaje,
            textosFuente: textos,
            driver: driver.driver,
            modelo: driver.modelo,
            timeoutMs: TIMEOUT_CALIDAD_MS,
          });
          fiel = fidelidad.fiel;
          for (const o of fidelidad.observaciones) {
            detalle.push(`  - [fidelidad ${o.veredicto}] ${o.afirmacion}: ${o.motivo}`);
          }
        } finally {
          store.cerrar();
        }
      }
    } catch {
      detalle.push('  - [fidelidad] no evaluable (linaje o índice no disponibles)');
    }
  }
  writeFileSync(
    cambiarExtensionArtefacto(ruta, '.calidad.json'),
    `${JSON.stringify({ artefacto: basename(ruta), ...resultado, fiel }, null, 2)}\n`,
    'utf8',
  );
  return { fichero: basename(ruta), tipo, nota: resultado.nota, fiel, detalle };
}

function cambiarExtensionArtefacto(ruta: string, nuevaExtension: string): string {
  const extension = extname(ruta);
  return extension === ''
    ? `${ruta}${nuevaExtension}`
    : ruta.slice(0, -extension.length) + nuevaExtension;
}

function esArtefactoEvaluable(nombre: string): boolean {
  return /\.(md|xml)$/iu.test(nombre);
}

function listarArtefactosEvaluablesRecursivo(ruta: string): string[] {
  if (statSync(ruta).isFile()) return esArtefactoEvaluable(ruta) ? [ruta] : [];
  const out: string[] = [];
  for (const entrada of readdirSync(ruta)) {
    if (entrada === 'node_modules' || entrada === '.git') continue;
    const absoluta = join(ruta, entrada);
    const stat = statSync(absoluta);
    if (stat.isDirectory()) out.push(...listarArtefactosEvaluablesRecursivo(absoluta));
    else if (stat.isFile() && esArtefactoEvaluable(entrada)) out.push(absoluta);
  }
  return out.sort((a, b) => a.localeCompare(b, 'es'));
}

/** Handler del comando `teacher calidad`. */
export async function calidadPuro(
  args: Readonly<Record<string, unknown>>,
): Promise<ResultadoHandler> {
  return ejecutarConTraduccion(async () => {
    const baseDir = resolve(typeof args['baseDir'] === 'string' ? args['baseDir'] : process.cwd());
    const ruta =
      typeof args['ruta'] === 'string'
        ? resolve(baseDir, args['ruta'])
        : typeof args['artefactoPath'] === 'string'
          ? resolve(baseDir, args['artefactoPath'])
          : '';
    if (ruta === '' || !existsSync(ruta)) {
      throw new Error(`Indica un artefacto o carpeta existente. Recibido: "${ruta}"`);
    }
    const asignaturaId = resolverAsignaturaId(args, baseDir);
    const driver = crearDriverLlmDesdePerfil({ rutaPerfil: obtenerRutaPerfil() });
    const ficheros = listarArtefactosEvaluablesRecursivo(ruta);
    const evaluaciones: EvaluacionFichero[] = [];
    for (const [indice, f] of ficheros.entries()) {
      console.error(
        `[progreso] calidad: evaluando ${String(indice + 1)}/${String(ficheros.length)} ${basename(f)}`,
      );
      const e = await evaluarFichero(f, asignaturaId, baseDir, driver);
      if (e !== undefined) evaluaciones.push(e);
    }
    if (evaluaciones.length === 0) {
      throw new Error('Ningún fichero evaluable: no se pudo inferir el tipo de artefacto.');
    }
    const media = Math.round(
      evaluaciones.reduce((acc, e) => acc + e.nota, 0) / evaluaciones.length,
    );
    const lineas = evaluaciones.flatMap((e) => [
      `${e.fichero}: ${String(e.nota)}/100${e.fiel !== undefined ? ` · fidelidad ${e.fiel ? 'OK' : 'KO'}` : ''}`,
      ...e.detalle,
    ]);
    return {
      ok: true,
      detalle: [
        ...lineas,
        '',
        `Calidad media: ${String(media)}/100 sobre ${String(evaluaciones.length)} artefacto(s).`,
      ].join('\n'),
    };
  });
}
