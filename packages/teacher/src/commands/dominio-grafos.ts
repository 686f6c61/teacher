/**
 * @module @uni-686f6c61/teacher/commands/dominio-grafos
 *
 * Dominio de mapas conceptuales: grafo del tema y del curso, layout,
 * SVG estático, GEXF para Gephi y visor HTML interactivo. Paso 3 del
 * troceo de dependencias-prod.ts (C6): funciones movidas tal cual.
 */
export interface GrafoTemaDocente {
  readonly numero: number;
  readonly titulo: string;
  readonly foco: string;
  readonly prerequisitos: ReadonlyArray<string>;
  readonly conceptos: ReadonlyArray<string>;
  readonly relaciones: ReadonlyArray<readonly [string, string, string]>;
}

import { mkdirSync, writeFileSync } from 'node:fs';
import { basename, dirname, extname, resolve } from 'node:path';
import { extraerGrafo, type Grafo, renderizarMermaid } from '@uni-686f6c61/teacher-graph';
import type { ChunkParaGeneracion } from '@uni-686f6c61/teacher-kb';
import { CLI_VERSION, GITHUB_OWNER, GITHUB_REPO } from '../lib/branding.js';
import {
  type abrirStoreAsignatura,
  cargarChunksAsignatura,
  extractoLiteral,
  filtrarChunksPorTema,
  referenciaExactaChunk,
  resolverAsignaturaId,
  resolverOutputPath,
  slugArchivo,
} from '../lib/course-runtime.js';
import type { ResumenEjecucion } from './dependencias.js';
import { leerString, quiereGexf, quiereHtml, quiereInteractivo } from './helpers-args.js';
import {
  conStore,
  esConceptoGrafoValido,
  escaparMermaid,
  esRuidoConceptual,
  extraerConceptosHeuristicos,
  limpiarConceptoGrafo,
  normalizarTema,
  patronTerminosDocentesProfundos,
  resolverTopicId,
  seleccionarChunksGrafo,
} from './helpers-curso.js';
import { escaparXml } from './helpers-formatos.js';
import {
  crearHtmlDesdeMarkdown,
  crearHtmlDocumento,
  escaparAtributoHtml,
  escaparHtml,
  tituloMarkdown,
} from './helpers-html.js';
import {
  informarArchivoEscrito,
  rutaConExtension,
  rutaConSufijoExtension,
} from './helpers-salida.js';

export async function grafoConceptualReal(
  args: Readonly<Record<string, unknown>>,
): Promise<ResumenEjecucion> {
  const cwd = resolve(leerString(args, 'baseDir') ?? process.cwd());
  const tema = leerString(args, 'tema') ?? '';
  const asignaturaId = resolverAsignaturaId(args, cwd);
  return conStore(
    asignaturaId,
    async (ctx) => {
      const chunksTema = filtrarChunksPorTema(
        await cargarChunksAsignatura(asignaturaId, { cwd }),
        tema,
      );
      const chunks = enriquecerChunksGrafoConMultimodal(
        seleccionarChunksGrafo(chunksTema, 24),
        chunksTema,
      );
      if (chunks.length > 0) {
        return escribirGrafoDocenteOpcional(
          crearGrafoTemaDocenteExportable(tema, chunks),
          args,
          `grafo-conceptual-${slugArchivo(tema)}.md`,
        );
      }
      const topicId = resolverTopicId(ctx.store, tema);
      if (topicId !== undefined) {
        const grafo = extraerGrafo(topicId, ctx.store);
        return escribirGrafoDocenteOpcional(
          crearGrafoDesdeModeloExtraido(tema, grafo, chunks),
          args,
          `grafo-conceptual-${slugArchivo(tema)}.md`,
        );
      }
      return escribirGrafoDocenteOpcional(
        crearGrafoTemaUniversal(tema, chunks),
        args,
        `grafo-conceptual-${slugArchivo(tema)}.md`,
      );
    },
    cwd,
  );
}

export async function grafoCursoReal(
  args: Readonly<Record<string, unknown>>,
): Promise<ResumenEjecucion> {
  const cwd = resolve(leerString(args, 'baseDir') ?? process.cwd());
  const asignaturaId = resolverAsignaturaId(args, cwd);
  return conStore(
    asignaturaId,
    async (ctx) => {
      const topics = seleccionarTopicsCurso(ctx.store);
      const chunksAsignatura = await cargarChunksAsignatura(asignaturaId, { cwd });
      const grafoCursoDocente = crearGrafoCursoDocenteExportable(topics, chunksAsignatura);
      if (grafoCursoDocente !== undefined) {
        return escribirGrafoDocenteOpcional(grafoCursoDocente, args, 'grafo-curso.md');
      }
      const topicIds = new Set(topics.map((t) => t.id));
      const prereqs = ctx.store
        .conexion()
        .prepare('SELECT topic_id, prerequisite_id FROM topic_prerequisites ORDER BY topic_id')
        .all() as ReadonlyArray<{ topic_id: string; prerequisite_id: string }>;
      const prereqsFiltrados = prereqs.filter(
        (p) => topicIds.has(p.topic_id) && topicIds.has(p.prerequisite_id),
      );
      const prereqsCurso =
        cuentaTemasNumerados(topics) >= 2
          ? crearPrerequisitosSecuenciales(topics)
          : prereqsFiltrados;
      const idsCurso = idsVisualesCurso(topics);
      const grafo: Grafo = {
        nodos: topics.map((t) => ({
          id: idsCurso.get(t.id) ?? t.id,
          label: t.title,
          definicion: t.title,
          chunkIds: [],
          topicId: idsCurso.get(t.id) ?? t.id,
        })),
        aristas: prereqsCurso.map((p) => ({
          source: idsCurso.get(p.prerequisite_id) ?? p.prerequisite_id,
          target: idsCurso.get(p.topic_id) ?? p.topic_id,
          kind: 'prerequisito',
          score: 1,
        })),
      };
      if (grafo.nodos.length === 0) {
        return {
          ok: false,
          detalle:
            'No hay temas vinculados todavía. Ejecuta `teacher propose-topics` y `teacher review-topics`.',
        };
      }
      const markdown = formatearGrafoMarkdown(
        'Grafo de prerrequisitos del curso',
        renderizarMermaid(grafo, { scope: 'curso' }),
      );
      return escribirGrafoMarkdownOpcional(markdown, args, 'grafo-curso.md');
    },
    cwd,
  );
}

export interface TopicCursoFila {
  readonly id: string;
  readonly title: string;
  readonly position: number;
  readonly taxonomy_id?: string | null;
}

export function prepararGrafoConceptualDocente(grafo: Grafo, tema: string): Grafo {
  const seleccionados = grafo.nodos
    .map((nodo) => ({ ...nodo, label: limpiarConceptoGrafo(nodo.label) }))
    .filter((nodo) => {
      const clave = normalizarTema(nodo.label);
      return nodo.label.length >= 4 && !esRuidoConceptual(clave);
    })
    .slice(0, 14);
  const nodos = seleccionados.length > 0 ? seleccionados : grafo.nodos.slice(0, 14);
  const ids = new Set(nodos.map((n) => n.id));
  const aristas = grafo.aristas.filter((a) => ids.has(a.source) && ids.has(a.target)).slice(0, 24);
  if (aristas.length > 0) return { nodos, aristas };
  const idTema = ids.has('tema') ? 'tema_central' : 'tema';
  return {
    nodos: [
      {
        id: idTema,
        label: tema,
        definicion: tema,
        chunkIds: [],
        topicId: idTema,
      },
      ...nodos,
    ],
    aristas: nodos.map((nodo) => ({
      source: idTema,
      target: nodo.id,
      kind: 'relacionado',
      score: 1,
    })),
  };
}

export function seleccionarTopicsCurso(
  store: ReturnType<typeof abrirStoreAsignatura>['store'],
): ReadonlyArray<TopicCursoFila> {
  const taxonomiaId = seleccionarTaxonomiaCurso(store);
  const filas = (
    taxonomiaId !== undefined
      ? store
          .conexion()
          .prepare(
            'SELECT id, title, position, taxonomy_id FROM topics WHERE taxonomy_id=? ORDER BY position, id',
          )
          .all(taxonomiaId)
      : store
          .conexion()
          .prepare('SELECT id, title, position, taxonomy_id FROM topics ORDER BY position, id')
          .all()
  ) as ReadonlyArray<TopicCursoFila>;
  const deduplicados = deduplicarTopicsCurso(filas);
  return ordenarTopicsCurso(deduplicados);
}

export function seleccionarTaxonomiaCurso(
  store: ReturnType<typeof abrirStoreAsignatura>['store'],
): string | undefined {
  const fila = store
    .conexion()
    .prepare(
      [
        'SELECT id FROM taxonomies',
        "WHERE status IN ('validated','proposed')",
        'ORDER BY generated_at DESC',
        'LIMIT 1',
      ].join(' '),
    )
    .get() as { id: string } | undefined;
  return fila?.id;
}

export function deduplicarTopicsCurso(
  filas: ReadonlyArray<TopicCursoFila>,
): ReadonlyArray<TopicCursoFila> {
  const vistos = new Set<string>();
  const out: TopicCursoFila[] = [];
  const temasNumerados = filas.filter((fila) => numeroTemaTitulo(fila.title) !== undefined).length;
  for (const fila of filas) {
    const numeroTema = numeroTemaTitulo(fila.title);
    if (temasNumerados >= 2 && numeroTema === undefined) continue;
    const clave =
      numeroTema !== undefined ? `tema-${String(numeroTema)}` : normalizarTema(fila.title);
    if (vistos.has(clave)) continue;
    vistos.add(clave);
    out.push(fila);
  }
  return out;
}

export function ordenarTopicsCurso(
  filas: ReadonlyArray<TopicCursoFila>,
): ReadonlyArray<TopicCursoFila> {
  return [...filas].sort((a, b) => {
    const na = numeroTemaTitulo(a.title);
    const nb = numeroTemaTitulo(b.title);
    if (na !== undefined && nb !== undefined && na !== nb) return na - nb;
    if (na !== undefined && nb === undefined) return -1;
    if (na === undefined && nb !== undefined) return 1;
    if (a.position !== b.position) return a.position - b.position;
    return a.title.localeCompare(b.title, 'es');
  });
}

export function cuentaTemasNumerados(filas: ReadonlyArray<TopicCursoFila>): number {
  return filas.filter((fila) => numeroTemaTitulo(fila.title) !== undefined).length;
}

export function crearPrerequisitosSecuenciales(
  filas: ReadonlyArray<TopicCursoFila>,
): ReadonlyArray<{ readonly topic_id: string; readonly prerequisite_id: string }> {
  const out: Array<{ topic_id: string; prerequisite_id: string }> = [];
  for (let i = 1; i < filas.length; i += 1) {
    const actual = filas[i];
    const anterior = filas[i - 1];
    if (actual === undefined || anterior === undefined) continue;
    out.push({ topic_id: actual.id, prerequisite_id: anterior.id });
  }
  return out;
}

export function idsVisualesCurso(
  filas: ReadonlyArray<TopicCursoFila>,
): ReadonlyMap<string, string> {
  const mapa = new Map<string, string>();
  for (let i = 0; i < filas.length; i += 1) {
    const fila = filas[i];
    if (fila === undefined) continue;
    const numero = numeroTemaTitulo(fila.title);
    const id =
      numero !== undefined
        ? `tema_${String(numero).padStart(2, '0')}`
        : `tema_${String(i + 1).padStart(2, '0')}`;
    mapa.set(fila.id, id);
  }
  return mapa;
}

export function numeroTemaTitulo(titulo: string): number | undefined {
  const match = /\bTema\s+(\d{1,2})\b/iu.exec(titulo);
  if (match?.[1] === undefined) return undefined;
  const numero = Number(match[1]);
  return Number.isInteger(numero) ? numero : undefined;
}

export function formatearGrafoMarkdown(titulo: string, mermaid: string): string {
  const lineasMermaid: string[] = [];
  const referencias: string[] = [];
  let enReferencias = false;
  for (const linea of mermaid.trim().split(/\r?\n/u)) {
    const limpia = linea.trim();
    if (/^%%\s*Referencias exactas\b/iu.test(limpia)) {
      enReferencias = true;
      while (lineasMermaid.at(-1)?.trim() === '') lineasMermaid.pop();
      continue;
    }
    if (enReferencias && limpia.startsWith('%%')) {
      const ref = limpia.replace(/^%%\s*/u, '').trim();
      if (ref.length > 0) referencias.push(ref);
      continue;
    }
    lineasMermaid.push(linea);
  }
  const out = [`# ${titulo}`, '', '```mermaid', lineasMermaid.join('\n'), '```', ''];
  if (referencias.length > 0) {
    out.push('## Referencias exactas', '');
    for (const ref of referencias) out.push(`- ${ref}`);
    out.push('');
  }
  return `${out.join('\n')}`;
}

type TipoNodoGrafoDocente =
  | 'tema'
  | 'concepto'
  | 'prerrequisito'
  | 'seccion'
  | 'figura'
  | 'formula';

type TipoAristaGrafoDocente =
  | 'foco'
  | 'prerrequisito'
  | 'desarrolla'
  | 'define'
  | 'aplica'
  | 'evalua'
  | 'contrasta'
  | 'secuencia'
  | 'visualiza'
  | 'formaliza'
  | 'relaciona';

export interface NodoGrafoDocente {
  readonly id: string;
  readonly label: string;
  readonly tipo: TipoNodoGrafoDocente;
  readonly grupo?: string | undefined;
  readonly referencia?: string | undefined;
  readonly extracto?: string | undefined;
}

export interface AristaGrafoDocente {
  readonly source: string;
  readonly target: string;
  readonly tipo: TipoAristaGrafoDocente;
  readonly label: string;
  readonly referencia?: string | undefined;
  readonly score?: number | undefined;
}

export interface GrafoDocenteExportable {
  readonly titulo: string;
  readonly subtitulo: string;
  readonly layout: 'TB' | 'LR';
  readonly nodos: ReadonlyArray<NodoGrafoDocente>;
  readonly aristas: ReadonlyArray<AristaGrafoDocente>;
  readonly referencias: ReadonlyArray<string>;
}

export function formatearGrafoDocenteMarkdown(grafo: GrafoDocenteExportable): string {
  return formatearGrafoMarkdown(grafo.titulo, renderizarMermaidGrafoDocente(grafo));
}

export function renderizarMermaidGrafoDocente(grafo: GrafoDocenteExportable): string {
  if (grafo.layout === 'TB') return renderizarMermaidGrafoTemaEditorial(grafo);
  const lineas = [`flowchart ${grafo.layout}`];
  const grupos = new Map<string, NodoGrafoDocente[]>();
  const sinGrupo: NodoGrafoDocente[] = [];
  for (const nodo of grafo.nodos) {
    if (nodo.grupo === undefined || nodo.grupo.trim().length === 0) {
      sinGrupo.push(nodo);
      continue;
    }
    const actual = grupos.get(nodo.grupo) ?? [];
    actual.push(nodo);
    grupos.set(nodo.grupo, actual);
  }
  for (const nodo of sinGrupo) {
    lineas.push(`  ${nodo.id}["${escaparMermaid(nodo.label)}"]`);
  }
  for (const [grupo, nodos] of grupos) {
    lineas.push(`  subgraph ${idGrupoMermaid(grupo)}["${escaparMermaid(grupo)}"]`);
    for (const nodo of nodos) {
      lineas.push(`    ${nodo.id}["${escaparMermaid(nodo.label)}"]`);
    }
    lineas.push('  end');
  }
  for (const arista of grafo.aristas) {
    lineas.push(`  ${arista.source} -->|${escaparEtiquetaMermaid(arista.label)}| ${arista.target}`);
  }
  if (grafo.referencias.length > 0) {
    lineas.push('', '%% Referencias exactas');
    for (const ref of grafo.referencias) lineas.push(`%% ${ref}`);
  }
  return `${lineas.join('\n')}\n`;
}

export interface BloquesMermaidTemaEditorial {
  readonly base: ReadonlyArray<NodoGrafoDocente>;
  readonly nucleo: ReadonlyArray<NodoGrafoDocente>;
  readonly salidas: ReadonlyArray<NodoGrafoDocente>;
}

export function renderizarMermaidGrafoTemaEditorial(grafo: GrafoDocenteExportable): string {
  const bloques = agruparNodosTemaEditorial(grafo);
  const lineas = [
    'flowchart TB',
    '  classDef tema fill:#fff,stroke:#000,stroke-width:2px,color:#000;',
    '  classDef nodo fill:#fff,stroke:#777,stroke-width:1px,color:#000;',
    '  classDef recurso fill:#fff,stroke:#555,stroke-width:1.5px,color:#000;',
  ];
  if (bloques.base.length > 0) {
    lineas.push('  subgraph previos["Lo que conviene activar"]');
    for (const nodo of bloques.base) lineas.push(lineaNodoMermaidEditorial(nodo));
    lineas.push('  end');
  }
  lineas.push(`  subgraph tema_actual["${escaparMermaid(tituloBloqueTema(grafo.titulo))}"]`);
  for (const nodo of bloques.nucleo) lineas.push(lineaNodoMermaidEditorial(nodo));
  lineas.push('  end');
  if (bloques.salidas.length > 0) {
    lineas.push('  subgraph aplicaciones["Lo que el tema permite aplicar"]');
    for (const nodo of bloques.salidas) lineas.push(lineaNodoMermaidEditorial(nodo));
    lineas.push('  end');
  }

  for (const arista of seleccionarAristasTemaEditorial(grafo, bloques)) {
    lineas.push(`  ${arista.source} -->|${escaparEtiquetaMermaid(arista.label)}| ${arista.target}`);
  }
  for (const nodo of grafo.nodos) {
    if (nodo.tipo === 'tema') lineas.push(`  class ${nodo.id} tema;`);
    else if (nodo.tipo === 'figura' || nodo.tipo === 'formula')
      lineas.push(`  class ${nodo.id} recurso;`);
    else lineas.push(`  class ${nodo.id} nodo;`);
  }
  if (grafo.referencias.length > 0) {
    lineas.push('', '%% Referencias exactas');
    for (const ref of grafo.referencias) lineas.push(`%% ${ref}`);
  }
  return `${lineas.join('\n')}\n`;
}

export function agruparNodosTemaEditorial(
  grafo: GrafoDocenteExportable,
): BloquesMermaidTemaEditorial {
  const tema = grafo.nodos.filter((nodo) => nodo.tipo === 'tema' || nodo.grupo === 'Foco docente');
  const prerequisitos = grafo.nodos.filter((nodo) => nodo.tipo === 'prerrequisito');
  const conceptos = grafo.nodos.filter(
    (nodo) => nodo.tipo === 'concepto' && !tema.some((t) => t.id === nodo.id),
  );
  const recursos = grafo.nodos.filter((nodo) => nodo.tipo === 'figura' || nodo.tipo === 'formula');
  const detalles = grafo.nodos.filter((nodo) => nodo.tipo === 'seccion');
  const otros = grafo.nodos.filter(
    (nodo) =>
      !tema.some((t) => t.id === nodo.id) &&
      !prerequisitos.some((p) => p.id === nodo.id) &&
      !conceptos.some((c) => c.id === nodo.id) &&
      !recursos.some((r) => r.id === nodo.id) &&
      !detalles.some((d) => d.id === nodo.id),
  );

  const conceptosBase =
    prerequisitos.length === 0 && conceptos.length > 8 ? conceptos.slice(0, 3) : [];
  const base = [...prerequisitos, ...conceptosBase];
  const idsBase = new Set(base.map((nodo) => nodo.id));
  const conceptosSinBase = conceptos.filter((nodo) => !idsBase.has(nodo.id));
  const nucleoConceptos = conceptosSinBase.slice(0, 10);
  const idsNucleo = new Set([...tema, ...nucleoConceptos].map((nodo) => nodo.id));
  const salidas = [
    ...conceptosSinBase.filter((nodo) => !idsNucleo.has(nodo.id)),
    ...detalles,
    ...recursos,
    ...otros,
  ];
  return {
    base,
    nucleo: [...tema, ...nucleoConceptos],
    salidas,
  };
}

function lineaNodoMermaidEditorial(nodo: NodoGrafoDocente): string {
  return `    ${nodo.id}["${escaparMermaid(nodo.label)}"]`;
}

function tituloBloqueTema(titulo: string): string {
  const limpio = titulo.replace(/^Grafo conceptual:\s*/iu, '').trim();
  return limpio.length > 0 ? `Núcleo · ${limpio}` : 'Núcleo del tema';
}

export function seleccionarAristasTemaEditorial(
  grafo: GrafoDocenteExportable,
  bloques: BloquesMermaidTemaEditorial = agruparNodosTemaEditorial(grafo),
): ReadonlyArray<AristaGrafoDocente> {
  const ids = new Set(grafo.nodos.map((nodo) => nodo.id));
  const idsBase = new Set(bloques.base.map((nodo) => nodo.id));
  const idsSalidas = new Set(bloques.salidas.map((nodo) => nodo.id));
  const temaId = grafo.nodos.find((nodo) => nodo.tipo === 'tema')?.id ?? 'tema';
  const elegidas: AristaGrafoDocente[] = [];
  const agregar = (arista: AristaGrafoDocente) => {
    if (!ids.has(arista.source) || !ids.has(arista.target)) return;
    if (
      elegidas.some(
        (actual) =>
          actual.source === arista.source &&
          actual.target === arista.target &&
          actual.label === arista.label,
      )
    ) {
      return;
    }
    elegidas.push(arista);
  };

  const conceptuales = grafo.aristas
    .filter((arista) => arista.source !== temaId && arista.target !== temaId)
    .filter((arista) => !idsBase.has(arista.target))
    .sort((a, b) => prioridadAristaTemaEditorial(a) - prioridadAristaTemaEditorial(b))
    .slice(0, 30);
  for (const arista of conceptuales) agregar(arista);

  const directasTema = grafo.aristas
    .filter((arista) => arista.source === temaId || arista.target === temaId)
    .sort((a, b) => prioridadAristaTemaEditorial(a) - prioridadAristaTemaEditorial(b))
    .slice(0, Math.min(12, Math.max(5, bloques.nucleo.length)));
  for (const arista of directasTema) agregar(arista);

  for (const nodo of grafo.nodos) {
    if (nodo.id === temaId) continue;
    if (elegidas.some((arista) => arista.source === nodo.id || arista.target === nodo.id)) {
      continue;
    }
    const haciaSalida = idsSalidas.has(nodo.id);
    agregar({
      source: temaId,
      target: nodo.id,
      tipo: haciaSalida ? 'aplica' : 'relaciona',
      label: haciaSalida ? 'aplica' : 'relaciona',
      referencia: nodo.referencia,
    });
  }
  return elegidas;
}

function prioridadAristaTemaEditorial(arista: AristaGrafoDocente): number {
  switch (arista.tipo) {
    case 'foco':
      return 0;
    case 'prerrequisito':
      return 1;
    case 'define':
      return 2;
    case 'aplica':
    case 'evalua':
    case 'contrasta':
      return 3;
    case 'visualiza':
    case 'formaliza':
      return 4;
    case 'desarrolla':
      return 5;
    case 'relaciona':
      return 6;
    case 'secuencia':
      return 7;
  }
}

export interface NodoLayoutGrafoDocente extends NodoGrafoDocente {
  x: number;
  y: number;
  width: number;
  height: number;
  lines: string[];
}

export interface LayoutGrafoDocente {
  readonly nodos: ReadonlyArray<NodoLayoutGrafoDocente>;
  readonly aristas: ReadonlyArray<AristaGrafoDocente>;
  readonly width: number;
  readonly height: number;
  readonly columnas: ReadonlyArray<{ readonly nombre: string; readonly x: number }>;
}

export function crearHtmlEstaticoGrafoDocente(grafo: GrafoDocenteExportable): string {
  const mermaid = renderizarMermaidGrafoDocente(grafo);
  const referencias = grafo.referencias.map((ref) => `<li>${escaparHtml(ref)}</li>`).join('\n');
  const nombrePng = `${slugArchivo(grafo.titulo)}.png`;
  const contenido = [
    '<section class="graph-static graph-static-mermaid">',
    '<header>',
    `<h2>${escaparHtml(grafo.titulo)}</h2>`,
    `<p>${escaparHtml(grafo.subtitulo)}</p>`,
    '</header>',
    '<div class="graph-toolbar" aria-label="Controles del grafo">',
    '<button type="button" data-graph-zoom="out">-</button>',
    '<button type="button" data-graph-zoom="reset">100%</button>',
    '<button type="button" data-graph-zoom="in">+</button>',
    '<button type="button" data-graph-zoom="fit">Ajustar</button>',
    `<button type="button" data-graph-download-png="${escaparAtributoHtml(nombrePng)}">Descargar PNG ultra</button>`,
    '<span class="graph-zoom-status" data-graph-status>Preparando grafo...</span>',
    '</div>',
    '<div class="diagram graph-mermaid-canvas" data-graph-canvas>',
    `<pre class="mermaid">${escaparHtml(mermaid)}</pre>`,
    '</div>',
    '<details>',
    '<summary>Código Mermaid</summary>',
    `<pre><code>${escaparHtml(mermaid)}</code></pre>`,
    '</details>',
    grafo.referencias.length > 0
      ? [
          '<section class="graph-static-refs">',
          '<h2>Referencias exactas</h2>',
          `<ul>${referencias}</ul>`,
          '</section>',
        ].join('\n')
      : '',
    '<script>',
    jsControlesGrafoMermaid(),
    '</script>',
    '</section>',
  ].join('\n');
  return crearHtmlDocumento({
    titulo: grafo.titulo,
    subtitulo: grafo.subtitulo,
    contenido,
    conMermaid: true,
  });
}

export function jsControlesGrafoMermaid(): string {
  return `
(function () {
  const canvas = document.querySelector('[data-graph-canvas]');
  const status = document.querySelector('[data-graph-status]');
  if (!canvas) return;
  let zoom = 1;
  const minZoom = 0.2;
  const maxZoom = 4;

  function graphSvg() {
    return canvas.querySelector('svg');
  }

  function viewBoxSize(svg) {
    const viewBox = String(svg.getAttribute('viewBox') || '').trim().split(/\\s+/).map(Number);
    if (viewBox.length === 4 && viewBox.every(Number.isFinite)) {
      return { width: viewBox[2], height: viewBox[3] };
    }
    const box = svg.getBBox();
    return { width: box.width || 1200, height: box.height || 800 };
  }

  function setStatus(message) {
    if (status) status.textContent = message;
  }

  function applyZoom(nextZoom, opts = {}) {
    const svg = graphSvg();
    if (!svg) return;
    const size = viewBoxSize(svg);
    zoom = Math.max(minZoom, Math.min(maxZoom, nextZoom));
    svg.removeAttribute('width');
    svg.removeAttribute('height');
    svg.style.maxWidth = 'none';
    svg.style.width = Math.round(size.width * zoom) + 'px';
    svg.style.height = Math.round(size.height * zoom) + 'px';
    svg.style.background = '#fff';
    const holder = svg.closest('.mermaid');
    if (holder instanceof HTMLElement) {
      holder.style.display = 'block';
      holder.style.width = Math.round(size.width * zoom) + 'px';
      holder.style.height = Math.round(size.height * zoom) + 'px';
    }
    setStatus('Zoom: ' + Math.round(zoom * 100) + '%');
    if (opts.center === true) {
      canvas.scrollTo({
        left: Math.max(0, (svg.clientWidth - canvas.clientWidth) / 2),
        top: Math.max(0, (svg.clientHeight - canvas.clientHeight) / 2),
        behavior: 'smooth'
      });
    }
  }

  function fitZoom() {
    const svg = graphSvg();
    if (!svg) return;
    const size = viewBoxSize(svg);
    const horizontal = Math.max(0.2, (canvas.clientWidth - 40) / size.width);
    const vertical = Math.max(0.2, (canvas.clientHeight - 40) / size.height);
    applyZoom(Math.min(1, horizontal, vertical), { center: true });
  }

  function waitForSvg() {
    const stabilize = () => {
      applyZoom(1);
      window.setTimeout(() => applyZoom(1), 80);
      window.setTimeout(() => applyZoom(1), 350);
    };
    const svg = graphSvg();
    if (svg) {
      stabilize();
      return;
    }
    const observer = new MutationObserver(() => {
      const rendered = graphSvg();
      if (!rendered) return;
      observer.disconnect();
      stabilize();
    });
    observer.observe(canvas, { childList: true, subtree: true });
  }

  function activarArrastreLienzo() {
    let dragging = false;
    let moved = false;
    let startX = 0;
    let startY = 0;
    let startLeft = 0;
    let startTop = 0;

    canvas.addEventListener('pointerdown', (event) => {
      if (event.button !== undefined && event.button !== 0) return;
      const target = event.target;
      if (target instanceof HTMLElement && target.closest('button, a, summary, input, textarea')) {
        return;
      }
      dragging = true;
      moved = false;
      startX = event.clientX;
      startY = event.clientY;
      startLeft = canvas.scrollLeft;
      startTop = canvas.scrollTop;
      canvas.classList.add('is-panning');
      try {
        canvas.setPointerCapture?.(event.pointerId);
      } catch {
        // Algunos tests sintéticos no crean un puntero activo; en uso real sí existe.
      }
    });

    canvas.addEventListener('pointermove', (event) => {
      if (!dragging) return;
      const dx = event.clientX - startX;
      const dy = event.clientY - startY;
      if (Math.abs(dx) > 2 || Math.abs(dy) > 2) moved = true;
      canvas.scrollLeft = startLeft - dx;
      canvas.scrollTop = startTop - dy;
      event.preventDefault();
    });

    const stop = (event) => {
      if (!dragging) return;
      dragging = false;
      canvas.classList.remove('is-panning');
      try {
        canvas.releasePointerCapture?.(event.pointerId);
      } catch {
        // Ver comentario de setPointerCapture.
      }
      window.setTimeout(() => {
        moved = false;
      }, 0);
    };

    canvas.addEventListener('pointerup', stop);
    canvas.addEventListener('pointercancel', stop);
    canvas.addEventListener('pointerleave', stop);
    canvas.addEventListener('click', (event) => {
      if (!moved) return;
      event.preventDefault();
      event.stopPropagation();
    }, true);
  }

  async function downloadPng(filename) {
    const svg = graphSvg();
    if (!svg) {
      setStatus('El grafo todavía se está renderizando.');
      return;
    }
    setStatus('Preparando PNG...');
    const size = viewBoxSize(svg);
    const exportScale = Math.min(4, Math.sqrt(90000000 / Math.max(1, size.width * size.height)));
    const clone = svg.cloneNode(true);
    clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
    clone.setAttribute('width', String(size.width));
    clone.setAttribute('height', String(size.height));
    clone.style.maxWidth = 'none';
    clone.style.width = String(size.width) + 'px';
    clone.style.height = String(size.height) + 'px';
    normalizarSvgParaPng(clone);
    const bg = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
    bg.setAttribute('x', '0');
    bg.setAttribute('y', '0');
    bg.setAttribute('width', String(size.width));
    bg.setAttribute('height', String(size.height));
    bg.setAttribute('fill', '#fff');
    clone.insertBefore(bg, clone.firstChild);
    const serialized = new XMLSerializer().serializeToString(clone);
    const blob = new Blob([serialized], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    try {
      const img = new Image();
      img.decoding = 'async';
      await new Promise((resolve, reject) => {
        img.onload = resolve;
        img.onerror = reject;
        img.src = url;
      });
      const canvasPng = document.createElement('canvas');
      canvasPng.width = Math.ceil(size.width * exportScale);
      canvasPng.height = Math.ceil(size.height * exportScale);
      const ctx = canvasPng.getContext('2d');
      if (!ctx) throw new Error('No se pudo crear el lienzo de exportación.');
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, canvasPng.width, canvasPng.height);
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(img, 0, 0, canvasPng.width, canvasPng.height);
      const pngBlob = await new Promise((resolve) => canvasPng.toBlob(resolve, 'image/png', 1));
      if (!pngBlob) throw new Error('No se pudo generar el PNG.');
      const pngUrl = URL.createObjectURL(pngBlob);
      const link = document.createElement('a');
      link.href = pngUrl;
      link.download = filename || 'grafo-conceptual.png';
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(pngUrl);
      setStatus(
        'PNG listo: ' + canvasPng.width + ' x ' + canvasPng.height + ' px'
      );
    } catch (error) {
      console.error(error);
      setStatus('No se pudo exportar el PNG desde este navegador.');
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  function normalizarSvgParaPng(svg) {
    svg.querySelectorAll('foreignObject').forEach((foreignObject) => {
      const texto = (foreignObject.textContent || '').replace(/\\s+/g, ' ').trim();
      if (!texto) {
        foreignObject.remove();
        return;
      }
      const width = Number(foreignObject.getAttribute('width') || 180);
      const height = Number(foreignObject.getAttribute('height') || 36);
      const x = Number(foreignObject.getAttribute('x') || 0);
      const y = Number(foreignObject.getAttribute('y') || 0);
      const text = document.createElementNS('http://www.w3.org/2000/svg', 'text');
      const fontSize = texto.length > 42 ? 14 : 16;
      const lineHeight = Math.round(fontSize * 1.25);
      const lines = partirTextoSvg(texto, Math.max(10, Math.floor(width / (fontSize * 0.55))));
      text.setAttribute('x', String(x + width / 2));
      text.setAttribute('y', String(y + height / 2 - ((lines.length - 1) * lineHeight) / 2));
      text.setAttribute('text-anchor', 'middle');
      text.setAttribute('dominant-baseline', 'middle');
      text.setAttribute('font-family', 'Inter, Arial, sans-serif');
      text.setAttribute('font-size', String(fontSize));
      text.setAttribute('fill', '#000');
      lines.forEach((line, index) => {
        const tspan = document.createElementNS('http://www.w3.org/2000/svg', 'tspan');
        tspan.setAttribute('x', String(x + width / 2));
        if (index > 0) tspan.setAttribute('dy', String(lineHeight));
        tspan.textContent = line;
        text.appendChild(tspan);
      });
      foreignObject.replaceWith(text);
    });
  }

  function partirTextoSvg(texto, maxChars) {
    const palabras = String(texto).split(/\\s+/).filter(Boolean);
    const lineas = [];
    let linea = '';
    for (const palabra of palabras) {
      const siguiente = linea ? linea + ' ' + palabra : palabra;
      if (siguiente.length <= maxChars) {
        linea = siguiente;
        continue;
      }
      if (linea) lineas.push(linea);
      linea = palabra;
      if (lineas.length >= 3) break;
    }
    if (linea && lineas.length < 4) lineas.push(linea);
    if (palabras.join(' ').length > lineas.join(' ').length && lineas.length > 0) {
      lineas[lineas.length - 1] = (lineas[lineas.length - 1] || '').replace(/…$/u, '') + '...';
    }
    return lineas.length > 0 ? lineas : [texto];
  }

  document.querySelectorAll('[data-graph-zoom]').forEach((button) => {
    button.addEventListener('click', () => {
      const action = button.getAttribute('data-graph-zoom');
      if (action === 'in') applyZoom(zoom * 1.25, { center: true });
      if (action === 'out') applyZoom(zoom / 1.25, { center: true });
      if (action === 'reset') applyZoom(1, { center: true });
      if (action === 'fit') fitZoom();
    });
  });

  document.querySelectorAll('[data-graph-download-png]').forEach((button) => {
    button.addEventListener('click', () =>
      downloadPng(button.getAttribute('data-graph-download-png') || undefined)
    );
  });

  activarArrastreLienzo();
  waitForSvg();
})();
`;
}

export function renderizarSvgEstaticoGrafoDocente(grafo: GrafoDocenteExportable): string {
  const layout = layoutGrafoDocente(grafo);
  const nodosPorId = new Map(layout.nodos.map((nodo) => [nodo.id, nodo]));
  const aristasSvg = layout.aristas
    .map((arista, indice) => {
      const source = nodosPorId.get(arista.source);
      const target = nodosPorId.get(arista.target);
      if (source === undefined || target === undefined) return '';
      const path = pathAristaLayoutGrafo(source, target);
      const clase = aristaPrincipalGrafo(arista) ? 'edge strong' : 'edge';
      const etiqueta = etiquetaVisibleAristaGrafo(arista)
        ? `<text class="edge-label" x="${path.lx.toFixed(1)}" y="${path.ly.toFixed(1)}">${escaparXml(arista.label)}</text>`
        : '';
      return [
        `<path id="e${String(indice + 1)}" class="${clase}" d="${path.d}" marker-end="url(#arrow)" />`,
        etiqueta,
      ].join('\n');
    })
    .filter((linea) => linea.length > 0)
    .join('\n');
  const columnasSvg = layout.columnas
    .map((columna) =>
      [
        `<text class="group-title" x="${columna.x}" y="28">${escaparXml(columna.nombre)}</text>`,
        `<line class="group-rule" x1="${columna.x}" y1="42" x2="${columna.x + 236}" y2="42" />`,
      ].join('\n'),
    )
    .join('\n');
  const nodosSvg = layout.nodos
    .map((nodo) => {
      const tspans = nodo.lines
        .map(
          (linea, indice) =>
            `<tspan x="12" y="${String(20 + indice * 15)}">${escaparXml(linea)}</tspan>`,
        )
        .join('');
      const meta = [nodo.tipo, nodo.grupo].filter((v): v is string => v !== undefined).join(' · ');
      return [
        `<g class="node tipo-${slugIdMermaid(nodo.tipo)}" transform="translate(${nodo.x.toFixed(1)} ${nodo.y.toFixed(1)})">`,
        `<title>${escaparXml([nodo.label, meta, nodo.referencia].filter((v) => v !== undefined && v.length > 0).join('\n'))}</title>`,
        `<rect width="${nodo.width}" height="${nodo.height}" rx="4" ry="4" />`,
        `<text>${tspans}</text>`,
        '</g>',
      ].join('\n');
    })
    .join('\n');
  return [
    `<svg class="graph-static-svg" role="img" aria-label="${escaparAtributoHtml(grafo.titulo)}" width="${layout.width}" height="${layout.height}" viewBox="0 0 ${layout.width} ${layout.height}" xmlns="http://www.w3.org/2000/svg">`,
    '<defs>',
    '<marker id="arrow" viewBox="0 0 10 10" refX="10" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">',
    '<path d="M 0 0 L 10 5 L 0 10 z" fill="#000" />',
    '</marker>',
    '</defs>',
    columnasSvg,
    aristasSvg,
    nodosSvg,
    '</svg>',
  ].join('\n');
}

export function layoutGrafoDocente(grafo: GrafoDocenteExportable): LayoutGrafoDocente {
  const nodos = grafo.nodos.map<NodoLayoutGrafoDocente>((nodo) => ({
    ...nodo,
    x: 0,
    y: 0,
    width: 236,
    height: 52,
    lines: [],
  }));
  if (grafo.layout === 'TB') return layoutGrafoTemaMalla(grafo, nodos);
  const columnas = columnasLayoutGrafo(nodos);
  const colWidth = 308;
  const left = 36;
  const top = 68;
  const rowGap = 16;
  let maxY = 0;
  const columnasSalida: { nombre: string; x: number }[] = [];
  columnas.forEach((columna, indice) => {
    const x = left + indice * colWidth;
    columnasSalida.push({ nombre: columna.nombre, x });
    let y = top;
    for (const nodo of columna.nodos) {
      nodo.x = x;
      nodo.y = y;
      nodo.lines = partirEtiquetaGrafo(
        nodo.label,
        nodo.tipo === 'tema' ? 26 : 28,
        nodo.tipo === 'tema' ? 3 : 2,
      );
      nodo.height = Math.max(nodo.tipo === 'tema' ? 64 : 52, 24 + nodo.lines.length * 15);
      y += nodo.height + rowGap;
    }
    maxY = Math.max(maxY, y);
  });
  return {
    nodos,
    aristas: grafo.aristas,
    width: Math.max(1040, left * 2 + columnas.length * colWidth - 72),
    height: Math.max(640, maxY + 32),
    columnas: columnasSalida,
  };
}

function layoutGrafoTemaMalla(
  grafo: GrafoDocenteExportable,
  nodos: NodoLayoutGrafoDocente[],
): LayoutGrafoDocente {
  void grafo;
  const width = 1120;
  const nodeWidth = 220;
  const colGap = 34;
  const rowGap = 18;
  const colsConceptos = 4;
  const left = Math.round((width - (colsConceptos * nodeWidth + (colsConceptos - 1) * colGap)) / 2);
  const tema = nodos.filter((nodo) => nodo.tipo === 'tema' || nodo.grupo === 'Foco docente');
  const conceptos = nodos
    .filter((nodo) => nodo.grupo?.includes('Conceptos importantes') === true)
    .sort((a, b) => rangoNodoLayoutGrafo(a) - rangoNodoLayoutGrafo(b));
  const detalles = nodos
    .filter((nodo) => nodo.grupo?.includes('Detalle') === true || nodo.tipo === 'seccion')
    .sort((a, b) => a.label.localeCompare(b.label, 'es'));
  const visuales = nodos
    .filter((nodo) => nodo.tipo === 'figura' || nodo.tipo === 'formula')
    .sort((a, b) => a.label.localeCompare(b.label, 'es'));
  const otros = nodos.filter(
    (nodo) =>
      !tema.includes(nodo) &&
      !conceptos.includes(nodo) &&
      !detalles.includes(nodo) &&
      !visuales.includes(nodo),
  );

  let y = 46;
  for (let i = 0; i < tema.length; i += 1) {
    const nodo = tema[i];
    if (nodo === undefined) continue;
    prepararNodoLayout(nodo, 260, nodo.tipo === 'tema' ? 3 : 2);
    nodo.x = Math.round(width / 2 - nodo.width / 2 + (i - (tema.length - 1) / 2) * 280);
    nodo.y = y;
  }
  y += Math.max(86, alturaMaximaLayout(tema) + 52);
  y = colocarMallaGrafo(conceptos, {
    x: left,
    y,
    columnas: colsConceptos,
    ancho: nodeWidth,
    colGap,
    rowGap,
    maxLineas: 3,
  });
  if (detalles.length > 0) y += 34;
  y = colocarMallaGrafo(detalles, {
    x: left,
    y,
    columnas: colsConceptos,
    ancho: nodeWidth,
    colGap,
    rowGap,
    maxLineas: 2,
  });
  if (visuales.length > 0) y += 34;
  y = colocarMallaGrafo(visuales, {
    x: left,
    y,
    columnas: colsConceptos,
    ancho: nodeWidth,
    colGap,
    rowGap,
    maxLineas: 2,
  });
  if (otros.length > 0) y += 34;
  y = colocarMallaGrafo(otros, {
    x: left,
    y,
    columnas: colsConceptos,
    ancho: nodeWidth,
    colGap,
    rowGap,
    maxLineas: 2,
  });
  return {
    nodos,
    aristas: grafo.aristas,
    width,
    height: Math.max(640, y + 36),
    columnas: [],
  };
}

function colocarMallaGrafo(
  nodos: ReadonlyArray<NodoLayoutGrafoDocente>,
  opts: {
    readonly x: number;
    readonly y: number;
    readonly columnas: number;
    readonly ancho: number;
    readonly colGap: number;
    readonly rowGap: number;
    readonly maxLineas: number;
  },
): number {
  let y = opts.y;
  for (let i = 0; i < nodos.length; i += opts.columnas) {
    const fila = nodos.slice(i, i + opts.columnas);
    let alturaFila = 0;
    fila.forEach((nodo, indice) => {
      prepararNodoLayout(nodo, opts.ancho, opts.maxLineas);
      nodo.x = opts.x + indice * (opts.ancho + opts.colGap);
      nodo.y = y;
      alturaFila = Math.max(alturaFila, nodo.height);
    });
    y += alturaFila + opts.rowGap;
  }
  return y;
}

function prepararNodoLayout(nodo: NodoLayoutGrafoDocente, ancho: number, maxLineas: number): void {
  nodo.width = ancho;
  nodo.lines = partirEtiquetaGrafo(nodo.label, Math.max(16, Math.floor(ancho / 8.2)), maxLineas);
  nodo.height = Math.max(nodo.tipo === 'tema' ? 64 : 54, 24 + nodo.lines.length * 15);
}

function alturaMaximaLayout(nodos: ReadonlyArray<NodoLayoutGrafoDocente>): number {
  return nodos.reduce((max, nodo) => Math.max(max, nodo.height), 0);
}

export function columnasLayoutGrafo(
  nodos: ReadonlyArray<NodoLayoutGrafoDocente>,
): Array<{ nombre: string; rank: number; nodos: NodoLayoutGrafoDocente[] }> {
  const porNombre = new Map<
    string,
    { nombre: string; rank: number; nodos: NodoLayoutGrafoDocente[] }
  >();
  for (const nodo of nodos) {
    const nombre = nombreColumnaLayoutGrafo(nodo);
    const rank = rangoColumnaLayoutGrafo(nodo);
    const actual = porNombre.get(nombre) ?? { nombre, rank, nodos: [] };
    actual.rank = Math.min(actual.rank, rank);
    actual.nodos.push(nodo);
    porNombre.set(nombre, actual);
  }
  const columnas = [...porNombre.values()].sort(
    (a, b) => a.rank - b.rank || a.nombre.localeCompare(b.nombre, 'es'),
  );
  for (const columna of columnas) {
    columna.nodos.sort(
      (a, b) =>
        rangoNodoLayoutGrafo(a) - rangoNodoLayoutGrafo(b) || a.label.localeCompare(b.label, 'es'),
    );
  }
  return columnas;
}

export function nombreColumnaLayoutGrafo(nodo: NodoGrafoDocente): string {
  const grupo = nodo.grupo ?? '';
  if (nodo.tipo === 'prerrequisito' || grupo.includes('Prerrequisitos')) return 'Prerrequisitos';
  if (nodo.tipo === 'tema' || grupo === 'Foco docente') return 'Tema y foco';
  if (grupo.includes('Conceptos importantes')) return 'Conceptos principales';
  if (grupo.includes('Detalle') || nodo.tipo === 'seccion') return 'Detalle del temario';
  if (nodo.tipo === 'figura' || nodo.tipo === 'formula') return 'Figuras y fórmulas';
  return grupo || 'Otros';
}

export function rangoColumnaLayoutGrafo(nodo: NodoGrafoDocente): number {
  const nombre = nombreColumnaLayoutGrafo(nodo);
  if (nombre === 'Prerrequisitos') return 0;
  if (nombre === 'Tema y foco') return 1;
  if (nombre === 'Conceptos principales') return 2;
  if (nombre === 'Detalle del temario') return 3;
  if (nombre === 'Figuras y fórmulas') return 4;
  return 5;
}

export function rangoNodoLayoutGrafo(nodo: NodoGrafoDocente): number {
  if (nodo.tipo === 'tema') return 0;
  if (nodo.grupo === 'Foco docente') return 1;
  if (nodo.tipo === 'prerrequisito') return 2;
  if (nodo.tipo === 'concepto') return 3;
  if (nodo.tipo === 'seccion') return 4;
  if (nodo.tipo === 'figura') return 5;
  if (nodo.tipo === 'formula') return 6;
  return 9;
}

export function partirEtiquetaGrafo(texto: string, ancho: number, maxLineas: number): string[] {
  const palabras = texto.split(/\s+/u).filter((palabra) => palabra.length > 0);
  const lineas: string[] = [];
  let linea = '';
  for (const palabra of palabras) {
    const siguiente = linea.length > 0 ? `${linea} ${palabra}` : palabra;
    if (siguiente.length <= ancho) {
      linea = siguiente;
      continue;
    }
    if (linea.length > 0) lineas.push(linea);
    linea = palabra;
    if (lineas.length >= maxLineas - 1) break;
  }
  if (linea.length > 0 && lineas.length < maxLineas) lineas.push(linea);
  if (palabras.join(' ').length > lineas.join(' ').length && lineas.length > 0) {
    lineas[lineas.length - 1] = `${lineas[lineas.length - 1]?.replace(/…$/u, '') ?? ''}…`;
  }
  return lineas.length > 0 ? lineas : [''];
}

export function pathAristaLayoutGrafo(
  source: NodoLayoutGrafoDocente,
  target: NodoLayoutGrafoDocente,
): { d: string; lx: number; ly: number } {
  const mismaColumna = Math.abs(source.x - target.x) < 20;
  if (mismaColumna) {
    const sx = source.x + source.width / 2;
    const sy = source.y + source.height;
    const tx = target.x + target.width / 2;
    const ty = target.y;
    const midY = (sy + ty) / 2;
    return {
      d: `M ${sx.toFixed(1)} ${sy.toFixed(1)} C ${sx.toFixed(1)} ${midY.toFixed(1)} ${tx.toFixed(1)} ${midY.toFixed(1)} ${tx.toFixed(1)} ${ty.toFixed(1)}`,
      lx: (sx + tx) / 2,
      ly: midY - 4,
    };
  }
  const sx = source.x < target.x ? source.x + source.width : source.x;
  const tx = source.x < target.x ? target.x : target.x + target.width;
  const sy = source.y + source.height / 2;
  const ty = target.y + target.height / 2;
  const midX = (sx + tx) / 2;
  return {
    d: `M ${sx.toFixed(1)} ${sy.toFixed(1)} C ${midX.toFixed(1)} ${sy.toFixed(1)} ${midX.toFixed(1)} ${ty.toFixed(1)} ${tx.toFixed(1)} ${ty.toFixed(1)}`,
    lx: midX,
    ly: (sy + ty) / 2 - 4,
  };
}

export function aristaPrincipalGrafo(arista: AristaGrafoDocente): boolean {
  return [
    'foco',
    'prerrequisito',
    'define',
    'aplica',
    'evalua',
    'contrasta',
    'visualiza',
    'formaliza',
  ].includes(arista.tipo);
}

export function etiquetaVisibleAristaGrafo(_arista: AristaGrafoDocente): boolean {
  return false;
}

export function idGrupoMermaid(grupo: string): string {
  return `g_${slugIdMermaid(grupo)}`;
}

export function renderizarGexfGrafoDocente(grafo: GrafoDocenteExportable): string {
  const nodos = grafo.nodos
    .map((nodo) =>
      [
        `      <node id="${escaparXml(nodo.id)}" label="${escaparXml(nodo.label)}">`,
        '        <attvalues>',
        `          <attvalue for="tipo" value="${escaparXml(nodo.tipo)}" />`,
        `          <attvalue for="grupo" value="${escaparXml(nodo.grupo ?? '')}" />`,
        `          <attvalue for="referencia" value="${escaparXml(nodo.referencia ?? '')}" />`,
        `          <attvalue for="extracto" value="${escaparXml(nodo.extracto ?? '')}" />`,
        '        </attvalues>',
        '      </node>',
      ].join('\n'),
    )
    .join('\n');
  const aristas = grafo.aristas
    .map((arista, indice) =>
      [
        `      <edge id="e${String(indice + 1)}" source="${escaparXml(arista.source)}" target="${escaparXml(arista.target)}" label="${escaparXml(arista.label)}" weight="${String(arista.score ?? 1)}">`,
        '        <attvalues>',
        `          <attvalue for="tipo" value="${escaparXml(arista.tipo)}" />`,
        `          <attvalue for="referencia" value="${escaparXml(arista.referencia ?? '')}" />`,
        '        </attvalues>',
        '      </edge>',
      ].join('\n'),
    )
    .join('\n');
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<gexf xmlns="http://www.gexf.net/1.3" version="1.3">',
    '  <meta>',
    `    <creator>${escaparXml(`${GITHUB_OWNER}/${GITHUB_REPO} v${CLI_VERSION}`)}</creator>`,
    `    <description>${escaparXml(grafo.titulo)}</description>`,
    '  </meta>',
    '  <graph mode="static" defaultedgetype="directed">',
    '    <attributes class="node">',
    '      <attribute id="tipo" title="tipo" type="string" />',
    '      <attribute id="grupo" title="grupo" type="string" />',
    '      <attribute id="referencia" title="referencia" type="string" />',
    '      <attribute id="extracto" title="extracto" type="string" />',
    '    </attributes>',
    '    <attributes class="edge">',
    '      <attribute id="tipo" title="tipo" type="string" />',
    '      <attribute id="referencia" title="referencia" type="string" />',
    '    </attributes>',
    '    <nodes>',
    nodos,
    '    </nodes>',
    '    <edges>',
    aristas,
    '    </edges>',
    '  </graph>',
    '</gexf>',
    '',
  ].join('\n');
}

export function crearHtmlInteractivoGrafoDocente(grafo: GrafoDocenteExportable): string {
  // El modo interactivo usa el mismo mapa Mermaid editorial que el HTML principal:
  // zoom, arrastre y PNG sí; layout por columnas tipo tablero no.
  return crearHtmlEstaticoGrafoDocente(grafo);
}

export function cssGrafoInteractivo(): string {
  return [
    '    .graph-app { padding: 18px 24px 32px; }',
    '    .graph-tools { display: flex; flex-wrap: wrap; gap: 10px 14px; align-items: center; border-bottom: 1px solid #000; padding-bottom: 14px; margin-bottom: 14px; }',
    '    .graph-tools input { border: 1px solid #000; padding: 7px 9px; min-width: 260px; font: inherit; }',
    '    .graph-tools .toggle input { min-width: 0; }',
    '    .graph-tools button { border: 1px solid #000; background: #fff; color: #000; padding: 7px 10px; font: inherit; cursor: pointer; }',
    '    .filters { display: flex; flex-wrap: wrap; gap: 8px; }',
    '    .filters label { border: 1px solid #000; padding: 5px 8px; white-space: nowrap; display: inline-flex; align-items: center; gap: 5px; }',
    '    .filters input { min-width: 0; }',
    '    .graph-stage { display: grid; grid-template-columns: 1fr; gap: 16px; min-height: 70vh; align-items: start; }',
    '    .graph-canvas { width: 100%; max-height: 76vh; min-height: 620px; overflow: auto; border: 1px solid #000; background: #fff; }',
    '    #graph { display: block; background: #fff; touch-action: pan-x pan-y; }',
    '    .graph-detail { border: 1px solid #000; padding: 14px; overflow: auto; max-height: 320px; }',
    '    .group-title { fill: #000; font-size: 13px; font-weight: 700; }',
    '    .group-rule { stroke: #000; stroke-width: 1; }',
    '    .node rect { fill: #fff; stroke: #000; stroke-width: 1.4; rx: 4; ry: 4; }',
    '    .node text { fill: #000; font-size: 12px; pointer-events: none; }',
    '    .node.dim { opacity: 0.18; }',
    '    .node.hit rect, .node.selected rect { stroke-width: 3; }',
    '    .node.tipo-tema rect { stroke-width: 2.4; }',
    '    .edge { stroke: #000; stroke-width: 1.15; fill: none; opacity: 0.58; }',
    '    .edge.strong { stroke-width: 2; opacity: 0.95; }',
    '    .edge.dim { opacity: 0.06; }',
    '    .edge-label { display: none; font-size: 10px; fill: #000; paint-order: stroke; stroke: #fff; stroke-width: 4px; stroke-linejoin: round; }',
    '    .edge-label.visible { display: block; }',
    '    @media (min-width: 1500px) { .graph-stage { grid-template-columns: minmax(0, 1fr) 320px; } .graph-detail { max-height: 76vh; } }',
    '    @media (max-width: 900px) { .graph-canvas { max-height: 64vh; min-height: 520px; } .graph-detail { max-height: none; } }',
  ].join('\n');
}

export function jsGrafoInteractivo(): string {
  return `
const data = JSON.parse(document.getElementById('graph-data').textContent);
const svg = document.getElementById('graph');
const graphWrap = document.getElementById('graphWrap');
const detail = document.getElementById('detail');
const q = document.getElementById('q');
const filters = document.getElementById('filters');
const edgeLabelsToggle = document.getElementById('edgeLabels');
const tipos = [...new Set(data.aristas.map(e => e.tipo))].sort();
const tiposIniciales = new Set(['aplica', 'contrasta', 'define', 'evalua', 'foco', 'formaliza', 'prerrequisito', 'secuencia', 'visualiza']);
const activos = new Set(tipos.filter(tipo => tiposIniciales.has(tipo)));
const ns = 'http://www.w3.org/2000/svg';
let selected = null;
let showEdgeLabels = false;
const nodes = data.nodos.map((n) => ({ ...n }));
const nodeById = new Map(nodes.map(n => [n.id, n]));
const edges = data.aristas.map(e => ({ ...e, sourceNode: nodeById.get(e.source), targetNode: nodeById.get(e.target) })).filter(e => e.sourceNode && e.targetNode);
const g = el('g');
const groupLayer = el('g');
const edgeLayer = el('g');
const labelLayer = el('g');
const nodeLayer = el('g');
const defs = el('defs');
const marker = el('marker', { id: 'arrow', viewBox: '0 0 10 10', refX: '10', refY: '5', markerWidth: '7', markerHeight: '7', orient: 'auto-start-reverse' });
marker.appendChild(el('path', { d: 'M 0 0 L 10 5 L 0 10 z', fill: '#000' }));
defs.appendChild(marker);
svg.appendChild(defs);
g.appendChild(groupLayer);
g.appendChild(edgeLayer);
g.appendChild(labelLayer);
g.appendChild(nodeLayer);
svg.appendChild(g);
for (const tipo of tipos) {
  const label = document.createElement('label');
  const input = document.createElement('input');
  input.type = 'checkbox';
  input.checked = activos.has(tipo);
  input.addEventListener('change', () => {
    if (input.checked) activos.add(tipo); else activos.delete(tipo);
    render();
  });
  label.appendChild(input);
  label.appendChild(document.createTextNode(' ' + tipo));
  filters.appendChild(label);
}
for (const edge of edges) {
  edge.path = el('path', { class: 'edge', 'marker-end': 'url(#arrow)' });
  edge.text = el('text', { class: 'edge-label' });
  edge.text.textContent = edge.label;
  edgeLayer.appendChild(edge.path);
  labelLayer.appendChild(edge.text);
}
for (const node of nodes) {
  node.el = el('g', { class: 'node tipo-' + safeClass(node.tipo), tabindex: '0' });
  node.rect = el('rect', { x: 0, y: 0, width: 220, height: 48 });
  node.text = el('text', { x: 10, y: 18 });
  node.el.appendChild(node.rect);
  node.el.appendChild(node.text);
  node.el.addEventListener('click', () => { selected = node.id; showDetail(node); render(); });
  node.el.addEventListener('keydown', ev => { if (ev.key === 'Enter' || ev.key === ' ') { selected = node.id; showDetail(node); render(); } });
  nodeLayer.appendChild(node.el);
}
q.addEventListener('input', render);
edgeLabelsToggle.addEventListener('change', () => { showEdgeLabels = edgeLabelsToggle.checked; render(); });
document.getElementById('fit').addEventListener('click', fit);
document.getElementById('reset').addEventListener('click', () => {
  q.value = '';
  selected = null;
  edgeLabelsToggle.checked = false;
  showEdgeLabels = false;
  graphWrap.scrollTo({ left: 0, top: 0 });
  showStats();
  render();
});
layout();
showStats();
render();
function el(name, attrs = {}) {
  const node = document.createElementNS(ns, name);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  return node;
}
function layout() {
  const columns = ordenarColumnas();
  const colWidth = 280;
  const left = 36;
  const top = 64;
  const rowGap = 16;
  let maxY = 0;
  groupLayer.replaceChildren();
  columns.forEach((column, colIndex) => {
    const x = left + colIndex * colWidth;
    const title = el('text', { class: 'group-title', x, y: 28 });
    title.textContent = column.name;
    groupLayer.appendChild(title);
    groupLayer.appendChild(el('line', { class: 'group-rule', x1: x, y1: 40, x2: x + 220, y2: 40 }));
    let y = top;
    for (const node of column.nodes) {
      node.x = x;
      node.y = y;
      node.width = 220;
      node.lines = wrapLabel(node.label, node.tipo === 'tema' ? 24 : 28, node.tipo === 'tema' ? 3 : 2);
      node.height = Math.max(node.tipo === 'tema' ? 62 : 48, 22 + node.lines.length * 15);
      y += node.height + rowGap;
    }
    maxY = Math.max(maxY, y);
  });
  const canvasWidth = Math.max(980, left * 2 + columns.length * colWidth - 44);
  const canvasHeight = Math.max(620, maxY + 36);
  svg.setAttribute('width', String(canvasWidth));
  svg.setAttribute('height', String(canvasHeight));
  svg.setAttribute('viewBox', '0 0 ' + canvasWidth + ' ' + canvasHeight);
}
function ordenarColumnas() {
  const byName = new Map();
  for (const node of nodes) {
    const name = nombreColumna(node);
    const rank = rangoColumna(node);
    const current = byName.get(name) || { name, rank, nodes: [] };
    current.rank = Math.min(current.rank, rank);
    current.nodes.push(node);
    byName.set(name, current);
  }
  const columns = [...byName.values()].sort((a, b) => a.rank - b.rank || a.name.localeCompare(b.name, 'es'));
  for (const column of columns) {
    column.nodes.sort((a, b) => rangoNodo(a) - rangoNodo(b) || a.label.localeCompare(b.label, 'es'));
  }
  return columns;
}
function nombreColumna(node) {
  const grupo = node.grupo || '';
  if (node.tipo === 'prerrequisito' || grupo.includes('Prerrequisitos')) return 'Prerrequisitos';
  if (node.tipo === 'tema' || grupo === 'Foco docente') return 'Tema y foco';
  if (grupo.includes('Conceptos importantes')) return 'Conceptos principales';
  if (grupo.includes('Detalle') || node.tipo === 'seccion') return 'Detalle del temario';
  if (node.tipo === 'figura' || node.tipo === 'formula') return 'Figuras y fórmulas';
  return grupo || 'Otros';
}
function rangoColumna(node) {
  const nombre = nombreColumna(node);
  if (nombre === 'Prerrequisitos') return 0;
  if (nombre === 'Tema y foco') return 1;
  if (nombre === 'Conceptos principales') return 2;
  if (nombre === 'Detalle del temario') return 3;
  if (nombre === 'Figuras y fórmulas') return 4;
  return 5;
}
function rangoNodo(node) {
  if (node.tipo === 'tema') return 0;
  if (node.grupo === 'Foco docente') return 1;
  if (node.tipo === 'prerrequisito') return 2;
  if (node.tipo === 'concepto') return 3;
  if (node.tipo === 'seccion') return 4;
  if (node.tipo === 'figura') return 5;
  if (node.tipo === 'formula') return 6;
  return 9;
}
function wrapLabel(text, width, maxLines) {
  const words = String(text).split(/\\s+/).filter(Boolean);
  const lines = [];
  let line = '';
  for (const word of words) {
    const next = line ? line + ' ' + word : word;
    if (next.length <= width) {
      line = next;
      continue;
    }
    if (line) lines.push(line);
    line = word;
    if (lines.length >= maxLines - 1) break;
  }
  if (line && lines.length < maxLines) lines.push(line);
  if (words.join(' ').length > lines.join(' ').length) {
    lines[lines.length - 1] = (lines[lines.length - 1] || '').replace(/…$/u, '') + '…';
  }
  return lines.length ? lines : [''];
}
function render() {
  const term = q.value.trim().toLocaleLowerCase('es');
  const hits = new Set();
  if (term) {
    for (const node of nodes) {
      const hay = [node.label, node.tipo, node.grupo, node.referencia, node.extracto].filter(Boolean).join(' ').toLocaleLowerCase('es');
      if (hay.includes(term)) hits.add(node.id);
    }
  }
  for (const edge of edges) {
    const touchesSelected = selected === edge.source || selected === edge.target;
    const visible = activos.has(edge.tipo) && (!term || hits.has(edge.source) || hits.has(edge.target));
    edge.path.classList.toggle('dim', !visible);
    edge.path.classList.toggle('strong', visible && touchesSelected);
    edge.text.classList.toggle('dim', !visible);
    edge.text.classList.toggle('visible', visible && showEdgeLabels);
    const path = edgePath(edge.sourceNode, edge.targetNode);
    edge.path.setAttribute('d', path.d);
    edge.text.setAttribute('x', path.lx.toFixed(1));
    edge.text.setAttribute('y', path.ly.toFixed(1));
  }
  for (const node of nodes) {
    const visible = !term || hits.has(node.id);
    node.el.classList.toggle('dim', !visible);
    node.el.classList.toggle('hit', hits.has(node.id));
    node.el.classList.toggle('selected', selected === node.id);
    node.el.setAttribute('transform', 'translate(' + node.x.toFixed(1) + ' ' + node.y.toFixed(1) + ')');
    node.rect.setAttribute('width', String(node.width));
    node.rect.setAttribute('height', String(node.height));
    node.text.replaceChildren();
    node.lines.forEach((line, index) => {
      const tspan = el('tspan', { x: 10, y: String(18 + index * 15) });
      tspan.textContent = line;
      node.text.appendChild(tspan);
    });
  }
  if (term) scrollToFirstHit(hits);
}
function fit() {
  graphWrap.scrollTo({ left: 0, top: 0, behavior: 'smooth' });
}
function edgePath(source, target) {
  const sameColumn = Math.abs(source.x - target.x) < 20;
  let sx, sy, txp, typ;
  if (sameColumn) {
    sx = source.x + source.width / 2;
    sy = source.y + source.height;
    txp = target.x + target.width / 2;
    typ = target.y;
    const midY = (sy + typ) / 2;
    return {
      d: 'M ' + sx.toFixed(1) + ' ' + sy.toFixed(1) + ' C ' + sx.toFixed(1) + ' ' + midY.toFixed(1) + ' ' + txp.toFixed(1) + ' ' + midY.toFixed(1) + ' ' + txp.toFixed(1) + ' ' + typ.toFixed(1),
      lx: (sx + txp) / 2,
      ly: midY - 4
    };
  }
  if (source.x < target.x) {
    sx = source.x + source.width;
    txp = target.x;
  } else {
    sx = source.x;
    txp = target.x + target.width;
  }
  sy = source.y + source.height / 2;
  typ = target.y + target.height / 2;
  const midX = (sx + txp) / 2;
  return {
    d: 'M ' + sx.toFixed(1) + ' ' + sy.toFixed(1) + ' C ' + midX.toFixed(1) + ' ' + sy.toFixed(1) + ' ' + midX.toFixed(1) + ' ' + typ.toFixed(1) + ' ' + txp.toFixed(1) + ' ' + typ.toFixed(1),
    lx: midX,
    ly: (sy + typ) / 2 - 4
  };
}
function scrollToFirstHit(hits) {
  const id = hits.values().next().value;
  if (!id) return;
  const node = nodeById.get(id);
  if (!node) return;
  const visible =
    node.x >= graphWrap.scrollLeft &&
    node.x <= graphWrap.scrollLeft + graphWrap.clientWidth - 240 &&
    node.y >= graphWrap.scrollTop &&
    node.y <= graphWrap.scrollTop + graphWrap.clientHeight - 80;
  if (!visible) {
    graphWrap.scrollTo({ left: Math.max(0, node.x - 40), top: Math.max(0, node.y - 80), behavior: 'smooth' });
  }
}
function showDetail(node) {
  const salientes = edges.filter(e => e.source === node.id);
  const entrantes = edges.filter(e => e.target === node.id);
  detail.innerHTML = [
    '<h2>' + esc(node.label) + '</h2>',
    '<p><strong>Tipo:</strong> ' + esc(node.tipo) + (node.grupo ? ' · <strong>Grupo:</strong> ' + esc(node.grupo) : '') + '</p>',
    node.referencia ? '<p><strong>Referencia:</strong> ' + esc(node.referencia) + '</p>' : '',
    node.extracto ? '<p><strong>Extracto:</strong> ' + esc(node.extracto) + '</p>' : '',
    '<h3>Relaciones salientes</h3>',
    list(salientes.map(e => e.label + ' → ' + (nodeById.get(e.target)?.label || e.target))),
    '<h3>Relaciones entrantes</h3>',
    list(entrantes.map(e => (nodeById.get(e.source)?.label || e.source) + ' → ' + e.label)),
  ].join('');
}
function showStats() {
  detail.innerHTML = '<h2>Grafo cargado</h2><p>' + nodes.length + ' nodos, ' + edges.length + ' relaciones. Busca un concepto o activa/desactiva tipos de relación.</p>';
}
function list(items) {
  return items.length ? '<ul>' + items.map(i => '<li>' + esc(i) + '</li>').join('') + '</ul>' : '<p>No hay relaciones.</p>';
}
function esc(text) {
  return String(text).replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
}
function safeClass(text) {
  return String(text).replace(/[^a-z0-9_-]+/giu, '-').toLocaleLowerCase('es');
}
`;
}

export function crearGrafoTemaDocenteExportable(
  tema: string,
  chunks: ReadonlyArray<ChunkParaGeneracion>,
): GrafoDocenteExportable {
  return crearGrafoTemaUniversal(tema, chunks);
}

function _crearGrafoTemaCatalogado(
  catalogo: GrafoTemaDocente,
  tema: string,
  chunks: ReadonlyArray<ChunkParaGeneracion>,
): GrafoDocenteExportable {
  const nodos: NodoGrafoDocente[] = [
    {
      id: 'tema',
      label: `Tema ${String(catalogo.numero)} · ${catalogo.titulo}`,
      tipo: 'tema',
      referencia: referenciaPrincipal(chunks),
      extracto: extractoPrincipal(chunks),
    },
    {
      id: 'foco',
      label: catalogo.foco,
      tipo: 'concepto',
      grupo: 'Foco docente',
      referencia: referenciaPrincipal(chunks),
      extracto: extractoPrincipal(chunks),
    },
  ];
  const aristas: AristaGrafoDocente[] = [
    {
      source: 'tema',
      target: 'foco',
      tipo: 'foco',
      label: 'foco',
      referencia: referenciaPrincipal(chunks),
    },
  ];
  catalogo.prerequisitos.forEach((prerrequisito, indice) => {
    const id = `p${String(indice + 1)}`;
    nodos.push({
      id,
      label: prerrequisito,
      tipo: 'prerrequisito',
      grupo: 'Prerrequisitos que conviene activar',
    });
    aristas.push({ source: id, target: 'tema', tipo: 'prerrequisito', label: 'prepara' });
  });
  const idsConcepto = new Map<string, string>();
  catalogo.conceptos.forEach((concepto, indice) => {
    const id = `c${String(indice + 1)}`;
    idsConcepto.set(concepto, id);
    const chunk = buscarChunkConcepto(concepto, chunks);
    nodos.push({
      id,
      label: concepto,
      tipo: 'concepto',
      grupo: 'Conceptos importantes del tema',
      referencia: chunk !== undefined ? referenciaExactaChunk(chunk) : referenciaPrincipal(chunks),
      extracto: chunk !== undefined ? extractoLiteral(chunk.texto, 180) : undefined,
    });
  });
  for (const concepto of catalogo.conceptos) {
    const id = idsConcepto.get(concepto);
    if (id !== undefined) {
      const nodo = nodos.find((n) => n.id === id);
      aristas.push({
        source: 'tema',
        target: id,
        tipo: 'desarrolla',
        label: 'desarrolla',
        referencia: nodo?.referencia,
      });
    }
  }
  for (const [origen, destino, etiqueta] of catalogo.relaciones) {
    const source = idsConcepto.get(origen);
    const target = idsConcepto.get(destino);
    if (source === undefined || target === undefined) continue;
    const referencia = nodos.find((n) => n.id === source)?.referencia;
    aristas.push({
      source,
      target,
      tipo: clasificarTipoRelacion(etiqueta),
      label: normalizarEtiquetaRelacion(etiqueta),
      referencia,
    });
  }
  expandirGrafoTemaConChunks(nodos, aristas, chunks, idsConcepto);
  agregarNodosMultimodales(nodos, aristas, chunks);
  return {
    titulo: `Grafo conceptual: ${tema}`,
    subtitulo: 'Mapa docente del tema con relaciones, referencias y exportación interoperable.',
    layout: 'TB',
    nodos,
    aristas,
    referencias: referenciasGrafo(chunks, 10),
  };
}

export function crearGrafoTemaUniversal(
  tema: string,
  chunks: ReadonlyArray<ChunkParaGeneracion>,
): GrafoDocenteExportable {
  const conceptos = seleccionarConceptosTemaGrafo(chunks, 16);
  const nodos: NodoGrafoDocente[] = [
    {
      id: 'tema',
      label: tema,
      tipo: 'tema',
      referencia: referenciaPrincipal(chunks),
      extracto: extractoPrincipal(chunks),
    },
  ];
  const aristas: AristaGrafoDocente[] = [];
  const idsPorConcepto = new Map<string, string>();
  conceptos.forEach((concepto, indice) => {
    const id = `c${String(indice + 1)}`;
    idsPorConcepto.set(concepto, id);
    const chunk = buscarChunkConcepto(concepto, chunks);
    nodos.push({
      id,
      label: concepto,
      tipo: 'concepto',
      grupo: 'Conceptos importantes del tema',
      referencia: chunk !== undefined ? referenciaExactaChunk(chunk) : referenciaPrincipal(chunks),
      extracto: chunk !== undefined ? extractoLiteral(chunk.texto, 180) : undefined,
    });
    aristas.push({
      source: 'tema',
      target: id,
      tipo: indice < 4 ? 'define' : 'relaciona',
      label: indice < 4 ? 'define' : 'relaciona',
      referencia: chunk !== undefined ? referenciaExactaChunk(chunk) : referenciaPrincipal(chunks),
    });
  });
  agregarRelacionesSemanticasTema(nodos, aristas, chunks);
  expandirGrafoTemaConChunks(nodos, aristas, chunks, idsPorConcepto);
  agregarNodosMultimodales(nodos, aristas, chunks);
  return {
    titulo: `Grafo conceptual: ${tema}`,
    subtitulo: 'Mapa docente del tema extraído del temario y preparado para revisión.',
    layout: 'TB',
    nodos,
    aristas,
    referencias: referenciasGrafo(chunks, 10),
  };
}

export function seleccionarConceptosTemaGrafo(
  chunks: ReadonlyArray<ChunkParaGeneracion>,
  maxConceptos = 18,
): ReadonlyArray<string> {
  const contextoTema = normalizarTema(
    chunks
      .map((chunk) => chunk.fuenteTitulo ?? '')
      .filter((titulo) => titulo.length > 0)
      .join(' '),
  );
  const candidatos = [
    ...extraerSintagmasConceptualesGrafo(chunks),
    ...extraerConceptosProfundosGrafo(chunks, maxConceptos * 2, new Set()).map((c) => c.concepto),
    ...extraerConceptosHeuristicos(chunks, maxConceptos * 2),
  ];
  const vistos = new Set<string>();
  return candidatos
    .map((concepto) => limpiarConceptoGrafo(concepto))
    .filter((concepto) => {
      const clave = normalizarTema(concepto);
      if (
        !esConceptoGrafoValido(concepto, clave) ||
        esConceptoNoDocenteGrafo(clave, contextoTema)
      ) {
        return false;
      }
      if (vistos.has(clave)) return false;
      vistos.add(clave);
      return true;
    })
    .map((concepto) => ({ concepto, score: puntuarConceptoTemaGrafo(concepto, chunks) }))
    .sort(
      (a, b) =>
        b.score - a.score || a.concepto.localeCompare(b.concepto, 'es', { sensitivity: 'base' }),
    )
    .slice(0, maxConceptos)
    .map((item) => item.concepto);
}

function extraerSintagmasConceptualesGrafo(
  chunks: ReadonlyArray<ChunkParaGeneracion>,
): ReadonlyArray<string> {
  const out: string[] = [];
  for (const chunk of chunks) {
    if (esChunkCaptionMultimodalGrafo(chunk) || esChunkOperativoGrafo(chunk.texto)) continue;
    const textoDocente = limpiarRuidoDocenteGrafo(chunk.texto);
    out.push(...extraerEncabezadosPegadosGrafo(textoDocente));
    out.push(...extraerTerminosCompuestosGrafo(textoDocente));
    const texto = textoDocente.replace(/\s+/gu, ' ');
    for (const match of texto.matchAll(
      /\b(?:se compon(?:e|en) de|consta de|constan de|incluye|incluyen|contiene|contienen|formado por|formada por|formados por|formadas por|usa|usan|utiliza|utilizan|consulta|consultan)\s+([^.;:]{5,180})/giu,
    )) {
      const bloque = match[1] ?? '';
      for (const parte of bloque.split(/\s*(?:,|;|\by\b|\be\b)\s*/iu)) {
        const limpio = limpiarConceptoGrafo(parte);
        if (limpio.length > 0) out.push(limpio);
      }
    }
  }
  return out;
}

function extraerTerminosCompuestosGrafo(textoOriginal: string): ReadonlyArray<string> {
  const out: string[] = [];
  const texto = textoOriginal.replace(/\s+/gu, ' ');
  for (const match of texto.matchAll(/\bencadenamiento hacia (adelante|atr[aá]s)\b/giu)) {
    const direccion = (match[1] ?? '').toLocaleLowerCase('es');
    out.push(`Encadenamiento hacia ${direccion}`);
    out.push(`Método de inferencia por encadenamiento hacia ${direccion}`);
  }
  if (/\bmodus ponens\b/iu.test(texto)) out.push('Modus ponens');
  if (/\bSLD\b/u.test(texto) || /\bresoluci[oó]n SLD\b/iu.test(texto)) {
    out.push('Resolución SLD');
  }
  return out;
}

function extraerEncabezadosPegadosGrafo(textoOriginal: string): ReadonlyArray<string> {
  const texto = textoOriginal.replace(/\s+/gu, ' ');
  const out: string[] = [];
  for (const match of texto.matchAll(
    /\b([A-ZÁÉÍÓÚÑ][\p{L}ÁÉÍÓÚáéíóúñÑ]{3,}(?:\s+(?:de|del|la|las|el|los|y|en|con|para|por|a|[\p{Ll}áéíóúñ]{4,})){1,5})\s+(?=(?:Contiene|Permite|Describe|Representa|Calcula|Evalúa|El|La|Los|Las|Un|Una|Se|Este|Esta)\b)/gu,
  )) {
    const candidato = match[1] ?? '';
    const limpio = limpiarConceptoGrafo(candidato);
    if (limpio.length > 0) out.push(limpio);
  }
  for (const match of texto.matchAll(
    /\b([A-ZÁÉÍÓÚÑ][^.!?]{8,90})\.\s+(?=(?:El|La|Los|Las|Un|Una|Se|Este|Esta)\b)/gu,
  )) {
    const candidato = match[1] ?? '';
    const limpio = limpiarConceptoGrafo(candidato);
    if (limpio.length > 0) out.push(limpio);
  }
  return out;
}

function puntuarConceptoTemaGrafo(
  concepto: string,
  chunks: ReadonlyArray<ChunkParaGeneracion>,
): number {
  const clave = normalizarTema(concepto);
  const palabras = clave.split(/\s+/u).filter(Boolean);
  let score = palabras.length >= 2 && palabras.length <= 5 ? 2 : 0;
  for (const chunk of chunks) {
    const texto = normalizarTema(limpiarRuidoDocenteGrafo(chunk.texto));
    if (!texto.includes(clave)) continue;
    score += 2;
    if (/\b\d+(?:\.\d+){1,3}\b/u.test(chunk.texto)) score += 1.5;
    if (new RegExp(`${escaparRegExpGrafo(concepto)}\\s*:`, 'iu').test(chunk.texto)) score += 1;
  }
  if (pareceNombrePropioNoConcepto(concepto)) score -= 2.5;
  if (esConceptoNoDocenteGrafo(clave)) score -= 10;
  return score;
}

function esConceptoNoDocenteGrafo(clave: string, contextoTema = ''): boolean {
  return (
    ((clave === 'inteligencia artificial' || clave === 'ingenieria del conocimiento') &&
      !contextoTema.includes(clave)) ||
    /^(precisamente|algunas?|finalmente|supongamos|ilustramos|dando lugar|qui[eé]n|en resumen|descripci[oó]n visual|entrenamientos?|applications)\b/u.test(
      clave,
    ) ||
    /\b(entrenamientos?|test|descripci[oó]n visual|applications inteligencia)\b/u.test(clave) ||
    /^(base|motor|m[eé]todo|historia|ideas|expert|system|fritz|tweety|s[oó]crates|aplicaciones|modelo|ventajas|limitaciones|pero|conceptos principales|stanford|b[aá]sicamente|tratan)$/u.test(
      clave,
    ) ||
    /^historia los primeros\b/u.test(clave) ||
    /^(fritz|tweety|s[oó]crates)\b/u.test(clave) ||
    /^(contiene|ese|exclusivamente|factores externos|solo valores|wikipedia|introducci[oó]n y objetivos|en el apartado|al sistema)\b/u.test(
      clave,
    ) ||
    /^(dss refleja|entonces|esto permite|hayes|roth|lisp|edward shortliffe|edward albert feigenbaum|m[eé]todo de inferencia por encadenamiento)\b/u.test(
      clave,
    ) ||
    clave === 'mantenimiento' ||
    /\b(ayudara|ayudará|fue considerado|fue tambi[eé]n|las aplicaciones|los sistemas expertos|tienen una gran demanda|puedan precisamente|evolucionan|bater[ií]a)\b/u.test(
      clave,
    ) ||
    /^universidad de\b/u.test(clave) ||
    /\bcarnegie mellon\b/u.test(clave)
  );
}

function limpiarRuidoDocenteGrafo(texto: string): string {
  return texto
    .replace(
      /\bIdeas clave\s+Inteligencia artificial e ingeniería del conocimiento\s+Tema\s+\d+[\s\S]*$/iu,
      '',
    )
    .replace(
      /\bVideoclases\s+Inteligencia artificial e ingeniería del conocimiento\s+Tema\s+\d+[\s\S]*$/iu,
      '',
    )
    .replace(/\bEntrenamientos\s+Entrenamiento\s+\d+[\s\S]*$/iu, '')
    .trim();
}

function pareceNombrePropioNoConcepto(concepto: string): boolean {
  const palabras = concepto.split(/\s+/u).filter(Boolean);
  if (palabras.length < 2 || palabras.length > 4) return false;
  return palabras.every((palabra) => /^[A-ZÁÉÍÓÚÑ][\p{L}.'-]{2,}$/u.test(palabra));
}

function agregarRelacionesSemanticasTema(
  nodos: ReadonlyArray<NodoGrafoDocente>,
  aristas: AristaGrafoDocente[],
  chunks: ReadonlyArray<ChunkParaGeneracion>,
): void {
  const conceptos = nodos.filter((nodo) => nodo.tipo === 'concepto' && nodo.id.startsWith('c'));
  const relaciones = new Map<
    string,
    {
      source: string;
      target: string;
      label: string;
      tipo: TipoAristaGrafoDocente;
      referencia?: string;
      score: number;
    }
  >();

  for (const chunk of chunks.filter(esChunkTeoricoGrafo)) {
    if (esChunkCaptionMultimodalGrafo(chunk) || esChunkOperativoGrafo(chunk.texto)) continue;
    const textoNormalizado = normalizarTema(chunk.texto);
    const presentes = conceptos
      .filter((nodo) => conceptoPresenteEnTexto(nodo.label, textoNormalizado))
      .map((nodo) => ({
        nodo,
        posicion: posicionConceptoEnTexto(nodo.label, textoNormalizado),
      }))
      .sort((a, b) => a.posicion - b.posicion)
      .slice(0, 7);
    for (let i = 0; i < presentes.length - 1; i += 1) {
      const origen = presentes[i]?.nodo;
      const destino = presentes[i + 1]?.nodo;
      if (origen === undefined || destino === undefined || origen.id === destino.id) continue;
      const label = etiquetaRelacionConceptual(origen.label, destino.label, chunk.texto);
      const key = claveParRelacional(origen.id, destino.id, label);
      const anterior = relaciones.get(key);
      const score = (anterior?.score ?? 0) + 1;
      relaciones.set(key, {
        source: origen.id,
        target: destino.id,
        label,
        tipo: clasificarTipoRelacion(label),
        referencia: referenciaExactaChunk(chunk),
        score,
      });
    }
  }

  for (const relacion of [...relaciones.values()].sort((a, b) => b.score - a.score).slice(0, 28)) {
    agregarAristaUnica(aristas, relacion);
  }
}

function conceptoPresenteEnTexto(concepto: string, textoNormalizado: string): boolean {
  const clave = normalizarTema(concepto);
  if (textoNormalizado.includes(clave)) return true;
  const palabras = clave.split(/\s+/u).filter((palabra) => palabra.length >= 6);
  if (palabras.length === 0) return false;
  return palabras.some((palabra) => textoNormalizado.includes(palabra));
}

function posicionConceptoEnTexto(concepto: string, textoNormalizado: string): number {
  const clave = normalizarTema(concepto);
  const directa = textoNormalizado.indexOf(clave);
  if (directa >= 0) return directa;
  const palabra = clave.split(/\s+/u).find((parte) => parte.length >= 6);
  return palabra !== undefined ? textoNormalizado.indexOf(palabra) : Number.MAX_SAFE_INTEGER;
}

function etiquetaRelacionConceptual(origen: string, destino: string, texto: string): string {
  const lower = texto.toLocaleLowerCase('es');
  void origen;
  void destino;
  if (/\b(prerrequisito|previo|antes|necesari[oa]|requiere)\b/u.test(lower)) return 'prepara';
  if (/\b(se compone|consta|incluye|elementos?|parte de|formado por|contiene)\b/u.test(lower)) {
    return 'compone';
  }
  if (/\b(usa|utiliza|consulta|apoya|sirve para|permite)\b/u.test(lower)) return 'usa';
  if (/\b(aplica|aplicaci[oó]n|caso|ejemplo|implementa)\b/u.test(lower)) return 'aplica';
  if (/\b(eval[uú]a|mide|calcula|estima|optimiza|predice)\b/u.test(lower)) return 'evalúa';
  if (/\b(contrasta|diferencia|ventajas?|limitaciones?|riesgo|problema)\b/u.test(lower)) {
    return 'contrasta';
  }
  if (/\b(define|consiste|se denomina|es un|es una)\b/u.test(lower)) return 'define';
  return 'relaciona';
}

function claveParRelacional(source: string, target: string, label: string): string {
  return `${source}->${target}:${normalizarTema(label)}`;
}

function escaparRegExpGrafo(texto: string): string {
  return texto.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
}

export function crearGrafoDesdeModeloExtraido(
  tema: string,
  grafo: Grafo,
  chunks: ReadonlyArray<ChunkParaGeneracion>,
): GrafoDocenteExportable {
  const preparado = prepararGrafoConceptualDocente(grafo, tema);
  const nodos: NodoGrafoDocente[] = [
    { id: 'tema', label: tema, tipo: 'tema', referencia: referenciaPrincipal(chunks) },
    ...preparado.nodos.map((nodo, indice) => ({
      id: `c${String(indice + 1)}`,
      label: nodo.label,
      tipo: 'concepto' as const,
      grupo: 'Conceptos importantes del tema',
      referencia: referenciaPrincipal(chunks),
      extracto: nodo.definicion,
    })),
  ];
  const idsOriginales = new Map(
    preparado.nodos.map((nodo, indice) => [nodo.id, `c${String(indice + 1)}`]),
  );
  const aristas: AristaGrafoDocente[] = [];
  for (const arista of preparado.aristas) {
    const source = idsOriginales.get(arista.source);
    const target = idsOriginales.get(arista.target);
    if (source === undefined || target === undefined) continue;
    const label = etiquetaKindGrafo(arista.kind);
    aristas.push({
      source,
      target,
      tipo: clasificarTipoRelacion(label),
      label,
      score: arista.score,
    });
  }
  if (aristas.length === 0) {
    for (const nodo of nodos.filter((n) => n.id !== 'tema')) {
      aristas.push({ source: 'tema', target: nodo.id, tipo: 'relaciona', label: 'relaciona' });
    }
  }
  return {
    titulo: `Grafo conceptual: ${tema}`,
    subtitulo: 'Mapa docente del tema extraído del índice de conceptos.',
    layout: 'TB',
    nodos,
    aristas,
    referencias: referenciasGrafo(chunks, 10),
  };
}

export function referenciaPrincipal(
  chunks: ReadonlyArray<ChunkParaGeneracion>,
): string | undefined {
  const primero = chunks[0];
  return primero !== undefined ? referenciaExactaChunk(primero) : undefined;
}

export function extractoPrincipal(chunks: ReadonlyArray<ChunkParaGeneracion>): string | undefined {
  const primero = chunks[0];
  return primero !== undefined ? extractoLiteral(primero.texto, 180) : undefined;
}

export function referenciasGrafo(
  chunks: ReadonlyArray<ChunkParaGeneracion>,
  max: number,
): ReadonlyArray<string> {
  const refs: string[] = [];
  const vistas = new Set<string>();
  for (const chunk of chunks.slice(0, max)) {
    const ref = `${referenciaExactaChunk(chunk)}: ${extractoLiteral(chunk.texto, 180)}`;
    if (vistas.has(ref)) continue;
    vistas.add(ref);
    refs.push(ref);
  }
  return refs;
}

export function buscarChunkConcepto(
  concepto: string,
  chunks: ReadonlyArray<ChunkParaGeneracion>,
): ChunkParaGeneracion | undefined {
  const clave = normalizarTema(concepto);
  if (clave.length === 0) return chunks[0];
  return (
    chunks.find((chunk) => normalizarTema(chunk.texto).includes(clave)) ??
    chunks.find((chunk) =>
      clave
        .split(/\s+/u)
        .filter((parte) => parte.length >= 5)
        .some((parte) => normalizarTema(chunk.texto).includes(parte)),
    ) ??
    chunks[0]
  );
}

export interface ConceptoProfundoGrafo {
  readonly concepto: string;
  readonly chunk: ChunkParaGeneracion;
  readonly score: number;
  readonly tipo: 'concepto' | 'seccion';
}

export function expandirGrafoTemaConChunks(
  nodos: NodoGrafoDocente[],
  aristas: AristaGrafoDocente[],
  chunks: ReadonlyArray<ChunkParaGeneracion>,
  idsConceptoCatalogo: ReadonlyMap<string, string>,
): void {
  const existentes = new Set(nodos.map((nodo) => normalizarTema(nodo.label)));
  const extraidos = extraerConceptosProfundosGrafo(chunks, 10, existentes);
  let contador = 1;
  for (const extraido of extraidos) {
    const clave = normalizarTema(extraido.concepto);
    if (existentes.has(clave)) continue;
    existentes.add(clave);
    const id = `x${String(contador)}`;
    contador += 1;
    const referencia = referenciaExactaChunk(extraido.chunk);
    nodos.push({
      id,
      label: extraido.concepto,
      tipo: extraido.tipo,
      grupo:
        extraido.tipo === 'seccion'
          ? 'Secciones y decisiones docentes'
          : 'Detalle extraído del temario',
      referencia,
      extracto: extractoGrafoDocente(extraido.chunk),
    });

    const padre = encontrarConceptoPadreGrafo(
      extraido.concepto,
      extraido.chunk,
      nodos,
      idsConceptoCatalogo,
    );
    if (padre !== undefined && padre !== id) {
      const nodoPadre = nodos.find((nodo) => nodo.id === padre);
      const label = etiquetaRelacionConceptual(
        nodoPadre?.label ?? 'concepto',
        extraido.concepto,
        extraido.chunk.texto,
      );
      agregarAristaUnica(aristas, {
        source: padre,
        target: id,
        tipo: clasificarTipoRelacion(label),
        label,
        referencia,
        score: Math.max(0.6, extraido.score - 1),
      });
    } else {
      agregarAristaUnica(aristas, {
        source: 'tema',
        target: id,
        tipo: extraido.tipo === 'seccion' ? 'secuencia' : 'desarrolla',
        label: extraido.tipo === 'seccion' ? 'estructura' : 'desarrolla',
        referencia,
        score: extraido.score,
      });
    }
  }
}

export function agregarAristaUnica(
  aristas: AristaGrafoDocente[],
  arista: AristaGrafoDocente,
): void {
  if (
    aristas.some(
      (existente) =>
        existente.source === arista.source &&
        existente.target === arista.target &&
        existente.label === arista.label,
    )
  ) {
    return;
  }
  aristas.push(arista);
}

export function encontrarConceptoPadreGrafo(
  concepto: string,
  chunk: ChunkParaGeneracion,
  nodos: ReadonlyArray<NodoGrafoDocente>,
  idsConceptoCatalogo: ReadonlyMap<string, string>,
): string | undefined {
  const texto = normalizarTema(chunk.texto);
  const claveConcepto = normalizarTema(concepto);
  const candidatosCatalogo = [...idsConceptoCatalogo.entries()].map(([label, id]) => ({
    label,
    id,
  }));
  const candidatos =
    candidatosCatalogo.length > 0
      ? candidatosCatalogo
      : nodos
          .filter((nodo) => nodo.tipo === 'concepto' && nodo.id !== 'foco')
          .map((nodo) => ({ label: nodo.label, id: nodo.id }));
  let mejor: { id: string; score: number } | undefined;
  for (const candidato of candidatos) {
    const clave = normalizarTema(candidato.label);
    if (clave.length === 0 || clave === claveConcepto) continue;
    let score = 0;
    if (texto.includes(clave)) score += 4;
    if (claveConcepto.includes(clave) || clave.includes(claveConcepto)) score += 2;
    const compartidas = clave
      .split(/\s+/u)
      .filter((parte) => parte.length >= 5 && claveConcepto.includes(parte)).length;
    score += compartidas;
    if (score === 0) continue;
    if (mejor === undefined || score > mejor.score) mejor = { id: candidato.id, score };
  }
  return mejor?.id;
}

export function extraerConceptosProfundosGrafo(
  chunks: ReadonlyArray<ChunkParaGeneracion>,
  maxConceptos: number,
  existentes: ReadonlySet<string>,
): ReadonlyArray<ConceptoProfundoGrafo> {
  const vistos = new Set(existentes);
  const candidatos = new Map<string, ConceptoProfundoGrafo>();
  const agregar = (
    candidato: string,
    chunk: ChunkParaGeneracion,
    score: number,
    tipo: 'concepto' | 'seccion' = 'concepto',
  ) => {
    const limpio = limpiarConceptoGrafo(candidato);
    const clave = normalizarTema(limpio);
    if (!esConceptoProfundoValido(limpio, clave) || vistos.has(clave)) return;
    vistos.add(clave);
    const anterior = candidatos.get(clave);
    if (anterior === undefined || score > anterior.score) {
      candidatos.set(clave, { concepto: limpio, chunk, score, tipo });
    }
  };

  for (const chunk of chunks) {
    if (esChunkCaptionMultimodalGrafo(chunk)) continue;
    if (esChunkOperativoGrafo(chunk.texto)) continue;
    const texto = chunk.texto.replace(/\s+/g, ' ').trim();
    for (const concepto of extraerConceptosHeuristicos([chunk], 10)) {
      agregar(concepto, chunk, 2.5);
    }
    for (const match of texto.matchAll(/\b\d+(?:\.\d+){1,3}\.?\s+([A-ZÁÉÍÓÚÑ][^.:]{5,95})/gu)) {
      agregar(match[1] ?? '', chunk, 5, 'seccion');
    }
    for (const match of texto.matchAll(/\b([A-ZÁÉÍÓÚÑ][\p{L}\p{N} /+·-]{5,80}):/gu)) {
      agregar(match[1] ?? '', chunk, 3.2);
    }
    for (const match of texto.matchAll(
      /\b([A-ZÁÉÍÓÚÑ][\p{L}\p{N} /+·-]{5,80})\s*\(([A-Z]{2,8})\)/gu,
    )) {
      agregar(match[1] ?? '', chunk, 3.6);
      agregar(match[2] ?? '', chunk, 3.3);
    }
    for (const match of texto.matchAll(patronTerminosDocentesProfundos())) {
      agregar(match[1] ?? '', chunk, 4);
    }
  }

  return [...candidatos.values()]
    .sort(
      (a, b) =>
        b.score - a.score ||
        referenciaExactaChunk(a.chunk).localeCompare(referenciaExactaChunk(b.chunk), 'es'),
    )
    .slice(0, maxConceptos);
}

export function esConceptoProfundoValido(concepto: string, clave: string): boolean {
  if (!esConceptoGrafoValido(concepto, clave)) return false;
  if (esConceptoNoDocenteGrafo(clave)) return false;
  if (/https?:|panopto|videoclase|accede al v[ií]deo/iu.test(concepto)) return false;
  if (
    /^(pregunta|respuesta|entrenamiento|actividad|ejercicio|soluci[oó]n|adem[aá]s|esto|dichos?|elegir|existen|imaginemos|errores|respecto|veamos|tabla|cada uno|como podemos|como|cuando|donde|volvamos|siguiendo con|resumiendo|consecuentemente|generalmente|cabe destacar|al final|tenemos|la siguiente f[oó]rmula|decisi[oó]n uno|pasos para construir|calculemos|vivienda|contrato)\b/iu.test(
      concepto,
    )
  ) {
    return false;
  }
  if (/^\d+$/u.test(clave) || /^\d+\s*$/u.test(concepto)) return false;
  const palabras = clave.split(/\s+/u).filter(Boolean);
  if (palabras.length > 8) return false;
  if (palabras.length === 1 && (clave.length < 4 || /(?:ar|er|ir)$/u.test(clave))) return false;
  if (/[.!?]{1}/u.test(concepto)) return false;
  return true;
}

export function esChunkOperativoGrafo(texto: string): boolean {
  const lower = texto.replace(/\s+/g, ' ').trim().toLocaleLowerCase('es');
  if (/^(entrenamiento|solución|solucion|actividad|ejercicio|test)\b/u.test(lower)) return true;
  if (lower.includes('planteamiento del ejercicio')) return true;
  if (/\brespuesta a la pregunta\b/u.test(lower)) return true;
  if (/\bpregunta\s+\d+\b/u.test(lower) && lower.includes('respuesta')) return true;
  if (lower.includes('volvamos al ejemplo') || lower.includes('calculemos')) return true;
  return false;
}

export function esChunkTeoricoGrafo(chunk: ChunkParaGeneracion): boolean {
  return !esChunkOperativoGrafo(chunk.texto);
}

export function agregarNodosMultimodales(
  nodos: NodoGrafoDocente[],
  aristas: AristaGrafoDocente[],
  chunks: ReadonlyArray<ChunkParaGeneracion>,
): void {
  const figuras = chunks.filter(esChunkTeoricoGrafo).filter(esChunkFiguraDocente).slice(0, 6);
  figuras.forEach((chunk, indice) => {
    const id = `fig${String(indice + 1)}`;
    nodos.push({
      id,
      label: etiquetaFiguraChunk(chunk, indice + 1),
      tipo: 'figura',
      grupo: 'Figuras y recursos visuales',
      referencia: referenciaExactaChunk(chunk),
      extracto: extractoGrafoDocente(chunk),
    });
    aristas.push({
      source: 'tema',
      target: id,
      tipo: 'visualiza',
      label: 'visualiza',
      referencia: referenciaExactaChunk(chunk),
    });
  });
  const formulas = chunks.filter(esChunkTeoricoGrafo).filter(esChunkFormulaDocente).slice(0, 6);
  formulas.forEach((chunk, indice) => {
    const id = `formula${String(indice + 1)}`;
    if (nodos.some((n) => n.id === id)) return;
    nodos.push({
      id,
      label: etiquetaFormulaChunk(chunk, indice + 1),
      tipo: 'formula',
      grupo: 'Fórmulas y formalización',
      referencia: referenciaExactaChunk(chunk),
      extracto: extractoGrafoDocente(chunk),
    });
    aristas.push({
      source: 'tema',
      target: id,
      tipo: 'formaliza',
      label: 'formaliza',
      referencia: referenciaExactaChunk(chunk),
    });
  });
}

export function esChunkFiguraDocente(chunk: ChunkParaGeneracion): boolean {
  const combinado = normalizarTema(`${chunk.id} ${chunk.texto}`);
  return (
    combinado.includes('chunk img') ||
    combinado.includes('figura detectada') ||
    combinado.includes('descripcion visual') ||
    combinado.includes('descripción visual')
  );
}

function esChunkCaptionMultimodalGrafo(chunk: ChunkParaGeneracion): boolean {
  return (
    chunk.contentType === 'figure_caption' ||
    /^Figura detectada en PDF\/Tema:/iu.test(chunk.texto.trim())
  );
}

function extractoGrafoDocente(chunk: ChunkParaGeneracion): string {
  if (!esChunkCaptionMultimodalGrafo(chunk)) return extractoLiteral(chunk.texto, 220);
  const limpio = chunk.texto
    .replace(/^Figura detectada en PDF\/Tema:[^.]+(?:\.|$)/iu, '')
    .replace(/Zona visual:\s*x=[^.\n]+(?:\.|$)/giu, '')
    .replace(/^Descripción visual:\s*/iu, '')
    .replace(/\s+/gu, ' ')
    .trim();
  return extractoLiteral(limpio.length > 0 ? limpio : chunk.texto, 220);
}

export function esChunkFormulaDocente(chunk: ChunkParaGeneracion): boolean {
  const combinado = normalizarTema(chunk.texto);
  if (
    combinado.includes('videoclase') ||
    combinado.includes('video') ||
    combinado.includes('panopto') ||
    combinado.includes('accede al video') ||
    combinado.includes('accede al vídeo')
  ) {
    return false;
  }
  return (
    combinado.includes('formula') ||
    combinado.includes('ecuacion') ||
    /[=∑Σ∏√≤≥≈∞]/u.test(chunk.texto)
  );
}

export function etiquetaFiguraChunk(chunk: ChunkParaGeneracion, indice: number): string {
  const match = /\bfigura\s+(\d{1,3})\b/iu.exec(chunk.texto);
  const numero = match?.[1] ?? String(indice);
  const pagina = chunk.pagina !== undefined ? `p. ${String(chunk.pagina)}` : 'temario';
  return `Figura ${numero} (${pagina})`;
}

export function etiquetaFormulaChunk(chunk: ChunkParaGeneracion, indice: number): string {
  const pagina = chunk.pagina !== undefined ? `p. ${String(chunk.pagina)}` : 'temario';
  return `Fórmula ${String(indice)} (${pagina})`;
}

export function etiquetaKindGrafo(kind: string): string {
  switch (kind) {
    case 'prerequisito':
      return 'prerrequisito';
    case 'ejemplo_de':
      return 'ejemplo de';
    case 'aplicacion_de':
      return 'aplicación de';
    case 'contrasta_con':
      return 'contrasta con';
    default:
      return 'relaciona';
  }
}

export function normalizarEtiquetaRelacion(etiqueta: string): string {
  const mapa: Readonly<Record<string, string>> = {
    logica: 'lógica',
    busqueda: 'búsqueda',
    arboles: 'árboles',
    decision: 'decisión',
  };
  return etiqueta
    .split(/\s+/u)
    .map((palabra) => mapa[normalizarTema(palabra)] ?? palabra)
    .join(' ')
    .replace(/\bPrerequisitos\b/gu, 'Prerrequisitos');
}

export function clasificarTipoRelacion(etiqueta: string): TipoAristaGrafoDocente {
  const clave = normalizarTema(etiqueta);
  if (clave.includes('prepara') || clave.includes('prerrequisito')) return 'prerrequisito';
  if (clave.includes('contrasta') || clave.includes('diferencia')) return 'contrasta';
  if (clave.includes('evalua') || clave.includes('mide') || clave.includes('calcula'))
    return 'evalua';
  if (
    clave.includes('aplica') ||
    clave.includes('usa') ||
    clave.includes('consulta') ||
    clave.includes('implementa')
  )
    return 'aplica';
  if (clave.includes('visualiza') || clave.includes('figura')) return 'visualiza';
  if (clave.includes('formaliza') || clave.includes('formula')) return 'formaliza';
  if (
    clave.includes('secuencia') ||
    clave.includes('generaliza') ||
    clave.includes('especializa')
  ) {
    return 'secuencia';
  }
  if (
    clave.includes('define') ||
    clave.includes('incluye') ||
    clave.includes('compone') ||
    clave.includes('estructura') ||
    clave.includes('desarrolla')
  ) {
    return 'define';
  }
  return 'relaciona';
}

export function escribirGrafoMarkdownOpcional(
  markdown: string,
  args: Readonly<Record<string, unknown>>,
  nombreDefecto: string,
): ResumenEjecucion {
  const cwd = resolve(leerString(args, 'baseDir') ?? process.cwd());
  const ruta = resolverOutputPath(args, cwd, nombreDefecto);
  const htmlSolicitado = quiereHtml(args);
  if (ruta === undefined) {
    return {
      ok: true,
      detalle: htmlSolicitado
        ? crearHtmlDesdeMarkdown({
            titulo: tituloMarkdown(markdown) ?? basename(nombreDefecto, extname(nombreDefecto)),
            subtitulo: 'Grafo docente renderizable en navegador.',
            markdown,
          })
        : markdown,
    };
  }
  mkdirSync(dirname(ruta), { recursive: true, mode: 0o755 });
  writeFileSync(ruta, markdown, 'utf8');
  informarArchivoEscrito('grafo Markdown', ruta);
  const detalle = [`Archivo escrito: ${ruta}`, 'Formato: md'];
  if (htmlSolicitado) {
    const rutaHtml = rutaConExtension(ruta, '.html');
    writeFileSync(
      rutaHtml,
      crearHtmlDesdeMarkdown({
        titulo: tituloMarkdown(markdown) ?? basename(ruta, extname(ruta)),
        subtitulo: 'Grafo docente renderizable en navegador.',
        markdown,
      }),
      'utf8',
    );
    informarArchivoEscrito('grafo HTML', rutaHtml);
    detalle.push(`HTML escrito: ${rutaHtml}`);
    detalle.push('Formato HTML: grafo Mermaid simple en blanco y negro.');
  }
  return { ok: true, detalle: detalle.join('\n') };
}

export function escribirGrafoDocenteOpcional(
  grafo: GrafoDocenteExportable,
  args: Readonly<Record<string, unknown>>,
  nombreDefecto: string,
): ResumenEjecucion {
  const markdown = formatearGrafoDocenteMarkdown(grafo);
  const cwd = resolve(leerString(args, 'baseDir') ?? process.cwd());
  const ruta = resolverOutputPath(args, cwd, nombreDefecto);
  const htmlSolicitado = quiereHtml(args);
  const gexfSolicitado = quiereGexf(args);
  const interactivoSolicitado = quiereInteractivo(args);
  if (ruta === undefined) {
    if (gexfSolicitado) return { ok: true, detalle: renderizarGexfGrafoDocente(grafo) };
    if (interactivoSolicitado)
      return { ok: true, detalle: crearHtmlInteractivoGrafoDocente(grafo) };
    return {
      ok: true,
      detalle: htmlSolicitado ? crearHtmlEstaticoGrafoDocente(grafo) : markdown,
    };
  }
  mkdirSync(dirname(ruta), { recursive: true, mode: 0o755 });
  writeFileSync(ruta, markdown, 'utf8');
  informarArchivoEscrito('grafo Markdown', ruta);
  const detalle = [`Archivo escrito: ${ruta}`, 'Formato: md'];
  if (htmlSolicitado) {
    const rutaHtml = rutaConExtension(ruta, '.html');
    writeFileSync(rutaHtml, crearHtmlEstaticoGrafoDocente(grafo), 'utf8');
    informarArchivoEscrito('grafo HTML', rutaHtml);
    detalle.push(`HTML escrito: ${rutaHtml}`);
    detalle.push('Formato HTML: Mermaid renderizado en blanco y negro.');
  }
  if (interactivoSolicitado) {
    const rutaInteractiva = rutaConSufijoExtension(ruta, '-interactivo', '.html');
    writeFileSync(rutaInteractiva, crearHtmlInteractivoGrafoDocente(grafo), 'utf8');
    informarArchivoEscrito('grafo interactivo HTML', rutaInteractiva);
    detalle.push(`HTML interactivo escrito: ${rutaInteractiva}`);
    detalle.push('Formato interactivo: Mermaid con zoom, arrastre y PNG ultra; sin instalación.');
  }
  if (gexfSolicitado) {
    const rutaGexf = rutaConExtension(ruta, '.gexf');
    writeFileSync(rutaGexf, renderizarGexfGrafoDocente(grafo), 'utf8');
    informarArchivoEscrito('grafo Gephi GEXF', rutaGexf);
    detalle.push(`GEXF escrito: ${rutaGexf}`);
    detalle.push('Formato Gephi: GEXF 1.3 con tipos, referencias y extractos.');
  }
  return { ok: true, detalle: detalle.join('\n') };
}

export function crearGrafoCursoDocenteExportable(
  topics: ReadonlyArray<TopicCursoFila>,
  chunks: ReadonlyArray<ChunkParaGeneracion>,
): GrafoDocenteExportable | undefined {
  if (topics.length === 0) return undefined;
  return crearGrafoCursoUniversal(topics, chunks);
}

export function escaparEtiquetaMermaid(texto: string): string {
  return texto.replace(/\|/gu, '/').replace(/"/gu, '').slice(0, 40);
}

export function enriquecerChunksGrafoConMultimodal(
  base: ReadonlyArray<ChunkParaGeneracion>,
  todosTema: ReadonlyArray<ChunkParaGeneracion>,
): ReadonlyArray<ChunkParaGeneracion> {
  const out: ChunkParaGeneracion[] = [...base];
  const vistos = new Set(out.map((chunk) => chunk.id));
  const agregar = (chunk: ChunkParaGeneracion) => {
    if (vistos.has(chunk.id)) return;
    vistos.add(chunk.id);
    out.push(chunk);
  };
  for (const chunk of todosTema.filter(esChunkFiguraDocente).slice(0, 3)) agregar(chunk);
  for (const chunk of todosTema.filter(esChunkFormulaDocente).slice(0, 3)) agregar(chunk);
  return out;
}

export function slugIdMermaid(texto: string): string {
  const limpio = normalizarTema(texto)
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/gu, '')
    .replace(/[^a-z0-9_]+/gu, '_')
    .replace(/^_+|_+$/gu, '')
    .slice(0, 36);
  return limpio.length > 0 ? limpio : 'concepto';
}

function _grafoCursoEnriquecidoIa(
  topics: ReadonlyArray<TopicCursoFila>,
  chunks: ReadonlyArray<ChunkParaGeneracion>,
): string | undefined {
  void topics;
  void chunks;
  return undefined;
}

function _crearGrafoCursoCatalogado(
  catalogos: ReadonlyArray<GrafoTemaDocente>,
  chunks: ReadonlyArray<ChunkParaGeneracion>,
): GrafoDocenteExportable {
  const catalogosOrdenados = [...catalogos].sort((a, b) => a.numero - b.numero);
  const nodos: NodoGrafoDocente[] = [];
  const aristas: AristaGrafoDocente[] = [];
  const conceptoId = new Map<string, string>();
  for (const grafo of catalogosOrdenados) {
    const temaId = `t${pad2(grafo.numero)}`;
    const chunksTema = filtrarChunksPorTema(chunks, `Tema ${String(grafo.numero)}`);
    const chunkTema = seleccionarChunksGrafo(chunksTema, 1)[0];
    nodos.push({
      id: temaId,
      label: `Tema ${String(grafo.numero)} · ${grafo.titulo}`,
      tipo: 'tema',
      grupo: 'Temas del curso',
      referencia: chunkTema !== undefined ? referenciaExactaChunk(chunkTema) : undefined,
      extracto: chunkTema !== undefined ? extractoLiteral(chunkTema.texto, 160) : undefined,
    });
    for (const concepto of grafo.conceptos) {
      const id = `t${pad2(grafo.numero)}_${slugIdMermaid(concepto)}`;
      conceptoId.set(claveConceptoCurso(grafo.numero, concepto), id);
      const chunkConcepto = buscarChunkConcepto(concepto, chunksTema);
      nodos.push({
        id,
        label: concepto,
        tipo: 'concepto',
        grupo: `Contenido clave Tema ${String(grafo.numero)}`,
        referencia: chunkConcepto !== undefined ? referenciaExactaChunk(chunkConcepto) : undefined,
        extracto:
          chunkConcepto !== undefined ? extractoLiteral(chunkConcepto.texto, 160) : undefined,
      });
      aristas.push({
        source: temaId,
        target: id,
        tipo: 'desarrolla',
        label: 'incluye',
        referencia: chunkConcepto !== undefined ? referenciaExactaChunk(chunkConcepto) : undefined,
      });
    }
  }
  return {
    titulo: 'Grafo de prerrequisitos y contenidos del curso',
    subtitulo: 'Mapa denso de temas, conceptos y relaciones transversales del curso.',
    layout: 'LR',
    nodos,
    aristas,
    referencias: referenciasGrafo(seleccionarChunksCursoCatalogos(catalogosOrdenados, chunks), 12),
  };
}

function seleccionarChunksCursoCatalogos(
  catalogos: ReadonlyArray<GrafoTemaDocente>,
  chunks: ReadonlyArray<ChunkParaGeneracion>,
): ReadonlyArray<ChunkParaGeneracion> {
  const out: ChunkParaGeneracion[] = [];
  const vistos = new Set<string>();
  for (const grafo of catalogos) {
    const chunk = seleccionarChunksGrafo(
      filtrarChunksPorTema(chunks, `Tema ${String(grafo.numero)}`),
      1,
    )[0];
    if (chunk === undefined || vistos.has(chunk.id)) continue;
    vistos.add(chunk.id);
    out.push(chunk);
  }
  return out;
}

function crearGrafoCursoUniversal(
  topics: ReadonlyArray<TopicCursoFila>,
  chunks: ReadonlyArray<ChunkParaGeneracion>,
): GrafoDocenteExportable {
  const topicsOrdenados = ordenarTopicsCurso(topics);
  const nodos: NodoGrafoDocente[] = [];
  const aristas: AristaGrafoDocente[] = [];
  for (let i = 0; i < topicsOrdenados.length; i += 1) {
    const topic = topicsOrdenados[i];
    if (topic === undefined) continue;
    const idTema = idTemaCursoUniversal(topic, i + 1);
    const chunksTema = seleccionarChunksGrafo(filtrarChunksPorTema(chunks, topic.title), 2);
    nodos.push({
      id: idTema,
      label: topic.title,
      tipo: 'tema',
      grupo: 'Temas del curso',
      referencia: referenciaPrincipal(chunksTema),
      extracto: extractoPrincipal(chunksTema),
    });
    const conceptos = extraerConceptosHeuristicos(chunksTema).slice(0, 8);
    conceptos.forEach((concepto, indice) => {
      const idConcepto = `${idTema}_${slugIdMermaid(concepto)}_${String(indice + 1)}`;
      const chunkConcepto = buscarChunkConcepto(concepto, chunksTema);
      nodos.push({
        id: idConcepto,
        label: concepto,
        tipo: 'concepto',
        grupo: `Contenido clave ${topic.title}`,
        referencia: chunkConcepto !== undefined ? referenciaExactaChunk(chunkConcepto) : undefined,
        extracto:
          chunkConcepto !== undefined ? extractoLiteral(chunkConcepto.texto, 160) : undefined,
      });
      aristas.push({
        source: idTema,
        target: idConcepto,
        tipo: 'desarrolla',
        label: 'incluye',
        referencia: chunkConcepto !== undefined ? referenciaExactaChunk(chunkConcepto) : undefined,
      });
    });
    const previo = topicsOrdenados[i - 1];
    if (previo !== undefined) {
      aristas.push({
        source: idTemaCursoUniversal(previo, i),
        target: idTema,
        tipo: 'prerrequisito',
        label: 'prepara',
      });
    }
  }
  return {
    titulo: 'Grafo de prerrequisitos y contenidos del curso',
    subtitulo: 'Mapa universal generado desde la taxonomía y los fragmentos del temario.',
    layout: 'LR',
    nodos,
    aristas,
    referencias: referenciasGrafo(chunks, 12),
  };
}

function idTemaCursoUniversal(topic: TopicCursoFila, posicion: number): string {
  const numero = numeroTemaTitulo(topic.title);
  if (numero !== undefined) return `t${pad2(numero)}`;
  return `t${pad2(posicion)}_${slugIdMermaid(topic.title)}`;
}

function _renderizarGrafoCursoDocente(
  catalogos: ReadonlyArray<GrafoTemaDocente>,
  chunks: ReadonlyArray<ChunkParaGeneracion>,
): string {
  const catalogosOrdenados = [...catalogos].sort((a, b) => a.numero - b.numero);
  const conceptoId = new Map<string, string>();
  const lineas = ['flowchart LR', '  subgraph temas["Temas del curso"]'];
  for (const grafo of catalogosOrdenados) {
    lineas.push(
      `    t${pad2(grafo.numero)}["Tema ${String(grafo.numero)} · ${escaparMermaid(grafo.titulo)}"]`,
    );
  }
  lineas.push('  end');
  for (const grafo of catalogosOrdenados) {
    lineas.push(
      `  subgraph g${pad2(grafo.numero)}["Contenido clave Tema ${String(grafo.numero)}"]`,
    );
    for (const concepto of grafo.conceptos) {
      const id = `t${pad2(grafo.numero)}_${slugIdMermaid(concepto)}`;
      conceptoId.set(claveConceptoCurso(grafo.numero, concepto), id);
      lineas.push(`    ${id}["${escaparMermaid(concepto)}"]`);
    }
    lineas.push('  end');
    for (const concepto of grafo.conceptos) {
      const id = conceptoId.get(claveConceptoCurso(grafo.numero, concepto));
      if (id !== undefined) lineas.push(`  t${pad2(grafo.numero)} -->|incluye| ${id}`);
    }
  }
  if (chunks.length > 0) {
    lineas.push('', '%% Referencias exactas');
    for (const chunk of chunks.slice(0, 12)) {
      lineas.push(`%% ${referenciaExactaChunk(chunk)}: ${extractoLiteral(chunk.texto, 160)}`);
    }
  }
  return `${lineas.join('\n')}\n`;
}

function _seleccionarChunksCursoGrafo(
  chunks: ReadonlyArray<ChunkParaGeneracion>,
  topics: ReadonlyArray<TopicCursoFila>,
): ReadonlyArray<ChunkParaGeneracion> {
  const out: ChunkParaGeneracion[] = [];
  const vistos = new Set<string>();
  for (const topic of ordenarTopicsCurso(topics)) {
    if (numeroTemaTitulo(topic.title) === undefined) continue;
    const chunk = seleccionarChunksGrafo(filtrarChunksPorTema(chunks, topic.title), 1)[0];
    if (chunk === undefined || vistos.has(chunk.id)) continue;
    vistos.add(chunk.id);
    out.push(chunk);
  }
  return out;
}

function pad2(numero: number): string {
  return String(numero).padStart(2, '0');
}

function claveConceptoCurso(numeroTema: number, concepto: string): string {
  return `${String(numeroTema)}:${normalizarTema(concepto)}`;
}

function _grafoHeuristicoDesdeChunks(
  tema: string,
  chunks: ReadonlyArray<ChunkParaGeneracion>,
): string {
  const conceptos = extraerConceptosHeuristicos(chunks);
  const ids = conceptos.map((_c, i) => `c${String(i + 1)}`);
  const lineas = ['flowchart TB', `  tema["${escaparMermaid(tema)}"]`];
  for (let i = 0; i < conceptos.length; i++) {
    lineas.push(`  ${ids[i] ?? `c${String(i + 1)}`}["${escaparMermaid(conceptos[i] ?? '')}"]`);
    lineas.push(`  tema --> ${ids[i] ?? `c${String(i + 1)}`}`);
  }
  lineas.push('', '%% Referencias exactas');
  for (const chunk of chunks.slice(0, 5)) {
    lineas.push(`%% ${referenciaExactaChunk(chunk)}: ${extractoLiteral(chunk.texto, 180)}`);
  }
  return `${lineas.join('\n')}\n`;
}

function _renderizarGrafoTemaDocente(
  grafo: GrafoTemaDocente,
  chunks: ReadonlyArray<ChunkParaGeneracion>,
): string {
  const idsConcepto = new Map<string, string>();
  const lineas = [
    'flowchart TB',
    `  tema["Tema ${String(grafo.numero)} · ${escaparMermaid(grafo.titulo)}"]`,
    `  foco["${escaparMermaid(grafo.foco)}"]`,
    '  tema -->|foco| foco',
    '  subgraph prereq["Prerrequisitos que conviene activar"]',
  ];
  grafo.prerequisitos.forEach((p, i) => {
    lineas.push(`    p${String(i + 1)}["${escaparMermaid(p)}"]`);
  });
  lineas.push('  end', '  subgraph nucleo["Conceptos importantes del tema"]');
  grafo.conceptos.forEach((c, i) => {
    const id = `c${String(i + 1)}`;
    idsConcepto.set(c, id);
    lineas.push(`    ${id}["${escaparMermaid(c)}"]`);
  });
  lineas.push('  end');
  grafo.prerequisitos.forEach((_p, i) => {
    lineas.push(`  p${String(i + 1)} -->|prepara| tema`);
  });
  for (const concepto of grafo.conceptos.slice(0, 5)) {
    const id = idsConcepto.get(concepto);
    if (id !== undefined) lineas.push(`  tema -->|desarrolla| ${id}`);
  }
  for (const [origen, destino, etiqueta] of grafo.relaciones) {
    const source = idsConcepto.get(origen);
    const target = idsConcepto.get(destino);
    if (source === undefined || target === undefined) continue;
    lineas.push(`  ${source} -->|${escaparEtiquetaMermaid(etiqueta)}| ${target}`);
  }
  lineas.push('', '%% Referencias exactas');
  for (const chunk of chunks.slice(0, 5)) {
    lineas.push(`%% ${referenciaExactaChunk(chunk)}: ${extractoLiteral(chunk.texto, 180)}`);
  }
  return `${lineas.join('\n')}\n`;
}
