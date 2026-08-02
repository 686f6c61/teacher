/**
 * @module @uni-686f6c61/teacher-correction/prompts
 *
 * Prompts en castellano RAE estricto para el corrector. Hay dos
 * familias:
 *
 *   - `promptPorCriterio`: una llamada al LLM por cada criterio de
 *     la rúbrica. Se le da el criterio + descriptores + texto del
 *     alumno y pide un JSON con `{nivel, puntuacion, justificacion,
 *     cita: {fragmentoLiteral, posicionAprox?}, feedbackFormativo}`.
 *   - `promptResumenGlobal`: única llamada con todas las
 *     puntuaciones para producir un resumen de 100-200 palabras.
 *
 * Reglas skin-in-the-game:
 *   - `cita.fragmentoLiteral` DEBE aparecer como substring EXACTO
 *     en el texto de la entrega. No paráfrasis. No traducciones.
 *   - `cita.fragmentoLiteral` máximo 300 caracteres.
 *   - El LLM elige `nivel` entre los declarados; si elige uno fuera
 *     de rango, el corrector lo descarta tipado.
 */

import type { Criterio } from '@uni-686f6c61/teacher-rubrics';

export interface ContextoPromptCriterio {
  readonly criterio: Criterio;
  readonly textoEntrega: string;
  readonly razonReintento?: string;
}

const SISTEMA_BASE =
  'Eres un evaluador docente experto que corrige entregas de alumnado universitario. ' +
  'SIEMPRE respondes con un único objeto JSON sin texto adicional. ' +
  'Tu trabajo es identificar el nivel de logro del alumno SOLO a partir de lo que ' +
  'aparece literalmente en su entrega: NO inventes contenido, NO completes lagunas, ' +
  'NO supongas conocimientos no escritos. Si el alumno no escribe algo, ese aspecto NO ' +
  'cuenta a su favor.';

export function promptSistemaCorrector(): string {
  return SISTEMA_BASE;
}

/**
 * Construye el prompt de usuario para evaluar UN criterio.
 *
 * Si se invoca tras un reintento, `razonReintento` se inyecta para
 * que el LLM corrija el fallo concreto del intento anterior (cita
 * inventada, JSON malformado, nivel fuera de rango, etc.).
 */
export function promptPorCriterio(ctx: ContextoPromptCriterio): string {
  const { criterio, textoEntrega } = ctx;
  const lineasDescriptores = criterio.descriptores.map((d) => {
    return `  - nivel ${String(d.nivel)} ("${d.etiqueta}", puntuación ${String(d.puntuacion)}): ${d.descripcion}`;
  });
  const categoria =
    criterio.categoria !== undefined ? `Categoría del criterio: ${criterio.categoria}\n` : '';
  const entregable =
    criterio.entregableAsociado !== undefined
      ? `Entregable asociado: ${criterio.entregableAsociado}\n`
      : '';
  const evidencias = bloqueLista('Evidencias observables que debes buscar', criterio.evidencias);
  const condiciones = bloqueLista(
    'Condiciones atómicas de cumplimiento',
    criterio.condicionesCumplimiento,
  );
  const penalizaciones = bloqueLista(
    'Penalizaciones críticas objetivas',
    criterio.penalizacionesCriticas,
  );
  const metodo =
    criterio.metodoEvaluacion !== undefined
      ? `Método de evaluación determinista: ${criterio.metodoEvaluacion}\n\n`
      : '';
  const intro = ctx.razonReintento
    ? `RECORDATORIO: tu intento anterior falló (${ctx.razonReintento}). Corrige ese fallo.\n\n`
    : '';
  return (
    `${intro}Evalúa la entrega del alumno SOLO sobre el siguiente criterio.\n\n` +
    `Criterio "${criterio.id}" — "${criterio.nombre}" (peso ${String(criterio.peso)}):\n` +
    `${criterio.descripcion}\n\n` +
    categoria +
    entregable +
    evidencias +
    condiciones +
    penalizaciones +
    metodo +
    `Descriptores de nivel disponibles:\n` +
    `${lineasDescriptores.join('\n')}\n\n` +
    `Texto entregado por el alumno (delimitado por <<<>>>):\n` +
    `<<<\n${textoEntrega}\n>>>\n\n` +
    `Responde con un objeto JSON con esta forma EXACTA:\n` +
    `{\n` +
    `  "nivel": <entero en {${niveles(criterio).join(', ')}}>,\n` +
    `  "puntuacion": <número en [0,1] correspondiente al descriptor elegido>,\n` +
    `  "justificacion": "<por qué ese nivel y no otro, en castellano>",\n` +
    `  "cita": {\n` +
    `    "fragmentoLiteral": "<substring EXACTO de la entrega, ≤300 caracteres, NO paráfrasis>",\n` +
    `    "posicionAprox": "<opcional, p. ej. 'párrafo 2'>"\n` +
    `  },\n` +
    `  "feedbackFormativo": "<sugerencia constructiva al alumno, máximo 2 frases>"\n` +
    `}\n\n` +
    `Reglas duras:\n` +
    `- "fragmentoLiteral" DEBE aparecer LITERALMENTE en el texto entregado.\n` +
    `- Puntúa el criterio comparando evidencias, condiciones y penalizaciones; no uses impresiones generales.\n` +
    `- La justificación debe mencionar qué condiciones cumple y cuáles faltan.\n` +
    `- Si el alumno no ha escrito nada relevante para este criterio, elige el nivel mínimo y cita la zona más cercana (con "fragmentoLiteral" igualmente literal).\n` +
    `- NO añadas texto fuera del JSON.\n`
  );
}

function bloqueLista(titulo: string, items: ReadonlyArray<string> | undefined): string {
  if (items === undefined || items.length === 0) return '';
  return `${titulo}:\n${items.map((item) => `  - ${item}`).join('\n')}\n\n`;
}

function niveles(criterio: Criterio): ReadonlyArray<number> {
  return criterio.descriptores.map((d) => d.nivel);
}

export interface ContextoPromptResumen {
  readonly puntuaciones: ReadonlyArray<{
    readonly criterioNombre: string;
    readonly nivel: number;
    readonly puntuacion: number;
  }>;
  readonly notaFinal: number;
  readonly notaMaxima: number;
}

/**
 * Prompt para el resumen global. Una sola llamada al LLM tras
 * obtener todas las puntuaciones por criterio.
 */
export function promptResumenGlobal(ctx: ContextoPromptResumen): string {
  const lineas = ctx.puntuaciones.map(
    (p) =>
      `- ${p.criterioNombre}: nivel ${String(p.nivel)} (puntuación ${p.puntuacion.toFixed(2)})`,
  );
  return (
    `Has corregido una entrega con los siguientes resultados por criterio:\n` +
    `${lineas.join('\n')}\n\n` +
    `Nota final: ${ctx.notaFinal.toFixed(2)} sobre ${String(ctx.notaMaxima)}.\n\n` +
    `Redacta un resumen en castellano (entre 100 y 200 palabras) orientado al alumno ` +
    `con un tono respetuoso y constructivo. Empieza por lo que está bien, sigue por lo ` +
    `que debe mejorar y termina con un consejo concreto de próximo paso. NO repitas las ` +
    `cifras puntuación por puntuación; sintetiza. Devuelve SOLO el texto del resumen, ` +
    `sin viñetas ni cabeceras.`
  );
}
