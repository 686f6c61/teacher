/**
 * @module @uni-686f6c61/teacher/commands/helpers-html
 *
 * Render de Markdown docente a HTML navegable (visor, índice, CSS y
 * conversor básico). Paso 1b del troceo de dependencias-prod.ts (C6,
 * docs/plan-troceo-monolitos.md): funciones movidas tal cual.
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { basename, dirname, extname, join, relative } from 'node:path';
import { leerPresentacionCurso, type PresentacionCurso } from '../lib/course-runtime.js';

export interface HtmlMarkdownArgs {
  readonly titulo: string;
  readonly subtitulo: string;
  readonly markdown: string;
  readonly presentacion?: PresentacionCurso;
}

export interface HtmlIndiceArgs {
  readonly titulo: string;
  readonly subtitulo: string;
  readonly baseDir: string;
  readonly archivos: ReadonlyArray<string>;
  readonly presentacion?: PresentacionCurso;
}

export function crearHtmlDesdeMarkdown(args: HtmlMarkdownArgs): string {
  const body = markdownAHtmlBasico(args.markdown);
  return crearHtmlDocumento({
    titulo: args.titulo,
    subtitulo: args.subtitulo,
    contenido: body,
    conMermaid: contieneMermaid(args.markdown),
    ...(args.presentacion !== undefined ? { presentacion: args.presentacion } : {}),
  });
}

export function presentacionConDatos(presentacion: PresentacionCurso): boolean {
  return (
    presentacion.institucion !== undefined ||
    presentacion.docente !== undefined ||
    presentacion.materia !== undefined
  );
}

export function leerPresentacionParaHtml(rutaEntrada: string): PresentacionCurso {
  let dir = statSync(rutaEntrada).isDirectory() ? rutaEntrada : dirname(rutaEntrada);
  for (;;) {
    const presentacion = leerPresentacionCurso(dir);
    if (presentacionConDatos(presentacion)) return presentacion;
    const padre = dirname(dir);
    if (padre === dir) break;
    dir = padre;
  }
  const desdeCwd = leerPresentacionCurso(process.cwd());
  if (presentacionConDatos(desdeCwd)) return desdeCwd;
  return {};
}

export function crearIndiceHtmlMarkdown(args: HtmlIndiceArgs): string {
  const entradasSinId = args.archivos.map((ruta) => {
    const markdown = markdownParaHtmlDesdeRuta(ruta);
    const titulo = tituloMarkdown(markdown) ?? basename(ruta, extname(ruta));
    const meta = metaArtefactoHtml(args.baseDir, ruta, titulo);
    const enlaces = enlacesArtefactoHtml(args.baseDir, ruta);
    return { id: '', ruta, markdown, titulo, meta, enlaces };
  });
  const entradas = [...entradasSinId].sort(compararEntradasIndiceHtml).map((entrada, indice) => ({
    ...entrada,
    id: `artefacto-${String(indice + 1).padStart(2, '0')}`,
  }));
  const titulosRepetidos = titulosDuplicadosIndiceHtml(entradas);
  const secciones = entradas.map(({ id, meta, enlaces }) => {
    return [
      `<section id="${id}" class="artifact">`,
      '<header class="artifact-header">',
      `<p class="artifact-kicker">${escaparHtml(meta.rutaHumana)}</p>`,
      `<h2>${escaparHtml(tituloTarjetaIndiceHtml(meta, titulosRepetidos))}</h2>`,
      '</header>',
      '<div class="artifact-actions">',
      ...enlaces,
      '</div>',
      '</section>',
    ].join('\n');
  });
  return crearHtmlDocumento({
    titulo: args.titulo,
    subtitulo: args.subtitulo,
    contenido: secciones.join('\n'),
    conMermaid: false,
    ...(args.presentacion !== undefined ? { presentacion: args.presentacion } : {}),
  });
}

export function archivosPrincipalesHtml(archivos: ReadonlyArray<string>): ReadonlyArray<string> {
  const grupos = new Map<string, string[]>();
  const conjunto = new Set(archivos);
  for (const ruta of archivos) {
    if (esArchivoAuxiliarIndiceHtml(ruta, conjunto)) continue;
    const clave = join(dirname(ruta), basename(ruta, extname(ruta)));
    const lista = grupos.get(clave) ?? [];
    lista.push(ruta);
    grupos.set(clave, lista);
  }
  const elegidos: string[] = [];
  for (const lista of grupos.values()) {
    elegidos.push(elegirArchivoPrincipalHtml(lista));
  }
  return elegidos.sort(compararRutasDocentesHtml);
}

export function elegirArchivoPrincipalHtml(archivos: ReadonlyArray<string>): string {
  const prioridad = ['.md', '.markdown', '.html', '.htm', '.json', '.ndjson'];
  const [primero] = [...archivos].sort((a, b) => {
    const pa = prioridad.indexOf(extname(a).toLocaleLowerCase('es'));
    const pb = prioridad.indexOf(extname(b).toLocaleLowerCase('es'));
    const ia = pa >= 0 ? pa : prioridad.length;
    const ib = pb >= 0 ? pb : prioridad.length;
    return ia - ib || a.localeCompare(b, 'es');
  });
  if (primero === undefined) {
    throw new Error('No hay archivos exportables para crear el índice HTML.');
  }
  return primero;
}

export interface EntradaIndiceHtml {
  readonly id: string;
  readonly ruta: string;
  readonly markdown: string;
  readonly titulo: string;
  readonly meta: MetaArtefactoHtml;
  readonly enlaces: ReadonlyArray<string>;
}

export interface MetaArtefactoHtml {
  readonly grupo: string;
  readonly tema?: string;
  readonly tipo: string;
  readonly tituloVisible: string;
  readonly rutaHumana: string;
}

function titulosDuplicadosIndiceHtml(
  entradas: ReadonlyArray<EntradaIndiceHtml>,
): ReadonlySet<string> {
  const conteo = new Map<string, number>();
  for (const entrada of entradas) {
    const clave = entrada.meta.tituloVisible;
    conteo.set(clave, (conteo.get(clave) ?? 0) + 1);
  }
  return new Set([...conteo.entries()].filter(([, n]) => n > 1).map(([titulo]) => titulo));
}

function tituloTarjetaIndiceHtml(
  meta: MetaArtefactoHtml,
  titulosRepetidos: ReadonlySet<string>,
): string {
  if (!titulosRepetidos.has(meta.tituloVisible)) return meta.tituloVisible;
  return `${meta.grupo} · ${meta.tituloVisible}`;
}

export function crearNavIndiceHtml(entradas: ReadonlyArray<EntradaIndiceHtml>): string {
  const grupos = new Map<string, EntradaIndiceHtml[]>();
  for (const entrada of [...entradas].sort(compararEntradasIndiceHtml)) {
    const lista = grupos.get(entrada.meta.grupo) ?? [];
    lista.push(entrada);
    grupos.set(entrada.meta.grupo, lista);
  }
  const bloques = [...grupos.entries()].map(([grupo, items]) =>
    [
      '<section class="nav-group">',
      `<h2>${escaparHtml(grupo)}</h2>`,
      '<div class="nav-links">',
      ...items.map((entrada) => {
        const etiqueta = entrada.meta.tema ?? entrada.meta.tipo;
        const detalle =
          entrada.meta.tema !== undefined ? entrada.meta.tipo : entrada.meta.tituloVisible;
        const detalleDistinto = detalle.trim() !== etiqueta.trim();
        return [
          `<a href="#${entrada.id}">`,
          `<span class="nav-kicker">${escaparHtml(etiqueta)}</span>`,
          detalleDistinto ? `<span>${escaparHtml(detalle)}</span>` : '',
          '</a>',
        ].join('');
      }),
      '</div>',
      '</section>',
    ].join('\n'),
  );
  return ['<nav class="artifact-nav" aria-label="Artefactos">', ...bloques, '</nav>'].join('\n');
}

export function metaArtefactoHtml(
  baseDir: string,
  ruta: string,
  titulo: string,
): MetaArtefactoHtml {
  const rel = hrefRelativo(baseDir, ruta);
  const partes = rel.split('/').filter((parte) => parte.length > 0);
  const grupo = partes.length <= 1 ? 'Artefactos generales' : grupoArtefactoHtml(partes[0]);
  const tema = temaDesdePartesHtml(partes);
  const tipo = tipoArtefactoHtml(ruta, titulo);
  const tituloVisible = [tema, tituloVisibleArtefactoHtml(titulo, tipo, ruta)]
    .filter((v): v is string => v !== undefined && v.length > 0)
    .join(' · ');
  const rutaHumana = [grupo, tema, nombreArchivoVisibleHtml(ruta)]
    .filter((v): v is string => v !== undefined && v.length > 0)
    .join(' / ');
  return { grupo, ...(tema !== undefined ? { tema } : {}), tipo, tituloVisible, rutaHumana };
}

function nombreArchivoVisibleHtml(ruta: string): string {
  return basename(ruta).replace('ejercicios-codigo', 'ejercicios-aplicados');
}

export function grupoArtefactoHtml(segmento: string | undefined): string {
  if (segmento === undefined) return 'Artefactos generales';
  if (/^09-ejercicios$/u.test(segmento)) return 'Ejercicios por tema';
  if (/^07-laboratorios$/u.test(segmento)) return 'Laboratorios por tema';
  if (/^08-laboratorios-pack$/u.test(segmento)) return 'Pack de laboratorios';
  const limpio = segmento.replace(/^\d+-/u, '').replace(/-/gu, ' ');
  const clave = normalizarClaveDocenteHtml(limpio);
  if (clave === 'practicas pack') return 'Pack de prácticas';
  if (clave === 'laboratorio') return 'Laboratorio individual';
  if (clave === 'moodle') return 'Banco Moodle';
  if (clave === 'visor rag') return 'Visor RAG';
  if (clave === 'rubrica') return 'Rúbrica';
  if (clave === 'evaluacion demo') return 'Evaluación demo';
  if (clave === 'foro') return 'Respuesta del foro';
  return limpio;
}

export function temaDesdePartesHtml(partes: ReadonlyArray<string>): string | undefined {
  for (const parte of partes) {
    const match = parte.match(/^tema-(\d{1,2})$/iu);
    if (match?.[1] !== undefined) return `Tema ${match[1].padStart(2, '0')}`;
  }
  return undefined;
}

export function tipoArtefactoHtml(ruta: string, titulo: string): string {
  const base = basename(ruta, extname(ruta)).toLocaleLowerCase('es');
  if (base.includes('auditoria')) return 'Auditoría';
  if (base.includes('indice')) return 'Índice';
  if (base.includes('tests-opcion-unica')) return 'Tests de opción única';
  if (base.includes('preguntas-abiertas')) return 'Preguntas abiertas';
  if (base.includes('problemas-guiados')) return 'Problemas guiados';
  if (base.includes('ejercicios-codigo') || base.includes('ejercicios-aplicados')) {
    return 'Ejercicios aplicados';
  }
  if (base.includes('laboratorios-completo')) return 'Resumen de laboratorios';
  if (base.includes('laboratorio') || /^lab-\d+/u.test(base)) return 'Laboratorio';
  if (base.includes('moodle')) return 'Banco Moodle';
  if (base === 'index' && normalizarClaveDocenteHtml(titulo).includes('visor rag'))
    return 'Visor RAG';
  return titulo.replace(/^Ejercicios\s+—\s+/u, '').trim();
}

export function tituloVisibleArtefactoHtml(titulo: string, tipo: string, ruta: string): string {
  const base = basename(ruta, extname(ruta));
  if (tipo === 'Banco Moodle' || tipo === 'Visor RAG') return tipo;
  if (titulo === basename(ruta)) return tipo;
  if (/^Ejercicios\s+—\s+/u.test(titulo)) return tipo;
  if (/^Auditor[ií]a /u.test(titulo) && tipo === 'Auditoría') return titulo;
  if (/^Indice de artefactos docentes$/iu.test(titulo)) return 'Índice de artefactos docentes';
  if (/^Indice de laboratorios$/iu.test(titulo)) return 'Índice de laboratorios';
  if (/^00-/u.test(base)) return tipo;
  return titulo;
}

export const EXTENSIONES_HTML_EXPORTABLES: ReadonlySet<string> = new Set([
  '.md',
  '.markdown',
  '.html',
  '.htm',
  '.json',
  '.ndjson',
  '.xml',
  '.yml',
  '.yaml',
  '.ics',
  '.tex',
  '.txt',
]);

export function markdownParaHtmlDesdeRuta(ruta: string): string {
  const ext = extname(ruta).toLocaleLowerCase('es');
  if (esArchivoExportacionDescargableHtml(ruta)) return markdownExportacionDescargableHtml(ruta);
  if (ext === '.html' || ext === '.htm') return markdownHtmlEnlazadoHtml(ruta);
  const contenido = readFileSync(ruta, 'utf8').trimEnd();
  if (ext === '.md' || ext === '.markdown') return quitarSeccionesInternasIndiceHtml(contenido);
  return [
    `# ${basename(ruta)}`,
    '',
    `\`\`\`${lenguajeCodigoParaExtension(ext)}`,
    contenido,
    '```',
    '',
  ].join('\n');
}

export function lenguajeCodigoParaExtension(ext: string): string {
  switch (ext) {
    case '.json':
    case '.ndjson':
      return 'json';
    case '.xml':
      return 'xml';
    case '.yml':
    case '.yaml':
      return 'yaml';
    case '.ics':
      return 'text';
    case '.tex':
      return 'latex';
    default:
      return 'text';
  }
}

export function enlacesArtefactoHtml(baseDir: string, rutaMarkdown: string): string[] {
  const base = basename(rutaMarkdown, extname(rutaMarkdown));
  const enlaces: string[] = [];
  const vistos = new Set<string>();
  const agregar = (ruta: string, etiqueta?: string): void => {
    const href = hrefRelativo(baseDir, ruta);
    if (vistos.has(href)) return;
    vistos.add(href);
    enlaces.push(enlaceArchivoArtefactoHtml(baseDir, ruta, etiqueta));
  };
  agregar(rutaMarkdown);
  for (const ext of [
    '.md',
    '.markdown',
    '.html',
    '.htm',
    '.pdf',
    '.docx',
    '.json',
    '.ndjson',
    '.xml',
    '.yml',
    '.yaml',
    '.ics',
    '.tex',
    '.txt',
    '.gexf',
  ]) {
    const candidato = join(dirname(rutaMarkdown), `${base}${ext}`);
    if (candidato !== rutaMarkdown && existsSync(candidato)) {
      agregar(candidato);
    }
  }
  const rutaMmd = join(dirname(rutaMarkdown), 'mmd', `${base}.mmd`);
  if (existsSync(rutaMmd)) agregar(rutaMmd, 'Mermaid');
  const rutaSvg = join(dirname(rutaMarkdown), 'svg', `${base}.svg`);
  if (existsSync(rutaSvg)) agregar(rutaSvg, 'SVG');
  const rutaInteractiva = join(dirname(rutaMarkdown), `${base}-interactivo.html`);
  if (existsSync(rutaInteractiva)) {
    agregar(rutaInteractiva, 'HTML interactivo');
  }
  for (const exportado of archivosExportacionRelacionadaHtml(baseDir, rutaMarkdown)) {
    agregar(exportado);
  }
  return enlaces;
}

function enlaceArchivoArtefactoHtml(baseDir: string, ruta: string, etiqueta?: string): string {
  return [
    `<a href="${escaparAtributoHtml(hrefRelativo(baseDir, ruta))}"`,
    ' target="_blank" rel="noopener noreferrer">',
    escaparHtml(etiqueta ?? etiquetaArchivoHtml(ruta)),
    '</a>',
  ].join('');
}

export function etiquetaArchivoHtml(ruta: string): string {
  const ext = extname(ruta).toLocaleLowerCase('es');
  if (ext === '.md' || ext === '.markdown') return 'Markdown';
  return ext.length > 1 ? ext.slice(1).toLocaleUpperCase('es') : 'Archivo';
}

function compararEntradasIndiceHtml(a: EntradaIndiceHtml, b: EntradaIndiceHtml): number {
  return (
    ordenDocenteArtefactoHtml(a.meta, a.ruta) - ordenDocenteArtefactoHtml(b.meta, b.ruta) ||
    nombreOrdenableGrafo(a.ruta).localeCompare(nombreOrdenableGrafo(b.ruta), 'es')
  );
}

function compararRutasDocentesHtml(a: string, b: string): number {
  return (
    ordenDocenteRutaHtml(a) - ordenDocenteRutaHtml(b) ||
    nombreOrdenableGrafo(a).localeCompare(nombreOrdenableGrafo(b), 'es')
  );
}

function ordenDocenteArtefactoHtml(meta: MetaArtefactoHtml, ruta: string): number {
  return ordenDocenteTextoHtml(`${meta.grupo} ${meta.tipo} ${meta.tituloVisible} ${ruta}`);
}

function ordenDocenteRutaHtml(ruta: string): number {
  return ordenDocenteTextoHtml(ruta);
}

function ordenDocenteTextoHtml(texto: string): number {
  const clave = normalizarClaveDocenteHtml(texto);
  if (/\b(auditoria|auditar|verify sources|verificar refs)\b/u.test(clave)) return 900;
  if (/\b(exportacion|exportaciones|latex|docx|pdf)\b/u.test(clave)) return 950;
  if (/\b(rubrica|rubricas)\b/u.test(clave)) return 240;
  if (/\b(evaluacion|evaluar|correccion|corregir)\b/u.test(clave)) return 250;
  if (/\b(laboratorio|practica|practicas)\b/u.test(clave)) return 220;
  const ordenes: ReadonlyArray<readonly [RegExp, number]> = [
    [/\b(resumen|indice)\b/u, 10],
    [/\b(guion|guia docente|preparar tema|preparar-tema)\b/u, 20],
    [/\b(introductor|introduccion al tema|introduccion-tema)\b/u, 30],
    [/\b(diapositiva|diapositivas|slides?)\b/u, 40],
    [/\b(vocabulario|glosario)\b/u, 50],
    [/\b(bibliografia|apa|lecturas)\b/u, 60],
    [/\b(grafo|mapa conceptual)\b/u, 70],
    [/\b(visor rag|rag|embedding|embeddings|linaje)\b/u, 80],
    [/\b(caso docente|metodo del caso|caso)\b/u, 90],
    [/\b(ficha actividad|ficha de actividad)\b/u, 100],
    [/\b(preguntas dinamizar|dinamizar)\b/u, 110],
    [/\b(simulador|autoevaluacion|examen)\b/u, 120],
    [/\b(errores frecuentes)\b/u, 130],
    [/\b(ejemplos contraejemplos|contraejemplos)\b/u, 140],
    [/\b(ticket salida|ticket de salida)\b/u, 150],
    [/\b(analogias|analogias)\b/u, 160],
    [/\b(matriz competencias|competencias)\b/u, 170],
    [/\b(test|tests|opcion unica)\b/u, 180],
    [/\b(preguntas abiertas)\b/u, 190],
    [/\b(problemas guiados)\b/u, 200],
    [/\b(ejercicios aplicados|ejercicios codigo|codigo)\b/u, 210],
    [/\b(laboratorio|practica|practicas)\b/u, 220],
    [/\b(moodle|qti)\b/u, 230],
    [/\b(calendario|calendar|ics)\b/u, 260],
  ];
  const encontrado = ordenes.find(([patron]) => patron.test(clave));
  return encontrado?.[1] ?? 500;
}

function normalizarClaveDocenteHtml(texto: string): string {
  return texto
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .replace(/[_/\\.-]+/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim()
    .toLocaleLowerCase('es');
}

function esArchivoExportacionDescargableHtml(ruta: string): boolean {
  const ext = extname(ruta).toLocaleLowerCase('es');
  if (ext !== '.tex') return false;
  const base = join(dirname(ruta), basename(ruta, ext));
  return existsSync(`${base}.pdf`) || existsSync(`${base}.docx`);
}

function markdownExportacionDescargableHtml(ruta: string): string {
  const base = basename(ruta, extname(ruta));
  return [
    `# Exportación: ${base}`,
    '',
    'Documento generado en formatos descargables.',
    '',
    'Usa los enlaces del encabezado para abrir el PDF, el DOCX editable, el LaTeX o la fuente disponible. Este bloque evita mostrar código LaTeX crudo dentro del índice HTML docente.',
    '',
  ].join('\n');
}

function markdownHtmlEnlazadoHtml(ruta: string): string {
  const nombre = basename(dirname(ruta));
  return [
    `# ${nombre}`,
    '',
    'Visor HTML ya generado.',
    '',
    'Usa el enlace del encabezado para abrirlo. El índice principal no incrusta el HTML completo para evitar código crudo, duplicados y visores rotos dentro de otro visor.',
    '',
  ].join('\n');
}

function esArchivoAuxiliarIndiceHtml(ruta: string, archivos: ReadonlySet<string>): boolean {
  const ext = extname(ruta).toLocaleLowerCase('es');
  const base = basename(ruta, ext).toLocaleLowerCase('es');
  const rutaNormalizada = ruta.replace(/\\/gu, '/');
  if (/(^|\/)data(\/|$)/u.test(rutaNormalizada)) return true;
  if (/(^|\/)27-coste(\/|$)/u.test(rutaNormalizada)) return true;
  if (base === 'course.config' || base === 'coste-tokens') return true;
  if (base.endsWith('.calidad') || base.endsWith('.telemetria')) return true;
  if (esAuditoriaTecnicaIndiceHtml(base)) return true;
  if (esExportacionDerivadaIndiceHtml(ruta, archivos)) return true;
  if (
    base === 'snapshot' &&
    (archivos.has(join(dirname(ruta), 'index.html')) ||
      archivos.has(join(dirname(ruta), 'index.htm')))
  ) {
    return true;
  }
  if (
    (base === 'index' || base === '00-indice') &&
    hayArtefactoDocenteHermanoHtml(ruta, archivos)
  ) {
    return true;
  }
  return false;
}

function esExportacionDerivadaIndiceHtml(ruta: string, archivos: ReadonlySet<string>): boolean {
  const rutaNormalizada = ruta.replace(/\\/gu, '/');
  if (!/(^|\/)26-exportaciones(\/|$)/u.test(rutaNormalizada)) return false;
  const base = basename(ruta, extname(ruta)).toLocaleLowerCase('es');
  for (const candidato of archivos) {
    if (candidato === ruta) continue;
    const candidatoNormalizado = candidato.replace(/\\/gu, '/');
    if (/(^|\/)26-exportaciones(\/|$)/u.test(candidatoNormalizado)) continue;
    const ext = extname(candidato).toLocaleLowerCase('es');
    if (!['.md', '.markdown', '.html', '.htm', '.json'].includes(ext)) continue;
    if (basename(candidato, ext).toLocaleLowerCase('es') === base) return true;
  }
  return false;
}

function archivosExportacionRelacionadaHtml(baseDir: string, ruta: string): ReadonlyArray<string> {
  const rutaNormalizada = hrefRelativo(baseDir, ruta);
  if (/(^|\/)26-exportaciones(\/|$)/u.test(rutaNormalizada)) return [];
  const dirExportaciones = join(baseDir, '26-exportaciones');
  if (!existsSync(dirExportaciones)) return [];
  const base = basename(ruta, extname(ruta)).toLocaleLowerCase('es');
  return listarArchivosHtml(dirExportaciones)
    .filter((candidato) => {
      const ext = extname(candidato).toLocaleLowerCase('es');
      if (!['.pdf', '.docx', '.tex'].includes(ext)) return false;
      return basename(candidato, ext).toLocaleLowerCase('es') === base;
    })
    .sort((a, b) => a.localeCompare(b, 'es'));
}

function listarArchivosHtml(dir: string): ReadonlyArray<string> {
  const out: string[] = [];
  for (const entrada of readdirSync(dir)) {
    const ruta = join(dir, entrada);
    const stat = statSync(ruta);
    if (stat.isDirectory()) {
      out.push(...listarArchivosHtml(ruta));
    } else if (stat.isFile()) {
      out.push(ruta);
    }
  }
  return out;
}

function quitarSeccionesInternasIndiceHtml(markdown: string): string {
  return markdown
    .replace(/(?:^|\n)#{2,6}\s+Criterios no aplicables\b[\s\S]*?(?=\n#{1,6}\s+|$)/giu, '\n')
    .replace(/\n{3,}/gu, '\n\n')
    .trim();
}

function esAuditoriaTecnicaIndiceHtml(base: string): boolean {
  return (
    /^00-auditoria\b/u.test(base) ||
    base.includes('auditoria-ok-ko') ||
    base.includes('auditoria-laboratorios')
  );
}

function hayArtefactoDocenteHermanoHtml(ruta: string, archivos: ReadonlySet<string>): boolean {
  const dir = dirname(ruta);
  for (const candidato of archivos) {
    if (candidato === ruta || dirname(candidato) !== dir) continue;
    const ext = extname(candidato).toLocaleLowerCase('es');
    const base = basename(candidato, ext).toLocaleLowerCase('es');
    if (!EXTENSIONES_HTML_EXPORTABLES.has(ext)) continue;
    if (base === 'index' || base === '00-indice') continue;
    if (base === 'snapshot' || base.endsWith('.calidad') || base.endsWith('.telemetria')) continue;
    return true;
  }
  return false;
}

export function hrefRelativo(baseDir: string, ruta: string): string {
  const rel = relative(baseDir, ruta).replace(/\\/gu, '/');
  return rel.length > 0 ? rel : basename(ruta);
}

export interface HtmlDocumentoArgs {
  readonly titulo: string;
  readonly subtitulo: string;
  readonly contenido: string;
  readonly conMermaid: boolean;
  readonly presentacion?: PresentacionCurso;
}

export function crearHtmlDocumento(args: HtmlDocumentoArgs): string {
  const mermaidScript = args.conMermaid
    ? [
        '<script type="module">',
        "  import mermaid from 'https://cdn.jsdelivr.net/npm/mermaid@11/dist/mermaid.esm.min.mjs';",
        '  mermaid.initialize({',
        '    startOnLoad: false,',
        "    securityLevel: 'strict',",
        "    theme: 'base',",
        '    flowchart: {',
        '      htmlLabels: false,',
        "      curve: 'basis'",
        '    },',
        '    themeVariables: {',
        "      background: '#ffffff',",
        "      mainBkg: '#ffffff',",
        "      primaryColor: '#ffffff',",
        "      primaryTextColor: '#000000',",
        "      primaryBorderColor: '#000000',",
        "      secondaryColor: '#ffffff',",
        "      tertiaryColor: '#ffffff',",
        "      lineColor: '#000000',",
        "      textColor: '#000000',",
        "      clusterBkg: '#ffffff',",
        "      clusterBorder: '#000000',",
        "      edgeLabelBackground: '#ffffff'",
        '    }',
        '  });',
        "  await mermaid.run({ querySelector: '.mermaid' });",
        '</script>',
      ].join('\n')
    : '';
  return [
    '<!doctype html>',
    '<html lang="es">',
    '<head>',
    '  <meta charset="utf-8">',
    '  <meta name="viewport" content="width=device-width, initial-scale=1">',
    `  <title>${escaparHtml(args.titulo)}</title>`,
    '  <style>',
    cssHtmlDocente(),
    '  </style>',
    '</head>',
    '<body>',
    ...cabeceraHtmlDocente(args.titulo, args.subtitulo, args.presentacion),
    '  <main>',
    args.contenido,
    '  </main>',
    mermaidScript,
    '</body>',
    '</html>',
    '',
  ].join('\n');
}

export function cabeceraHtmlDocente(
  titulo: string,
  subtitulo: string,
  presentacion: PresentacionCurso = leerPresentacionCurso(process.cwd()),
): string[] {
  const meta = [
    ...(presentacion.materia !== undefined
      ? [`Materia: ${escaparHtml(presentacion.materia)}`]
      : []),
    ...(presentacion.docente !== undefined
      ? [`Docente: ${escaparHtml(presentacion.docente)}`]
      : []),
  ];
  return [
    '  <header class="site-header">',
    ...(presentacion.institucion !== undefined
      ? [`    <p class="brand">${escaparHtml(presentacion.institucion)}</p>`]
      : []),
    `    <h1>${escaparHtml(titulo)}</h1>`,
    ...(meta.length > 0 ? [`    <p class="doc-meta">${meta.join(' · ')}</p>`] : []),
    ...(subtitulo.trim().length > 0
      ? [`    <p class="tagline">${escaparHtml(subtitulo)}</p>`]
      : []),
    '  </header>',
  ];
}

export function cssHtmlDocente(): string {
  return [
    '    :root { color-scheme: light; font-family: Inter, ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; color: #000; background: #fff; }',
    '    * { box-sizing: border-box; }',
    '    body { margin: 0; background: #fff; }',
    '    .site-header { padding: 28px 36px 20px; border-bottom: 2px solid #000; }',
    '    .brand { margin: 0 0 10px; font-weight: 700; letter-spacing: 0; }',
    '    .brand span { font-weight: 400; }',
    '    h1 { margin: 0 0 10px; font-size: 28px; line-height: 1.2; }',
    '    h2 { margin: 0 0 12px; font-size: 22px; line-height: 1.25; }',
    '    h3 { margin: 20px 0 8px; font-size: 18px; }',
    '    .doc-meta, .tagline { margin: 4px 0 0; color: #000; }',
    '    main { padding: 24px 36px 48px; }',
    '    a { color: #000; text-decoration: underline; text-underline-offset: 3px; }',
    '    .artifact-kicker { display: block; font-size: 12px; line-height: 1.3; text-transform: uppercase; letter-spacing: 0; margin-bottom: 3px; }',
    '    .artifact { margin-bottom: 30px; border: 1px solid #000; padding: 18px; overflow: auto; }',
    '    .artifact-header { margin: -18px -18px 18px; padding: 14px 18px; border-bottom: 1px solid #000; }',
    '    .artifact-header h2 { margin: 0 0 6px; }',
    '    .artifact-header p { margin: 0; }',
    '    .artifact-actions { display: flex; flex-wrap: wrap; gap: 8px; }',
    '    .artifact-actions a { border: 1px solid #000; padding: 7px 10px; text-decoration: none; }',
    '    .artifact-actions a:hover { background: #000; color: #fff; }',
    '    p { max-width: 92ch; line-height: 1.55; }',
    '    blockquote { margin: 14px 0; padding: 10px 14px; border-left: 3px solid #000; background: #f7f7f7; }',
    '    blockquote > :first-child { margin-top: 0; }',
    '    blockquote > :last-child { margin-bottom: 0; }',
    '    ul, ol { max-width: 96ch; }',
    '    li { margin: 5px 0; line-height: 1.45; }',
    '    pre { overflow: auto; border: 1px solid #000; padding: 12px; background: #fff; color: #000; }',
    '    code { font-family: "SFMono-Regular", Consolas, "Liberation Mono", monospace; }',
    '    .math-inline { font-family: "SFMono-Regular", Consolas, "Liberation Mono", monospace; white-space: nowrap; }',
    '    .math-display { border-left: 3px solid #000; margin: 12px 0; padding: 8px 12px; font-family: "SFMono-Regular", Consolas, "Liberation Mono", monospace; line-height: 1.55; background: #fff; }',
    '    .math-display div { white-space: nowrap; }',
    '    .diagram { width: 100%; min-width: 960px; overflow: auto; border: 1px solid #000; padding: 16px; margin: 18px 0; background: #fff; }',
    '    .mermaid { background: #fff; color: #000; }',
    '    .graph-toolbar { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin: 18px 0 10px; padding: 10px; border: 1px solid #000; background: #fff; }',
    '    .graph-toolbar button { border: 1px solid #000; background: #fff; color: #000; padding: 7px 10px; min-width: 40px; font: inherit; cursor: pointer; }',
    '    .graph-toolbar button:hover { background: #000; color: #fff; }',
    '    .graph-zoom-status { margin-left: auto; font-size: 0.92rem; }',
    '    .graph-mermaid-canvas { min-height: 720px; max-height: 82vh; padding: 28px; margin-top: 0; cursor: grab; user-select: none; touch-action: none; overscroll-behavior: contain; }',
    '    .graph-mermaid-canvas.is-panning { cursor: grabbing; }',
    '    .graph-mermaid-canvas .mermaid { min-width: 1120px; margin: 0; transform-origin: top left; }',
    '    .graph-mermaid-canvas svg { display: block; max-width: none !important; min-width: 0 !important; height: auto; background: #fff; }',
    '    .graph-static { margin: 0; }',
    '    .graph-static > header { margin: 0 0 16px; }',
    '    .graph-static > header p { margin: 0; }',
    '    .graph-static-canvas { width: 100%; max-height: 78vh; overflow: auto; border: 1px solid #000; background: #fff; margin: 16px 0; }',
    '    .graph-static-svg { display: block; background: #fff; }',
    '    .graph-static-svg .group-title { fill: #000; font-size: 13px; font-weight: 700; }',
    '    .graph-static-svg .group-rule { stroke: #000; stroke-width: 1; }',
    '    .graph-static-svg .node rect { fill: #fff; stroke: #000; stroke-width: 1.35; }',
    '    .graph-static-svg .node.tipo-tema rect { stroke-width: 2.2; }',
    '    .graph-static-svg .node text { fill: #000; font-size: 12px; }',
    '    .graph-static-svg .edge { stroke: #000; stroke-width: 0.9; fill: none; opacity: 0.12; }',
    '    .graph-static-svg .edge.strong { stroke-width: 1.7; opacity: 0.82; }',
    '    .graph-static-svg .edge-label { font-size: 10px; fill: #000; paint-order: stroke; stroke: #fff; stroke-width: 4px; stroke-linejoin: round; }',
    '    .graph-static details { margin: 14px 0 22px; }',
    '    .graph-static summary { cursor: pointer; font-weight: 700; }',
    '    .graph-static-refs { border-top: 1px solid #000; padding-top: 16px; }',
    '    figure { margin: 22px 0; }',
    '    figure img { display: block; max-width: 100%; height: auto; border: 1px solid #000; background: #fff; }',
    '    figcaption { margin-top: 8px; font-size: 0.9rem; color: #333; }',
    '    .table-wrap { width: 100%; overflow: auto; margin: 16px 0; }',
    '    table { border-collapse: collapse; min-width: 760px; }',
    '    th, td { border: 1px solid #000; padding: 7px 9px; vertical-align: top; }',
    '    th { text-align: left; }',
  ].join('\n');
}

export function markdownAHtmlBasico(markdown: string): string {
  const out: string[] = [];
  let listaAbierta: 'ul' | 'ol' | undefined;
  let enCodigo = false;
  let lenguaje = '';
  let codigo: string[] = [];
  let enMath = false;
  let math: string[] = [];
  const cerrarLista = () => {
    if (listaAbierta !== undefined) {
      out.push(`</${listaAbierta}>`);
      listaAbierta = undefined;
    }
  };
  const abrirLista = (tipo: 'ul' | 'ol') => {
    if (listaAbierta !== tipo) {
      cerrarLista();
      out.push(`<${tipo}>`);
      listaAbierta = tipo;
    }
  };
  const cerrarCodigo = () => {
    const textoOriginal = codigo.join('\n');
    const texto = lenguaje === 'mermaid' ? sanearMermaidParaHtml(textoOriginal) : textoOriginal;
    if (lenguaje === 'mermaid') {
      out.push(
        '<div class="diagram">',
        `<div class="mermaid">${escaparHtml(texto)}</div>`,
        '</div>',
        '<details><summary>Código Mermaid</summary>',
        `<pre><code>${escaparHtml(texto)}</code></pre>`,
        '</details>',
      );
    } else {
      out.push(`<pre><code>${escaparHtml(texto)}</code></pre>`);
    }
    enCodigo = false;
    lenguaje = '';
    codigo = [];
  };
  const cerrarMath = () => {
    out.push(mathDisplayAHtml(math.join('\n')));
    enMath = false;
    math = [];
  };
  const lineas = markdown.split(/\r?\n/u);
  for (let i = 0; i < lineas.length; i += 1) {
    const linea = lineas[i] ?? '';
    if (enMath) {
      const trim = linea.trim();
      if (trim.endsWith('$$') || trim.endsWith('\\]')) {
        const sinCierre = trim.replace(/(?:\$\$|\\\])$/u, '').trim();
        if (sinCierre.length > 0) math.push(sinCierre);
        cerrarMath();
      } else {
        math.push(linea);
      }
      continue;
    }
    const fence = /^```\s*([a-z0-9_-]+)?\s*$/iu.exec(linea.trim());
    if (fence !== null) {
      if (enCodigo) {
        cerrarCodigo();
      } else {
        cerrarLista();
        enCodigo = true;
        lenguaje = (fence[1] ?? '').toLocaleLowerCase('es');
        codigo = [];
      }
      continue;
    }
    if (enCodigo) {
      codigo.push(linea);
      continue;
    }
    const mathLinea = extraerLineaMathDisplay(linea);
    if (mathLinea !== undefined) {
      cerrarLista();
      if (mathLinea.cerrada) {
        out.push(mathDisplayAHtml(mathLinea.contenido));
      } else {
        enMath = true;
        math = mathLinea.contenido.length > 0 ? [mathLinea.contenido] : [];
      }
      continue;
    }
    if (linea.trim().length === 0) {
      cerrarLista();
      continue;
    }
    if (/^(?:-{3,}|\*{3,}|_{3,})$/u.test(linea.trim())) {
      cerrarLista();
      out.push('<hr>');
      continue;
    }
    const cita = /^>\s?(.*)$/u.exec(linea);
    if (cita !== null) {
      cerrarLista();
      const lineasCita = [cita[1] ?? ''];
      while (i + 1 < lineas.length) {
        const siguienteCita = /^>\s?(.*)$/u.exec(lineas[i + 1] ?? '');
        if (siguienteCita === null) break;
        lineasCita.push(siguienteCita[1] ?? '');
        i += 1;
      }
      out.push('<blockquote>', markdownAHtmlBasico(lineasCita.join('\n')), '</blockquote>');
      continue;
    }
    const imagen = imagenMarkdownAHtml(linea);
    if (imagen !== undefined) {
      cerrarLista();
      out.push(imagen);
      continue;
    }
    const siguiente = lineas[i + 1] ?? '';
    if (esLineaTablaMarkdown(linea) && esSeparadorTablaMarkdown(siguiente)) {
      cerrarLista();
      const filas = [linea];
      i += 2;
      while (i < lineas.length && esLineaTablaMarkdown(lineas[i] ?? '')) {
        filas.push(lineas[i] ?? '');
        i += 1;
      }
      i -= 1;
      out.push(tablaMarkdownAHtml(filas));
      continue;
    }
    const heading = /^(#{1,6})\s+(.+)$/u.exec(linea);
    if (heading?.[1] !== undefined && heading[2] !== undefined) {
      cerrarLista();
      const nivel = Math.min(6, heading[1].length + 1);
      out.push(`<h${String(nivel)}>${htmlInline(heading[2])}</h${String(nivel)}>`);
      continue;
    }
    const item = /^\s*[-*]\s+(.+)$/u.exec(linea);
    if (item?.[1] !== undefined) {
      abrirLista('ul');
      out.push(`<li>${htmlInline(item[1])}</li>`);
      continue;
    }
    const itemNumerado = /^\s*\d+[.)]\s+(.+)$/u.exec(linea);
    if (itemNumerado?.[1] !== undefined) {
      abrirLista('ol');
      out.push(`<li>${htmlInline(itemNumerado[1])}</li>`);
      continue;
    }
    cerrarLista();
    out.push(`<p>${htmlInline(linea)}</p>`);
  }
  if (enCodigo) cerrarCodigo();
  if (enMath) cerrarMath();
  cerrarLista();
  return out.join('\n');
}

export function sanearMermaidParaHtml(mermaid: string): string {
  return mermaid
    .split(/\r?\n/u)
    .map((linea) => {
      const style = /^(\s*)style\s+([A-Za-z0-9_-]+)\s+(.+)$/u.exec(linea);
      if (style?.[1] !== undefined && style[2] !== undefined) {
        return `${style[1]}style ${style[2]} fill:#ffffff,stroke:#000000,color:#000000`;
      }
      return linea;
    })
    .join('\n');
}

export function extraerLineaMathDisplay(
  linea: string,
): { readonly contenido: string; readonly cerrada: boolean } | undefined {
  const limpia = linea.trim();
  if (limpia.startsWith('$$')) {
    const resto = limpia.slice(2).trim();
    if (resto.endsWith('$$')) {
      return { contenido: resto.slice(0, -2).trim(), cerrada: true };
    }
    return { contenido: resto, cerrada: false };
  }
  if (limpia.startsWith('\\[')) {
    const resto = limpia.slice(2).trim();
    if (resto.endsWith('\\]')) {
      return { contenido: resto.slice(0, -2).trim(), cerrada: true };
    }
    return { contenido: resto, cerrada: false };
  }
  return undefined;
}

export function mathDisplayAHtml(contenido: string): string {
  const lineas = contenido
    .split(/\r?\n/u)
    .map((linea) => linea.trim())
    .filter((linea) => linea.length > 0);
  if (lineas.length === 0) return '<div class="math-display"></div>';
  return [
    '<div class="math-display" aria-label="Fórmula">',
    ...lineas.map((linea) => `<div>${latexAHtmlLegible(linea)}</div>`),
    '</div>',
  ].join('\n');
}

export function imagenMarkdownAHtml(linea: string): string | undefined {
  const match = /^\s*!\[([^\]]*)\]\(([^)\s]+)(?:\s+"([^"]+)")?\)\s*$/u.exec(linea);
  if (match === null || match[2] === undefined) return undefined;
  const alt = match[1] ?? '';
  const src = sanitizarUrlHtml(match[2], 'img');
  if (src === undefined) return undefined;
  const titulo = match[3];
  const caption = titulo ?? alt;
  return [
    '<figure>',
    `<img src="${escaparAtributoHtml(src)}" alt="${escaparAtributoHtml(alt)}">`,
    ...(caption.length > 0 ? [`<figcaption>${escaparHtml(caption)}</figcaption>`] : []),
    '</figure>',
  ].join('\n');
}

export function esLineaTablaMarkdown(linea: string): boolean {
  const limpia = linea.trim();
  if (!limpia.startsWith('|') || !limpia.endsWith('|')) return false;
  return celdasTablaMarkdown(limpia).length >= 2;
}

export function esSeparadorTablaMarkdown(linea: string): boolean {
  const celdas = celdasTablaMarkdown(linea);
  return celdas.length >= 2 && celdas.every((celda) => /^:?-{3,}:?$/u.test(celda.trim()));
}

export function celdasTablaMarkdown(linea: string): string[] {
  let limpia = linea.trim();
  if (limpia.startsWith('|')) limpia = limpia.slice(1);
  if (limpia.endsWith('|')) limpia = limpia.slice(0, -1);
  return limpia.split('|').map((celda) => celda.trim());
}

export function tablaMarkdownAHtml(filas: ReadonlyArray<string>): string {
  const cabecera = celdasTablaMarkdown(filas[0] ?? '');
  const cuerpo = filas.slice(1).map(celdasTablaMarkdown);
  return [
    '<div class="table-wrap">',
    '<table>',
    '<thead>',
    `<tr>${cabecera.map((celda) => `<th>${htmlInline(celda)}</th>`).join('')}</tr>`,
    '</thead>',
    '<tbody>',
    ...cuerpo.map(
      (fila) => `<tr>${fila.map((celda) => `<td>${htmlInline(celda)}</td>`).join('')}</tr>`,
    ),
    '</tbody>',
    '</table>',
    '</div>',
  ].join('\n');
}

export function htmlInline(texto: string): string {
  const tokens: string[] = [];
  const token = (html: string): string => {
    const clave = `\uE000${String(tokens.length)}\uE000`;
    tokens.push(html);
    return clave;
  };
  const base = limpiarMarkdownInline(texto)
    .replace(/\$\$([^$]+)\$\$/gu, (_m, formula: string) =>
      token(`<span class="math-inline">${latexAHtmlLegible(formula)}</span>`),
    )
    .replace(/\$([^$\n]+)\$/gu, (_m, formula: string) =>
      token(`<span class="math-inline">${latexAHtmlLegible(formula)}</span>`),
    )
    .replace(/`([^`]+)`/gu, (_m, codigo: string) => token(`<code>${escaparHtml(codigo)}</code>`))
    .replace(
      /\[([^\]]+)\]\(([^)\s]+)(?:\s+"([^"]+)")?\)/gu,
      (_m, etiqueta: string, hrefCrudo: string, titulo?: string) => {
        const href = sanitizarUrlHtml(hrefCrudo, 'a');
        if (href === undefined) return token(escaparHtml(etiqueta));
        const title = titulo !== undefined ? ` title="${escaparAtributoHtml(titulo)}"` : '';
        return token(`<a href="${escaparAtributoHtml(href)}"${title}>${escaparHtml(etiqueta)}</a>`);
      },
    );
  let html = escaparHtml(base)
    .replace(/\*\*([^\n]+?)\*\*/gu, '<strong>$1</strong>')
    .replace(/__([^\n]+?)__/gu, '<strong>$1</strong>')
    .replace(
      /(^|[\s([{])\*([^\s*\n](?:[^*\n]*?[^\s*\n])?)\*(?=[\s)\].,;:!?}]|$)/gu,
      '$1<em>$2</em>',
    )
    .replace(/(^|[\s([{])_([^\s_\n](?:[^_\n]*?[^\s_\n])?)_(?=[\s)\].,;:!?}]|$)/gu, '$1<em>$2</em>')
    .replace(/&lt;br\s*\/?&gt;/giu, '<br>');
  tokens.forEach((valor, indice) => {
    html = html.replaceAll(`\uE000${String(indice)}\uE000`, valor);
  });
  return html;
}

export function latexAHtmlLegible(formula: string): string {
  let texto = formula.trim();
  texto = texto
    .replace(/\\(?:dfrac|tfrac|frac)\s*\{([^{}]+)\}\s*\{([^{}]+)\}/gu, '($1)/($2)')
    .replace(/\\text\s*\{([^{}]+)\}/gu, '$1')
    .replace(/\\mathrm\s*\{([^{}]+)\}/gu, '$1')
    .replace(/\\mathbf\s*\{([^{}]+)\}/gu, '$1');
  const reemplazos: ReadonlyArray<readonly [RegExp, string]> = [
    [/\\rightarrow|\\to/gu, '→'],
    [/\\Rightarrow/gu, '⇒'],
    [/\\leftarrow/gu, '←'],
    [/\\Leftarrow/gu, '⇐'],
    [/\\leftrightarrow/gu, '↔'],
    [/\\therefore/gu, '∴'],
    [/\\because/gu, '∵'],
    [/\\land|\\wedge/gu, '∧'],
    [/\\lor|\\vee/gu, '∨'],
    [/\\neg|\\lnot/gu, '¬'],
    [/\\forall/gu, '∀'],
    [/\\exists/gu, '∃'],
    [/\\infty/gu, '∞'],
    [/\\leq?/gu, '≤'],
    [/\\geq?/gu, '≥'],
    [/\\neq/gu, '≠'],
    [/\\approx/gu, '≈'],
    [/\\cdot/gu, '·'],
    [/\\times/gu, '×'],
    [/\\pm/gu, '±'],
    [/\\Delta/gu, 'Δ'],
    [/\\delta/gu, 'δ'],
    [/\\alpha/gu, 'α'],
    [/\\beta/gu, 'β'],
    [/\\gamma/gu, 'γ'],
    [/\\lambda/gu, 'λ'],
    [/\\mu/gu, 'μ'],
    [/\\sigma/gu, 'σ'],
    [/\\theta/gu, 'θ'],
    [/\\pi/gu, 'π'],
    [/\\sum/gu, 'Σ'],
    [/\\sqrt\s*\{([^{}]+)\}/gu, '√($1)'],
  ];
  for (const [patron, valor] of reemplazos) texto = texto.replace(patron, valor);
  texto = texto
    .replace(/\s*_\s*\{([^{}]+)\}/gu, '<sub>$1</sub>')
    .replace(/\s*\^\s*\{([^{}]+)\}/gu, '<sup>$1</sup>')
    .replace(/\s*_([A-Za-z0-9])/gu, '<sub>$1</sub>')
    .replace(/\s*\^([A-Za-z0-9])/gu, '<sup>$1</sup>')
    .replace(/[{}]/gu, '')
    .replace(/\\\\/gu, '<br>');
  return escaparHtml(texto)
    .replace(/&lt;(\/?)(sub|sup|br)&gt;/gu, '<$1$2>')
    .replace(/&lt;br&gt;/gu, '<br>');
}

export function contieneMermaid(markdown: string): boolean {
  return /```mermaid\b/iu.test(markdown);
}

export function tituloMarkdown(markdown: string): string | undefined {
  const match = /^#\s+(.+)$/mu.exec(markdown);
  return match?.[1]?.trim();
}

export function nombreOrdenableGrafo(ruta: string): string {
  const nombre = basename(ruta).toLocaleLowerCase('es');
  return nombre.startsWith('00-') ? `0-${nombre}` : nombre;
}

export function escaparHtml(texto: string): string {
  return texto
    .replace(/&/gu, '&amp;')
    .replace(/</gu, '&lt;')
    .replace(/>/gu, '&gt;')
    .replace(/"/gu, '&quot;')
    .replace(/'/gu, '&#39;');
}

export function escaparAtributoHtml(texto: string): string {
  return escaparHtml(texto).replace(/`/gu, '&#96;');
}

/**
 * Allowlist de esquemas para `href`/`src` en HTML docente (S-A02).
 * Rechaza `javascript:`, `data:` en enlaces, `vbscript:`, `file:`, etc.
 * Rutas relativas y anclas se aceptan. En imágenes se permite `data:image/*`.
 */
export function sanitizarUrlHtml(urlCruda: string, contexto: 'a' | 'img'): string | undefined {
  const url = urlCruda.trim();
  if (url.length === 0 || url.length > 2048) return undefined;
  for (let i = 0; i < url.length; i++) {
    const codigo = url.charCodeAt(i);
    if (codigo <= 0x1f || codigo === 0x7f) return undefined;
  }
  // Anclas y rutas relativas sin esquema.
  if (url.startsWith('#') || url.startsWith('/') || url.startsWith('./') || url.startsWith('../')) {
    return url;
  }
  // Ruta relativa simple sin `:` (evita esquemas ocultos con espacios).
  if (!/^[a-zA-Z][a-zA-Z0-9+.-]*:/u.test(url)) {
    return url;
  }
  const esquema = url.slice(0, url.indexOf(':')).toLowerCase();
  if (esquema === 'http' || esquema === 'https' || esquema === 'mailto') return url;
  if (contexto === 'img' && esquema === 'data') {
    // Solo data URI de imagen; no scripts ni HTML.
    if (/^data:image\/[a-z0-9.+-]+;base64,/iu.test(url)) return url;
    return undefined;
  }
  return undefined;
}

export function limpiarMarkdownInline(texto: string): string {
  return texto
    .replace(/<\/?details>/giu, '')
    .replace(/<\/?summary>/giu, '')
    .replace(/^>\s?/u, '')
    .replace(/^\s*[-*]\s+/u, '- ')
    .trimEnd();
}
