/**
 * @module @uni-686f6c61/teacher-kb/extraction/pipeline-multimodal
 *
 * Pipeline de ingesta multimodal (fase 10 bloque A6). Para cada
 * imagen embebida en un PDF:
 *
 *   1. La extrae con `extraerImagenesPdf` (A1) → bbox + hash + blob PNG.
 *   2. Localiza el chunk de texto contextual más relevante para esa
 *      página (primer texto no vacío de la página, o "página visual"
 *      si no hay texto).
 *   3. Construye un prompt contextual y llama al `DriverLLMVision`
 *      para obtener la descripción.
 *   4. Descarta reproductores de vídeo, decoración o UI sin contenido
 *      docente: se inventarían, pero no entran al RAG.
 *   5. Inserta un chunk `figure_caption` con esa descripción.
 *   6. Genera el embedding multimodal con el backend inyectado
 *      (`BackendEmbeddingMultimodal`: CLIP local o Voyage).
 *   7. Escribe el blob PNG a disco bajo `blobStoreDir/{hash}.png`.
 *   8. Hace upsert por (source_id, hash) en la tabla `imagenes`.
 *
 * **Idempotencia**: la clave UNIQUE `(source_id, hash)` garantiza
 * que reingerir el mismo PDF no duplica. El upsert actualiza
 * `descripcion_chunk_id`, `embedding_modelo` y `embedding_vec` si
 * cambiaron (p. ej. nuevo modelo multimodal).
 *
 * **Manejo de errores**:
 *   - Si la descripción LLM falla: la fila se guarda con `error`
 *     y `descripcion_chunk_id = NULL`. El ingest sigue.
 *   - Si la imagen no aporta contenido docente indexable (por ejemplo,
 *     una captura de reproductor de vídeo): la fila se guarda para
 *     auditoría, pero no se crea `figure_caption` ni embedding.
 *   - Si el embedding falla: la fila se guarda con `embedding_vec
 *     = NULL` y `error` que incluye el código. La descripción se
 *     conserva (degradación ordenada).
 *   - Si el bbox es inválido (w<=0 o h<=0): la imagen se descarta
 *     con aviso y NO se persiste.
 *
 * @see packages/teacher-kb/src/extraction/imagenes.ts (A1)
 * @see packages/teacher-kb/src/store/imagenes.ts (A7)
 * @see packages/teacher-llm-router/src/drivers/vision-base.ts (A6)
 */

import { Buffer } from 'node:buffer';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ErrorTipado } from '@uni-686f6c61/core';
import type { DriverLLMVision, RespuestaVision } from '@uni-686f6c61/teacher-llm-router';
import { fingerprintTextoNormalizado } from '../ingest/fingerprint.js';
import { insertarChunk, type RegistroChunk } from '../store/chunks.js';
import type { Store } from '../store/db.js';
import { type RegistroImagen, upsertImagen } from '../store/imagenes.js';
import { extraerImagenesPdf, type ImagenExtraida, type OpcionesExtraccion } from './imagenes.js';

/**
 * Backend de embedding multimodal aceptado por el pipeline. Cualquier
 * objeto que implemente `embedirImagen(blob): number[]` encaja:
 * tanto `BackendVoyageMultimodal.embedirMultimodal({imagenBlob, imagenMime})`
 * (adaptado) como `BackendClipLocal.embedirImagen(blob)` (directo).
 */
export interface BackendEmbeddingMultimodal {
  readonly id: string;
  embedirImagen(blob: Uint8Array): Promise<ReadonlyArray<number>>;
}

export interface PaginaTextoIngesta {
  readonly numero: number;
  readonly texto: string;
}

export interface OpcionesPipelineMultimodal {
  readonly store: Store;
  /** Driver vision (mock o real). */
  readonly driverVision: DriverLLMVision;
  /** Backend de embedding multimodal. Si se omite, se conserva la descripción textual sin vector visual. */
  readonly backendEmbedding?: BackendEmbeddingMultimodal;
  /** Modelo vision a pasar al driver. */
  readonly modeloVision: string;
  /** Directorio raíz donde se guardan los blobs PNG. */
  readonly blobStoreDir: string;
  /** Asignatura propietaria (opcional, recomendado). */
  readonly asignaturaId?: string;
  /** Id del source (PDF) al que pertenecen las imágenes. */
  readonly sourceId: string;
  /** Páginas de texto ya parseadas (de `dispatchIngesta`). */
  readonly paginasTexto: ReadonlyArray<PaginaTextoIngesta>;
  /** Ruta humana del PDF original, para metadatos de trazabilidad. */
  readonly sourcePath?: string;
  /** Título humano del PDF original, para citas visibles. */
  readonly sourceTitle?: string;
  /**
   * Generador de id de fila para `imagenes`. Por defecto:
   * `img-{sourceId}-{hash8}`. Inyectable para tests deterministas.
   */
  readonly idImagen?: (img: ImagenExtraida) => string;
  /**
   * Generador de id de chunk para la descripción. Por defecto:
   * `chunk-img-{hash8}`. Inyectable para tests deterministas.
   */
  readonly idChunkDescripcion?: (img: ImagenExtraida) => string;
  /** Hora de creación (ISO8601). Inyectable para tests. */
  readonly ahora?: () => string;
  /** Timeout duro por descripción visual remota. Defecto: 45 s. */
  readonly timeoutDescripcionMs?: number;
  /** Reintentos máximos de descripción visual ante fallos recuperables. Defecto: 3. */
  readonly intentosDescripcion?: number;
  /** Espera base entre reintentos de descripción. Defecto: 500 ms. */
  readonly retardoReintentoMs?: number;
}

export interface ErrorPipeline {
  readonly hash: string;
  readonly etapa: 'descripcion' | 'embedding' | 'no_indexable';
  readonly codigo: string;
  /** Detalle redactado y seguro para diagnosticar fallos de proveedor sin exponer credenciales. */
  readonly detalle?: string;
}

export interface ResultadoPipeline {
  readonly imagenesProcesadas: number;
  /** Chunks `figure_caption` creados a partir de descripciones visuales. */
  readonly chunksDescripcion: ReadonlyArray<RegistroChunk>;
  /** Figuras inventariadas pero excluidas del RAG por no aportar contenido docente. */
  readonly imagenesNoIndexables: number;
  readonly errores: ReadonlyArray<ErrorPipeline>;
  readonly idempotenciaHits: number;
  readonly bboxInvalidoDescartados: number;
}

/** Límite de llamadas de visión simultáneas (F2.4). */
const CONCURRENCIA_VISION = 2;
const TIMEOUT_DESCRIPCION_MS_DEFECTO = 60_000;
const INTENTOS_DESCRIPCION_DEFECTO = 5;
const RETARDO_REINTENTO_MS_DEFECTO = 1_000;
const CODIGO_TIMEOUT_DESCRIPCION = 'VISION_DESCRIPCION_TIMEOUT';

/**
 * map con límite de concurrencia, preservando el orden de los resultados.
 */
async function mapConcurrencia<T, R>(
  items: ReadonlyArray<T>,
  limite: number,
  fn: (item: T) => Promise<R>,
): Promise<ReadonlyArray<R>> {
  const resultados = new Array<R>(items.length);
  let cursor = 0;
  const trabajador = async (): Promise<void> => {
    while (cursor < items.length) {
      const indice = cursor++;
      const item = items[indice];
      if (item === undefined) continue;
      resultados[indice] = await fn(item);
    }
  };
  const trabajadores = Array.from({ length: Math.min(limite, items.length) }, () => trabajador());
  await Promise.all(trabajadores);
  return resultados;
}

class ErrorPipelineCodigo extends Error {
  constructor(readonly codigo: string) {
    super(codigo);
  }
}

function dormir(ms: number): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function numeroPositivoO(valor: number | undefined, defecto: number): number {
  return typeof valor === 'number' && Number.isFinite(valor) && valor > 0 ? valor : defecto;
}

function esErrorRecuperableVision(e: unknown): boolean {
  const codigo = codigoDe(e);
  if (codigo === CODIGO_TIMEOUT_DESCRIPCION) return true;
  if (codigo === 'AbortError' || codigo === 'TimeoutError' || codigo === 'TypeError') return true;
  if (codigo !== 'LLM_PROVEEDOR_FALLO') return false;
  const httpStatus = (e as { readonly metadatos?: { readonly httpStatus?: unknown } }).metadatos
    ?.httpStatus;
  if (typeof httpStatus === 'number') return httpStatus === 429 || httpStatus >= 500;
  return true;
}

async function chatVisionConTimeout(args: {
  readonly driver: DriverLLMVision;
  readonly modelo: string;
  readonly sistema: string;
  readonly texto: string;
  readonly imagen: { readonly blob: Uint8Array; readonly mime: string };
  readonly maxTokens: number;
  readonly timeoutMs: number;
}): Promise<RespuestaVision> {
  const controller = new AbortController();
  let timeout: ReturnType<typeof setTimeout> | undefined;
  const timeoutPromise = new Promise<never>((_resolve, reject) => {
    timeout = setTimeout(() => {
      controller.abort();
      reject(new ErrorPipelineCodigo(CODIGO_TIMEOUT_DESCRIPCION));
    }, args.timeoutMs);
    if (typeof timeout === 'object' && timeout !== null && 'unref' in timeout) timeout.unref();
  });
  try {
    const llamada = args.driver.chatConImagen({
      modelo: args.modelo,
      sistema: args.sistema,
      texto: args.texto,
      imagen: args.imagen,
      maxTokens: args.maxTokens,
      señalAbort: controller.signal,
    });
    return await Promise.race([llamada, timeoutPromise]);
  } catch (e) {
    if (controller.signal.aborted) {
      throw new ErrorPipelineCodigo(CODIGO_TIMEOUT_DESCRIPCION);
    }
    throw e;
  } finally {
    if (timeout !== undefined) clearTimeout(timeout);
  }
}

async function describirFiguraConReintentos(args: {
  readonly driver: DriverLLMVision;
  readonly modelo: string;
  readonly sistema: string;
  readonly texto: string;
  readonly imagen: { readonly blob: Uint8Array; readonly mime: string };
  readonly maxTokens: number;
  readonly timeoutMs: number;
  readonly intentos: number;
  readonly retardoMs: number;
}): Promise<RespuestaVision> {
  let ultimoError: unknown;
  for (let intento = 1; intento <= args.intentos; intento++) {
    try {
      return await chatVisionConTimeout(args);
    } catch (e) {
      ultimoError = e;
      if (intento >= args.intentos || !esErrorRecuperableVision(e)) break;
      await dormir(args.retardoMs * intento);
    }
  }
  throw ultimoError;
}

const CODIGO_FIGURA_NO_INDEXABLE = 'FIGURA_NO_INDEXABLE';

/**
 * Umbral de producto para figuras docentes. Muchos PDFs convierten fórmulas
 * en imágenes diminutas por carácter (`V`, `+`, paréntesis, etc.). Esos glifos
 * no deben consumir visión ni aparecer como artefactos visuales: el contenido
 * matemático debe venir del texto/fórmula completa, no de piezas sueltas.
 */
export const OPCIONES_EXTRACCION_FIGURAS_DOCENTES = {
  minBboxDimensionPt: 24,
  minBboxAreaPt2: 900,
  resolverImagenTimeoutMs: 100,
} as const satisfies Pick<
  OpcionesExtraccion,
  'minBboxDimensionPt' | 'minBboxAreaPt2' | 'resolverImagenTimeoutMs'
>;

const PROMPT_SISTEMA = [
  'Eres un asistente que interpreta imágenes técnicas de temarios universitarios en castellano.',
  'Tu prioridad es crear descripciones útiles para un profesor y para un RAG docente verificable.',
  'Primero decide si la imagen aporta contenido académico indexable.',
  'Si la imagen es un reproductor de vídeo, controles de reproducción, logo, icono decorativo, barra de navegación, interfaz sin contenido del tema, glifo/letra/símbolo aislado o una captura sin información docente, responde exactamente: NO_INDEXAR: <motivo breve>.',
  'Una captura de una herramienta de laboratorio sí es indexable si muestra datos, atributos, gráficas, parámetros, resultados o pasos de práctica, aunque no incluya todavía todo el algoritmo o la métrica final.',
  'Ejemplos indexables: Weka, Orange, notebooks, IDEs, hojas de cálculo, simuladores, paneles con datasets, histogramas, árboles, tablas, salidas de código o configuraciones docentes.',
  'Si sí aporta contenido, usa el texto de la página para contextualizarla: no te quedes solo en formas, colores o ejes si el contexto permite explicar qué concepto ilustra.',
  'Formato obligatorio para imágenes indexables: Interpretación docente: ... Descripción visual: ... Limitaciones: ...',
  'No añadas NO_INDEXAR al final de una descripción indexable. NO_INDEXAR solo puede aparecer como respuesta completa cuando la imagen no debe entrar al RAG.',
  'No inventes etiquetas, valores ni conclusiones que no estén en la imagen o en el texto colindante. Si hay contradicción entre imagen y texto, explícala como incertidumbre.',
  'Máximo 220 palabras.',
].join('\n');

function construirPromptUsuario(textoContexto: string): string {
  if (textoContexto.length === 0) {
    return (
      'Esta imagen aparece en una página sin texto extraíble (probablemente ' +
      'una página totalmente visual). Si no contiene contenido académico ' +
      'autosuficiente, responde NO_INDEXAR. Si sí lo contiene, descríbela ' +
      'con precisión docente y deja claras las limitaciones.'
    );
  }
  const recortado = textoContexto.slice(0, 1_600);
  return (
    `Esta imagen aparece en una página del temario. Texto de la página: ` +
    `"${recortado}". Interpreta la imagen con ese contexto: qué concepto ` +
    `del tema apoya, cómo debe leerla un docente y qué limitaciones visuales ` +
    `hay. Si es solo un reproductor de vídeo, navegación, logo o UI sin ` +
    `contenido docente, responde NO_INDEXAR.`
  );
}

function motivoFiguraNoIndexable(descripcion: string): string | undefined {
  const limpio = descripcion.trim();
  const declaracion = /^NO_INDEXAR\s*:\s*(?<motivo>.+)$/iu.exec(limpio);
  if (declaracion?.groups?.['motivo'] !== undefined) {
    const motivo = declaracion.groups['motivo'].trim();
    return motivo.length > 0 ? motivo : 'imagen sin contenido docente indexable';
  }

  const lower = limpio.toLocaleLowerCase('es');
  const mencionaVideo =
    lower.includes('reproductor de video') ||
    lower.includes('reproductor de vídeo') ||
    lower.includes('interfaz de reproducción de video') ||
    lower.includes('interfaz de reproducción de vídeo') ||
    lower.includes('pantalla de reproducción de video') ||
    lower.includes('pantalla de reproducción de vídeo');
  const mencionaControlesVideo =
    (lower.includes('botón de reproducción') ||
      lower.includes('boton de reproducción') ||
      lower.includes('botón play') ||
      lower.includes('boton play') ||
      lower.includes('barra de progreso') ||
      lower.includes('controles de reproducción')) &&
    (lower.includes('video') || lower.includes('vídeo') || lower.includes('play'));

  if (mencionaVideo || mencionaControlesVideo) {
    return 'reproductor de vídeo o controles sin contenido docente indexable';
  }

  const decorativa =
    lower.includes('imagen decorativa') ||
    lower.includes('logo decorativo') ||
    lower.includes('icono decorativo') ||
    lower.includes('sin contenido académico') ||
    lower.includes('sin contenido academico') ||
    lower.includes('sin información docente') ||
    lower.includes('sin informacion docente');
  if (decorativa) {
    return 'imagen decorativa o sin contenido docente indexable';
  }

  const glifoAislado =
    lower.includes('la imagen muestra la letra') ||
    lower.includes('la imagen muestra una letra') ||
    lower.includes('la imagen muestra el símbolo') ||
    lower.includes('la imagen muestra un símbolo') ||
    lower.includes('la imagen muestra el simbolo') ||
    lower.includes('la imagen muestra un simbolo') ||
    lower.includes('letra mayúscula') ||
    lower.includes('letra minuscula') ||
    lower.includes('letra minúscula') ||
    lower.includes('símbolo gráfico') ||
    lower.includes('simbolo grafico') ||
    lower.includes('carácter tipográfico') ||
    lower.includes('caracter tipografico') ||
    lower.includes('paréntesis') ||
    lower.includes('parentesis') ||
    lower.includes('corchete') ||
    lower.includes('llave tipográfica');
  if (glifoAislado) {
    return 'glifo, letra o símbolo aislado sin contenido docente indexable';
  }

  return undefined;
}

function contieneSenalesDocentesIndexables(texto: string): boolean {
  const lower = texto.toLocaleLowerCase('es');
  const estructuraDocente =
    lower.includes('interpretación docente') ||
    lower.includes('interpretacion docente') ||
    lower.includes('descripción visual') ||
    lower.includes('descripcion visual');
  const contenidoDocente = [
    'weka',
    'orange',
    'notebook',
    'jupyter',
    'ide',
    'dataset',
    'conjunto de datos',
    'iris',
    'atributo',
    'variable objetivo',
    'clasificación',
    'clasificacion',
    'histograma',
    'gráfico',
    'grafico',
    'diagrama',
    'tabla',
    'matriz',
    'parámetro',
    'parametro',
    'modelo',
    'resultado',
    'preprocesamiento',
    'entrenamiento',
    'validación',
    'validacion',
    'validación cruzada',
    'validacion cruzada',
    'sobreajuste',
    'overfitting',
    'id3',
    'árbol',
    'arbol',
    'entropía',
    'entropia',
    'descenso de gradiente',
    'gradiente',
    'regresión',
    'regresion',
    'fórmula',
    'formula',
  ].some((patron) => lower.includes(patron));
  return estructuraDocente && contenidoDocente;
}

function limpiarNoIndexarContradictorio(descripcion: string): string {
  const limpio = descripcion.trim();
  if (/^NO_INDEXAR\s*:/iu.test(limpio)) return limpio;

  const match = /\bNO_INDEXAR\s*:/iu.exec(limpio);
  if (match === null) return limpio;

  const parteIndexable = limpio.slice(0, match.index).trim();
  if (!contieneSenalesDocentesIndexables(parteIndexable)) return limpio;

  return parteIndexable.replace(/[.;:\s]+$/u, '.');
}

function textoContextualParaPagina(
  paginas: ReadonlyArray<PaginaTextoIngesta>,
  pageIndex: number,
): string {
  const enPagina = paginas.find((p) => p.numero === pageIndex);
  if (enPagina !== undefined && enPagina.texto.trim().length > 0) {
    return enPagina.texto.trim();
  }
  return '';
}

function vectorAFloat32Bytes(vec: ReadonlyArray<number>): Uint8Array {
  const f = new Float32Array(vec.length);
  for (let i = 0; i < vec.length; i++) {
    f[i] = vec[i] ?? 0;
  }
  return new Uint8Array(f.buffer, f.byteOffset, f.byteLength);
}

function idImagenDefecto(sourceId: string, hash: string): string {
  return `img-${sourceId}-${hash.slice(0, 16)}`;
}

function idChunkDefecto(sourceId: string, hash: string): string {
  return `chunk-img-${sourceId}-${hash.slice(0, 16)}`;
}

function isoAhora(): string {
  return new Date().toISOString();
}

function codigoDe(e: unknown): string {
  if (e instanceof ErrorPipelineCodigo) return e.codigo;
  if (e instanceof ErrorTipado) return e.codigo;
  if (e instanceof Error) return e.constructor.name;
  return 'UNKNOWN';
}

function textoSeguro(valor: unknown): string | undefined {
  if (typeof valor === 'string') return valor;
  if (typeof valor === 'number' || typeof valor === 'boolean') return String(valor);
  return undefined;
}

function limpiarDetalleError(texto: string): string {
  return texto
    .replace(/Bearer\s+[^\s"'`]+/giu, 'Bearer [redactado]')
    .replace(/\bsk-[A-Za-z0-9_-]{8,}\b/gu, 'sk-[redactado]')
    .replace(/(api[_-]?key=)[^&\s]+/giu, '$1[redactado]')
    .replace(/([?&](?:key|token|api_key)=)[^&\s]+/giu, '$1[redactado]')
    .replace(/\s+/gu, ' ')
    .trim()
    .slice(0, 320);
}

function detalleDe(e: unknown): string | undefined {
  const partes: string[] = [];

  if (e instanceof ErrorTipado) {
    if (e.message.length > 0) partes.push(e.message);
    const metadatos = e.metadatos;
    for (const clave of [
      'httpStatus',
      'status',
      'statusCode',
      'proveedor',
      'provider',
      'modelo',
      'model',
      'endpoint',
      'causaTipo',
    ]) {
      const valor = textoSeguro(metadatos[clave]);
      if (valor !== undefined && valor.length > 0) partes.push(`${clave}=${valor}`);
    }
  } else if (e instanceof ErrorPipelineCodigo) {
    partes.push(e.message);
  } else if (e instanceof Error) {
    if (e.message.length > 0) partes.push(e.message);
  }

  const detalle = limpiarDetalleError(partes.join(' | '));
  return detalle.length > 0 ? detalle : undefined;
}

function errorPersistido(codigo: string, detalle: string | undefined): string {
  return detalle !== undefined && detalle.length > 0 ? `${codigo}: ${detalle}` : codigo;
}

function deduplicarPorHash(imagenes: ReadonlyArray<ImagenExtraida>): ReadonlyArray<ImagenExtraida> {
  const vistos = new Set<string>();
  const unicas: ImagenExtraida[] = [];
  for (const img of imagenes) {
    if (vistos.has(img.hash)) continue;
    vistos.add(img.hash);
    unicas.push(img);
  }
  return unicas;
}

function referenciaFigura(opciones: OpcionesPipelineMultimodal, page: number): string {
  const titulo = opciones.sourceTitle?.trim();
  const fuente =
    titulo !== undefined && titulo.length > 0 ? titulo : (opciones.sourcePath ?? opciones.sourceId);
  return `Figura detectada en PDF/Tema: ${fuente}, p. ${String(page)}.`;
}

function contenidoCaption(args: {
  readonly referencia: string;
  readonly descripcion: string;
  readonly bbox: { readonly x: number; readonly y: number; readonly w: number; readonly h: number };
}): string {
  return [
    args.referencia,
    `Zona visual: x=${args.bbox.x.toFixed(2)}, y=${args.bbox.y.toFixed(2)}, w=${args.bbox.w.toFixed(2)}, h=${args.bbox.h.toFixed(2)}.`,
    `Descripción visual: ${args.descripcion.trim()}`,
  ].join('\n');
}

/**
 * Procesa todas las imágenes embebidas en un PDF y persiste cada una
 * en la tabla `imagenes` con su descripción (chunk `figure_caption`)
 * y embedding multimodal opcional.
 *
 * No lanza si las llamadas LLM/embedding fallan: los errores se
 * recogen en `errores[]` y el ingest sigue (política de degradación
 * ordenada).
 *
 * @throws `ErrorTipado(INGEST_PDF_PROTEGIDO)` si el PDF está cifrado.
 * @throws `ErrorTipado(INGEST_PDF_INVALIDO)` si pdfjs no puede abrir
 *   el PDF.
 */
export async function procesarImagenesDePdf(
  pdfBytes: Uint8Array,
  opciones: OpcionesPipelineMultimodal,
): Promise<ResultadoPipeline> {
  const ahora = opciones.ahora ?? isoAhora;
  const idImagen = opciones.idImagen ?? ((img) => idImagenDefecto(opciones.sourceId, img.hash));
  const idChunk =
    opciones.idChunkDescripcion ?? ((img) => idChunkDefecto(opciones.sourceId, img.hash));

  const imagenes = deduplicarPorHash(
    await extraerImagenesPdf(pdfBytes, OPCIONES_EXTRACCION_FIGURAS_DOCENTES),
  );
  const errores: ErrorPipeline[] = [];
  const chunksDescripcion: RegistroChunk[] = [];
  let procesadas = 0;
  let idempotenciaHits = 0;
  let bboxInvalidos = 0;
  let noIndexables = 0;

  // Asegura que el directorio de blobs existe (0o700).
  try {
    mkdirSync(opciones.blobStoreDir, { recursive: true, mode: 0o700 });
  } catch {
    // Si ya existe, ok.
  }

  // F2.4 (plan de mejora 2026-06): la descripción con visión y el
  // embedding son las etapas lentas (una llamada remota por figura).
  // Se computan EN PARALELO con límite de concurrencia; la persistencia
  // (blobs, chunks, upserts SQLite) sigue siendo secuencial y en el
  // orden original para mantener chunkIdx y contadores deterministas.
  const validas = imagenes.filter((img) => {
    if (img.bbox.w <= 0 || img.bbox.h <= 0) {
      bboxInvalidos++;
      return false;
    }
    return true;
  });

  interface FaseRemota {
    descripcionTexto?: string | undefined;
    errorDescripcion?: string | undefined;
    detalleDescripcion?: string | undefined;
    motivoNoIndexable?: string | undefined;
    embeddingBytes?: Uint8Array | undefined;
    errorEmbedding?: string | undefined;
    detalleEmbedding?: string | undefined;
  }

  const faseRemota = async (img: (typeof validas)[number]): Promise<FaseRemota> => {
    const out: FaseRemota = {};
    const textoContexto = textoContextualParaPagina(opciones.paginasTexto, img.pageIndex);
    const timeoutMs = numeroPositivoO(
      opciones.timeoutDescripcionMs,
      TIMEOUT_DESCRIPCION_MS_DEFECTO,
    );
    const intentos = Math.max(
      1,
      Math.floor(numeroPositivoO(opciones.intentosDescripcion, INTENTOS_DESCRIPCION_DEFECTO)),
    );
    const retardoMs = numeroPositivoO(opciones.retardoReintentoMs, RETARDO_REINTENTO_MS_DEFECTO);
    try {
      const r = await describirFiguraConReintentos({
        driver: opciones.driverVision,
        modelo: opciones.modeloVision,
        sistema: PROMPT_SISTEMA,
        texto: construirPromptUsuario(textoContexto),
        imagen: { blob: img.blob, mime: img.mime },
        maxTokens: 384,
        timeoutMs,
        intentos,
        retardoMs,
      });
      const descripcionLimpia = limpiarNoIndexarContradictorio(r.texto);
      out.motivoNoIndexable = motivoFiguraNoIndexable(descripcionLimpia);
      if (out.motivoNoIndexable === undefined) {
        out.descripcionTexto = descripcionLimpia;
      }
    } catch (e) {
      out.errorDescripcion = codigoDe(e);
      out.detalleDescripcion = detalleDe(e);
    }
    if (opciones.backendEmbedding !== undefined && out.motivoNoIndexable === undefined) {
      try {
        const vec = await opciones.backendEmbedding.embedirImagen(img.blob);
        out.embeddingBytes = vectorAFloat32Bytes(vec);
      } catch (e) {
        out.errorEmbedding = codigoDe(e);
        out.detalleEmbedding = detalleDe(e);
      }
    }
    return out;
  };

  const remotos = await mapConcurrencia(validas, CONCURRENCIA_VISION, faseRemota);

  for (let i = 0; i < validas.length; i++) {
    const img = validas[i];
    const remoto = remotos[i];
    if (img === undefined || remoto === undefined) continue;
    const { descripcionTexto, motivoNoIndexable, embeddingBytes } = remoto;
    const errorDescripcion = remoto.errorDescripcion;
    const detalleDescripcion = remoto.detalleDescripcion;
    const errorEmbedding = remoto.errorEmbedding;
    const detalleEmbedding = remoto.detalleEmbedding;
    if (motivoNoIndexable !== undefined) noIndexables++;
    if (errorDescripcion !== undefined) {
      errores.push({
        hash: img.hash,
        etapa: 'descripcion',
        codigo: errorDescripcion,
        ...(detalleDescripcion !== undefined ? { detalle: detalleDescripcion } : {}),
      });
    }
    if (errorEmbedding !== undefined) {
      errores.push({
        hash: img.hash,
        etapa: 'embedding',
        codigo: errorEmbedding,
        ...(detalleEmbedding !== undefined ? { detalle: detalleEmbedding } : {}),
      });
    }

    // 3. Persistir blob PNG en disco.
    const blobRef = `${img.hash.slice(0, 32)}.png`;
    const rutaBlob = join(opciones.blobStoreDir, blobRef);
    writeFileSync(rutaBlob, Buffer.from(img.blob), { mode: 0o600 });

    // 4. Si hay descripción, crear chunk figure_caption.
    let descripcionChunkId: string | undefined;
    if (descripcionTexto !== undefined) {
      descripcionChunkId = idChunk(img);
      const referencia = referenciaFigura(opciones, img.pageIndex);
      const contenido = contenidoCaption({
        referencia,
        descripcion: descripcionTexto,
        bbox: img.bbox,
      });
      const chunkReg: RegistroChunk = {
        id: descripcionChunkId,
        sourceId: opciones.sourceId,
        chunkIdx: 1_000_000 + procesadas,
        fingerprint: fingerprintTextoNormalizado(
          `${opciones.sourceId}:figure:${img.hash}:${contenido}`,
        ),
        content: contenido,
        contentType: 'figure_caption',
        lang: 'es',
        page: img.pageIndex,
        needsReview: false,
        metadata: {
          fase: 10,
          generadoPor: 'pipeline-multimodal',
          page: img.pageIndex,
          figureHash: img.hash,
          bbox: img.bbox,
          sourcePath: opciones.sourcePath,
          sourceTitle: opciones.sourceTitle,
          reference: referencia,
        },
        ...(opciones.asignaturaId !== undefined ? { asignaturaId: opciones.asignaturaId } : {}),
      };
      try {
        insertarChunk(opciones.store, chunkReg);
        chunksDescripcion.push(chunkReg);
      } catch {
        // El chunk ya existe (reingestión idempotente). Conservamos el id.
      }
    }

    // 5. Upsert en la tabla imagenes.
    const errorCombinado = [
      errorDescripcion !== undefined
        ? errorPersistido(errorDescripcion, detalleDescripcion)
        : undefined,
      errorEmbedding !== undefined ? errorPersistido(errorEmbedding, detalleEmbedding) : undefined,
      motivoNoIndexable !== undefined
        ? `${CODIGO_FIGURA_NO_INDEXABLE}: ${motivoNoIndexable}`
        : undefined,
    ].filter((e): e is string => e !== undefined);
    const reg: RegistroImagen = {
      id: idImagen(img),
      sourceId: opciones.sourceId,
      page: img.pageIndex,
      bbox: img.bbox,
      mime: img.mime,
      hash: img.hash,
      blobRef,
      createdAt: ahora(),
      ...(opciones.asignaturaId !== undefined ? { asignaturaId: opciones.asignaturaId } : {}),
      ...(descripcionChunkId !== undefined ? { descripcionChunkId } : {}),
      ...(embeddingBytes !== undefined && opciones.backendEmbedding !== undefined
        ? {
            embeddingModelo: opciones.backendEmbedding.id,
            embeddingVec: embeddingBytes,
          }
        : {}),
      ...(errorCombinado.length > 0 ? { error: errorCombinado.join(',') } : {}),
    };
    const resultUpsert = upsertImagen(opciones.store, reg);
    if (resultUpsert.accion === 'actualizado') {
      idempotenciaHits++;
    }
    procesadas++;
  }

  return {
    imagenesProcesadas: procesadas,
    chunksDescripcion,
    imagenesNoIndexables: noIndexables,
    errores,
    idempotenciaHits,
    bboxInvalidoDescartados: bboxInvalidos,
  };
}
