/**
 * @module @uni-686f6c61/teacher-kb/ingest/parsers/code
 *
 * Parser de código fuente (HU-33).
 *
 * Estrategia:
 *
 *   1. **AST con tree-sitter** para los cinco lenguajes soportados:
 *      TypeScript, JavaScript, Python, Rust y Go. Cada función, método
 *      o clase produce un chunk independiente con metadata
 *      (`lenguaje`, `nombre`, `tipo`, `lineaInicio`, `lineaFin`).
 *
 *   2. **Whitelist estática (TM2-19).** Los parsers se exponen como un
 *      mapa de imports asíncronos. La elección del parser se hace
 *      buscando en el mapa por la clave literal del lenguaje. Cualquier
 *      string que no sea uno de los cinco soportados cae a fallback
 *      sliding window. Cero `require()` con concatenación.
 *
 *   3. **Carga perezosa.** Cada gramática tree-sitter es un addon nativo
 *      pesado. Solo se importa la primera vez que se invoca su
 *      lenguaje. Los demás quedan fuera de memoria hasta que hagan
 *      falta.
 *
 *   4. **Fallback sliding window.** Para lenguajes no soportados
 *      (`metadata.astAware = false`). Cada chunk es un bloque de N
 *      caracteres con overlap M.
 *
 *   5. **Cotas duras.**
 *      - `LIMITE_BLANDO_FICHERO_BYTES` (2 MiB): se procesa con `warning`.
 *      - `LIMITE_DURO_FICHERO_BYTES` (32 MiB): se rechaza con
 *        `ErrorTipado(CODE_FILE_TOO_LARGE)`.
 *
 *   6. **Timeout 10s.** El parseo AST se ejecuta con `Promise.race`
 *      frente a un `setTimeout(10_000)`. Si el parser cuelga, cae a
 *      fallback con warning.
 *
 *   7. **Escáner defensivo de secretos.** Regex pre-índice de:
 *      - `AKIA[A-Z0-9]{16}` (AWS access key id)
 *      - `sk-[A-Za-z0-9]{20,}` (OpenAI o similar)
 *      - `ghp_[A-Za-z0-9]{36}` (GitHub personal token)
 *      Si alguno aparece: `contieneSecretoPotencial = true`,
 *      `necesitaRevision = true`. El operador decide.
 *
 */

import { createRequire } from 'node:module';
import { CODIGOS_ERROR, ErrorTipado } from '@uni-686f6c61/core';

/**
 * Cota blanda: ficheros por encima de este tamaño se procesan con un
 * `warning` en el resultado. 2 MiB cubre cualquier fichero docente
 * realista; superarlo suele indicar dumps o ficheros minificados.
 */
export const LIMITE_BLANDO_FICHERO_BYTES = 2 * 1024 * 1024;

/**
 * Cota dura: ficheros por encima de este tamaño se rechazan con
 * `ErrorTipado(CODE_FILE_TOO_LARGE)` sin parsear. 32 MiB acota
 * superficie de ataque y consumo de memoria.
 */
export const LIMITE_DURO_FICHERO_BYTES = 32 * 1024 * 1024;

/** Timeout del parseo AST por fichero (10s). */
export const TIMEOUT_PARSEO_MS = 10_000;

/**
 * Profundidad máxima admitida al recorrer el árbol AST. Cualquier rama
 * cuya profundidad supere este límite se trunca: el visitor para de
 * recursar en esa rama y emite un `warning` global. Cubre dos casos:
 *
 *  - Ficheros con anidamiento patológico (DoS por stack growth).
 *  - Bugs de gramáticas tree-sitter que devuelven árboles cíclicos
 *    o muy profundos sin necesidad.
 *
 * 256 niveles es órdenes de magnitud superior a cualquier código
 * docente realista (típicamente <30) y deja margen para cuerpos de
 * `match` y `if/else` muy anidados en Rust o Python.
 */
export const LIMITE_PROFUNDIDAD_AST = 256 as const;

/**
 * Lenguajes soportados con parser AST tree-sitter. Cualquier otro
 * lenguaje cae a fallback sliding window con `astAware = false`.
 */
export type LenguajeSoportado = 'typescript' | 'javascript' | 'python' | 'rust' | 'go';

const LENGUAJES_SOPORTADOS: ReadonlySet<LenguajeSoportado> = new Set([
  'typescript',
  'javascript',
  'python',
  'rust',
  'go',
]);

/** Tipos de chunk producidos por el parser. */
export type TipoChunkCodigo = 'funcion' | 'metodo' | 'clase' | 'modulo' | 'bloque';

export interface ChunkCodigo {
  readonly tipo: TipoChunkCodigo;
  readonly nombre: string;
  readonly contenido: string;
  readonly lenguaje: string;
  /** Línea (1-indexed) donde empieza el chunk en el fichero original. */
  readonly lineaInicio: number;
  /** Línea (1-indexed) donde acaba el chunk en el fichero original. */
  readonly lineaFin: number;
}

export interface ArgsParsearCodigo {
  readonly datos: Uint8Array;
  readonly ruta: string;
  /**
   * Lenguaje declarado para el fichero. Si no pertenece al conjunto de
   * lenguajes soportados, se aplica fallback sliding window.
   */
  readonly lenguaje: string;
}

export interface ResultadoCodigo {
  /** Lenguaje detectado/normalizado. */
  readonly lenguaje: string;
  /** `true` si los chunks vienen del parser AST; `false` si del fallback. */
  readonly astAware: boolean;
  /** Lista ordenada de chunks. */
  readonly chunks: ReadonlyArray<ChunkCodigo>;
  /** Texto unificado del fichero (para compatibilidad con ResultadoIngesta). */
  readonly texto: string;
  /** Vacío en código: no hay paginación. */
  readonly paginas: ReadonlyArray<{ readonly numero: number; readonly texto: string }>;
  /** `true` si el escáner defensivo detectó un patrón de secreto. */
  readonly contieneSecretoPotencial: boolean;
  /** `true` si la fuente debe marcarse para revisión humana. */
  readonly necesitaRevision: boolean;
  /**
   * Mensaje no-fatal si el fichero supera la cota blanda, hubo timeout
   * o el parser AST falló por causa benigna. Ausente en el caso feliz.
   */
  readonly warning?: string;
}

/**
 * Whitelist estática de parsers tree-sitter (TM2-19).
 *
 * Cada entrada es una *factory perezosa*: invocarla devuelve una
 * promesa con el módulo de la gramática ya cargado. Solo se carga
 * cuando se invoca. Cualquier lenguaje fuera de este mapa cae a
 * fallback. No hay `import` dinámico con concatenación: las cinco
 * cadenas son literales hardcodeadas.
 */
const PARSERS_PERMITIDOS: Readonly<Record<LenguajeSoportado, () => Promise<unknown>>> = {
  typescript: () => import('tree-sitter-typescript'),
  javascript: () => import('tree-sitter-javascript'),
  python: () => import('tree-sitter-python'),
  rust: () => import('tree-sitter-rust'),
  go: () => import('tree-sitter-go'),
};

/**
 * Mapa de tipos AST por lenguaje. Cada nodo top-level del árbol cuyo
 * `node.type` coincida con una entrada se trata como chunk.
 */
const TIPOS_AST_POR_LENGUAJE: ReadonlyMap<
  LenguajeSoportado,
  ReadonlyMap<string, TipoChunkCodigo>
> = new Map([
  [
    'typescript',
    new Map([
      ['function_declaration', 'funcion'],
      ['class_declaration', 'clase'],
      ['method_definition', 'metodo'],
      ['interface_declaration', 'clase'],
    ]),
  ],
  [
    'javascript',
    new Map([
      ['function_declaration', 'funcion'],
      ['class_declaration', 'clase'],
      ['method_definition', 'metodo'],
    ]),
  ],
  [
    'python',
    new Map([
      ['function_definition', 'funcion'],
      ['class_definition', 'clase'],
    ]),
  ],
  [
    'rust',
    new Map([
      ['function_item', 'funcion'],
      ['struct_item', 'clase'],
      ['enum_item', 'clase'],
      ['impl_item', 'clase'],
      ['trait_item', 'clase'],
    ]),
  ],
  [
    'go',
    new Map([
      ['function_declaration', 'funcion'],
      ['method_declaration', 'metodo'],
      ['type_declaration', 'clase'],
    ]),
  ],
]);

/**
 * Patrones de secretos. Cualquier match marca el fichero como
 * `contieneSecretoPotencial`. Conservadores: 3 patrones de alta
 * señal con poca probabilidad de falso positivo.
 */
const PATRONES_SECRETO: ReadonlyArray<RegExp> = [
  /AKIA[A-Z0-9]{16}/,
  /sk-[A-Za-z0-9]{20,}/,
  /ghp_[A-Za-z0-9]{36}/,
];

/** require local para cargar tree-sitter (CJS) desde un módulo ESM. */
const requireLocal = createRequire(import.meta.url);

/**
 * Tipos mínimos del API de tree-sitter que usamos. Mantenerlos
 * locales evita un `any` y a la vez no nos compromete a la
 * tipización completa del addon nativo (que tampoco viene con
 * `@types/`).
 */
interface PosicionTreeSitter {
  readonly row: number;
  readonly column: number;
}

interface NodoTreeSitter {
  readonly type: string;
  readonly text: string;
  readonly startPosition: PosicionTreeSitter;
  readonly endPosition: PosicionTreeSitter;
  readonly childCount: number;
  child(indice: number): NodoTreeSitter | null;
  childForFieldName(nombre: string): NodoTreeSitter | null;
}

interface ArbolTreeSitter {
  readonly rootNode: NodoTreeSitter;
}

interface ParserTreeSitter {
  setLanguage(lenguaje: unknown): void;
  parse(texto: string): ArbolTreeSitter;
}

type ParserConstructor = new () => ParserTreeSitter;

/**
 * Parsea un fichero de código y devuelve chunks AST-aware o, si no
 * hay parser para el lenguaje, chunks por sliding window.
 *
 * @throws ErrorTipado CODE_FILE_TOO_LARGE si `datos.byteLength` supera
 *   `LIMITE_DURO_FICHERO_BYTES`.
 */
export async function parsearCodigo(args: ArgsParsearCodigo): Promise<ResultadoCodigo> {
  if (args.datos.byteLength > LIMITE_DURO_FICHERO_BYTES) {
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.CODE_FILE_TOO_LARGE,
      mensaje:
        `Fichero de código demasiado grande: ${args.datos.byteLength} bytes ` +
        `(máximo ${LIMITE_DURO_FICHERO_BYTES})`,
      metadatos: {
        ruta: args.ruta,
        tamanoBytes: args.datos.byteLength,
        limiteBytes: LIMITE_DURO_FICHERO_BYTES,
      },
    });
  }

  const texto = new TextDecoder('utf-8', { fatal: false }).decode(args.datos);
  const contieneSecreto = detectarSecretos(texto);

  const warningTamano: string | undefined =
    args.datos.byteLength > LIMITE_BLANDO_FICHERO_BYTES
      ? `tamano del fichero supera el limite blando (${args.datos.byteLength} > ${LIMITE_BLANDO_FICHERO_BYTES} bytes)`
      : undefined;

  const lenguajeNormalizado = args.lenguaje.toLowerCase();
  if (esLenguajeSoportado(lenguajeNormalizado)) {
    try {
      const { chunks, superoProfundidad } = await parsearConAst(texto, lenguajeNormalizado);
      const avisos: string[] = [];
      if (warningTamano !== undefined) avisos.push(warningTamano);
      if (superoProfundidad) {
        avisos.push(
          `recorrido AST truncado: una rama superó ${LIMITE_PROFUNDIDAD_AST} niveles de profundidad`,
        );
      }
      const warningFinal = avisos.length > 0 ? avisos.join('; ') : undefined;
      return construirResultado({
        lenguaje: lenguajeNormalizado,
        astAware: true,
        chunks,
        texto,
        contieneSecreto,
        ...(warningFinal !== undefined ? { warning: warningFinal } : {}),
      });
    } catch (error: unknown) {
      // Si AST falla por timeout o por excepción del parser, degradamos
      // a fallback con warning. Conservar el comportamiento del sistema
      // tiene prioridad sobre la pureza del AST.
      const motivo = error instanceof Error ? error.message : 'parser AST fallo';
      const chunks = chunksSlidingWindow(texto, lenguajeNormalizado);
      const warningCombinado = warningTamano !== undefined ? `${warningTamano}; ${motivo}` : motivo;
      return construirResultado({
        lenguaje: lenguajeNormalizado,
        astAware: false,
        chunks,
        texto,
        contieneSecreto,
        warning: warningCombinado,
      });
    }
  }

  // Fallback: cualquier otro string (incluso uno malicioso) cae aquí.
  const chunks = chunksSlidingWindow(texto, lenguajeNormalizado);
  return construirResultado({
    lenguaje: lenguajeNormalizado,
    astAware: false,
    chunks,
    texto,
    contieneSecreto,
    ...(warningTamano !== undefined ? { warning: warningTamano } : {}),
  });
}

function esLenguajeSoportado(lenguaje: string): lenguaje is LenguajeSoportado {
  return LENGUAJES_SOPORTADOS.has(lenguaje as LenguajeSoportado);
}

function detectarSecretos(texto: string): boolean {
  for (const patron of PATRONES_SECRETO) {
    if (patron.test(texto)) return true;
  }
  return false;
}

/**
 * Parsea con tree-sitter y extrae chunks. Carga perezosa: la
 * gramática solo se importa la primera vez para ese lenguaje.
 * Aplica timeout de `TIMEOUT_PARSEO_MS`.
 */
async function parsearConAst(
  texto: string,
  lenguaje: LenguajeSoportado,
): Promise<ResultadoRecorridoAst> {
  const factoryParser = PARSERS_PERMITIDOS[lenguaje];
  const moduloGramatica = (await factoryParser()) as unknown;
  const gramaticaResuelta = resolverGramatica(moduloGramatica, lenguaje);

  // tree-sitter es CJS: lo cargamos con createRequire.
  const ParserCtor = requireLocal('tree-sitter') as ParserConstructor;

  const promesaParseo = new Promise<ResultadoRecorridoAst>((resolve, reject) => {
    try {
      const parser = new ParserCtor();
      parser.setLanguage(gramaticaResuelta);
      const arbol = parser.parse(texto);
      resolve(extraerChunksConInfoProfundidad(arbol, lenguaje));
    } catch (causa: unknown) {
      reject(causa instanceof Error ? causa : new Error(String(causa)));
    }
  });

  let temporizador: ReturnType<typeof setTimeout> | undefined;
  const promesaTimeout = new Promise<ResultadoRecorridoAst>((_resolve, reject) => {
    temporizador = setTimeout(() => {
      reject(new Error(`timeout: parseo AST superó ${TIMEOUT_PARSEO_MS} ms`));
    }, TIMEOUT_PARSEO_MS);
  });

  try {
    return await Promise.race([promesaParseo, promesaTimeout]);
  } finally {
    if (temporizador !== undefined) clearTimeout(temporizador);
  }
}

/**
 * Desempaqueta la gramática del módulo importado.
 *
 * En ESM (que es como vitest e import() resuelven), los módulos
 * tree-sitter exponen su gramática como `default`. `tree-sitter-typescript`
 * tiene como `default` un objeto `{ typescript, tsx }`. El resto exponen
 * directamente la gramática como `default`.
 *
 * Si por algún motivo el módulo no tuviera `default` (CJS sin interop o
 * versión futura distinta), devolvemos el módulo entero y dejamos que
 * `parser.setLanguage` falle de forma explícita.
 */
export function resolverGramatica(modulo: unknown, lenguaje: LenguajeSoportado): unknown {
  const mod = modulo as Record<string, unknown>;
  const porDefecto = mod['default'];
  if (lenguaje === 'typescript') {
    const contenedor = (porDefecto ?? modulo) as Record<string, unknown>;
    const ts = contenedor['typescript'];
    if (ts !== undefined) return ts;
  }
  if (porDefecto !== undefined && typeof porDefecto === 'object' && porDefecto !== null) {
    return porDefecto;
  }
  return modulo;
}

/**
 * Recorre el árbol AST y extrae los nodos que correspondan a
 * funciones, métodos o clases. Aplicamos un límite duro de
 * profundidad (`LIMITE_PROFUNDIDAD_AST`) para evitar dos clases de
 * fallo:
 *
 *  - Stack overflow ante árboles patológicos.
 *  - Bugs de gramáticas tree-sitter con árboles cíclicos.
 *
 * Si una rama supera el límite, se detiene el descenso por esa rama
 * pero el recorrido continúa por las hermanas. Los chunks recogidos
 * hasta ese punto se devuelven igualmente. La detección la registra
 * el llamador (`parsearConAst`) usando `seSuperoProfundidad()`.
 *
 * @internal exportada para tests directos del recorrido.
 */
export function extraerChunksDeArbol(
  arbol: ArbolTreeSitter,
  lenguaje: LenguajeSoportado,
): ChunkCodigo[] {
  const { chunks } = extraerChunksConInfoProfundidad(arbol, lenguaje);
  return chunks;
}

interface ResultadoRecorridoAst {
  readonly chunks: ChunkCodigo[];
  readonly superoProfundidad: boolean;
}

function extraerChunksConInfoProfundidad(
  arbol: ArbolTreeSitter,
  lenguaje: LenguajeSoportado,
): ResultadoRecorridoAst {
  const tiposReconocidosOpcional = TIPOS_AST_POR_LENGUAJE.get(lenguaje);
  if (tiposReconocidosOpcional === undefined) {
    return { chunks: [], superoProfundidad: false };
  }
  const tiposReconocidos: ReadonlyMap<string, TipoChunkCodigo> = tiposReconocidosOpcional;

  const chunks: ChunkCodigo[] = [];
  let superoProfundidad = false;

  function visitar(nodo: NodoTreeSitter, profundidad: number): void {
    if (profundidad > LIMITE_PROFUNDIDAD_AST) {
      superoProfundidad = true;
      return;
    }
    const tipoChunk = tiposReconocidos.get(nodo.type);
    if (tipoChunk !== undefined) {
      const nombre = extraerNombre(nodo);
      chunks.push({
        tipo: tipoChunk,
        nombre,
        contenido: nodo.text,
        lenguaje,
        lineaInicio: nodo.startPosition.row + 1,
        lineaFin: nodo.endPosition.row + 1,
      });
    }
    // Recursividad limitada: clases pueden contener métodos.
    for (let i = 0; i < nodo.childCount; i++) {
      const hijo = nodo.child(i);
      if (hijo !== null) visitar(hijo, profundidad + 1);
    }
  }

  const raiz = arbol.rootNode;
  for (let i = 0; i < raiz.childCount; i++) {
    const hijo = raiz.child(i);
    if (hijo !== null) visitar(hijo, 1);
  }

  return { chunks, superoProfundidad };
}

/**
 * Extrae el nombre de un nodo de declaración. Cada gramática
 * tree-sitter expone el nombre con un field distinto. Probamos en
 * orden: `name`, `identifier`, y, como último recurso, el primer
 * hijo cuyo tipo sea un identificador conocido (cubre `impl_item` de
 * Rust, que usa `type_identifier` sin field).
 */
function extraerNombre(nodo: NodoTreeSitter): string {
  const camposCandidatos = ['name', 'identifier'];
  for (const campo of camposCandidatos) {
    const hijo = nodo.childForFieldName(campo);
    if (hijo !== null) return hijo.text;
  }
  for (let i = 0; i < nodo.childCount; i++) {
    const hijo = nodo.child(i);
    if (hijo === null) continue;
    if (
      hijo.type === 'identifier' ||
      hijo.type === 'type_identifier' ||
      hijo.type === 'property_identifier' ||
      hijo.type === 'field_identifier'
    ) {
      return hijo.text;
    }
  }
  return 'anonimo';
}

/**
 * Fallback: sliding window de 1500 caracteres con overlap de 150.
 * Genera chunks de tipo `bloque` con metadata mínima (`nombre` =
 * "bloque-N", líneas calculadas por conteo de `\n`).
 */
const TAMANO_BLOQUE_FALLBACK = 1500;
const OVERLAP_FALLBACK = 150;

function chunksSlidingWindow(texto: string, lenguaje: string): ChunkCodigo[] {
  if (texto.length === 0) {
    return [
      {
        tipo: 'bloque',
        nombre: 'bloque-1',
        contenido: '',
        lenguaje,
        lineaInicio: 1,
        lineaFin: 1,
      },
    ];
  }
  const out: ChunkCodigo[] = [];
  let inicio = 0;
  let indice = 1;
  while (inicio < texto.length) {
    const fin = Math.min(inicio + TAMANO_BLOQUE_FALLBACK, texto.length);
    const contenido = texto.slice(inicio, fin);
    const lineaInicio = contarLineas(texto, 0, inicio) + 1;
    const lineaFin = lineaInicio + contarLineas(contenido, 0, contenido.length);
    out.push({
      tipo: 'bloque',
      nombre: `bloque-${indice}`,
      contenido,
      lenguaje,
      lineaInicio,
      lineaFin,
    });
    indice++;
    if (fin >= texto.length) break;
    inicio = fin - OVERLAP_FALLBACK;
  }
  return out;
}

function contarLineas(texto: string, inicio: number, fin: number): number {
  let n = 0;
  for (let i = inicio; i < fin; i++) {
    if (texto.charCodeAt(i) === 10) n++;
  }
  return n;
}

interface ArgsConstruirResultado {
  readonly lenguaje: string;
  readonly astAware: boolean;
  readonly chunks: ReadonlyArray<ChunkCodigo>;
  readonly texto: string;
  readonly contieneSecreto: boolean;
  readonly warning?: string;
}

function construirResultado(args: ArgsConstruirResultado): ResultadoCodigo {
  const base = {
    lenguaje: args.lenguaje,
    astAware: args.astAware,
    chunks: args.chunks,
    texto: args.texto,
    paginas: [],
    contieneSecretoPotencial: args.contieneSecreto,
    necesitaRevision: args.contieneSecreto,
  } as const;
  if (args.warning !== undefined) {
    return { ...base, warning: args.warning };
  }
  return base;
}
