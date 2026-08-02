/**
 * @module @uni-686f6c61/teacher-kb/skin-in-the-game/verificarImagen
 *
 * Verificador anti-alucinación para descripciones de imagen
 * generadas por el LLM multimodal (fase 10 bloque A8). Aplica al
 * dominio visual el mismo principio que el repo ya aplica al texto
 * (mathjs allowlist, citas verificables, code-verify): NO confiar en
 * lo que dice el LLM, **verificar** con una segunda mirada.
 *
 * Estrategia:
 *   1. Pedir al `DriverLLMVision` una SEGUNDA descripción de la
 *      misma imagen con prompt distinto al original ("describe
 *      ÚNICAMENTE lo que ves, sin contextualizar").
 *   2. Calcular similitud semántica entre la descripción esperada
 *      (la generada en el pipeline) y la nueva descripción
 *      verificadora usando un `CalculadorSimilitudTextual` inyectado
 *      (típicamente respaldado por `paraphrase-multilingual-MiniLM`
 *      + `similitudCoseno` de teacher-embeddings-router).
 *   3. Si la similitud queda por debajo del umbral, pedir al LLM una
 *      tercera llamada con prompt comparativo para enumerar las
 *      diferencias concretas.
 *   4. Aplicar checks duros adicionales:
 *      - Números/cifras `\d+(\.\d+)?` presentes en la descripción
 *        esperada deben aparecer también en la generada. Si NO, se
 *        añaden a `diferencias` con prefijo claro.
 *      - Texto literal entrecomillado en la esperada debe aparecer
 *        en la generada. Si NO, se añade a `diferencias`.
 *
 * **Performance / política de uso**:
 *   El verificador NO se invoca durante la ingesta (cada imagen
 *   supondría 2-3 llamadas LLM extra). Se invoca **bajo demanda**
 *   cuando el sistema está a punto de citar la descripción de una
 *   imagen en una respuesta al alumno como evidencia. Es decir,
 *   verificación tardía en tiempo de respuesta, no temprana en
 *   tiempo de ingesta. Esto mantiene el coste acotado: solo se
 *   verifican imágenes que el sistema va a citar realmente.
 *
 * @see packages/teacher-llm-router/src/drivers/vision-base.ts
 * @see packages/teacher-embeddings-router/src/backends/clip-local.ts (similitudCoseno)
 */

import { CODIGOS_ERROR, ErrorTipado } from '@uni-686f6c61/core';
import type { DriverLLMVision } from '@uni-686f6c61/teacher-llm-router';

/**
 * Calculador de similitud textual inyectable. Cualquier objeto que
 * implemente `similitud(a, b) -> [0..1]` encaja: implementaciones
 * típicas son (1) Jaccard sobre tokens para pruebas, (2) embeddings
 * vía `paraphrase-multilingual-MiniLM` + `similitudCoseno` en
 * producción.
 */
export interface CalculadorSimilitudTextual {
  similitud(a: string, b: string): Promise<number>;
}

export interface ArgsVerificarImagen {
  /** Descripción que el pipeline generó originalmente para esta imagen. */
  readonly descripcionEsperada: string;
  /** Bytes de la imagen (mismo blob usado en la descripción original). */
  readonly imagenBlob: Uint8Array;
  /** MIME del blob. Validado por `validarImagenVision` aguas abajo. */
  readonly mime: string;
  /** Driver vision a usar para la segunda descripción y la enumeración de diferencias. */
  readonly driverVision: DriverLLMVision;
  /** Modelo multimodal a usar (con `capabilities.vision === true`). */
  readonly modelo: string;
  /** Calculador de similitud textual. */
  readonly similitud: CalculadorSimilitudTextual;
  /** Umbral por debajo del cual `coincide: false`. Defecto 0.6. */
  readonly umbralCoincidencia?: number;
  readonly señalAbort?: AbortSignal;
}

export interface ResultadoVerificacion {
  /** `true` si la similitud >= umbral. */
  readonly coincide: boolean;
  /** Similitud calculada en [0..1]. */
  readonly confidencia: number;
  /** Razonamiento humano-legible (por defecto, un resumen del proceso). */
  readonly justificacion: string;
  /** Lo que el LLM realmente describió en la segunda llamada. */
  readonly descripcionGenerada: string;
  /** Lista de diferencias detectadas (vacía si todo cuadra). */
  readonly diferencias: ReadonlyArray<string>;
  /** Modelo usado para la verificación. */
  readonly modelo: string;
  /** Tiempo total de la verificación en ms. */
  readonly tiempoMs: number;
}

const UMBRAL_DEFECTO = 0.6;

const PROMPT_VERIFICADOR =
  'Describe ÚNICAMENTE lo que ves en esta imagen. No interpretes, no ' +
  'contextualices, no asumas el dominio académico. Enumera elementos ' +
  'visuales concretos: formas, colores, texto visible literal, números ' +
  'visibles, líneas, flechas, etiquetas. Máximo 150 palabras. Si NO ves ' +
  'algo con claridad, di "ilegible" o "incierto".';

function promptComparador(esperada: string, generada: string): string {
  return (
    'Compara estas dos descripciones de la misma imagen y enumera, en ' +
    'líneas separadas (máximo 5), los hechos concretos que aparecen en ' +
    'una pero NO en la otra. Sé conciso, sin justificaciones largas. ' +
    'Si ambas describen lo mismo, responde literalmente "sin diferencias detectadas".\n\n' +
    `Descripción esperada:\n${esperada}\n\n` +
    `Descripción generada:\n${generada}`
  );
}

/** Regex para números con o sin decimales (separador `.`). */
const REGEX_NUMERO = /\b\d+(?:\.\d+)?\b/g;
/** Regex para texto entrecomillado (dobles o simples; capturamos el interior). */
const REGEX_ENTRECOMILLADO = /["'“”]([^"'“”\n]{1,200}?)["'“”]/g;

function extraerNumeros(texto: string): ReadonlyArray<string> {
  return [...texto.matchAll(REGEX_NUMERO)].map((m) => m[0]);
}

function extraerEntrecomillados(texto: string): ReadonlyArray<string> {
  const out: string[] = [];
  for (const m of texto.matchAll(REGEX_ENTRECOMILLADO)) {
    const valor = m[1];
    if (typeof valor === 'string' && valor.length > 0) out.push(valor);
  }
  return out;
}

function parsearLineas(texto: string): ReadonlyArray<string> {
  return texto
    .split(/[\n\r]+/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0 && !/^sin\s+diferencias\s+detectadas\.?$/i.test(l));
}

function codigoDe(e: unknown): string {
  if (e instanceof ErrorTipado) return e.codigo;
  if (e instanceof Error) return e.constructor.name;
  return 'UNKNOWN';
}

/**
 * Verifica que una descripción de imagen NO sea una alucinación.
 * Hace 2-3 llamadas al LLM multimodal (más una al calculador de
 * similitud textual).
 *
 * @throws `ErrorTipado(KB_SKIN_VERIFICACION_IMAGEN_FALLIDA)` con
 *   `causa` anidada si el driver vision o el calculador de
 *   similitud fallan, o si los inputs son inválidos (blob vacío,
 *   descripción vacía).
 */
export async function verificarImagen(args: ArgsVerificarImagen): Promise<ResultadoVerificacion> {
  const inicio = Date.now();

  // 1. Validación de inputs (antes de tocar el LLM).
  if (!(args.imagenBlob instanceof Uint8Array) || args.imagenBlob.length === 0) {
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.KB_SKIN_VERIFICACION_IMAGEN_FALLIDA,
      mensaje: 'verificarImagen: el blob de imagen está vacío.',
      metadatos: { motivo: 'blob-vacio', modelo: args.modelo },
    });
  }
  if (typeof args.descripcionEsperada !== 'string' || args.descripcionEsperada.length === 0) {
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.KB_SKIN_VERIFICACION_IMAGEN_FALLIDA,
      mensaje: 'verificarImagen: la descripción esperada está vacía.',
      metadatos: { motivo: 'descripcion-vacia', modelo: args.modelo },
    });
  }

  const umbral = args.umbralCoincidencia ?? UMBRAL_DEFECTO;

  // 2. Segunda descripción verificadora (prompt anti-contextual).
  let descripcionGenerada: string;
  try {
    const r = await args.driverVision.chatConImagen({
      modelo: args.modelo,
      sistema: 'Eres un verificador de imágenes. Solo describes lo que se ve, sin asumir contexto.',
      texto: PROMPT_VERIFICADOR,
      imagen: { blob: args.imagenBlob, mime: args.mime },
      maxTokens: 256,
      ...(args.señalAbort !== undefined ? { señalAbort: args.señalAbort } : {}),
    });
    descripcionGenerada = r.texto;
  } catch (causa: unknown) {
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.KB_SKIN_VERIFICACION_IMAGEN_FALLIDA,
      mensaje: 'No se pudo obtener la descripción verificadora del LLM multimodal.',
      metadatos: {
        motivo: 'driver-vision-fallo',
        modelo: args.modelo,
        causaCodigo: codigoDe(causa),
        tiempoMs: Date.now() - inicio,
      },
      causa,
    });
  }

  // 3. Similitud textual.
  let confidencia: number;
  try {
    confidencia = await args.similitud.similitud(args.descripcionEsperada, descripcionGenerada);
  } catch (causa: unknown) {
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.KB_SKIN_VERIFICACION_IMAGEN_FALLIDA,
      mensaje: 'No se pudo calcular la similitud textual entre descripciones.',
      metadatos: {
        motivo: 'similitud-fallo',
        modelo: args.modelo,
        causaCodigo: codigoDe(causa),
        tiempoMs: Date.now() - inicio,
      },
      causa,
    });
  }
  if (!Number.isFinite(confidencia)) {
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.KB_SKIN_VERIFICACION_IMAGEN_FALLIDA,
      mensaje: `El calculador de similitud devolvió un valor no finito: ${String(confidencia)}.`,
      metadatos: { motivo: 'similitud-no-finita', modelo: args.modelo },
    });
  }
  // Acotar al rango [0, 1] por defensividad.
  if (confidencia < 0) confidencia = 0;
  if (confidencia > 1) confidencia = 1;

  // 4. Checks duros: números y texto entrecomillado de la esperada
  //    deben aparecer en la generada. Cualquier ausencia se añade a
  //    `diferenciasDuras`.
  const diferenciasDuras: string[] = [];
  for (const numero of extraerNumeros(args.descripcionEsperada)) {
    if (!descripcionGenerada.includes(numero)) {
      diferenciasDuras.push(
        `número ${numero} mencionado en la descripción esperada NO está en la imagen real`,
      );
    }
  }
  for (const literal of extraerEntrecomillados(args.descripcionEsperada)) {
    if (!descripcionGenerada.toLowerCase().includes(literal.toLowerCase())) {
      diferenciasDuras.push(
        `texto literal "${literal}" mencionado en la descripción esperada NO aparece en la imagen real`,
      );
    }
  }

  // 5. Si la similitud queda por debajo del umbral, pedir
  //    enumeración de diferencias al LLM (3ª llamada). Si esta
  //    llamada falla, NO propagamos: degradación ordenada con
  //    diferencias vacías + las duras.
  let diferenciasLLM: ReadonlyArray<string> = [];
  if (confidencia < umbral || diferenciasDuras.length > 0) {
    try {
      const r = await args.driverVision.chatConImagen({
        modelo: args.modelo,
        sistema: 'Eres un comparador de descripciones de imagen.',
        texto: promptComparador(args.descripcionEsperada, descripcionGenerada),
        imagen: { blob: args.imagenBlob, mime: args.mime },
        maxTokens: 256,
        ...(args.señalAbort !== undefined ? { señalAbort: args.señalAbort } : {}),
      });
      diferenciasLLM = parsearLineas(r.texto);
    } catch {
      // Degradación ordenada: la enumeración no es crítica.
      diferenciasLLM = [];
    }
  }

  // 6. Construir resultado.
  const todasDiferencias = [...diferenciasDuras, ...diferenciasLLM];
  const coincide = confidencia >= umbral && diferenciasDuras.length === 0;
  const justificacion = coincide
    ? `Similitud ${confidencia.toFixed(2)} >= umbral ${umbral.toFixed(2)} y sin discrepancias duras en números/literales.`
    : confidencia < umbral
      ? `Similitud ${confidencia.toFixed(2)} < umbral ${umbral.toFixed(2)}: las descripciones divergen.`
      : `Similitud ${confidencia.toFixed(2)} aceptable, pero ${String(diferenciasDuras.length)} discrepancia(s) dura(s) en números/literales.`;

  return {
    coincide,
    confidencia,
    justificacion,
    descripcionGenerada,
    diferencias: todasDiferencias,
    modelo: args.modelo,
    tiempoMs: Date.now() - inicio,
  };
}
