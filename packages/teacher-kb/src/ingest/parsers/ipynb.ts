/**
 * @module @uni-686f6c61/teacher-kb/ingest/parsers/ipynb
 *
 * Parser de Jupyter notebooks (HU-31).
 *
 * Parsea ficheros `.ipynb` en formato nbformat 4.x (JSON) y produce una
 * lista de celdas tipadas (markdown / code / output) que el chunker
 * consume aguas abajo. Sin dependencias externas: `JSON.parse` nativo +
 * zod (ya en core).
 *
 * Decisiones de diseño:
 *
 * 1. **Sub-bloques por celda.** Cada celda del notebook se expone como
 *    un sub-bloque independiente (`CeldaIpynb`). El chunker decide
 *    después cómo agrupar; nosotros no fusionamos por nuestra cuenta
 *    porque destruiríamos información de procedencia.
 *
 * 2. **Política de outputs (TM2-17).** Los notebooks pueden incluir
 *    `data["text/html"]` con HTML arbitrario. No queremos inyectar
 *    eso crudo en el índice. Reglas:
 *      - Si el output tiene `data["text/plain"]`, se usa esa rama.
 *      - Si solo hay `data["text/html"]`, se aplica strip de tags
 *        y se decodifican entidades básicas. La celda resultante
 *        lleva `htmlStripped: true` para auditoría.
 *      - Outputs binarios (image/*, application/octet-stream) sin
 *        `text/plain` se ignoran.
 *      - Outputs >5 KiB se truncan y se marcan `truncated: true`.
 *
 * 3. **Cotas duras.** 50 MiB de tamaño de fichero, 5000 celdas y
 *    profundidad JSON ≤64 (medida estructuralmente sobre el árbol ya
 *    parseado). Cualquier transgresión devuelve
 *    `IPYNB_FORMAT_INVALIDO` con `metadatos.razon` explicando cuál.
 *
 * 4. **Sin red ni binarios externos.** Política ADR-013 (HTTP) no
 *    aplica porque no hacemos red. Tesseract / tree-sitter no se
 *    usan: HU-31 es JSON puro.
 *
 */

import { CODIGOS_ERROR, ErrorTipado } from '@uni-686f6c61/core';
import { z } from 'zod';

/**
 * Cota dura sobre el tamaño del fichero `.ipynb` (50 MiB).
 * Por encima ya no es un notebook docente, es un dump de datos.
 */
export const LIMITE_TAMANO_NOTEBOOK_BYTES = 52428800 as const;

/**
 * Cota dura sobre el número de celdas. 5000 es órdenes de magnitud
 * superior a un notebook realista (los notebooks docentes rondan las
 * 50-200 celdas).
 */
export const LIMITE_CELDAS_NOTEBOOK = 5000 as const;

/**
 * Cota dura sobre el tamaño de un output individual (5 KiB).
 * Los outputs por encima se truncan con marca `truncated: true`.
 */
export const LIMITE_BYTES_OUTPUT_CELDA = 5120 as const;

/**
 * Cota dura sobre la profundidad estructural del JSON parseado.
 * 64 niveles cubre cualquier metadata realista de un notebook.
 */
export const LIMITE_PROFUNDIDAD_JSON = 64 as const;

/**
 * Lenguajes que la celda `code` puede declarar tras normalizar la
 * `kernelspec.language` o `language_info.name` del notebook.
 *
 * Los cinco primeros (`python`, `typescript`, `javascript`, `rust`,
 * `go`) coinciden con los lenguajes soportados por el chunker
 * AST-aware (`code.ts`, HU-33). El orquestador puede delegar al
 * chunker AST cuando el lenguaje sea uno de esos cinco.
 *
 * `r` y `julia` se conservan como kernels reconocidos del ecosistema
 * Jupyter aunque el chunker AST no los soporte: caen al fallback
 * sliding window cuando se les pasa.
 *
 * Cualquier otro kernel queda como `desconocido` y obliga al chunker
 * a tratar la celda como texto plano.
 */
export type LenguajeCelda =
  | 'python'
  | 'typescript'
  | 'javascript'
  | 'rust'
  | 'go'
  | 'r'
  | 'julia'
  | 'desconocido';

export interface CeldaNotebook {
  readonly tipo: 'markdown' | 'code' | 'output';
  readonly contenido: string;
  readonly lenguaje?: LenguajeCelda;
  /** Solo en celdas `output` que provenían de `data["text/html"]`. */
  readonly htmlStripped?: boolean;
  /** Solo en celdas `output` truncadas por superar `LIMITE_BYTES_OUTPUT_CELDA`. */
  readonly truncated?: boolean;
}

export interface ResultadoIpynb {
  readonly celdas: ReadonlyArray<CeldaNotebook>;
  readonly texto: string;
  /**
   * Vacío en notebooks: no aplica numeración tipo PDF. Se mantiene el
   * campo para uniformidad con el resto de parsers que sí paginan.
   */
  readonly paginas: ReadonlyArray<{ readonly numero: number; readonly texto: string }>;
}

// Schemas zod aceptan tanto string como string[] (formato nbformat 4.x).
const FuenteSchema = z.union([z.string(), z.array(z.string())]);

const OutputStreamSchema = z.object({
  output_type: z.literal('stream'),
  name: z.string().optional(),
  text: FuenteSchema.optional(),
});

const DataMimeBundleSchema = z.record(
  z.string(),
  z.union([z.string(), z.array(z.string()), z.unknown()]),
);

const OutputExecuteSchema = z.object({
  output_type: z.literal('execute_result'),
  execution_count: z.number().nullable().optional(),
  data: DataMimeBundleSchema.optional(),
  metadata: z.unknown().optional(),
});

const OutputDisplaySchema = z.object({
  output_type: z.literal('display_data'),
  data: DataMimeBundleSchema.optional(),
  metadata: z.unknown().optional(),
});

const OutputErrorSchema = z.object({
  output_type: z.literal('error'),
  ename: z.string().optional(),
  evalue: z.string().optional(),
  traceback: z.array(z.string()).optional(),
});

const OutputSchema = z.union([
  OutputStreamSchema,
  OutputExecuteSchema,
  OutputDisplaySchema,
  OutputErrorSchema,
]);

const CeldaSchema = z.object({
  cell_type: z.string(),
  source: FuenteSchema.optional(),
  outputs: z.array(OutputSchema).optional(),
  execution_count: z.number().nullable().optional(),
  metadata: z.unknown().optional(),
});

const NotebookSchema = z.object({
  nbformat: z.literal(4),
  nbformat_minor: z.number().int().nonnegative(),
  metadata: z.unknown().optional(),
  cells: z.array(CeldaSchema),
});

type OutputCelda = z.infer<typeof OutputSchema>;
type CeldaCruda = z.infer<typeof CeldaSchema>;
type Notebook = z.infer<typeof NotebookSchema>;

/**
 * Lanza un `IPYNB_FORMAT_INVALIDO` homogéneo. Centralizado para que
 * todos los puntos de fallo tengan el mismo shape de metadatos y los
 * llamantes puedan discriminar por `razon`.
 */
function errorFormatoInvalido(
  razon: string,
  mensaje: string,
  metadatosExtra: Readonly<Record<string, unknown>> = {},
  causa?: unknown,
): ErrorTipado {
  return new ErrorTipado({
    codigo: CODIGOS_ERROR.IPYNB_FORMAT_INVALIDO,
    mensaje,
    causa,
    metadatos: { razon, ...metadatosExtra },
  });
}

/**
 * Une un campo `source` que en nbformat puede venir como string o como
 * array de strings (las líneas se conservan con sus `\n` originales).
 */
function unirFuente(fuente: string | ReadonlyArray<string> | undefined): string {
  if (fuente === undefined) return '';
  if (typeof fuente === 'string') return fuente;
  return fuente.join('');
}

/**
 * Profundidad máxima del árbol JSON ya parseado. Conservadora: nodos
 * de objeto y array cuentan como un nivel. No recurre sobre primitivas.
 */
function profundidadJson(valor: unknown, profundidadActual = 0): number {
  if (profundidadActual > LIMITE_PROFUNDIDAD_JSON) return profundidadActual;
  if (valor === null || typeof valor !== 'object') return profundidadActual;
  let max = profundidadActual;
  if (Array.isArray(valor)) {
    for (const item of valor) {
      const p = profundidadJson(item, profundidadActual + 1);
      if (p > max) max = p;
      if (max > LIMITE_PROFUNDIDAD_JSON) return max;
    }
    return max;
  }
  for (const clave of Object.keys(valor as Record<string, unknown>)) {
    const p = profundidadJson((valor as Record<string, unknown>)[clave], profundidadActual + 1);
    if (p > max) max = p;
    if (max > LIMITE_PROFUNDIDAD_JSON) return max;
  }
  return max;
}

/**
 * Detecta el lenguaje del kernel del notebook.
 *
 * Orden de preferencia (según nbformat 4.x):
 *   1. `metadata.kernelspec.language`
 *   2. `metadata.language_info.name`
 * Cualquier otro valor cae a `desconocido` (incluye notebooks sin
 * metadatos o con metadatos heterodoxos).
 */
function detectarLenguaje(metadata: unknown): LenguajeCelda {
  if (metadata === null || typeof metadata !== 'object') return 'desconocido';
  const m = metadata as Record<string, unknown>;
  const kernelspec = m['kernelspec'];
  if (kernelspec !== null && typeof kernelspec === 'object') {
    const lang = (kernelspec as Record<string, unknown>)['language'];
    if (typeof lang === 'string') return normalizarLenguaje(lang);
  }
  const languageInfo = m['language_info'];
  if (languageInfo !== null && typeof languageInfo === 'object') {
    const name = (languageInfo as Record<string, unknown>)['name'];
    if (typeof name === 'string') return normalizarLenguaje(name);
  }
  return 'desconocido';
}

/**
 * Mapeo de los identificadores de kernel más comunes en notebooks
 * Jupyter al lenguaje normalizado que reconoce el resto del pipeline.
 *
 * Los alias cortos (`ts`, `js`) aparecen porque algunos kernels
 * (`tslab`, `ijavascript`) los exponen como `language_info.name`. El
 * mapeo es por igualdad exacta tras `toLowerCase()`; las variantes con
 * sufijo numérico (`python3`, `python2`) se cubren con la regla
 * `startsWith('python')`.
 *
 * Cualquier kernel fuera de este mapa cae a `desconocido` y el
 * chunker decide qué hacer con la celda (típicamente, tratarla como
 * texto plano).
 */
const MAPA_KERNEL_LENGUAJE: ReadonlyMap<string, LenguajeCelda> = new Map([
  ['python', 'python'],
  ['typescript', 'typescript'],
  ['ts', 'typescript'],
  ['typescriptlang', 'typescript'],
  ['javascript', 'javascript'],
  ['js', 'javascript'],
  ['rust', 'rust'],
  ['go', 'go'],
  ['golang', 'go'],
  ['r', 'r'],
  ['julia', 'julia'],
]);

function normalizarLenguaje(raw: string): LenguajeCelda {
  const l = raw.toLowerCase();
  const mapeado = MAPA_KERNEL_LENGUAJE.get(l);
  if (mapeado !== undefined) return mapeado;
  // Variantes con sufijo numérico de Python (python3, python2).
  if (l.startsWith('python')) return 'python';
  return 'desconocido';
}

/**
 * Decodifica las entidades HTML más comunes que pueden aparecer en un
 * `text/html` de output (sin red, sin DOM, sin librerías externas).
 * Cubrimos lo necesario para que el texto resultante sea legible; no
 * pretendemos ser un decodificador HTML completo.
 */
function decodificarEntidadesBasicas(texto: string): string {
  return texto
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&aacute;/g, 'á')
    .replace(/&eacute;/g, 'é')
    .replace(/&iacute;/g, 'í')
    .replace(/&oacute;/g, 'ó')
    .replace(/&uacute;/g, 'ú')
    .replace(/&ntilde;/g, 'ñ')
    .replace(/&Aacute;/g, 'Á')
    .replace(/&Eacute;/g, 'É')
    .replace(/&Iacute;/g, 'Í')
    .replace(/&Oacute;/g, 'Ó')
    .replace(/&Uacute;/g, 'Ú')
    .replace(/&Ntilde;/g, 'Ñ')
    .replace(/&amp;/g, '&'); // amp último: evita re-expandir
}

/**
 * Strip de tags HTML preservando el texto. El regex `/(<[^>]*>)/g`
 * es suficiente para HTML bien formado de outputs de Jupyter, que
 * suelen ser tablas pandas o `display(HTML(...))` controlado.
 *
 * Se eliminan adicionalmente bloques `<script>...</script>` y
 * `<style>...</style>` completos antes del strip lineal, porque su
 * contenido textual no aporta nada al índice y queremos quitarlo
 * entero (no solo las etiquetas).
 */
function stripHtml(html: string): string {
  const sinScripts = html.replace(/<script[\s\S]*?<\/script>/gi, '');
  const sinStyles = sinScripts.replace(/<style[\s\S]*?<\/style>/gi, '');
  const sinTags = sinStyles.replace(/<[^>]*>/g, ' ');
  return decodificarEntidadesBasicas(sinTags).replace(/\s+/g, ' ').trim();
}

/**
 * Trunca una cadena a `LIMITE_BYTES_OUTPUT_CELDA` bytes UTF-8.
 * Devuelve el texto recortado y una marca de truncado.
 */
function truncarSiHaceFalta(texto: string): { texto: string; truncated: boolean } {
  const bytes = Buffer.byteLength(texto, 'utf8');
  if (bytes <= LIMITE_BYTES_OUTPUT_CELDA) {
    return { texto, truncated: false };
  }
  // Cortamos por bytes para evitar partir un punto de código UTF-8.
  const buf = Buffer.from(texto, 'utf8');
  // `toString` de Buffer con un corte arbitrario puede dejar el último
  // byte de un multibyte truncado. Recortamos hasta un límite válido
  // descendiendo hasta encontrar el inicio de un punto de código.
  // En UTF-8, los bytes de continuación tienen los dos bits altos 10xx_xxxx.
  let limite = LIMITE_BYTES_OUTPUT_CELDA;
  while (limite > 0) {
    const byte = buf[limite];
    if (byte === undefined) break;
    if ((byte & 0xc0) !== 0x80) break;
    limite--;
  }
  return { texto: buf.toString('utf8', 0, limite), truncated: true };
}

/**
 * Toma el contenido textual relevante de un output. Devuelve `null` si
 * el output no aporta texto (p. ej. solo image/png sin text/plain).
 */
function extraerTextoOutput(output: OutputCelda): { texto: string; htmlStripped?: boolean } | null {
  if (output.output_type === 'stream') {
    return { texto: unirFuente(output.text) };
  }
  if (output.output_type === 'error') {
    const ename = output.ename ?? '';
    const evalue = output.evalue ?? '';
    const traceback = (output.traceback ?? []).join('\n');
    const compuesto = `${ename}: ${evalue}\n${traceback}`.trim();
    return { texto: compuesto };
  }
  // execute_result y display_data: ambos tienen `data` opcional.
  const data = output.data;
  if (data === undefined) return null;

  const plain = data['text/plain'];
  if (plain !== undefined) {
    return { texto: unirFuenteAny(plain) };
  }
  const html = data['text/html'];
  if (html !== undefined) {
    const textoHtml = unirFuenteAny(html);
    const limpio = stripHtml(textoHtml);
    return { texto: limpio, htmlStripped: true };
  }
  // Solo formatos binarios u opacos: no indexamos.
  return null;
}

/** Versión laxa de `unirFuente` para campos `data[mime]` que zod tipa como `unknown`. */
function unirFuenteAny(valor: unknown): string {
  if (typeof valor === 'string') return valor;
  if (Array.isArray(valor)) {
    return valor.filter((v): v is string => typeof v === 'string').join('');
  }
  return '';
}

/**
 * Convierte una celda cruda nbformat 4.x en sub-bloques `CeldaNotebook`.
 * Devuelve 0..N sub-bloques: 1 por el contenido principal + 1 por cada
 * output relevante (si aplica).
 */
function expandirCelda(celda: CeldaCruda, lenguaje: LenguajeCelda): CeldaNotebook[] {
  const out: CeldaNotebook[] = [];
  const fuente = unirFuente(celda.source);

  if (celda.cell_type === 'markdown') {
    if (fuente.trim().length > 0) {
      out.push({ tipo: 'markdown', contenido: fuente });
    }
    return out;
  }

  if (celda.cell_type === 'code') {
    if (fuente.trim().length > 0) {
      out.push({ tipo: 'code', contenido: fuente, lenguaje });
    }
    for (const output of celda.outputs ?? []) {
      const extraido = extraerTextoOutput(output);
      if (extraido === null) continue;
      if (extraido.texto.trim().length === 0) continue;
      const { texto: truncado, truncated } = truncarSiHaceFalta(extraido.texto);
      const celdaOutput: CeldaNotebook = {
        tipo: 'output',
        contenido: truncado,
        ...(extraido.htmlStripped === true ? { htmlStripped: true as const } : {}),
        ...(truncated ? { truncated: true as const } : {}),
      };
      out.push(celdaOutput);
    }
    return out;
  }

  // cell_type === 'raw' o cualquier otro tipo desconocido: se ignora.
  return out;
}

/**
 * Parsea un buffer `.ipynb` y produce un `ResultadoIpynb` listo para el
 * chunker. Cualquier desviación del formato esperado se traduce en un
 * `ErrorTipado(IPYNB_FORMAT_INVALIDO)` con `metadatos.razon` indicando
 * el punto concreto de fallo.
 */
export async function parsearIpynb(buf: Uint8Array): Promise<ResultadoIpynb> {
  if (buf.byteLength > LIMITE_TAMANO_NOTEBOOK_BYTES) {
    throw errorFormatoInvalido(
      'tamano_excedido',
      `Notebook demasiado grande: ${buf.byteLength} bytes (máximo ${LIMITE_TAMANO_NOTEBOOK_BYTES})`,
      { tamanoBytes: buf.byteLength, limiteBytes: LIMITE_TAMANO_NOTEBOOK_BYTES },
    );
  }

  let texto: string;
  try {
    texto = new TextDecoder('utf-8', { fatal: false }).decode(buf);
  } catch (causa: unknown) {
    throw errorFormatoInvalido(
      'utf8_invalido',
      'No se ha podido decodificar el buffer como UTF-8',
      {},
      causa,
    );
  }

  let documento: unknown;
  try {
    documento = JSON.parse(texto);
  } catch (causa: unknown) {
    throw errorFormatoInvalido(
      'json_invalido',
      'El contenido del .ipynb no es JSON válido',
      {},
      causa,
    );
  }

  const profundidad = profundidadJson(documento);
  if (profundidad > LIMITE_PROFUNDIDAD_JSON) {
    throw errorFormatoInvalido(
      'profundidad_excedida',
      `Profundidad JSON ${profundidad} supera el máximo ${LIMITE_PROFUNDIDAD_JSON}`,
      { profundidad, limite: LIMITE_PROFUNDIDAD_JSON },
    );
  }

  const parseo = NotebookSchema.safeParse(documento);
  if (!parseo.success) {
    throw errorFormatoInvalido(
      'schema_invalido',
      'El .ipynb no encaja con el schema nbformat 4.x',
      { issues: parseo.error.issues.map((i) => ({ path: i.path.join('.'), code: i.code })) },
    );
  }

  const nb: Notebook = parseo.data;
  if (nb.cells.length > LIMITE_CELDAS_NOTEBOOK) {
    throw errorFormatoInvalido(
      'demasiadas_celdas',
      `Notebook con ${nb.cells.length} celdas supera el máximo ${LIMITE_CELDAS_NOTEBOOK}`,
      { celdas: nb.cells.length, limite: LIMITE_CELDAS_NOTEBOOK },
    );
  }

  const lenguaje = detectarLenguaje(nb.metadata);
  const celdas: CeldaNotebook[] = [];
  for (const celda of nb.cells) {
    for (const sub of expandirCelda(celda, lenguaje)) {
      celdas.push(sub);
    }
  }

  const textoUnificado = celdas.map((c) => c.contenido).join('\n\n');

  return {
    celdas,
    texto: textoUnificado,
    paginas: [],
  };
}
