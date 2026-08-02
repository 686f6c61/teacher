/**
 * @module @uni-686f6c61/teacher/commands/helpers-curso
 *
 * Helpers compartidos entre dominios de comandos (store de la
 * asignatura, taxonomía, idioma de salida, bibliografía catalogada y
 * selección de conceptos). Paso 2 del troceo de dependencias-prod.ts
 * (C6): funciones movidas tal cual.
 */
import { existsSync } from 'node:fs';
import { CODIGOS_ERROR, ErrorTipado } from '@uni-686f6c61/core';
import type {
  EntradaReferencia,
  FuenteProveedor,
  MetadataReferencia,
  TipoReferencia,
} from '@uni-686f6c61/teacher-bibliography';
import { type ChunkParaGeneracion, listarTopicsIds } from '@uni-686f6c61/teacher-kb';
import {
  abrirStoreAsignatura,
  leerIdiomaSalidaCurso,
  rutaStoreAsignatura,
} from '../lib/course-runtime.js';
import { type IdiomaSalida, idiomaSalidaDesdeValor } from '../lib/idioma-salida.js';
import { esChunkCaptionFigura } from '../lib/materiales-docentes.js';
import type { ResumenEjecucion } from './dependencias.js';

export const TIMEOUT_LAB_CLI_DEFECTO_MS = 60_000;

export function leerIdiomaSalidaEjecucion(args: Readonly<Record<string, unknown>>): IdiomaSalida {
  return idiomaSalidaDesdeValor(
    args['idiomaSalida'] ??
      args['idioma-salida'] ??
      args['language'] ??
      leerIdiomaSalidaCurso(process.cwd()),
  );
}

export function seleccionarBibliografiaExterna(
  tema: string,
  chunks: ReadonlyArray<ChunkParaGeneracion>,
  maxReferencias: number,
): ReadonlyArray<ReferenciaBibliograficaCandidata> {
  const chunksNucleo = seleccionarChunksBibliografia(tema, chunks);
  const textoTema = `${tema}\n${chunksNucleo
    .slice(0, 10)
    .map((c) => c.texto)
    .join('\n')}`;
  const perfil = normalizarTema(textoTema);
  const perfilConceptos = normalizarTema(
    extraerConceptosHeuristicosBibliografia(chunksNucleo).join('\n'),
  );
  const temaNormalizado = normalizarTema(tema);
  const puntuadas = BIBLIOGRAFIA_DOCENTE_CATALOGADA.map((candidato) => {
    let score = 0;
    let coincidenciasFuertes = 0;
    const clavesVistas = new Set<string>();
    for (const palabra of candidato.palabrasClave) {
      const clave = normalizarTema(palabra);
      if (clave.length < 3) continue;
      if (clavesVistas.has(clave)) continue;
      clavesVistas.add(clave);
      const generica = esClaveGenericaBibliografia(clave);
      if (temaNormalizado.includes(clave)) {
        score += generica ? 1 : 8;
        if (!generica) coincidenciasFuertes += 1;
      }
      if (perfilConceptos.includes(clave)) {
        score += generica ? 0 : 5;
        if (!generica) coincidenciasFuertes += 1;
      } else if (perfil.includes(clave)) {
        score += generica ? 0 : 3;
        if (!generica) coincidenciasFuertes += 1;
      }
    }
    return { candidato, score, coincidenciasFuertes };
  })
    .filter((item) => item.score >= 5 && item.coincidenciasFuertes >= 1)
    .sort(
      (a, b) =>
        b.score - a.score ||
        b.candidato.prioridad - a.candidato.prioridad ||
        a.candidato.id.localeCompare(b.candidato.id, 'es'),
    );
  const seleccion = puntuadas.map((item) => item.candidato).slice(0, maxReferencias);
  if (seleccion.length > 0) return seleccion;
  return [];
}

export function seleccionarChunksBibliografia(
  tema: string,
  chunks: ReadonlyArray<ChunkParaGeneracion>,
): ReadonlyArray<ChunkParaGeneracion> {
  const sinRuido = chunks.filter(
    (chunk) => !esChunkCaptionFigura(chunk) && !esRuidoBibliograficoInicial(chunk.texto),
  );
  const tokensTema = tokensTemaBibliografia(tema);
  const coincidentes =
    tokensTema.length > 0
      ? sinRuido.filter((chunk) => {
          const texto = normalizarTema(chunk.texto);
          return tokensTema.some((token) => texto.includes(token));
        })
      : [];
  if (coincidentes.length >= 2) return coincidentes;
  if (sinRuido.length > 0) return sinRuido;
  return chunks;
}

export function extraerConceptosBibliografia(
  chunks: ReadonlyArray<ChunkParaGeneracion>,
): ReadonlyArray<string> {
  const textoNormalizado = normalizarTema(chunks.map((c) => c.texto).join('\n'));
  const conceptosCatalogo = extraerConceptosCatalogoBibliografia(textoNormalizado);
  const conceptosHeuristicos = extraerConceptosHeuristicos(chunks)
    .map(limpiarConceptoBibliografia)
    .filter(conceptoBibliografiaValido);
  return [...conceptosCatalogo, ...conceptosHeuristicos]
    .filter(conceptoBibliografiaValido)
    .filter((concepto, indice, todos) => {
      const clave = normalizarTema(concepto);
      return todos.findIndex((otro) => normalizarTema(otro) === clave) === indice;
    });
}

function extraerConceptosHeuristicosBibliografia(
  chunks: ReadonlyArray<ChunkParaGeneracion>,
): ReadonlyArray<string> {
  return extraerConceptosHeuristicos(chunks)
    .map(limpiarConceptoBibliografia)
    .filter(conceptoBibliografiaValido);
}

function limpiarConceptoBibliografia(concepto: string): string {
  return concepto
    .replace(/\s+/gu, ' ')
    .replace(/\b(SISTEMAS EXPERTOS|DSS|MYCIN)\b/gu, (m) => m.toLocaleUpperCase('es'))
    .trim()
    .replace(/\s+(?:de|del|la|el|los|las|y|a|para|con|sobre|por)$/iu, '')
    .trim();
}

function conceptoBibliografiaValido(concepto: string): boolean {
  const clave = normalizarTema(concepto);
  if (clave.length < 4) return false;
  if (
    /^(introduccion|objetivos|la inteligencia artificial hoy en dia|los siguientes)\b/u.test(clave)
  ) {
    return false;
  }
  if (/\b\d+$/u.test(clave)) return false;
  if (
    /^(sirve|sirve para|modelado|modelado de|sistemas|sistemas de|ventajas|ventajas y|a fondo|test|tratan|historia los|uno de los|entrenamientos entrenamiento)$/u.test(
      clave,
    )
  ) {
    return false;
  }
  if (/^(uno|una|un|el|la|los|las|de|del|por|para|con|sobre)\b/u.test(clave)) return false;
  if (/\b(de|del|la|el|los|las|y|a|para|con|sobre|por)$/u.test(clave)) return false;
  return clave.split(' ').length <= 8;
}

function extraerConceptosCatalogoBibliografia(textoNormalizado: string): ReadonlyArray<string> {
  const conceptos: string[] = [];
  for (const candidato of BIBLIOGRAFIA_DOCENTE_CATALOGADA) {
    for (const palabra of candidato.palabrasClave) {
      const clave = normalizarTema(palabra);
      if (clave.length < 3 || esClaveGenericaBibliografia(clave)) continue;
      if (!textoNormalizado.includes(clave)) continue;
      conceptos.push(limpiarConceptoBibliografia(palabra));
    }
  }
  return conceptos;
}

function tokensTemaBibliografia(tema: string): ReadonlyArray<string> {
  const stop = new Set([
    'tema',
    'unidad',
    'capitulo',
    'capítulo',
    'introduccion',
    'introducción',
    'objetivos',
    'los',
    'las',
    'del',
    'de',
    'la',
    'el',
    'y',
    'a',
  ]);
  return normalizarTema(tema)
    .split(' ')
    .filter((token) => token.length > 2)
    .filter((token) => !/^\d+$/u.test(token))
    .filter((token) => !stop.has(token));
}

function esRuidoBibliograficoInicial(texto: string): boolean {
  const clave = normalizarTema(texto.slice(0, 900));
  if (/^tema\s+\d+\s+inteligencia artificial/u.test(clave)) return true;
  if (clave.startsWith('indice esquema')) return true;
  if (clave.startsWith('a fondo')) return true;
  if (clave.startsWith('test')) return true;
  if (clave.includes('videoclase') && clave.includes('ideas clave')) return true;
  return false;
}

export function etiquetaProveedor(fuente: FuenteProveedor): string {
  switch (fuente) {
    case 'crossref':
      return 'Crossref';
    case 'google-books':
      return 'Google Books';
    case 'openalex':
      return 'OpenAlex';
    case 'arxiv':
      return 'arXiv';
    case 'openlibrary':
      return 'Open Library';
    case 'cache':
      return 'caché local verificada previamente';
  }
}

export function lookupLegible(entrada: EntradaReferencia): string {
  if (entrada.doi !== undefined) return `DOI ${entrada.doi}`;
  if (entrada.isbn !== undefined) return `ISBN ${entrada.isbn}`;
  if (entrada.arxivId !== undefined) return `arXiv ${entrada.arxivId}`;
  if (entrada.titulo !== undefined) return entrada.titulo;
  return 'referencia';
}

export function deduplicarAutoresMetadata(metadata: MetadataReferencia): MetadataReferencia {
  const vistos = new Set<string>();
  const autores = metadata.autores.filter((autor) => {
    const clave = `${autor.apellido}|${autor.iniciales}`.toLocaleLowerCase('es');
    if (vistos.has(clave)) return false;
    vistos.add(clave);
    return true;
  });
  return { ...metadata, autores };
}

export async function conStore(
  asignaturaId: string,
  fn: (ctx: ReturnType<typeof abrirStoreAsignatura>) => Promise<ResumenEjecucion>,
  cwd = process.cwd(),
): Promise<ResumenEjecucion> {
  const ruta = rutaStoreAsignatura(asignaturaId, cwd);
  if (!existsSync(ruta)) {
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.KB_SOURCE_NO_ENCONTRADA,
      mensaje: `No existe el store de la asignatura ${asignaturaId}.`,
      metadatos: { asignaturaId, ruta },
    });
  }
  const ctx = abrirStoreAsignatura(asignaturaId, cwd);
  try {
    return await fn(ctx);
  } finally {
    ctx.store.cerrar();
  }
}

export function resolverTopicId(
  store: ReturnType<typeof abrirStoreAsignatura>['store'],
  tema: string,
): string | undefined {
  const ids = listarTopicsIds(store);
  if (ids.includes(tema)) return tema;
  const normalizado = normalizarTema(tema);
  const fila = store
    .conexion()
    .prepare('SELECT id, title FROM topics ORDER BY position, id')
    .all() as ReadonlyArray<{ id: string; title: string }>;
  return fila.find((t) => normalizarTema(t.title).includes(normalizado))?.id;
}

export function seleccionarChunksGrafo<T extends { readonly texto: string }>(
  chunks: ReadonlyArray<T>,
  maxChunks: number,
): ReadonlyArray<T> {
  const sinCaptions = chunks.filter(
    (chunk) => !esChunkCaptionFigura(chunk as unknown as ChunkParaGeneracion),
  );
  const candidatos = sinCaptions.length >= 3 ? sinCaptions : chunks;
  const valorados = candidatos
    .map((chunk, indice) => ({ chunk, indice, puntuacion: puntuarChunkGrafo(chunk.texto) }))
    .filter((item) => item.puntuacion > -2)
    .sort((a, b) => b.puntuacion - a.puntuacion || a.indice - b.indice)
    .slice(0, Math.max(1, maxChunks))
    .sort((a, b) => a.indice - b.indice)
    .map((item) => item.chunk);
  return valorados.length > 0 ? valorados : candidatos.slice(0, maxChunks);
}

export function esRuidoConceptual(clave: string): boolean {
  if (CONCEPTOS_RUIDO.has(clave)) return true;
  if (clave.includes('esquema') || clave.includes('videoclase')) return true;
  if (clave.includes('descripcion visual') || clave.includes('descripción visual')) return true;
  if (clave.includes('entrenamientos') || clave.includes('applications inteligencia')) return true;
  return /^(segun|estos|estas|este|esta|otro|otra|aunque|dependiendo|dicha|dicho|por|para|tambien|también|accede|fuente|figura|ideas clave|ejemplo|desarrollo|paso|acciones|actividad|laboratorio|entrega|soluci[oó]n|dentro|las siguientes|en este tema|al finalizar|objetivos|referencias|bibliograf[ií]a|editorial|ediciones|isbn|doi|test)\b/u.test(
    clave,
  );
}

export function normalizarTema(texto: string): string {
  return texto
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLocaleLowerCase('es')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

export function escaparMermaid(texto: string): string {
  return texto
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/\[/g, '&#91;')
    .replace(/\]/g, '&#93;')
    .slice(0, 80);
}

export function esClaveGenericaBibliografia(clave: string): boolean {
  return (
    clave === 'inteligencia artificial' ||
    clave === 'ingenieria del conocimiento' ||
    clave === 'conocimiento'
  );
}

export interface ReferenciaBibliograficaCandidata {
  readonly id: string;
  readonly tipoDocente:
    | 'Manual base'
    | 'Paper clásico'
    | 'Artículo de ampliación'
    | 'Libro avanzado';
  readonly prioridad: number;
  readonly entrada: EntradaReferencia;
  readonly metadataCurada: MetadataReferencia;
  readonly palabrasClave: ReadonlyArray<string>;
  readonly relevancia: string;
}

export const BIBLIOGRAFIA_DOCENTE_CATALOGADA: ReadonlyArray<ReferenciaBibliograficaCandidata> = [
  referenciaLibro({
    id: 'russell-norvig-aima',
    isbn: '9780134610993',
    titulo: 'Artificial Intelligence: A Modern Approach',
    autores: [
      autorBibliografia('Russell', 'S. J.', 'Stuart J. Russell'),
      autorBibliografia('Norvig', 'P.', 'Peter Norvig'),
    ],
    anio: 2020,
    editorial: 'Pearson',
    tipoDocente: 'Manual base',
    prioridad: 100,
    palabrasClave: [
      'inteligencia artificial',
      'búsqueda',
      'satisfacibilidad',
      'planificación',
      'juegos',
      'aprendizaje',
      'redes de neuronas',
      'representación del conocimiento',
      'sistemas expertos',
    ],
    relevancia:
      'Manual general para situar conceptos, agentes, búsqueda, razonamiento, aprendizaje y representación del conocimiento.',
  }),
  referenciaLibro({
    id: 'nilsson-new-synthesis',
    isbn: '9781558604674',
    titulo: 'Artificial Intelligence: A New Synthesis',
    autores: [autorBibliografia('Nilsson', 'N. J.', 'Nils J. Nilsson')],
    anio: 1998,
    editorial: 'Morgan Kaufmann',
    tipoDocente: 'Manual base',
    prioridad: 95,
    palabrasClave: [
      'inteligencia artificial',
      'ingeniería del conocimiento',
      'búsqueda',
      'planificación',
      'representación del conocimiento',
    ],
    relevancia:
      'Muy útil para explicar la IA clásica, el papel de la representación y la conexión entre búsqueda, planificación y razonamiento.',
  }),
  referenciaArticulo({
    id: 'newell-simon-physical-symbol',
    doi: '10.1145/360018.360022',
    titulo: 'Computer science as empirical inquiry: Symbols and search',
    autores: [
      autorBibliografia('Newell', 'A.', 'Allen Newell'),
      autorBibliografia('Simon', 'H. A.', 'Herbert A. Simon'),
    ],
    anio: 1976,
    revista: 'Communications of the ACM',
    volumen: '19',
    numero: '3',
    paginas: '113-126',
    tipoDocente: 'Paper clásico',
    prioridad: 92,
    palabrasClave: [
      'inteligencia artificial',
      'símbolos',
      'busqueda',
      'búsqueda',
      'ingeniería del conocimiento',
    ],
    relevancia:
      'Referencia clásica para discutir IA simbólica, hipótesis del sistema físico de símbolos y búsqueda como núcleo histórico de la IA.',
  }),
  referenciaArticulo({
    id: 'feigenbaum-knowledge-engineering',
    doi: '10.21236/ADA046289',
    titulo:
      'The Art of Artificial Intelligence. 1. Themes and Case Studies of Knowledge Engineering',
    autores: [autorBibliografia('Feigenbaum', 'E. A.', 'Edward A. Feigenbaum')],
    anio: 1977,
    editorial: 'Defense Technical Information Center',
    tipoDocente: 'Paper clásico',
    prioridad: 90,
    palabrasClave: [
      'ingeniería del conocimiento',
      'conocimiento',
      'sistemas expertos',
      'inteligencia artificial',
    ],
    relevancia:
      'Base histórica para explicar la ingeniería del conocimiento y el paso de técnicas generales a sistemas basados en conocimiento experto.',
  }),
  referenciaLibro({
    id: 'shortliffe-mycin',
    isbn: '9780444001795',
    titulo: 'Computer-Based Medical Consultations: MYCIN',
    autores: [autorBibliografia('Shortliffe', 'E. H.', 'Edward H. Shortliffe')],
    anio: 1976,
    editorial: 'Elsevier',
    tipoDocente: 'Libro avanzado',
    prioridad: 88,
    palabrasClave: [
      'sistemas expertos',
      'mycin',
      'diagnóstico',
      'diagnostico',
      'incertidumbre',
      'reglas',
      'factores de certeza',
    ],
    relevancia:
      'Obra original sobre MYCIN, útil para conectar reglas, incertidumbre, explicación y decisión clínica asistida.',
  }),
  referenciaLibro({
    id: 'giarratano-riley-expert-systems',
    isbn: '9780534384470',
    titulo: 'Expert Systems: Principles and Programming',
    autores: [
      autorBibliografia('Giarratano', 'J. C.', 'Joseph C. Giarratano'),
      autorBibliografia('Riley', 'G. D.', 'Gary D. Riley'),
    ],
    anio: 2005,
    editorial: 'Thomson Course Technology',
    tipoDocente: 'Manual base',
    prioridad: 86,
    palabrasClave: [
      'sistemas expertos',
      'motor de inferencia',
      'base de conocimiento',
      'reglas',
      'encadenamiento hacia adelante',
      'encadenamiento hacia atrás',
    ],
    relevancia:
      'Manual docente para explicar arquitectura de sistemas expertos, motores de inferencia y construcción de reglas.',
  }),
  referenciaLibro({
    id: 'waterman-guide-expert-systems',
    isbn: '9780201083132',
    titulo: 'A Guide to Expert Systems',
    autores: [autorBibliografia('Waterman', 'D. A.', 'Donald A. Waterman')],
    anio: 1986,
    editorial: 'Addison-Wesley',
    tipoDocente: 'Manual base',
    prioridad: 85,
    palabrasClave: [
      'sistemas expertos',
      'base de conocimiento',
      'motor de inferencia',
      'adquisición de conocimiento',
      'herramientas de sistemas expertos',
      'reglas',
    ],
    relevancia:
      'Manual clásico y muy didáctico para explicar qué es un sistema experto, cómo se construye y qué dificultades aparecen en proyectos reales.',
  }),
  referenciaLibro({
    id: 'jackson-introduction-expert-systems',
    isbn: '9780201876864',
    titulo: 'Introduction to Expert Systems',
    autores: [autorBibliografia('Jackson', 'P.', 'Peter Jackson')],
    anio: 1998,
    editorial: 'Addison-Wesley',
    tipoDocente: 'Manual base',
    prioridad: 85,
    palabrasClave: [
      'sistemas expertos',
      'reglas',
      'encadenamiento hacia adelante',
      'encadenamiento hacia atrás',
      'base de conocimiento',
      'explicación',
    ],
    relevancia:
      'Referencia docente completa para trabajar representación de conocimiento, inferencia, explicación y construcción de sistemas expertos.',
  }),
  referenciaArticulo({
    id: 'clancey-heuristic-classification',
    doi: '10.1016/0004-3702(85)90016-5',
    titulo: 'Heuristic classification',
    autores: [autorBibliografia('Clancey', 'W. J.', 'William J. Clancey')],
    anio: 1985,
    revista: 'Artificial Intelligence',
    volumen: '27',
    numero: '3',
    paginas: '289-350',
    tipoDocente: 'Paper clásico',
    prioridad: 84,
    palabrasClave: [
      'sistemas expertos',
      'clasificación heurística',
      'diagnóstico',
      'reglas',
      'abstracción',
      'refinamiento',
    ],
    relevancia:
      'Artículo útil para analizar cómo muchos sistemas expertos transforman datos en hipótesis mediante abstracción, asociación heurística y refinamiento.',
  }),
  referenciaArticulo({
    id: 'davis-shrobe-szolovits-knowledge-representation',
    doi: '10.1609/aimag.v14i1.1029',
    titulo: 'What Is a Knowledge Representation?',
    autores: [
      autorBibliografia('Davis', 'R.', 'Randall Davis'),
      autorBibliografia('Shrobe', 'H.', 'Howard Shrobe'),
      autorBibliografia('Szolovits', 'P.', 'Peter Szolovits'),
    ],
    anio: 1993,
    revista: 'AI Magazine',
    volumen: '14',
    numero: '1',
    paginas: '17-33',
    tipoDocente: 'Artículo de ampliación',
    prioridad: 83,
    palabrasClave: [
      'representación del conocimiento',
      'sistemas expertos',
      'base de conocimiento',
      'razonamiento',
      'ingeniería del conocimiento',
    ],
    relevancia:
      'Lectura excelente para profundizar en qué significa representar conocimiento y por qué esa decisión condiciona el razonamiento de un sistema experto.',
  }),
  referenciaArticulo({
    id: 'sprague-dss-framework',
    doi: '10.2307/248957',
    titulo: 'A Framework for the Development of Decision Support Systems',
    autores: [autorBibliografia('Sprague', 'R. H.', 'Ralph H. Sprague Jr.')],
    anio: 1980,
    revista: 'MIS Quarterly',
    volumen: '4',
    numero: '4',
    paginas: '1-26',
    tipoDocente: 'Paper clásico',
    prioridad: 86,
    palabrasClave: [
      'dss',
      'sistemas de soporte a la decisión',
      'decision support systems',
      'toma de decisiones',
      'sistemas de decisión',
    ],
    relevancia:
      'Artículo clásico para explicar qué distingue a un DSS, sus componentes y el enfoque de desarrollo evolutivo.',
  }),
  referenciaLibro({
    id: 'keen-scott-morton-dss',
    isbn: '9780201036671',
    titulo: 'Decision Support Systems: An Organizational Perspective',
    autores: [
      autorBibliografia('Keen', 'P. G. W.', 'Peter G. W. Keen'),
      autorBibliografia('Scott Morton', 'M. S.', 'Michael S. Scott Morton'),
    ],
    anio: 1978,
    editorial: 'Addison-Wesley',
    tipoDocente: 'Libro avanzado',
    prioridad: 84,
    palabrasClave: [
      'dss',
      'sistemas de soporte a la decisión',
      'decision support systems',
      'toma de decisiones',
      'organización',
      'organizacion',
    ],
    relevancia:
      'Referencia clásica para discutir DSS desde la toma de decisiones organizativa y el uso de modelos y datos.',
  }),
  referenciaLibro({
    id: 'turban-aronson-liang-dss-intelligent-systems',
    isbn: '9780130461063',
    titulo: 'Decision Support Systems and Intelligent Systems',
    autores: [
      autorBibliografia('Turban', 'E.', 'Efraim Turban'),
      autorBibliografia('Aronson', 'J. E.', 'Jay E. Aronson'),
      autorBibliografia('Liang', 'T.-P.', 'Ting-Peng Liang'),
    ],
    anio: 2004,
    editorial: 'Prentice Hall',
    tipoDocente: 'Manual base',
    prioridad: 83,
    palabrasClave: [
      'dss',
      'decision support systems',
      'sistemas de soporte a la decisión',
      'intelligent systems',
      'toma de decisiones',
      'sistemas inteligentes',
    ],
    relevancia:
      'Manual docente para conectar DSS, sistemas inteligentes, modelos, datos y apoyo a decisiones en organizaciones.',
  }),
  referenciaArticulo({
    id: 'hart-nilsson-raphael-astar',
    doi: '10.1109/TSSC.1968.300136',
    titulo: 'A Formal Basis for the Heuristic Determination of Minimum Cost Paths',
    autores: [
      autorBibliografia('Hart', 'P. E.', 'Peter E. Hart'),
      autorBibliografia('Nilsson', 'N. J.', 'Nils J. Nilsson'),
      autorBibliografia('Raphael', 'B.', 'Bertram Raphael'),
    ],
    anio: 1968,
    revista: 'IEEE Transactions on Systems Science and Cybernetics',
    volumen: '4',
    numero: '2',
    paginas: '100-107',
    tipoDocente: 'Paper clásico',
    prioridad: 88,
    palabrasClave: ['búsqueda', 'busqueda', 'heurística', 'heuristica', 'a*', 'coste mínimo'],
    relevancia:
      'Referencia original de A*, adecuada para prácticas de búsqueda heurística y comparación de optimalidad/eficiencia.',
  }),
  referenciaArticulo({
    id: 'cook-complexity-theorem-proving',
    doi: '10.1145/800157.805047',
    titulo: 'The complexity of theorem-proving procedures',
    autores: [autorBibliografia('Cook', 'S. A.', 'Stephen A. Cook')],
    anio: 1971,
    conferencia: 'Proceedings of the Third Annual ACM Symposium on Theory of Computing',
    paginas: '151-158',
    tipoDocente: 'Paper clásico',
    prioridad: 86,
    palabrasClave: ['satisfacibilidad', 'sat', 'boolean', 'booleana', 'complejidad', 'np-completo'],
    relevancia:
      'Lectura fundamental para contextualizar SAT, NP-completitud y el salto entre formulación lógica y coste computacional.',
  }),
  referenciaLibro({
    id: 'dechter-constraint-processing',
    isbn: '9781558608900',
    titulo: 'Constraint Processing',
    autores: [autorBibliografia('Dechter', 'R.', 'Rina Dechter')],
    anio: 2003,
    editorial: 'Morgan Kaufmann',
    tipoDocente: 'Libro avanzado',
    prioridad: 84,
    palabrasClave: ['restricciones', 'csp', 'satisfacción de restricciones', 'satisfacibilidad'],
    relevancia:
      'Libro de referencia para CSP: modelado, consistencia, propagación y búsqueda con restricciones.',
  }),
  referenciaArticulo({
    id: 'fikes-nilsson-strips',
    doi: '10.1016/0004-3702(71)90010-5',
    titulo: 'STRIPS: A new approach to the application of theorem proving to problem solving',
    autores: [
      autorBibliografia('Fikes', 'R. E.', 'Richard E. Fikes'),
      autorBibliografia('Nilsson', 'N. J.', 'Nils J. Nilsson'),
    ],
    anio: 1971,
    revista: 'Artificial Intelligence',
    volumen: '2',
    paginas: '189-208',
    tipoDocente: 'Paper clásico',
    prioridad: 84,
    palabrasClave: ['planificación', 'planificacion', 'strips', 'pddl', 'acciones'],
    relevancia:
      'Punto de partida clásico para planificación automática basada en operadores, precondiciones y efectos.',
  }),
  referenciaLibro({
    id: 'ghallab-automated-planning',
    isbn: '9781558608566',
    titulo: 'Automated Planning: Theory and Practice',
    autores: [
      autorBibliografia('Ghallab', 'M.', 'Malik Ghallab'),
      autorBibliografia('Nau', 'D.', 'Dana Nau'),
      autorBibliografia('Traverso', 'P.', 'Paolo Traverso'),
    ],
    anio: 2004,
    editorial: 'Morgan Kaufmann',
    tipoDocente: 'Libro avanzado',
    prioridad: 82,
    palabrasClave: ['planificación', 'planificacion', 'pddl', 'grafos de planificación'],
    relevancia:
      'Manual completo para pasar de la formulación de problemas de planificación a algoritmos y lenguajes de modelado.',
  }),
  referenciaArticulo({
    id: 'shannon-chess',
    doi: '10.1080/14786445008521796',
    titulo: 'Programming a computer for playing chess',
    autores: [autorBibliografia('Shannon', 'C. E.', 'Claude E. Shannon')],
    anio: 1950,
    revista: 'The London, Edinburgh, and Dublin Philosophical Magazine and Journal of Science',
    volumen: '41',
    numero: '314',
    paginas: '256-275',
    tipoDocente: 'Paper clásico',
    prioridad: 82,
    palabrasClave: ['juegos', 'minimax', 'ajedrez', 'poda alfa beta', 'alfa beta'],
    relevancia:
      'Clásico para introducir juego adversarial, evaluación heurística y profundidad de búsqueda.',
  }),
  referenciaLibro({
    id: 'sutton-barto-rl',
    isbn: '9780262039246',
    titulo: 'Reinforcement Learning: An Introduction',
    autores: [
      autorBibliografia('Sutton', 'R. S.', 'Richard S. Sutton'),
      autorBibliografia('Barto', 'A. G.', 'Andrew G. Barto'),
    ],
    anio: 2018,
    editorial: 'The MIT Press',
    tipoDocente: 'Libro avanzado',
    prioridad: 78,
    palabrasClave: ['aprendizaje por refuerzo', 'juegos', 'recompensa', 'política'],
    relevancia:
      'Referencia de ampliación para conectar juegos, agentes y aprendizaje por refuerzo.',
  }),
  referenciaLibro({
    id: 'bishop-prml',
    isbn: '9780387310732',
    titulo: 'Pattern Recognition and Machine Learning',
    autores: [autorBibliografia('Bishop', 'C. M.', 'Christopher M. Bishop')],
    anio: 2006,
    editorial: 'Springer',
    tipoDocente: 'Libro avanzado',
    prioridad: 84,
    palabrasClave: [
      'aprendizaje supervisado',
      'aprendizaje no supervisado',
      'clasificación',
      'regresión',
      'redes de neuronas',
      'modelos probabilísticos',
    ],
    relevancia:
      'Texto sólido para clasificación, regresión, modelos probabilísticos y fundamentos de aprendizaje automático.',
  }),
  referenciaLibro({
    id: 'mitchell-machine-learning',
    isbn: '9780070428072',
    titulo: 'Machine Learning',
    autores: [autorBibliografia('Mitchell', 'T. M.', 'Tom M. Mitchell')],
    anio: 1997,
    editorial: 'McGraw-Hill',
    tipoDocente: 'Manual base',
    prioridad: 83,
    palabrasClave: [
      'aprendizaje supervisado',
      'aprendizaje automático',
      'clasificación',
      'árboles de decisión',
      'regresión',
    ],
    relevancia:
      'Manual clásico y didáctico para introducir aprendizaje supervisado, árboles de decisión, evaluación y sesgo inductivo.',
  }),
  referenciaLibro({
    id: 'murphy-probabilistic-ml',
    isbn: '9780262018029',
    titulo: 'Machine Learning: A Probabilistic Perspective',
    autores: [autorBibliografia('Murphy', 'K. P.', 'Kevin P. Murphy')],
    anio: 2012,
    editorial: 'The MIT Press',
    tipoDocente: 'Libro avanzado',
    prioridad: 81,
    palabrasClave: [
      'aprendizaje supervisado',
      'aprendizaje automático',
      'clasificación',
      'regresión',
      'modelos probabilísticos',
    ],
    relevancia:
      'Ampliación rigurosa para relacionar clasificación y regresión con inferencia probabilística.',
  }),
  referenciaLibro({
    id: 'hastie-elements',
    isbn: '9780387848570',
    titulo: 'The Elements of Statistical Learning: Data Mining, Inference, and Prediction',
    autores: [
      autorBibliografia('Hastie', 'T.', 'Trevor Hastie'),
      autorBibliografia('Tibshirani', 'R.', 'Robert Tibshirani'),
      autorBibliografia('Friedman', 'J.', 'Jerome Friedman'),
    ],
    anio: 2009,
    editorial: 'Springer',
    tipoDocente: 'Libro avanzado',
    prioridad: 82,
    palabrasClave: [
      'aprendizaje supervisado',
      'clasificación',
      'regresión',
      'minería de datos',
      'aprendizaje no supervisado',
    ],
    relevancia:
      'Ampliación matemática para modelos supervisados, validación, regularización y minería de datos.',
  }),
  referenciaArticulo({
    id: 'jain-data-clustering',
    doi: '10.1016/j.patrec.2009.09.011',
    titulo: 'Data clustering: 50 years beyond K-means',
    autores: [autorBibliografia('Jain', 'A. K.', 'Anil K. Jain')],
    anio: 2010,
    revista: 'Pattern Recognition Letters',
    volumen: '31',
    numero: '8',
    paginas: '651-666',
    tipoDocente: 'Artículo de ampliación',
    prioridad: 80,
    palabrasClave: ['aprendizaje no supervisado', 'clustering', 'k-means', 'agrupamiento'],
    relevancia:
      'Muy útil para explicar clustering más allá de K-means y discutir evaluación/limitaciones.',
  }),
  referenciaArticulo({
    id: 'rumelhart-backprop',
    doi: '10.1038/323533a0',
    titulo: 'Learning representations by back-propagating errors',
    autores: [
      autorBibliografia('Rumelhart', 'D. E.', 'David E. Rumelhart'),
      autorBibliografia('Hinton', 'G. E.', 'Geoffrey E. Hinton'),
      autorBibliografia('Williams', 'R. J.', 'Ronald J. Williams'),
    ],
    anio: 1986,
    revista: 'Nature',
    volumen: '323',
    paginas: '533-536',
    tipoDocente: 'Paper clásico',
    prioridad: 84,
    palabrasClave: ['redes de neuronas', 'redes neuronales', 'retropropagación', 'perceptrón'],
    relevancia:
      'Referencia clásica para explicar retropropagación y aprendizaje de representaciones en redes neuronales.',
  }),
  referenciaLibro({
    id: 'goodfellow-deep-learning',
    isbn: '9780262035613',
    titulo: 'Deep Learning',
    autores: [
      autorBibliografia('Goodfellow', 'I.', 'Ian Goodfellow'),
      autorBibliografia('Bengio', 'Y.', 'Yoshua Bengio'),
      autorBibliografia('Courville', 'A.', 'Aaron Courville'),
    ],
    anio: 2016,
    editorial: 'The MIT Press',
    tipoDocente: 'Libro avanzado',
    prioridad: 82,
    palabrasClave: [
      'redes de neuronas',
      'redes neuronales',
      'deep learning',
      'aprendizaje profundo',
    ],
    relevancia:
      'Manual moderno para profundizar en redes profundas, optimización y arquitecturas neuronales.',
  }),
  referenciaArticulo({
    id: 'berners-lee-semantic-web',
    doi: '10.1038/scientificamerican0501-34',
    titulo: 'The Semantic Web',
    autores: [
      autorBibliografia('Berners-Lee', 'T.', 'Tim Berners-Lee'),
      autorBibliografia('Hendler', 'J.', 'James Hendler'),
      autorBibliografia('Lassila', 'O.', 'Ora Lassila'),
    ],
    anio: 2001,
    revista: 'Scientific American',
    volumen: '284',
    numero: '5',
    paginas: '34-43',
    tipoDocente: 'Paper clásico',
    prioridad: 84,
    palabrasClave: [
      'web semántica',
      'web semantica',
      'rdf',
      'ontologías',
      'representación del conocimiento',
    ],
    relevancia:
      'Texto fundacional para introducir Web Semántica, datos enlazados y representación explícita de significado.',
  }),
  referenciaArticulo({
    id: 'gruber-ontology',
    doi: '10.1006/knac.1993.1008',
    titulo: 'A translation approach to portable ontology specifications',
    autores: [autorBibliografia('Gruber', 'T. R.', 'Thomas R. Gruber')],
    anio: 1993,
    revista: 'Knowledge Acquisition',
    volumen: '5',
    numero: '2',
    paginas: '199-220',
    tipoDocente: 'Paper clásico',
    prioridad: 82,
    palabrasClave: [
      'ontologías',
      'ontologias',
      'ingeniería del conocimiento',
      'representación del conocimiento',
      'redes semánticas',
      'web semántica',
    ],
    relevancia:
      'Referencia clásica para definir ontologías y conectar representación formal con reutilización de conocimiento.',
  }),
  referenciaLibro({
    id: 'allemang-hendler-working-ontologist',
    isbn: '9780123859655',
    titulo: 'Semantic Web for the Working Ontologist: Effective Modeling in RDFS and OWL',
    autores: [
      autorBibliografia('Allemang', 'D.', 'Dean Allemang'),
      autorBibliografia('Hendler', 'J.', 'James Hendler'),
    ],
    anio: 2011,
    editorial: 'Morgan Kaufmann',
    tipoDocente: 'Manual base',
    prioridad: 83,
    palabrasClave: [
      'web semántica',
      'web semantica',
      'rdf',
      'rdfs',
      'owl',
      'ontologías',
      'ontologias',
      'linked data',
    ],
    relevancia:
      'Manual práctico para modelar datos semánticos con RDF, RDFS y OWL mediante ejemplos aplicables en clase.',
  }),
  referenciaLibro({
    id: 'antoniou-van-harmelen-semantic-web-primer',
    isbn: '9780262018289',
    titulo: 'A Semantic Web Primer',
    autores: [
      autorBibliografia('Antoniou', 'G.', 'Grigoris Antoniou'),
      autorBibliografia('Van Harmelen', 'F.', 'Frank van Harmelen'),
    ],
    anio: 2012,
    editorial: 'The MIT Press',
    tipoDocente: 'Manual base',
    prioridad: 82,
    palabrasClave: [
      'web semántica',
      'web semantica',
      'rdf',
      'rdfs',
      'owl',
      'ontologías',
      'ontologias',
      'sparql',
    ],
    relevancia:
      'Introducción docente completa para conectar RDF, RDFS, OWL, reglas, consultas y aplicaciones de Web Semántica.',
  }),
  referenciaLibro({
    id: 'hitzler-kroetzsch-rudolph-foundations-semantic-web',
    isbn: '9781420090505',
    titulo: 'Foundations of Semantic Web Technologies',
    autores: [
      autorBibliografia('Hitzler', 'P.', 'Pascal Hitzler'),
      autorBibliografia('Krötzsch', 'M.', 'Markus Krötzsch'),
      autorBibliografia('Rudolph', 'S.', 'Sebastian Rudolph'),
    ],
    anio: 2010,
    editorial: 'Chapman & Hall/CRC',
    tipoDocente: 'Libro avanzado',
    prioridad: 81,
    palabrasClave: [
      'web semántica',
      'web semantica',
      'rdf',
      'rdfs',
      'owl',
      'ontologías',
      'razonamiento',
      'inferencias',
    ],
    relevancia:
      'Texto riguroso para profundizar en semántica formal, RDF, OWL y razonamiento automático.',
  }),
  referenciaLibro({
    id: 'heath-bizer-linked-data',
    isbn: '9781608454303',
    titulo: 'Linked Data: Evolving the Web into a Global Data Space',
    autores: [
      autorBibliografia('Heath', 'T.', 'Tom Heath'),
      autorBibliografia('Bizer', 'C.', 'Christian Bizer'),
    ],
    anio: 2011,
    editorial: 'Morgan & Claypool Publishers',
    tipoDocente: 'Manual base',
    prioridad: 80,
    palabrasClave: [
      'linked data',
      'datos enlazados',
      'web semántica',
      'web semantica',
      'rdf',
      'uris',
      'uri',
    ],
    relevancia:
      'Referencia directa para explicar principios de Linked Data, publicación de datos y reutilización de URIs.',
  }),
  referenciaArticulo({
    id: 'bizer-heath-berners-lee-linked-data-story',
    doi: '10.4018/jswis.2009081901',
    titulo: 'Linked Data - The Story So Far',
    autores: [
      autorBibliografia('Bizer', 'C.', 'Christian Bizer'),
      autorBibliografia('Heath', 'T.', 'Tom Heath'),
      autorBibliografia('Berners-Lee', 'T.', 'Tim Berners-Lee'),
    ],
    anio: 2009,
    revista: 'International Journal on Semantic Web and Information Systems',
    volumen: '5',
    numero: '3',
    paginas: '1-22',
    tipoDocente: 'Paper clásico',
    prioridad: 79,
    palabrasClave: [
      'linked data',
      'datos enlazados',
      'web semántica',
      'web semantica',
      'rdf',
      'uris',
    ],
    relevancia:
      'Artículo clásico para discutir la evolución de Linked Data, sus principios técnicos y su impacto en la Web de Datos.',
  }),
  referenciaArticulo({
    id: 'hogan-knowledge-graphs',
    doi: '10.1145/3447772',
    titulo: 'Knowledge Graphs',
    autores: [
      autorBibliografia('Hogan', 'A.', 'Aidan Hogan'),
      autorBibliografia('Blomqvist', 'E.', 'Eva Blomqvist'),
      autorBibliografia('Cochez', 'M.', 'Michael Cochez'),
      autorBibliografia("d'Amato", 'C.', "Claudia d'Amato"),
      autorBibliografia('de Melo', 'G.', 'Gerard de Melo'),
    ],
    anio: 2021,
    revista: 'ACM Computing Surveys',
    volumen: '54',
    numero: '4',
    paginas: '1-37',
    tipoDocente: 'Artículo de ampliación',
    prioridad: 78,
    palabrasClave: [
      'grafos de conocimiento',
      'knowledge graphs',
      'web semántica',
      'web semantica',
      'rdf',
      'ontologías',
      'linked data',
    ],
    relevancia:
      'Panorámica moderna para conectar Web Semántica, grafos de conocimiento, esquemas, identidad, consulta y validación.',
  }),
  referenciaLibro({
    id: 'baader-description-logic-handbook',
    isbn: '9780521876254',
    titulo: 'The Description Logic Handbook: Theory, Implementation, and Applications',
    autores: [
      autorBibliografia('Baader', 'F.', 'Franz Baader'),
      autorBibliografia('Calvanese', 'D.', 'Diego Calvanese'),
      autorBibliografia('McGuinness', 'D. L.', 'Deborah L. McGuinness'),
      autorBibliografia('Nardi', 'D.', 'Daniele Nardi'),
      autorBibliografia('Patel-Schneider', 'P. F.', 'Peter F. Patel-Schneider'),
    ],
    anio: 2007,
    editorial: 'Cambridge University Press',
    tipoDocente: 'Libro avanzado',
    prioridad: 77,
    palabrasClave: [
      'lógicas descriptivas',
      'logicas descriptivas',
      'description logics',
      'owl',
      'ontologías',
      'ontologias',
      'razonamiento',
      'representación del conocimiento',
    ],
    relevancia:
      'Base formal para comprender por qué OWL se apoya en lógicas descriptivas y qué significa razonamiento decidible.',
  }),
  referenciaLibro({
    id: 'staab-studer-handbook-ontologies',
    isbn: '9783540709992',
    titulo: 'Handbook on Ontologies',
    autores: [
      autorBibliografia('Staab', 'S.', 'Steffen Staab'),
      autorBibliografia('Studer', 'R.', 'Rudi Studer'),
    ],
    anio: 2009,
    editorial: 'Springer',
    tipoDocente: 'Libro avanzado',
    prioridad: 76,
    palabrasClave: [
      'ontologías',
      'ontologias',
      'ingeniería ontológica',
      'web semántica',
      'representación del conocimiento',
      'rdf',
      'owl',
    ],
    relevancia:
      'Compendio útil para ampliar ingeniería ontológica, métodos, lenguajes, infraestructura y aplicaciones.',
  }),
  referenciaLibro({
    id: 'euzenat-shvaiko-ontology-matching',
    isbn: '9783642387203',
    titulo: 'Ontology Matching',
    autores: [
      autorBibliografia('Euzenat', 'J.', 'Jérôme Euzenat'),
      autorBibliografia('Shvaiko', 'P.', 'Pavel Shvaiko'),
    ],
    anio: 2013,
    editorial: 'Springer',
    tipoDocente: 'Libro avanzado',
    prioridad: 75,
    palabrasClave: [
      'ontology matching',
      'alineamiento de ontologías',
      'ontologías',
      'ontologias',
      'interoperabilidad semántica',
      'web semántica',
    ],
    relevancia:
      'Lectura para profundizar en interoperabilidad semántica y problemas reales al combinar ontologías de distintas fuentes.',
  }),
  referenciaLibro({
    id: 'van-harmelen-lifschitz-porter-kr-handbook',
    isbn: '9780444522115',
    titulo: 'Handbook of Knowledge Representation',
    autores: [
      autorBibliografia('Van Harmelen', 'F.', 'Frank van Harmelen'),
      autorBibliografia('Lifschitz', 'V.', 'Vladimir Lifschitz'),
      autorBibliografia('Porter', 'B.', 'Bruce Porter'),
    ],
    anio: 2008,
    editorial: 'Elsevier',
    tipoDocente: 'Libro avanzado',
    prioridad: 74,
    palabrasClave: [
      'representación del conocimiento',
      'representacion del conocimiento',
      'razonamiento',
      'ontologías',
      'ontologias',
      'lógica',
      'web semántica',
    ],
    relevancia:
      'Obra de referencia para conectar representación del conocimiento, lógica, razonamiento y modelos semánticos.',
  }),
  referenciaLibro({
    id: 'buchanan-shortliffe-mycin',
    isbn: '9780201101720',
    titulo:
      'Rule-Based Expert Systems: The MYCIN Experiments of the Stanford Heuristic Programming Project',
    autores: [
      autorBibliografia('Buchanan', 'B. G.', 'Bruce G. Buchanan'),
      autorBibliografia('Shortliffe', 'E. H.', 'Edward H. Shortliffe'),
    ],
    anio: 1984,
    editorial: 'Addison-Wesley',
    tipoDocente: 'Libro avanzado',
    prioridad: 82,
    palabrasClave: ['sistemas expertos', 'mycin', 'reglas', 'dss', 'decisión', 'decision support'],
    relevancia:
      'Caso de referencia para explicar sistemas expertos basados en reglas, adquisición de conocimiento y evaluación.',
  }),
];

export function extraerConceptosHeuristicos(
  chunks: ReadonlyArray<{ readonly texto: string }>,
  maxConceptos = 14,
): ReadonlyArray<string> {
  const texto = chunks.map((c) => c.texto).join(' ');
  const vistos = new Set<string>();
  const out: string[] = [];
  const agregar = (candidato: string) => {
    if (out.length >= maxConceptos) return;
    const limpio = limpiarConceptoGrafo(candidato);
    const clave = normalizarTema(limpio);
    if (!esConceptoGrafoValido(limpio, clave) || vistos.has(clave)) return;
    vistos.add(clave);
    out.push(limpio);
  };
  for (const match of texto.matchAll(patronTerminosDocentesProfundos())) {
    agregar(match[1] ?? '');
  }
  for (const match of texto.matchAll(/\b\d+\.\s*\d+\.\s*([A-ZÁÉÍÓÚÑ][^.:]{6,90})/gu)) {
    agregar(match[1] ?? '');
  }
  for (const match of texto.matchAll(/\b([A-ZÁÉÍÓÚÑ][\p{L}ÁÉÍÓÚáéíóúñÑ ]{5,80}):/gu)) {
    agregar(match[1] ?? '');
  }
  if (out.length < 8) {
    const candidatos =
      texto.match(/\b[A-ZÁÉÍÓÚÑ][\p{L}\p{N}]{3,}(?:\s+[A-ZÁÉÍÓÚÑ]?\p{L}{3,}){0,2}/gu) ?? [];
    for (const candidato of candidatos) {
      agregar(candidato);
      if (out.length >= maxConceptos) break;
    }
  }
  return out.length > 0 ? out : ['Conceptos principales', 'Aplicaciones', 'Limitaciones'];
}

export function puntuarChunkGrafo(texto: string): number {
  const limpio = texto.replace(/\s+/g, ' ').trim();
  const lower = limpio.toLocaleLowerCase('es');
  let score = Math.min(4, limpio.length / 450);
  if (/\b\d+\.\s*\d+\./u.test(limpio)) score += 4;
  if (lower.includes('ideas clave')) score += 1.5;
  if (/^(índice|esquema|videoclase|entrenamiento|solución|a fondo)\b/iu.test(limpio)) score -= 8;
  if (lower.includes('accede al vídeo') || lower.includes('panopto')) score -= 5;
  if (lower.includes(' entrenamientos ') || lower.includes(' a fondo ')) score -= 12;
  if (/https?:\/\//u.test(limpio) || /\b[A-ZÁÉÍÓÚÑ][\p{L}.'-]+,\s*[A-Z]\./u.test(limpio)) {
    score -= 8;
  }
  if (lower.includes('para estudiar este tema') || lower.includes('debes completarlo')) score -= 12;
  if (lower.includes('licencia cedro') || lower.includes('disponibles en el aula virtual')) {
    score -= 12;
  }
  if (/^\s*\d{1,2}\.\s*[¿?]/u.test(limpio) || /\bA\.\s+.+\bB\.\s+.+\bC\.\s+/u.test(limpio)) {
    score -= 12;
  }
  if (
    lower.includes('planteamiento del ejercicio') ||
    lower.includes('solucion regla') ||
    lower.includes('solución regla') ||
    lower.includes('solucion la solucion') ||
    lower.includes('solución la solución') ||
    lower.includes('cargar o reemplazar bateria') ||
    lower.includes('cargar o reemplazar batería') ||
    /\bsoluci[oó]n\s+regla\s+\d+/u.test(lower)
  ) {
    score -= 10;
  }
  if (lower.includes('índice esquema') || lower.includes('indice esquema')) score -= 10;
  if (lower.includes('esquema videoclases')) score -= 10;
  return score;
}

export function esConceptoGrafoValido(concepto: string, clave = normalizarTema(concepto)): boolean {
  if (clave.length < 4 || clave.length > 80 || esRuidoConceptual(clave)) return false;
  if (/^\d+$/u.test(clave)) return false;
  if (/^(uno|una|un|el|la|los|las|de|del|por|para|con|sobre|mediante|al|en)\b/u.test(clave)) {
    return false;
  }
  if (/\b(de|del|la|el|los|las|y|a|para|con|sobre|por|en)$/u.test(clave)) return false;
  const palabras = clave.split(/\s+/u).filter(Boolean);
  if (palabras.length > 8) return false;
  if (palabras.length === 1 && (clave.length < 4 || /(?:ar|er|ir)$/u.test(clave))) return false;
  return true;
}

export const CONCEPTOS_RUIDO: ReadonlySet<string> = new Set([
  'tema',
  'indice',
  'esquema',
  'videoclase',
  'videoclases',
  'ideas clave',
  'en particular trataremos',
  'programa',
  'entrenamiento',
  'entrenamientos',
  'figura',
  'fuente',
  'wikipedia',
  'bibliografia',
  'bibliografía',
  'barcelona',
  'madrid',
  'valencia',
  'sevilla',
  'zaragoza',
  'españa',
  'spain',
  'editorial',
  'ediciones',
  'universitat',
  'universidad',
  'uoc',
  'gironés',
  'girones',
  'casas',
  'minguillón',
  'minguillon',
  'introduccion y objetivos',
  'introducción y objetivos',
  'introduccion y',
  'introducción y',
  'introduccion',
  'introducción',
  'uno de los',
  'dss por',
  'tratan de',
  'historia los',
  'realizado por',
  'base de',
  'motor de',
  'metodo de',
  'método de',
  'mediante la',
  'mediante el',
  'croa y',
  'ventajas y',
  'hoy en',
  'ejemplo',
  'paso',
  'solucion',
  'solución',
  'test',
  'datos',
  'sistemas',
  'aprendizaje',
  'como',
  'cuando',
  'donde',
  'volvamos',
  'resumiendo',
  'generalmente',
  'linear',
  'cual',
  'cuál',
  'reducir',
  'clasificar',
  'clasificar datos',
  'algoritmo simplificado',
  'solo',
  'funciona exclusivamente con',
  'optimizar algoritmos',
  'test inteligencia artificial',
  'encontrar los valores',
  'como cambia',
  'cómo cambia',
  'precisamente',
  'algunas',
  'algunas de las mas importantes son',
  'algunas de las más importantes son',
  'finalmente',
  'en resumen',
  'descripcion visual',
  'descripción visual',
  'entrenamientos entrenamiento',
  'entrenamientos entrenamientos entrenamiento',
  'entrenamientos test',
  'applications inteligencia',
  'dando lugar esta',
  'supongamos que',
  'ilustramos entonces',
  'quien',
  'quién',
]);

export function autorBibliografia(
  apellido: string,
  iniciales: string,
  nombreCompleto: string,
): MetadataReferencia['autores'][number] {
  return { apellido, iniciales, nombreCompleto };
}

export function limpiarConceptoGrafo(texto: string): string {
  let limpio = texto.replace(/\s+/g, ' ').trim();
  limpio = limpio
    .replace(
      /\b(Para estudiar|El aprendizaje|En aprendizaje|Hasta ahora|Como hemos|Dentro del|Las siguientes)\b.*$/u,
      '',
    )
    .replace(/\b(En este|La IA es|Según|Aunque|Sin embargo|Desde el punto|Por otro)\b.*$/u, '')
    .replace(/\b(para que|ya que|como producto)\b.*$/u, '')
    .replace(/^Introducci[oó]n\s+(?:al|a la)\s+/u, '')
    .replace(/[.;,]$/u, '')
    .trim();
  if (limpio.length > 56)
    limpio = limpio
      .slice(0, 56)
      .replace(/\s+\S*$/u, '')
      .trim();
  if (/^[a-záéíóúñ]/u.test(limpio)) {
    limpio = `${limpio.charAt(0).toLocaleUpperCase('es')}${limpio.slice(1)}`;
  }
  return limpio;
}

export function patronTerminosDocentesProfundos(): RegExp {
  return /\b([\p{Lu}ÁÉÍÓÚÑ][\p{L}ÁÉÍÓÚáéíóúñÑ]{2,}(?:\s+(?:de|del|la|las|el|los|y|en|con|para|por|a|[\p{Lu}ÁÉÍÓÚÑ][\p{L}ÁÉÍÓÚáéíóúñÑ]{2,})){1,7})\b/gu;
}

export function referenciaArticulo(args: {
  readonly id: string;
  readonly doi: string;
  readonly titulo: string;
  readonly autores: MetadataReferencia['autores'];
  readonly anio: number;
  readonly revista?: string;
  readonly volumen?: string;
  readonly numero?: string;
  readonly paginas?: string;
  readonly editorial?: string;
  readonly conferencia?: string;
  readonly tipoDocente: ReferenciaBibliograficaCandidata['tipoDocente'];
  readonly prioridad: number;
  readonly palabrasClave: ReadonlyArray<string>;
  readonly relevancia: string;
}): ReferenciaBibliograficaCandidata {
  const tipo: TipoReferencia = args.conferencia !== undefined ? 'conference' : 'article';
  return {
    id: args.id,
    tipoDocente: args.tipoDocente,
    prioridad: args.prioridad,
    entrada: { doi: args.doi },
    metadataCurada: {
      tipo,
      titulo: args.titulo,
      autores: args.autores,
      anio: args.anio,
      doi: args.doi,
      ...(args.revista !== undefined ? { revista: args.revista } : {}),
      ...(args.volumen !== undefined ? { volumen: args.volumen } : {}),
      ...(args.numero !== undefined ? { numero: args.numero } : {}),
      ...(args.paginas !== undefined ? { paginas: args.paginas } : {}),
      ...(args.editorial !== undefined ? { editorial: args.editorial } : {}),
      ...(args.conferencia !== undefined ? { conferencia: args.conferencia } : {}),
    },
    palabrasClave: args.palabrasClave,
    relevancia: args.relevancia,
  };
}

export function referenciaLibro(args: {
  readonly id: string;
  readonly isbn: string;
  readonly titulo: string;
  readonly autores: MetadataReferencia['autores'];
  readonly anio: number;
  readonly editorial: string;
  readonly tipoDocente: ReferenciaBibliograficaCandidata['tipoDocente'];
  readonly prioridad: number;
  readonly palabrasClave: ReadonlyArray<string>;
  readonly relevancia: string;
}): ReferenciaBibliograficaCandidata {
  return {
    id: args.id,
    tipoDocente: args.tipoDocente,
    prioridad: args.prioridad,
    entrada: { isbn: args.isbn },
    metadataCurada: {
      tipo: 'book',
      titulo: args.titulo,
      autores: args.autores,
      anio: args.anio,
      isbn: args.isbn,
      editorial: args.editorial,
    },
    palabrasClave: args.palabrasClave,
    relevancia: args.relevancia,
  };
}

/**
 * Extrae las referencias bibliográficas que el PROPIO temario cita
 * (tipo A del plan de referencias 2026-06): patrones APA "Apellido, I.
 * (año). Título." presentes en el texto de los fragmentos. Son las
 * candidatas de máxima prioridad para la bibliografía de los
 * artefactos — vienen del documento del docente, no de un catálogo —
 * y después se verifican por la escalera (académicos → Google Books).
 */
export function extraerReferenciasDelTemario(
  chunks: ReadonlyArray<ChunkParaGeneracion>,
  maxReferencias: number,
): ReadonlyArray<ReferenciaBibliograficaCandidata> {
  const texto = chunks.map((c) => c.texto).join('\n');
  const patron =
    /([A-ZÁ-Ú][a-zá-úñü]+),\s+([A-Z]\.(?:\s?[A-Z]\.)*)\s+\((\d{4})\)\.\s+([^.\n]{8,120})\./gu;
  const vistas = new Set<string>();
  const resultado: ReferenciaBibliograficaCandidata[] = [];
  for (const m of texto.matchAll(patron)) {
    const [, apellido, iniciales, anioTexto, tituloCrudo] = m;
    if (apellido === undefined || anioTexto === undefined || tituloCrudo === undefined) continue;
    const titulo = tituloCrudo.replace(/\s+/gu, ' ').trim();
    const anio = Number.parseInt(anioTexto, 10);
    const clave = `${apellido.toLocaleLowerCase('es')}|${anioTexto}|${normalizarTema(titulo)}`;
    if (vistas.has(clave)) continue;
    vistas.add(clave);
    resultado.push({
      id: `temario-${apellido.toLocaleLowerCase('es')}-${anioTexto}`,
      tipoDocente: anio < 2000 ? 'Paper clásico' : 'Manual base',
      prioridad: 200,
      entrada: { titulo, autores: [apellido] },
      metadataCurada: {
        tipo: 'book',
        titulo,
        autores: [{ apellido, iniciales: (iniciales ?? '').replace(/\s+/gu, ' ').trim() }],
        anio,
      },
      palabrasClave: [],
      relevancia: 'Citada en el propio temario del tema',
    });
    if (resultado.length >= maxReferencias) break;
  }
  return resultado;
}
