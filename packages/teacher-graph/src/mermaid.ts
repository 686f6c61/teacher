/**
 * @module @uni-686f6c61/teacher-graph/mermaid
 *
 * Renderizado del grafo a Mermaid (flowchart TB para tema, graph LR para
 * curso). Cumple TM-GRAPH-01 (XSS via label):
 *
 *   - Escape de entidades HTML, con `&` primero (no doble-escapar).
 *   - Escape extendido de `[ ] ( ) { } | ` ` y `\` para no romper la
 *     gramática Mermaid.
 *   - Saltos de línea `\n` -> `<br/>` (soportado por Mermaid).
 *   - Caracteres de control `\x00-\x1F` (excepto `\n`) eliminados.
 *   - Truncado a `LIMITES.MAX_LABEL_CHARS` (80) **después** del escape,
 *     respetando los límites de entidad (no parte `&amp;` por la mitad).
 *
 * Determinismo: aristas y nodos se emiten en orden lexicográfico estable.
 *
 */

import type { AristaConcepto, AristaKind, Grafo } from './model.js';
import { LIMITES } from './model.js';

const ELIPSIS = '...';

/**
 * Aplica el escape ordenado de entidades HTML + sustitución de caracteres
 * de control. **No trunca**; ese paso lo hace `escapeMermaidLabel`.
 */
function escaparEntidades(texto: string): string {
  // 1. Eliminar controles primero, EXCEPTO \n (que más adelante pasa a <br/>).
  //    Si lo hiciéramos al final, podrían quedar caracteres invisibles
  //    intercalados en el medio de entidades ya escapadas. El propósito de
  //    este regex ES eliminar caracteres de control, por lo que el aviso de
  //    biome no aplica.
  // biome-ignore lint/suspicious/noControlCharactersInRegex: el regex elimina caracteres de control por diseño (TM-GRAPH-01)
  const sinControles = texto.replace(/[\x00-\x09\x0B-\x1F]/g, '');
  // 2. & primero. Una vez aquí cualquier '&' del texto original ya pasa a
  //    `&amp;`, y los reemplazos posteriores nunca volverán a tocarlo.
  return sinControles
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
    .replace(/\[/g, '&#91;')
    .replace(/\]/g, '&#93;')
    .replace(/\(/g, '&#40;')
    .replace(/\)/g, '&#41;')
    .replace(/\{/g, '&#123;')
    .replace(/\}/g, '&#125;')
    .replace(/\|/g, '&#124;')
    .replace(/`/g, '&#96;')
    .replace(/\\/g, '&#92;')
    .replace(/\n/g, '<br/>');
}

/**
 * Trunca una cadena ya escapada a `max` caracteres respetando los límites
 * de entidad. Si el corte cae dentro de `&[...];` o `<br/>`, retrocede hasta
 * el inicio de la entidad y añade elipsis.
 *
 * Garantía: `salida.length <= max` y la salida nunca contiene una entidad
 * truncada que pudiera reabrirse al concatenar.
 */
function truncarSeguroEnEntidades(textoEscapado: string, max: number): string {
  if (textoEscapado.length <= max) return textoEscapado;
  if (max <= ELIPSIS.length) {
    // No cabe ni la elipsis; devolvemos elipsis recortada.
    return ELIPSIS.slice(0, max);
  }
  const corteIdeal = max - ELIPSIS.length;
  // Retroceder si estamos dentro de una entidad: buscar el último `&` o `<`
  // antes del corte y comprobar si su cierre cae después del corte.
  let corte = corteIdeal;
  // Buscar inicio de entidad `&...;`
  const ultimaAmp = textoEscapado.lastIndexOf('&', corte - 1);
  if (ultimaAmp !== -1) {
    const cierre = textoEscapado.indexOf(';', ultimaAmp);
    if (cierre !== -1 && cierre >= corte) {
      // Estamos dentro de una entidad: cortamos justo antes del `&`.
      corte = ultimaAmp;
    }
  }
  // Buscar inicio de tag `<br/>` (introducido al sustituir `\n`).
  const ultimaLt = textoEscapado.lastIndexOf('<', corte - 1);
  if (ultimaLt !== -1) {
    const cierre = textoEscapado.indexOf('>', ultimaLt);
    if (cierre !== -1 && cierre >= corte) {
      corte = ultimaLt;
    }
  }
  if (corte < 0) corte = 0;
  return textoEscapado.slice(0, corte) + ELIPSIS;
}

/**
 * Escapa un label para inclusión segura entre comillas dobles dentro de un
 * nodo Mermaid (`n1["..."]`). Aplica TM-GRAPH-01.
 *
 * @param label Texto original sin sanear.
 * @returns Cadena segura para Mermaid, con longitud <= `MAX_LABEL_CHARS`.
 */
export function escapeMermaidLabel(label: string): string {
  const escapado = escaparEntidades(label);
  return truncarSeguroEnEntidades(escapado, LIMITES.MAX_LABEL_CHARS);
}

function flechaPorKind(kind: AristaKind): { flecha: string; etiqueta: string } {
  switch (kind) {
    case 'prerequisito':
      return { flecha: '-->', etiqueta: 'prereq' };
    case 'ejemplo_de':
      return { flecha: '-.->', etiqueta: 'ejemplo' };
    case 'aplicacion_de':
      return { flecha: '==>', etiqueta: 'aplicacion' };
    case 'relacionado':
      return { flecha: '---', etiqueta: 'relacionado' };
    case 'contrasta_con':
      return { flecha: '-.->', etiqueta: 'contraste' };
  }
}

function ordenarNodos(grafo: Grafo): Grafo['nodos'] {
  return [...grafo.nodos].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

function ordenarAristas(aristas: ReadonlyArray<AristaConcepto>): ReadonlyArray<AristaConcepto> {
  return [...aristas].sort((a, b) => {
    if (a.source !== b.source) return a.source < b.source ? -1 : 1;
    if (a.target !== b.target) return a.target < b.target ? -1 : 1;
    if (a.kind !== b.kind) return a.kind < b.kind ? -1 : 1;
    return 0;
  });
}

function normalizarIdMermaid(id: string): string {
  const ascii = id
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/gu, '')
    .replace(/[^a-zA-Z0-9_]/gu, '_')
    .replace(/_+/gu, '_')
    .replace(/^_+|_+$/gu, '');
  const conPrefijo = /^[a-zA-Z_]/u.test(ascii) ? ascii : `n_${ascii}`;
  return truncarIdMermaid(conPrefijo.length > 0 ? conPrefijo : 'n');
}

function truncarIdMermaid(id: string): string {
  const max = 80;
  return id.length <= max ? id : id.slice(0, max).replace(/_+$/gu, '');
}

function construirMapaIds(grafo: Grafo): ReadonlyMap<string, string> {
  const usados = new Set<string>();
  const mapa = new Map<string, string>();
  const ids = [
    ...ordenarNodos(grafo).map((nodo) => nodo.id),
    ...ordenarAristas(grafo.aristas).flatMap((arista) => [arista.source, arista.target]),
  ];
  for (const id of ids) {
    if (mapa.has(id)) continue;
    const base = normalizarIdMermaid(id);
    let candidato = base;
    let i = 2;
    while (usados.has(candidato)) {
      candidato = truncarIdMermaid(`${base}_${String(i)}`);
      i += 1;
    }
    usados.add(candidato);
    mapa.set(id, candidato);
  }
  return mapa;
}

function idRenderizado(mapa: ReadonlyMap<string, string>, id: string): string {
  return mapa.get(id) ?? normalizarIdMermaid(id);
}

/**
 * Renderiza el grafo como `flowchart TB` (vista por tema).
 *
 * Cada concepto se emite como `n_id["label_escapado"]`. Cada arista se
 * emite con la flecha correspondiente a su `kind`.
 */
export function renderTema(grafo: Grafo): string {
  const lineas: string[] = ['flowchart TB'];
  const ids = construirMapaIds(grafo);
  for (const nodo of ordenarNodos(grafo)) {
    lineas.push(`  ${idRenderizado(ids, nodo.id)}["${escapeMermaidLabel(nodo.label)}"]`);
  }
  for (const arista of ordenarAristas(grafo.aristas)) {
    const { flecha, etiqueta } = flechaPorKind(arista.kind);
    lineas.push(
      `  ${idRenderizado(ids, arista.source)} ${flecha}|${etiqueta}| ${idRenderizado(ids, arista.target)}`,
    );
  }
  return `${lineas.join('\n')}\n`;
}

/**
 * Renderiza el grafo como `graph LR` (vista por curso). Solo aristas con
 * `kind='prerequisito'` se incluyen; las heurísticas intra-tema se omiten
 * por claridad de la vista de curso.
 */
export function renderCurso(grafo: Grafo): string {
  const aristasPrereq = grafo.aristas.filter((a) => a.kind === 'prerequisito');
  const lineas: string[] = ['graph LR'];
  const ids = construirMapaIds(grafo);
  for (const nodo of ordenarNodos(grafo)) {
    lineas.push(`  ${idRenderizado(ids, nodo.id)}["${escapeMermaidLabel(nodo.label)}"]`);
  }
  for (const arista of ordenarAristas(aristasPrereq)) {
    lineas.push(
      `  ${idRenderizado(ids, arista.source)} -->|prereq| ${idRenderizado(ids, arista.target)}`,
    );
  }
  return `${lineas.join('\n')}\n`;
}

/**
 * Punto de entrada unificado. Por defecto renderiza como tema; con
 * `scope='curso'` emite la vista de curso (sólo prerequisitos).
 */
export function renderizarMermaid(grafo: Grafo, opciones?: { scope?: 'tema' | 'curso' }): string {
  if (opciones?.scope === 'curso') return renderCurso(grafo);
  return renderTema(grafo);
}
