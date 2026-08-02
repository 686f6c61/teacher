/**
 * @module @uni-686f6c61/teacher-kb/chunk/semantic
 *
 * Chunking semantico HU-35 con reglas duras (ADR-015):
 *
 *   1. Detecta bloques inseparables del Markdown:
 *      - codigo (entre triple backtick)
 *      - formula LaTeX en bloque ($$...$$)
 *      - tabla Markdown (lineas consecutivas con `|`)
 *      - listas Markdown (lineas consecutivas con `-`, `*`, `+` o `1.`,
 *        `2.` ...). Las listas no se parten entre items.
 *      Cada bloque produce un chunk completo, marcado con su `contentType`.
 *   2. Sobre el texto restante, divide por cabeceras h1/h2/h3 (orden
 *      jerarquico). El `sectionPath` se mantiene en formato
 *      "Tema > Subtema > ...".
 *   3. Si una seccion supera `tamanoObjetivo` caracteres, aplica una
 *      ventana deslizante con `overlap` caracteres, sin romper palabras.
 *
 * El chunker no produce embeddings ni toca la BD: solo transforma texto
 * en una lista ordenada de `Chunk`. El consumidor decide que hacer.
 *
 */

import { fingerprintTextoNormalizado } from '../ingest/fingerprint.js';
import type { ChunkContentType } from '../store/chunks.js';

export interface OpcionesChunking {
  /** Tamano objetivo de cada chunk de texto (en caracteres). */
  readonly tamanoObjetivo: number;
  /** Caracteres de solape entre chunks consecutivos del mismo split. */
  readonly overlap: number;
}

export interface Chunk {
  readonly chunkIdx: number;
  readonly content: string;
  readonly contentType: ChunkContentType;
  readonly sectionPath: string;
  readonly fingerprint: string;
}

interface BloqueDuro {
  readonly tipo: ChunkContentType;
  readonly contenido: string;
  /** Indice inicial en el texto original. */
  readonly inicio: number;
  /** Indice final exclusivo en el texto original. */
  readonly fin: number;
}

/**
 * Punto de entrada: convierte un texto en un array ordenado de `Chunk`.
 */
export function chunkearTexto(texto: string, opciones: OpcionesChunking): ReadonlyArray<Chunk> {
  if (!Number.isInteger(opciones.tamanoObjetivo) || opciones.tamanoObjetivo <= 0) {
    throw new RangeError(
      `tamanoObjetivo debe ser entero positivo, recibido: ${String(opciones.tamanoObjetivo)}`,
    );
  }
  if (!Number.isInteger(opciones.overlap) || opciones.overlap < 0) {
    throw new RangeError(`overlap debe ser entero >= 0, recibido: ${String(opciones.overlap)}`);
  }
  if (opciones.overlap >= opciones.tamanoObjetivo) {
    throw new RangeError(
      `overlap (${opciones.overlap}) debe ser < tamanoObjetivo (${opciones.tamanoObjetivo})`,
    );
  }

  // 1. Localizar bloques duros (codigo, formula, tabla).
  const bloques = detectarBloquesDuros(texto);

  // 2. Trocear el texto en tramos: alternancia bloque-duro / texto-normal.
  type Tramo =
    | { readonly clase: 'duro'; readonly bloque: BloqueDuro }
    | { readonly clase: 'libre'; readonly texto: string };
  const tramos: Tramo[] = [];
  let cursor = 0;
  for (const b of bloques) {
    if (b.inicio > cursor) {
      tramos.push({ clase: 'libre', texto: texto.slice(cursor, b.inicio) });
    }
    tramos.push({ clase: 'duro', bloque: b });
    cursor = b.fin;
  }
  if (cursor < texto.length) {
    tramos.push({ clase: 'libre', texto: texto.slice(cursor) });
  }

  // 3. Inferir secciones (h1/h2/h3) cruzando los tramos libres.
  // Cada chunk hereda el `sectionPath` vigente cuando empieza.
  const pilaSecciones: string[] = []; // pila por nivel (1..3)
  const chunks: Chunk[] = [];
  let idx = 0;

  const empujarChunk = (
    content: string,
    contentType: ChunkContentType,
    sectionPath: string,
  ): void => {
    chunks.push({
      chunkIdx: idx++,
      content,
      contentType,
      sectionPath,
      fingerprint: fingerprintTextoNormalizado(content),
    });
  };

  for (const tramo of tramos) {
    if (tramo.clase === 'duro') {
      const path = formatearPath(pilaSecciones);
      empujarChunk(tramo.bloque.contenido, tramo.bloque.tipo, path);
      continue;
    }
    // Tramo libre: procesar linea a linea separando por cabeceras.
    procesarTramoLibre(tramo.texto, pilaSecciones, opciones, (content, contentType, sectionPath) =>
      empujarChunk(content, contentType, sectionPath),
    );
  }

  return chunks;
}

function formatearPath(pila: ReadonlyArray<string>): string {
  return pila.join(' > ');
}

/**
 * Detecta bloques duros (codigo, formula bloque, tabla, lista) en orden
 * de inicio.
 *
 * Nota sobre ReDoS (security review PARANOICO-F2-SLICE-01): la deteccion
 * de delimitadores pareados como ```...``` o $$...$$ usaba antes los
 * patrones `/`+'```[\\s\\S]*?```'+'`/g` y `/\\$\\$[\\s\\S]*?\\$\\$/g`. Un
 * cuantificador lazy entre dos delimitadores fijos NO es vulnerable a
 * backtracking catastrofico (el motor avanza una posicion del lazy
 * cuando el delimitador final falla, no se ramifica), pero SonarQube
 * lo marca con razon por precaucion estatica.
 *
 * Sustituimos por busqueda con `indexOf` para que la complejidad sea
 * trivialmente lineal en la longitud del texto y no haya regex que
 * auditar. Verificado con entradas de 30k chars con backticks/dolares
 * sueltos (ver test "no rompe en textos con delimitadores sin cerrar").
 */
function detectarBloquesDuros(texto: string): ReadonlyArray<BloqueDuro> {
  const bloques: BloqueDuro[] = [];

  // 1. Bloques de codigo Markdown (triple backtick), via indexOf.
  recolectarDelimitadoresPareados(texto, '```', '```', 'code', bloques);

  // 2. Formula LaTeX en bloque ($$...$$), via indexOf. Solo se anaden
  //    los que no caen dentro de un bloque de codigo ya detectado.
  recolectarDelimitadoresPareados(texto, '$$', '$$', 'formula', bloques);

  // 3. Tabla Markdown: dos o mas lineas consecutivas con `|`.
  const lineas = texto.split('\n');
  const offsets: number[] = [];
  let acc = 0;
  for (const l of lineas) {
    offsets.push(acc);
    acc += l.length + 1; // +1 por el '\n' eliminado al hacer split
  }
  let i = 0;
  while (i < lineas.length) {
    const inicioLinea = offsets[i] ?? 0;
    if (esLineaTabla(lineas[i] ?? '') && !estaContenidoEn(inicioLinea, inicioLinea + 1, bloques)) {
      let j = i + 1;
      while (j < lineas.length && esLineaTabla(lineas[j] ?? '')) {
        j++;
      }
      if (j - i >= 2) {
        const inicio = inicioLinea;
        const ultimaLineaIdx = j - 1;
        const fin = (offsets[ultimaLineaIdx] ?? 0) + (lineas[ultimaLineaIdx]?.length ?? 0);
        const contenido = texto.slice(inicio, fin);
        bloques.push({ tipo: 'table', contenido, inicio, fin });
        i = j;
        continue;
      }
    }
    i++;
  }

  // 4. Lista Markdown: dos o mas lineas consecutivas de item.
  // Una lista empieza con la primera linea de item y termina con la
  // ultima linea consecutiva que sigue siendo item (o linea de
  // continuacion con sangria de item). Esto permite agrupar items con
  // varias lineas indentadas sin romper el bloque por el medio.
  let k = 0;
  while (k < lineas.length) {
    const inicioLineaK = offsets[k] ?? 0;
    if (
      esInicioItemLista(lineas[k] ?? '') &&
      !estaContenidoEn(inicioLineaK, inicioLineaK + 1, bloques)
    ) {
      let m = k + 1;
      while (m < lineas.length) {
        const ln = lineas[m] ?? '';
        if (esInicioItemLista(ln) || esContinuacionItemLista(ln)) {
          m++;
          continue;
        }
        break;
      }
      // Al menos dos lineas consecutivas (o un item con continuacion) para
      // considerarlo lista. Un unico item suelto se trata como texto.
      const cuentaItems = contarItemsLista(lineas, k, m);
      if (cuentaItems >= 2) {
        const inicio = inicioLineaK;
        const ultimaLineaIdx = m - 1;
        const fin = (offsets[ultimaLineaIdx] ?? 0) + (lineas[ultimaLineaIdx]?.length ?? 0);
        const contenido = texto.slice(inicio, fin);
        bloques.push({ tipo: 'list', contenido, inicio, fin });
        k = m;
        continue;
      }
    }
    k++;
  }

  bloques.sort((a, b) => a.inicio - b.inicio);
  return bloques;
}

/** Identifica una linea que abre un item de lista Markdown. */
function esInicioItemLista(linea: string): boolean {
  // `- item`, `* item`, `+ item` o `1. item`, `12. item`.
  // Acepta sangria inicial (sub-listas anidadas).
  return /^[ \t]*([-*+]|\d+\.)\s+\S/.test(linea);
}

/**
 * Linea de continuacion: linea no vacia con sangria que pertenece al
 * item anterior. Tambien acepta la linea en blanco que separa items.
 */
function esContinuacionItemLista(linea: string): boolean {
  if (linea.length === 0) return false;
  // Empieza por al menos un espacio o tabulador y contiene algo.
  return /^[ \t]+\S/.test(linea);
}

function contarItemsLista(lineas: ReadonlyArray<string>, desde: number, hasta: number): number {
  let n = 0;
  for (let p = desde; p < hasta; p++) {
    if (esInicioItemLista(lineas[p] ?? '')) n++;
  }
  return n;
}

/**
 * Localiza pares de delimitadores `apertura`/`cierre` sin usar regex.
 * El comportamiento es equivalente a un lazy quantifier (`apertura
 * [\s\S]*? cierre`) pero con complejidad O(n) demostrable: cada
 * caracter del texto se inspecciona como mucho una vez. Si una apertura
 * no encuentra su cierre, el bucle termina sin emitir ese bloque
 * (Markdown tolerante a fragmentos sin cerrar).
 */
function recolectarDelimitadoresPareados(
  texto: string,
  apertura: string,
  cierre: string,
  tipo: ChunkContentType,
  bloques: BloqueDuro[],
): void {
  let cursor = 0;
  while (cursor < texto.length) {
    const inicio = texto.indexOf(apertura, cursor);
    if (inicio < 0) break;
    const finBusqueda = inicio + apertura.length;
    const cierreIdx = texto.indexOf(cierre, finBusqueda);
    if (cierreIdx < 0) break;
    const fin = cierreIdx + cierre.length;
    if (!estaContenidoEn(inicio, fin, bloques)) {
      bloques.push({ tipo, contenido: texto.slice(inicio, fin), inicio, fin });
    }
    cursor = fin;
  }
}

function esLineaTabla(linea: string): boolean {
  const limpia = linea.trim();
  if (limpia.length === 0) return false;
  if (!limpia.startsWith('|')) return false;
  return limpia.length >= 3;
}

function estaContenidoEn(inicio: number, fin: number, bloques: ReadonlyArray<BloqueDuro>): boolean {
  for (const b of bloques) {
    if (inicio >= b.inicio && fin <= b.fin) return true;
  }
  return false;
}

/**
 * Procesa un tramo libre (sin bloques duros) extrayendo cabeceras
 * h1/h2/h3 y emitiendo chunks de texto. Actualiza la `pilaSecciones`
 * "in place" (la pila es compartida entre tramos).
 */
function procesarTramoLibre(
  texto: string,
  pila: string[],
  opciones: OpcionesChunking,
  emitir: (content: string, contentType: ChunkContentType, sectionPath: string) => void,
): void {
  const lineas = texto.split('\n');
  let bufferLineas: string[] = [];
  const flush = (): void => {
    const contenido = bufferLineas.join('\n').trim();
    bufferLineas = [];
    if (contenido.length === 0) return;
    const path = formatearPath(pila);
    if (contenido.length <= opciones.tamanoObjetivo) {
      emitir(contenido, 'text', path);
      return;
    }
    // Ventana deslizante: divide por palabras respetando overlap.
    const ventanas = aplicarVentanaDeslizante(contenido, opciones);
    for (const v of ventanas) emitir(v, 'text', path);
  };

  for (const linea of lineas) {
    const cab = detectarCabecera(linea);
    if (cab === null) {
      bufferLineas.push(linea);
      continue;
    }
    // Cierra el chunk anterior antes de cambiar de seccion.
    flush();
    // Ajusta la pila al nivel de la cabecera.
    pila.length = Math.max(0, cab.nivel - 1);
    pila.push(cab.titulo);
  }
  flush();
}

interface Cabecera {
  readonly nivel: 1 | 2 | 3;
  readonly titulo: string;
}

function detectarCabecera(linea: string): Cabecera | null {
  const m = /^(#{1,3})\s+(.+?)\s*$/.exec(linea);
  if (m === null) return null;
  const hashes = m[1] ?? '';
  const titulo = (m[2] ?? '').trim();
  if (titulo.length === 0) return null;
  const nivel = hashes.length as 1 | 2 | 3;
  return { nivel, titulo };
}

/**
 * Ventana deslizante por caracteres, ajustando los cortes a frontera
 * de palabra cuando es posible (evita partir palabras a la mitad).
 */
function aplicarVentanaDeslizante(
  texto: string,
  opciones: OpcionesChunking,
): ReadonlyArray<string> {
  const ventanas: string[] = [];
  let inicio = 0;
  while (inicio < texto.length) {
    let fin = Math.min(inicio + opciones.tamanoObjetivo, texto.length);
    if (fin < texto.length) {
      const ajustado = retrocederHastaEspacio(texto, fin, inicio);
      if (ajustado > inicio) {
        fin = ajustado;
      }
    }
    ventanas.push(texto.slice(inicio, fin).trim());
    if (fin >= texto.length) break;
    inicio = Math.max(fin - opciones.overlap, inicio + 1);
  }
  return ventanas;
}

function retrocederHastaEspacio(texto: string, pos: number, limite: number): number {
  for (let i = pos; i > limite; i--) {
    const ch = texto.charAt(i);
    if (ch === ' ' || ch === '\n' || ch === '\t') return i;
  }
  return pos;
}
