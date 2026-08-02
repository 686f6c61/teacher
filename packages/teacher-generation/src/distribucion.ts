/**
 * @module @uni-686f6c61/teacher-generation/distribucion
 *
 * Helpers de distribución de la generación entre tipos y temas
 * (fase 11 F11-G1).
 *
 * Determinismo: estos helpers NO tocan red ni filesystem. La
 * selección de chunks por tema usa orden ESTABLE (round-robin
 * dentro de cada tema según orden de entrada), de modo que con la
 * misma lista de entrada se obtiene la misma salida.
 */

import type { ChunkEntrada, TipoEjercicio } from './types.js';

/**
 * Reparte `total` ejercicios entre los tipos solicitados de forma
 * uniforme. Si `total` no es múltiplo de `tipos.length`, los tipos
 * que aparezcan ANTES en el array reciben el ejercicio extra. Esto
 * garantiza orden estable.
 *
 * @example
 * distribuirNumeroPorTipos(10, ['A','B','C','D']) // {A:3,B:3,C:2,D:2}
 * distribuirNumeroPorTipos(8, ['A','B','C','D'])  // {A:2,B:2,C:2,D:2}
 */
export function distribuirNumeroPorTipos(
  total: number,
  tipos: ReadonlyArray<TipoEjercicio>,
): Readonly<Record<TipoEjercicio, number>> {
  if (tipos.length === 0) {
    return {} as Record<TipoEjercicio, number>;
  }
  const base = Math.floor(total / tipos.length);
  const extra = total % tipos.length;
  const salida: Partial<Record<TipoEjercicio, number>> = {};
  for (let i = 0; i < tipos.length; i++) {
    const tipo = tipos[i];
    if (tipo === undefined) continue;
    salida[tipo] = (salida[tipo] ?? 0) + base + (i < extra ? 1 : 0);
  }
  return salida as Record<TipoEjercicio, number>;
}

/**
 * Selecciona `total` chunks según la distribución por tema. Si
 * `distribucion` está definida, asigna a cada tema su cuota
 * porcentual; si no, reparte uniformemente entre los temas
 * presentes en los chunks.
 *
 * Si un tema requiere N chunks pero solo hay M < N disponibles del
 * mismo tema, se reciclan los M en round-robin (importante:
 * generador puede pedir 5 ejercicios para tema-01 aunque solo haya
 * 2 chunks del tema-01; se usan los 2 alternativamente).
 *
 * Si un tema declarado en `distribucion` NO tiene chunks, se omite
 * silenciosamente (el generador detectará el problema con
 * `GEN_CHUNKS_VACIOS` aguas abajo).
 */
export function seleccionarChunksPorTema(
  chunks: ReadonlyArray<ChunkEntrada>,
  distribucion: Readonly<Record<string, number>> | undefined,
  total: number,
): ReadonlyArray<ChunkEntrada> {
  if (chunks.length === 0 || total <= 0) return [];
  const chunksTexto = chunks.filter((chunk) => !esCaptionFigura(chunk));
  const candidatosBase = chunksTexto.length >= 3 ? chunksTexto : chunks;

  // 1) Agrupar chunks por temaSugerido (o '__sin_tema__').
  const porTema = new Map<string, ChunkEntrada[]>();
  for (const c of candidatosBase) {
    const tema = c.temaSugerido ?? '__sin_tema__';
    const lista = porTema.get(tema) ?? [];
    lista.push(c);
    porTema.set(tema, lista);
  }
  for (const [tema, lista] of porTema) {
    porTema.set(tema, [...ordenarChunksPorValorDocente(lista)]);
  }

  // 2) Calcular cuántos por tema.
  const porTemaCuenta: Map<string, number> = new Map();
  if (distribucion !== undefined) {
    let restante = total;
    const temas = Object.keys(distribucion);
    for (let i = 0; i < temas.length; i++) {
      const tema = temas[i];
      if (tema === undefined) continue;
      const porcentaje = distribucion[tema] ?? 0;
      let cantidad: number;
      if (i === temas.length - 1) {
        // Último tema: lo que quede para evitar errores de redondeo.
        cantidad = Math.max(0, restante);
      } else {
        cantidad = Math.round((porcentaje / 100) * total);
      }
      porTemaCuenta.set(tema, cantidad);
      restante -= cantidad;
    }
  } else {
    // Reparto uniforme entre los temas presentes.
    const temas = [...porTema.keys()];
    const base = Math.floor(total / temas.length);
    const extra = total % temas.length;
    for (let i = 0; i < temas.length; i++) {
      const tema = temas[i];
      if (tema === undefined) continue;
      porTemaCuenta.set(tema, base + (i < extra ? 1 : 0));
    }
  }

  // 3) Iterar por tema y seleccionar (round-robin si faltan chunks).
  const salida: ChunkEntrada[] = [];
  for (const [tema, cantidad] of porTemaCuenta) {
    const lista = porTema.get(tema) ?? [];
    if (lista.length === 0) continue;
    for (let i = 0; i < cantidad; i++) {
      const elegido = lista[i % lista.length];
      if (elegido !== undefined) salida.push(elegido);
    }
  }

  // 4) Si el total final no llega, rellenar con cualquier chunk
  //    disponible (mantiene determinismo: orden de entrada).
  while (salida.length < total && candidatosBase.length > 0) {
    const candidatos = ordenarChunksPorValorDocente(candidatosBase);
    const idx = salida.length % candidatos.length;
    const c = candidatos[idx];
    if (c !== undefined) salida.push(c);
  }

  return salida.slice(0, total);
}

function esCaptionFigura(chunk: ChunkEntrada): boolean {
  if (chunk.contentType === 'figure_caption') return true;
  return /^Figura detectada en PDF\/Tema:/iu.test(chunk.texto.trim());
}

function ordenarChunksPorValorDocente(
  chunks: ReadonlyArray<ChunkEntrada>,
): ReadonlyArray<ChunkEntrada> {
  const puntuados = chunks
    .map((chunk, indice) => ({ chunk, indice, puntuacion: puntuarChunkDocente(chunk.texto) }))
    .sort((a, b) => b.puntuacion - a.puntuacion || a.indice - b.indice);
  const utiles = puntuados.filter((item) => item.puntuacion > -4);
  return (utiles.length > 0 ? utiles : puntuados).map((item) => item.chunk);
}

function puntuarChunkDocente(texto: string): number {
  const limpio = texto.replace(/\s+/g, ' ').trim();
  const lower = limpio.toLocaleLowerCase('es');
  let score = Math.min(4, limpio.length / 450);
  if (/\b\d+\.\s*\d+\./u.test(limpio)) score += 4;
  if (/^[a-záéíóúñ]/u.test(limpio)) score -= 12;
  if (lower.includes('ideas clave')) score += 1.5;
  if (lower.includes('introducción y objetivos') || lower.includes('introduccion y objetivos')) {
    score -= 6;
  }
  if (
    /^(índice|indice|esquema|videoclase|a fondo|entrenamiento|soluci[oó]n|test)\b/iu.test(limpio)
  ) {
    score -= 20;
  }
  if (esRecursoComplementarioNoTeorico(lower)) score -= 18;
  if (esBloqueAdministrativoDelTema(lower)) score -= 16;
  if (lower.includes('planteamiento del ejercicio') || lower.includes('desarrollo paso a paso')) {
    score -= 10;
  }
  if (
    lower.includes('al final tendremos lo siguiente') ||
    lower.includes('ejemplo de función para predecir') ||
    lower.includes('ejemplo de funcion para predecir')
  ) {
    score -= 10;
  }
  if (
    limpio.startsWith('(') ||
    lower.includes('representados con los colores') ||
    lower.includes('fuente: http') ||
    lower.includes('commons.apache.org')
  ) {
    score -= 20;
  }
  if (
    lower.includes('respuesta a la pregunta') ||
    lower.includes('respuesta del ejercicio') ||
    lower.includes('solución del ejercicio') ||
    lower.includes('solucion del ejercicio') ||
    /\bpregunta\s+\d+\b/u.test(lower)
  ) {
    score -= 12;
  }
  if (/\bfigura\s+\d+\b/iu.test(limpio) && limpio.length < 260) score -= 5;
  if (lower.includes('figura detectada en pdf/tema') || lower.includes('zona visual')) score -= 20;
  if (contarOpcionesTest(limpio) >= 3) score -= 14;
  if (/\btest\s+(?:inteligencia|tema|aprendizaje|b[uú]squeda)\b/iu.test(limpio)) score -= 10;
  if (lower.includes('accede al vídeo') || lower.includes('panopto')) score -= 5;
  if (limpio.length < 180) score -= 6;
  return score;
}

function esBloqueAdministrativoDelTema(lower: string): boolean {
  return (
    lower.includes('para estudiar este tema') ||
    lower.includes('debes completarlo con') ||
    lower.includes('disponibles en el aula virtual') ||
    lower.includes('bajo licencia cedro') ||
    lower.includes('referencias bibliográficas') ||
    lower.includes('referencias bibliograficas') ||
    lower.includes('bibliografía') ||
    lower.includes('bibliografia') ||
    lower.includes('isbn') ||
    lower.includes('a fondo') ||
    /\bp[aá]ginas?\s+\d/u.test(lower) ||
    /\bcedro\b/u.test(lower)
  );
}

function esRecursoComplementarioNoTeorico(lower: string): boolean {
  return (
    lower.includes('http://') ||
    lower.includes('https://') ||
    lower.includes('wikipedia') ||
    lower.includes('coursera') ||
    lower.includes('forbes') ||
    lower.includes('machine learning software in java') ||
    lower.includes('artículo en wikipedia') ||
    lower.includes('articulo en wikipedia') ||
    lower.includes('visión general del aprendizaje automático desde el punto de vista') ||
    lower.includes('vision general del aprendizaje automatico desde el punto de vista') ||
    lower.includes('en inglés, con subtítulos') ||
    lower.includes('en ingles, con subtitulos')
  );
}

function contarOpcionesTest(texto: string): number {
  return Array.from(texto.matchAll(/\b[A-D]\.\s+/gu)).length;
}
