/**
 * @module @uni-686f6c61/teacher/commands/helpers-salida
 *
 * Escritura de artefactos a disco (Markdown, HTML opcional, telemetría
 * side-car) y progreso de materiales. Paso 1d del troceo de
 * dependencias-prod.ts (C6): funciones movidas tal cual.
 */
import { mkdirSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, extname, join, resolve } from 'node:path';
import { consumirCalidadPendiente } from '../lib/calidad.js';
import { resolverOutputPath } from '../lib/course-runtime.js';
import { consumirTelemetriaMaterial } from '../lib/materiales-docentes.js';
import type { ResumenEjecucion } from './dependencias.js';
import { flagActivado, leerString, quiereHtml } from './helpers-args.js';
import {
  crearHtmlDesdeMarkdown,
  crearIndiceHtmlMarkdown,
  nombreOrdenableGrafo,
  tituloMarkdown,
} from './helpers-html.js';

export function escribirTextoOpcional(
  contenido: string,
  args: Readonly<Record<string, unknown>>,
  nombreDefecto: string,
  formato: string,
): ResumenEjecucion {
  const cwd = resolve(leerString(args, 'baseDir') ?? process.cwd());
  const ruta = resolverOutputPath(args, cwd, nombreDefecto);
  if (ruta !== undefined) {
    mkdirSync(dirname(ruta), { recursive: true, mode: 0o755 });
    writeFileSync(ruta, contenido, 'utf8');
    informarArchivoEscrito(formato, ruta);
    return { ok: true, detalle: [`Archivo escrito: ${ruta}`, `Formato: ${formato}`].join('\n') };
  }
  return { ok: true, detalle: contenido };
}

export function rutaConExtension(ruta: string, extension: string): string {
  return resolve(dirname(ruta), `${basename(ruta, extname(ruta))}${extension}`);
}

export function rutaConSufijoExtension(ruta: string, sufijo: string, extension: string): string {
  return resolve(dirname(ruta), `${basename(ruta, extname(ruta))}${sufijo}${extension}`);
}

export function escribirHtmlMarkdownAlLado(
  rutaMarkdown: string,
  markdown: string,
  opciones: {
    readonly titulo?: string;
    readonly subtitulo?: string;
  } = {},
): string {
  const rutaHtml = rutaConExtension(rutaMarkdown, '.html');
  writeFileSync(
    rutaHtml,
    crearHtmlDesdeMarkdown({
      titulo:
        opciones.titulo ??
        tituloMarkdown(markdown) ??
        basename(rutaMarkdown, extname(rutaMarkdown)),
      subtitulo: opciones.subtitulo ?? 'Artefacto docente renderizado para revisión en navegador.',
      markdown,
    }),
    'utf8',
  );
  informarArchivoEscrito('material HTML', rutaHtml);
  return rutaHtml;
}

export async function conProgresoMaterial<T>(etiqueta: string, tarea: Promise<T>): Promise<T> {
  const inicio = Date.now();
  const intervalo = setInterval(() => {
    const segundos = Math.round((Date.now() - inicio) / 1000);
    console.error(`[progreso] ${etiqueta} sigue generando (${String(segundos)}s)`);
  }, 20_000);
  if (typeof intervalo === 'object' && intervalo !== null && 'unref' in intervalo) {
    intervalo.unref();
  }
  try {
    return await tarea;
  } finally {
    clearInterval(intervalo);
  }
}

export function informarArchivoEscrito(tipo: string, ruta: string): void {
  console.error(`[progreso] ${tipo}: archivo escrito en ${ruta}`);
}

export function opcionesFallback(
  args: Readonly<Record<string, unknown>>,
  etiqueta: string,
): { etiqueta: string; requireLlm: boolean } {
  return {
    etiqueta,
    requireLlm:
      flagActivado(args['requireLlm']) ||
      flagActivado(args['require-llm']) ||
      flagActivado(args['require_llm']),
  };
}

export function materialGenerado(
  md: string,
  args: Readonly<Record<string, unknown>>,
  nombreDefecto: string,
  opciones: {
    readonly indiceHtml?: boolean;
    readonly subtituloHtml?: string;
  } = {},
): ResumenEjecucion {
  const cwd = resolve(leerString(args, 'baseDir') ?? process.cwd());
  const salida = resolverOutputPath(args, cwd, nombreDefecto);
  if (salida === undefined) {
    return {
      ok: true,
      detalle: quiereHtml(args)
        ? crearHtmlDesdeMarkdown({
            titulo: tituloMarkdown(md) ?? basename(nombreDefecto, extname(nombreDefecto)),
            subtitulo:
              opciones.subtituloHtml ?? 'Artefacto docente renderizado para revisión en navegador.',
            markdown: md,
          })
        : md,
    };
  }
  mkdirSync(dirname(salida), { recursive: true, mode: 0o755 });
  writeFileSync(salida, md.endsWith('\n') ? md : `${md}\n`, 'utf8');
  informarArchivoEscrito('material Markdown', salida);
  const detalle = [`Archivo escrito: ${salida}`];
  // B5 (auditoría 2026-06): la traza prometida por el README se escribe
  // como side-car JSON junto al artefacto; `teacher cost` la detecta por
  // las claves tokensEntrada/tokensSalida.
  const telemetria = consumirTelemetriaMaterial();
  if (telemetria !== undefined) {
    const rutaTelemetria = rutaConExtension(salida, '.telemetria.json');
    writeFileSync(
      rutaTelemetria,
      `${JSON.stringify({ artefacto: basename(salida), ...telemetria }, null, 2)}\n`,
      'utf8',
    );
    detalle.push(`Telemetría escrita: ${rutaTelemetria}`);
  }
  // Plan calidad 2026-06: la evaluación por rúbrica se persiste como
  // side-car .calidad.json con nota y desglose por criterio.
  const calidad = consumirCalidadPendiente();
  if (calidad !== undefined) {
    const rutaCalidad = rutaConExtension(salida, '.calidad.json');
    writeFileSync(
      rutaCalidad,
      `${JSON.stringify({ artefacto: basename(salida), ...calidad }, null, 2)}
`,
      'utf8',
    );
    detalle.push(`Calidad: ${String(calidad.nota)}/100 (${rutaCalidad})`);
  }
  const salidaHtml = escribirHtmlMarkdownAlLado(
    salida,
    md,
    opciones.subtituloHtml !== undefined ? { subtitulo: opciones.subtituloHtml } : {},
  );
  detalle.push(`HTML escrito: ${salidaHtml}`);
  if (opciones.indiceHtml === true) {
    const carpeta = dirname(salida);
    const archivos = readdirSync(carpeta)
      .filter((nombre) => ['.md', '.markdown'].includes(extname(nombre).toLocaleLowerCase('es')))
      .map((nombre) => join(carpeta, nombre))
      .filter((ruta) => statSync(ruta).isFile())
      .sort((a, b) => nombreOrdenableGrafo(a).localeCompare(nombreOrdenableGrafo(b), 'es'));
    const rutaIndice = join(carpeta, 'index.html');
    writeFileSync(
      rutaIndice,
      crearIndiceHtmlMarkdown({
        titulo: `Índice HTML: ${basename(carpeta)}`,
        subtitulo:
          opciones.subtituloHtml ?? 'Artefactos Markdown renderizados para revisión en navegador.',
        baseDir: carpeta,
        archivos,
      }),
      'utf8',
    );
    informarArchivoEscrito('índice HTML', rutaIndice);
    detalle.push(`Índice HTML escrito: ${rutaIndice}`);
  }
  return {
    ok: true,
    detalle: [...detalle, '', md].join('\n'),
  };
}
