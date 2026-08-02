/**
 * @module @uni-686f6c61/teacher-rubrics/generador-asistido
 *
 * Generación asistida de rúbricas desde descripción libre (fase 11
 * F11-R1). El profesor da una frase ("Práctica de A* con explicación
 * del algoritmo y código en Python") y el LLM devuelve una rúbrica
 * estructurada en JSON.
 *
 * El driver `DriverLLM` se inyecta. **No hay dependencia runtime con
 * `teacher-llm-router`**: el caller (handler CLI o test) instancia
 * el driver concreto. Esto mantiene `teacher-rubrics` ligero y
 * desacoplado del router.
 *
 * Validación dura: la respuesta del LLM se extrae (admite respuesta
 * con texto explicativo o envuelta en ```json```), se parsea como
 * JSON y se valida con `parsearRubric`. Cualquier fallo se envuelve
 * en `RUBRIC_GENERACION_INVALIDA` con metadatos accionables.
 *
 * **Reescritura de `id` y `asignaturaId`**: el LLM puede inventarse
 * estos campos; el generador los SOBRESCRIBE con los proporcionados
 * por el caller para garantizar que la rúbrica se guarda en el
 * directorio correcto.
 */

import { CODIGOS_ERROR, ErrorTipado } from '@uni-686f6c61/core';
import type { ChatArgs, DriverLLM, RespuestaLLM } from '@uni-686f6c61/teacher-llm-router';
import { parsearRubric } from './schema.js';
import type { Rubric } from './types.js';

const REGEX_ID = /^[a-z0-9_-]{1,64}$/;
const REGEX_ASIGNATURA_ID = /^[a-zA-Z0-9_-]{1,64}$/;
const MAX_TOKENS_SALIDA_DEFECTO = 131_072;

export interface ArgsGenerarRubric {
  /** Texto del profesor describiendo el ejercicio. */
  readonly descripcion: string;
  /** Driver LLM inyectado por el caller. */
  readonly driverLlm: DriverLLM;
  /** Modelo concreto a usar (con suficiente capacidad de razonamiento). */
  readonly modelo: string;
  /** Id de la asignatura propietaria. */
  readonly asignaturaId: string;
  /** Id deseado para la rúbrica resultante. */
  readonly id: string;
  /** Override del nombre humano (defecto: "Rúbrica de <descripcion-corta>"). */
  readonly nombre?: string;
  /** Nota máxima (defecto 10). */
  readonly notaMaxima?: number;
  /** Sistema prompt opcional. */
  readonly sistema?: string;
  /** Temperatura (defecto 0.2 para máxima estructura). */
  readonly temperatura?: number;
  /** Presupuesto máximo de tokens de salida para la rúbrica. Defecto 131072. */
  readonly maxTokensSalida?: number;
  /** Timeout duro de la llamada LLM. Si se agota, se aborta la petición. */
  readonly timeoutMs?: number;
}

const PROMPT_SISTEMA_DEFECTO =
  'Eres un asistente que genera rúbricas de evaluación educativa en formato ' +
  'JSON estricto. SIEMPRE devuelves un único objeto JSON con la estructura ' +
  'pedida. NO añadas texto explicativo fuera del JSON. Redactas criterios ' +
  'observables, atómicos y deterministas: la nota debe depender de evidencias ' +
  'presentes en la entrega, no de impresiones generales del profesorado.';

function promptUsuario(
  descripcion: string,
  asignaturaId: string,
  id: string,
  notaMaxima: number,
): string {
  return (
    `Genera una rúbrica de evaluación para el siguiente ejercicio:\n\n` +
    `"${descripcion}"\n\n` +
    `Reglas estrictas del JSON de respuesta:\n` +
    `- Campo "id": "${id}".\n` +
    `- Campo "nombre": texto breve y descriptivo de la rúbrica.\n` +
    `- Campo "asignaturaId": "${asignaturaId}".\n` +
    `- Campo "version": 1.\n` +
    `- Campo "notaMaxima": ${String(notaMaxima)}.\n` +
    `- Campo opcional "artefactoEvaluado": objeto con "tipo" en {"laboratorio","practica","ejercicio","pack_ejercicios","otro"}, "titulo" y "entregablesEsperados". Úsalo para asociar la rúbrica al laboratorio, práctica o ejercicio descrito.\n` +
    `- Campo "criterios": array de 8..12 objetos atómicos. No generes criterios paraguas como "calidad general". Deben cubrir, como mínimo:\n` +
    `  1) criterios técnicos del contenido o solución,\n` +
    `  2) criterios de realización y entrega,\n` +
    `  3) criterios de comunicación, exposición o habilidades transversales cuando proceda.\n` +
    `Cada criterio tiene:\n` +
    `  - "id": slug en minúsculas (regex ^[a-z0-9_-]{1,64}$).\n` +
    `  - "nombre", "descripcion": texto.\n` +
    `  - "categoria": uno de {"tecnico","realizacion_entrega","comunicacion_exposicion","habilidades_transversales"}.\n` +
    `  - "entregableAsociado": nombre del documento, código, informe, defensa, presentación o pieza donde se evalúa.\n` +
    `  - "evidencias": array de 2..4 frases observables que el corrector debe buscar literalmente o inferir de forma directa en la entrega.\n` +
    `  - "condicionesCumplimiento": array de 2..5 condiciones atómicas, comprobables y no solapadas.\n` +
    `  - "penalizacionesCriticas": array de 0..3 reglas objetivas que limitan el nivel si aparecen errores graves.\n` +
    `  - "metodoEvaluacion": una frase que explique cómo elegir el nivel sin juicio subjetivo.\n` +
    `  - "peso": número entre 0 y 1. LA SUMA DE PESOS DEBE SER EXACTAMENTE 1.0.\n` +
    `  - "descriptores": array de exactamente 4 niveles con\n` +
    `    "nivel" en {1, 2, 3, 4}, "etiqueta" en {"Insuficiente",\n` +
    `    "Aprobado", "Notable", "Excelente"}, "descripcion" y\n` +
    `    "puntuacion" entre 0 y 1 (1=4, 0.75=3, 0.5=2, 0=1). Cada descriptor debe decir cuántas condiciones/evidencias cumple y qué errores bloquean el nivel.\n\n` +
    `Distribución recomendada de pesos: 60-70% técnico, 20-30% realización/entrega, 10-20% comunicación y habilidades transversales. Ajusta solo si la actividad lo exige.\n` +
    `Devuelve SOLO el JSON, sin markdown ni texto adicional.`
  );
}

function nombrePorDefecto(descripcion: string): string {
  const prefijo = 'Rúbrica de ';
  const limpio = descripcion.trim().replace(/\s+/g, ' ');
  const maxDescripcion = 128 - prefijo.length;
  if (limpio.length <= maxDescripcion) return `${prefijo}${limpio}`;
  return `${prefijo}${limpio.slice(0, maxDescripcion - 3).trimEnd()}...`;
}

async function chatRubricConTimeout(
  driver: DriverLLM,
  args: Omit<ChatArgs, 'señalAbort'>,
  timeoutMs: number | undefined,
): Promise<RespuestaLLM> {
  if (timeoutMs === undefined) return driver.chat(args);
  if (timeoutMs <= 0) throw new Error(`timeout tras ${String(timeoutMs)} ms`);
  const abortController = new AbortController();
  let agotado = false;
  let timeout: ReturnType<typeof setTimeout> | undefined;
  const llamada = driver.chat({ ...args, señalAbort: abortController.signal });
  const limite = new Promise<never>((_resolve, reject) => {
    timeout = setTimeout(() => {
      agotado = true;
      abortController.abort();
      reject(new Error(`timeout tras ${String(timeoutMs)} ms`));
    }, timeoutMs);
    if (typeof timeout === 'object' && timeout !== null && 'unref' in timeout) {
      timeout.unref();
    }
  });
  try {
    return await Promise.race([llamada, limite]);
  } finally {
    if (timeout !== undefined) clearTimeout(timeout);
    if (agotado) void llamada.catch(() => undefined);
  }
}

/**
 * Extrae un objeto JSON de una cadena. Acepta:
 *   - JSON puro.
 *   - JSON envuelto en bloque markdown ```json ... ``` o ``` ... ```.
 *   - JSON con texto antes/después (busca primer `{` y último `}`).
 */
function extraerJson(texto: string): unknown {
  let candidato = texto.trim();
  // Quitar bloque markdown si lo hay.
  const matchBloque = candidato.match(/```(?:json)?\s*\n?([\s\S]*?)\n?```/);
  if (matchBloque?.[1] !== undefined) {
    candidato = matchBloque[1].trim();
  }
  // Si todavía no es JSON puro, buscar el primer `{` y el último `}`.
  if (!candidato.startsWith('{')) {
    const inicio = candidato.indexOf('{');
    const fin = candidato.lastIndexOf('}');
    if (inicio === -1 || fin === -1 || fin <= inicio) {
      throw new Error('no se ha encontrado un objeto JSON en la respuesta');
    }
    candidato = candidato.slice(inicio, fin + 1);
  }
  return JSON.parse(candidato);
}

/**
 * Genera una rúbrica con asistencia LLM. Lanza
 * `ErrorTipado(RUBRIC_GENERACION_INVALIDA)` ante cualquier fallo de
 * formato, validación o llamada al driver.
 */
export async function generarRubricDesdeDescripcion(args: ArgsGenerarRubric): Promise<Rubric> {
  // Validación de inputs ANTES de tocar el LLM.
  if (typeof args.descripcion !== 'string' || args.descripcion.trim().length === 0) {
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.RUBRIC_GENERACION_INVALIDA,
      mensaje: 'La descripción del ejercicio está vacía.',
      metadatos: { motivo: 'descripcion-vacia' },
    });
  }
  if (!REGEX_ID.test(args.id)) {
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.RUBRIC_ID_INVALIDO,
      mensaje: `Id de rúbrica inválido: "${args.id}".`,
      metadatos: { campo: 'id', valor: args.id, regex: REGEX_ID.source },
    });
  }
  if (!REGEX_ASIGNATURA_ID.test(args.asignaturaId)) {
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.RUBRIC_ID_INVALIDO,
      mensaje: `asignaturaId inválido: "${args.asignaturaId}".`,
      metadatos: {
        campo: 'asignaturaId',
        valor: args.asignaturaId,
        regex: REGEX_ASIGNATURA_ID.source,
      },
    });
  }

  const notaMaxima = args.notaMaxima ?? 10;
  const sistema = args.sistema ?? PROMPT_SISTEMA_DEFECTO;
  const usuario = promptUsuario(args.descripcion, args.asignaturaId, args.id, notaMaxima);

  // Llamada al LLM.
  let respuestaTexto: string;
  try {
    const respuesta = await chatRubricConTimeout(
      args.driverLlm,
      {
        modelo: args.modelo,
        temperatura: args.temperatura ?? 0.2,
        maxTokens: args.maxTokensSalida ?? MAX_TOKENS_SALIDA_DEFECTO,
        mensajes: [
          { rol: 'system', contenido: sistema },
          { rol: 'user', contenido: usuario },
        ],
      },
      args.timeoutMs,
    );
    respuestaTexto = respuesta.texto;
  } catch (causa: unknown) {
    const causaTipo = causa instanceof Error ? causa.constructor.name : typeof causa;
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.RUBRIC_GENERACION_INVALIDA,
      mensaje: 'El driver LLM falló al generar la rúbrica.',
      metadatos: { motivo: 'driver-fallo', causaTipo },
      causa,
    });
  }

  // Extracción + parseo JSON.
  let raw: unknown;
  try {
    raw = extraerJson(respuestaTexto);
  } catch (causa: unknown) {
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.RUBRIC_GENERACION_INVALIDA,
      mensaje: 'La respuesta del LLM no contiene JSON válido.',
      metadatos: { motivo: 'json-invalido' },
      causa,
    });
  }

  // Sobrescribir id y asignaturaId con los proporcionados (defensa
  // contra el LLM inventándose los campos).
  if (typeof raw === 'object' && raw !== null) {
    const obj = raw as Record<string, unknown>;
    obj['id'] = args.id;
    obj['asignaturaId'] = args.asignaturaId;
    const nombre = args.nombre ?? obj['nombre'];
    obj['nombre'] =
      typeof nombre === 'string' && nombre.trim().length > 0
        ? nombre
        : nombrePorDefecto(args.descripcion);
  }

  // Validación final con el esquema.
  try {
    return parsearRubric(raw);
  } catch (causa: unknown) {
    const codigoOriginal = causa instanceof ErrorTipado ? causa.codigo : 'desconocido';
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.RUBRIC_GENERACION_INVALIDA,
      mensaje: 'La rúbrica generada por el LLM no cumple el esquema.',
      metadatos: {
        motivo: 'schema-fallo',
        codigoOriginal,
      },
      causa,
    });
  }
}
