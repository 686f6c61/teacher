/**
 * @module @uni-686f6c61/teacher-generation/prompts
 *
 * Prompts específicos por tipo de ejercicio (fase 11 F11-G1).
 *
 * **Skin-in-the-game obligatorio en todos los prompts**: el LLM se
 * instruye a basar el ejercicio EXCLUSIVAMENTE en un fragmento del
 * chunk fuente. El generador verifica después que el
 * `fragmentoLiteral` devuelto aparece como substring exacto en el
 * chunk (`GEN_CITA_NO_VERIFICABLE` si no).
 *
 * REGLA DE AGNOSTICIDAD (registrada en piloto F12, 2026-05-13):
 * Los prompts NO deben contener ejemplos few-shot con contenido de
 * un dominio académico concreto (informática, derecho, medicina,
 * etc.). El sistema es agnóstico a la asignatura del profesor. Si
 * en el futuro se añade few-shot para subir la tasa de cita literal,
 * el ejemplo debe ser sintético abstracto o derivarse dinámicamente
 * del propio chunk del profesor — nunca un literal fijo de dominio.
 */

import type { ChunkEntrada, Dificultad, TipoEjercicio } from './types.js';

export interface ContextoPrompt {
  readonly chunk: ChunkEntrada;
  readonly dificultad: Dificultad;
  readonly ejercicioId: string;
  readonly idiomaSalida?: 'es' | 'en';
  /** Si se reintenta tras fallo, el caller pasa la razón previa. */
  readonly razonReintento?: string;
}

const PROMPT_SISTEMA =
  'Eres un asistente que genera ejercicios de evaluación educativa en castellano de España. ' +
  'El alumnado objetivo es universitario: incluso los ejercicios fáciles deben exigir comprensión real del temario, no respuestas infantiles ni trivialidades. ' +
  'Cuando el contenido lo permita, usa situaciones cotidianas, reconocibles y cercanas para que el alumno pueda empatizar con el problema sin perder rigor técnico. ' +
  'SIEMPRE devuelves un único objeto JSON con la estructura solicitada. NO añades texto ' +
  'fuera del JSON. NO usas latinismos ("ad hoc", "a priori", "per se", "et al."). NO inventas ' +
  'hechos: te limitas estrictamente al fragmento del temario que se te proporciona.';

function instruccionIdioma(ctx: Pick<ContextoPrompt, 'idiomaSalida'>): string {
  if (ctx.idiomaSalida === 'en') {
    return (
      'Output language: English.\n' +
      '- Write enunciado, opciones, explicacion, respuestaModelo, puntosClave, pasos, solution text and feedback in English.\n' +
      '- Do NOT translate cita.fragmentoLiteral: it must remain an exact substring of the source fragment.\n' +
      '- The field cita.fuente may keep the original PDF/Tema locator wording.\n'
    );
  }
  return 'Idioma de salida: español. No traduzcas cita.fragmentoLiteral: debe ser substring exacto del fragmento.\n';
}

function bloqueChunk(chunk: ChunkEntrada): string {
  const tema = chunk.temaSugerido !== undefined ? ` (tema: "${chunk.temaSugerido}")` : '';
  const pagina = chunk.pagina !== undefined ? `, página ${String(chunk.pagina)}` : '';
  const parrafo =
    chunk.parrafoInicio !== undefined ? `, párrafo/bloque ${String(chunk.parrafoInicio)}` : '';
  const fuente = chunk.fuenteTitulo !== undefined ? `Fuente/PDF: ${chunk.fuenteTitulo}\n` : '';
  const temaVinculado =
    chunk.temaVinculado !== undefined ? `Tema vinculado: ${chunk.temaVinculado}\n` : '';
  return (
    fuente +
    temaVinculado +
    `Fragmento del temario${tema}${pagina}${parrafo}:\n\n` +
    `"""\n${chunk.texto}\n"""\n\n` +
    'Reglas estrictas:\n' +
    `- El campo "cita.chunkId" debe valer EXACTAMENTE: "${chunk.id}".\n` +
    '- El campo "cita.fragmentoLiteral" debe ser una subcadena LITERAL (substring exacto, ' +
    'sin modificar) del texto entre """ y """ anterior. Máximo 300 caracteres. NO ' +
    'parafrasees, NO traduzcas, NO añadas puntuación ni espacios.\n' +
    '- Elige un "fragmentoLiteral" legible: empieza y termina en límite de palabra o frase; ' +
    'evita recortes que comiencen o acaben a mitad de palabra.\n' +
    '- Prefiere un "fragmentoLiteral" corto (5 a 20 palabras) y copiado de una sola frase o título. ' +
    'Conserva hifenación, mayúsculas, tildes y espacios tal como aparecen; no recompongas palabras partidas por guion ni normalices espacios del PDF.\n' +
    `- El campo "cita.fuente" es texto humano breve con PDF/tema/página${parrafo.length > 0 ? '/párrafo' : ''}.\n`
  );
}

export function promptSistema(idiomaSalida: 'es' | 'en' = 'es'): string {
  if (idiomaSalida === 'en') {
    return (
      PROMPT_SISTEMA +
      ' For this task, write the generated educational content in English while preserving all literal source excerpts exactly.'
    );
  }
  return PROMPT_SISTEMA;
}

function criteriosDificultadUniversitaria(dificultad: Dificultad): string {
  const nivel =
    dificultad <= 2
      ? 'Fácil universitario: comprueba comprensión básica y aplicación directa a un caso reconocible, nunca mera copia literal.'
      : dificultad === 3
        ? 'Medio universitario: exige aplicar, comparar o justificar una decisión con vocabulario del tema.'
        : 'Difícil universitario: exige transferencia a un caso cotidiano con ambigüedad razonable, defensa de la decisión y detección de errores o límites.';
  return (
    'Criterio de dificultad:\n' +
    `- ${nivel}\n` +
    '- El ejemplo debe ser de día a día o de calle cuando encaje: universidad, transporte, compras, salud no clínica, redes sociales, trabajo en equipo, juegos, horarios, recomendaciones o decisiones domésticas.\n' +
    '- Mantén rigor universitario: el objetivo es aprender el concepto del temario y practicarlo; no respuestas infantiles, triviales ni simplificadas en exceso.\n'
  );
}

/**
 * Prompt para `test_opcion_multiple`. Devuelve la cadena usuario.
 */
export function promptOpcionMultiple(ctx: ContextoPrompt): string {
  return (
    bloqueChunk(ctx.chunk) +
    `dificultad=${String(ctx.dificultad)}.\n` +
    criteriosDificultadUniversitaria(ctx.dificultad) +
    instruccionIdioma(ctx) +
    `- El campo "id" del ejercicio vale EXACTAMENTE "${ctx.ejercicioId}".\n` +
    '- El campo "tipo" vale EXACTAMENTE "test_opcion_multiple".\n\n' +
    'Genera un test de opción única sobre el contenido del fragmento, con 4 opciones y 1 sola correcta:\n' +
    '- Campo "opciones": array de EXACTAMENTE 4 objetos.\n' +
    '- Cada opción tiene "id" en {"A","B","C","D"} (los 4, sin repetir),\n' +
    '  "texto" (1..512 chars), "correcta" (boolean) y "explicacion" (opcional).\n' +
    '- EXACTAMENTE UNA opción tiene "correcta": true. Las otras 3 son false.\n' +
    '- La opción correcta DEBE incluir "explicacion" y debe decir dónde está la evidencia en el temario: PDF/tema, página y párrafo/bloque cuando exista.\n' +
    '- La explicación de la opción correcta no debe limitarse a "porque sí": debe mencionar el localizador humano del campo "cita.fuente".\n' +
    '- Prohibido hacer preguntas sobre cómo citar, sobre trazabilidad del sistema o sobre usar el PDF. El test evalúa teoría, conceptos, procedimientos o casos prácticos del tema.\n' +
    '- El "enunciado" plantea una pregunta cuya respuesta única está en el fragmento.\n\n' +
    'Usa EXACTAMENTE esta forma JSON (sin omitir campos ni cambiar nombres):\n' +
    `{\n` +
    `  "id": "${ctx.ejercicioId}",\n` +
    `  "tipo": "test_opcion_multiple",\n` +
    `  "enunciado": "<pregunta para el alumno>",\n` +
    `  "cita": {\n` +
    `    "chunkId": "${ctx.chunk.id}",\n` +
    `    "fragmentoLiteral": "<substring literal, legible y exacto del fragmento>",\n` +
    `    "fuente": "<PDF/tema/página/párrafo breve>"\n` +
    `  },\n` +
    `  "dificultad": ${String(ctx.dificultad)},\n` +
    `  "opciones": [\n` +
    `    {"id": "A", "texto": "<opción A>", "correcta": false, "explicacion": "<por qué no>"},\n` +
    `    {"id": "B", "texto": "<opción B>", "correcta": true, "explicacion": "<por qué sí, con PDF/tema/página/párrafo>"},\n` +
    `    {"id": "C", "texto": "<opción C>", "correcta": false, "explicacion": "<por qué no>"},\n` +
    `    {"id": "D", "texto": "<opción D>", "correcta": false, "explicacion": "<por qué no>"}\n` +
    `  ]\n` +
    `}\n\n` +
    (ctx.razonReintento !== undefined
      ? `IMPORTANTE: el intento anterior falló porque: ${ctx.razonReintento}. Corrige y reintenta.\n\n`
      : '') +
    'Devuelve SOLO el JSON.'
  );
}

export function promptPreguntaAbierta(ctx: ContextoPrompt): string {
  return (
    bloqueChunk(ctx.chunk) +
    `dificultad=${String(ctx.dificultad)}.\n` +
    criteriosDificultadUniversitaria(ctx.dificultad) +
    instruccionIdioma(ctx) +
    `- El campo "id" del ejercicio vale EXACTAMENTE "${ctx.ejercicioId}".\n` +
    '- El campo "tipo" vale EXACTAMENTE "pregunta_abierta".\n\n' +
    'Genera una pregunta abierta sobre el contenido del fragmento con:\n' +
    '- "respuestaModelo": respuesta de referencia completa y útil para corregir (1..12000 chars).\n' +
    '- "puntosClave": array de 3..5 strings, cada uno un aspecto que la corrección debe verificar.\n\n' +
    'Usa EXACTAMENTE esta forma JSON (sin omitir campos ni cambiar nombres):\n' +
    `{\n` +
    `  "id": "${ctx.ejercicioId}",\n` +
    `  "tipo": "pregunta_abierta",\n` +
    `  "enunciado": "<pregunta para el alumno>",\n` +
    `  "cita": {\n` +
    `    "chunkId": "${ctx.chunk.id}",\n` +
    `    "fragmentoLiteral": "<substring literal, legible y exacto del fragmento>",\n` +
    `    "fuente": "<PDF/tema/página/párrafo breve>"\n` +
    `  },\n` +
    `  "dificultad": ${String(ctx.dificultad)},\n` +
    `  "respuestaModelo": "<respuesta de referencia>",\n` +
    `  "puntosClave": ["<punto 1>", "<punto 2>", "<punto 3>"]\n` +
    `}\n\n` +
    (ctx.razonReintento !== undefined
      ? `IMPORTANTE: el intento anterior falló porque: ${ctx.razonReintento}. Corrige y reintenta.\n\n`
      : '') +
    'Devuelve SOLO el JSON.'
  );
}

export function promptProblemaCalculo(ctx: ContextoPrompt): string {
  return (
    bloqueChunk(ctx.chunk) +
    `dificultad=${String(ctx.dificultad)}.\n` +
    criteriosDificultadUniversitaria(ctx.dificultad) +
    instruccionIdioma(ctx) +
    `- El campo "id" del ejercicio vale EXACTAMENTE "${ctx.ejercicioId}".\n` +
    '- El campo "tipo" vale EXACTAMENTE "problema_calculo".\n\n' +
    'Genera un problema de cálculo basado en el fragmento con:\n' +
    '- El enunciado debe mencionar explícitamente el concepto, algoritmo o caso concreto del fragmento. Evita enunciados genéricos tipo "según el temario".\n' +
    '- No inventes que un dato aparece en el temario si no aparece. Si introduces valores numéricos didácticos, preséntalos como datos del ejercicio, no como datos del documento.\n' +
    '- No uses "año actual", "hoy", fechas externas ni el año del sistema. Si necesitas un año, debe aparecer literalmente en el fragmento o ser un dato ficticio explícito del ejercicio.\n' +
    '- "enunciadoFormal": expresión matemática (LaTeX simple o ASCII) que el alumno debe resolver.\n' +
    '- "solucion": string con el resultado numérico o simbólico final. Aunque el resultado sea un número, escríbelo entre comillas JSON.\n' +
    '- "pasos": array con ≥1 paso de derivación detallada.\n' +
    '- La "solucion" debe aparecer literalmente en el último paso como resultado final.\n' +
    '- Los pasos no pueden contener autocorrecciones, dudas ni contradicciones. Si necesitas corregir un cálculo, devuelve solo la versión final limpia.\n\n' +
    'Usa EXACTAMENTE esta forma JSON (sin omitir campos ni cambiar nombres):\n' +
    `{\n` +
    `  "id": "${ctx.ejercicioId}",\n` +
    `  "tipo": "problema_calculo",\n` +
    `  "enunciado": "<problema para el alumno>",\n` +
    `  "cita": {\n` +
    `    "chunkId": "${ctx.chunk.id}",\n` +
    `    "fragmentoLiteral": "<substring literal, legible y exacto del fragmento>",\n` +
    `    "fuente": "<PDF/tema/página/párrafo breve>"\n` +
    `  },\n` +
    `  "dificultad": ${String(ctx.dificultad)},\n` +
    `  "enunciadoFormal": "<expresión que debe resolver>",\n` +
    `  "solucion": "<resultado final como texto, no número JSON>",\n` +
    `  "pasos": ["<paso 1>", "<paso 2 con el resultado final literal>"]\n` +
    `}\n\n` +
    (ctx.razonReintento !== undefined
      ? `IMPORTANTE: el intento anterior falló porque: ${ctx.razonReintento}. Corrige y reintenta.\n\n`
      : '') +
    'Devuelve SOLO el JSON.'
  );
}

export function promptCodigo(ctx: ContextoPrompt): string {
  return (
    bloqueChunk(ctx.chunk) +
    `dificultad=${String(ctx.dificultad)}.\n` +
    criteriosDificultadUniversitaria(ctx.dificultad) +
    instruccionIdioma(ctx) +
    `- El campo "id" del ejercicio vale EXACTAMENTE "${ctx.ejercicioId}".\n` +
    '- El campo "tipo" vale EXACTAMENTE "ejercicio_codigo".\n\n' +
    'Genera un ejercicio de programación sobre el fragmento con:\n' +
    '- "lenguaje" en {"python","typescript","java","cpp"}.\n' +
    '- "codigoInicial" (opcional): esqueleto que el alumno completa.\n' +
    '- "solucion": código completo y ejecutable.\n' +
    '- "casosPrueba": array con ≥1 caso `{ "entrada": "...", "salida": "..." }`.\n\n' +
    'Reglas de calidad para que el ejercicio sea justo y no inventado:\n' +
    '- Si el fragmento solo menciona un algoritmo, técnica o hito histórico sin explicar su procedimiento, NO pidas implementarlo ni simularlo.\n' +
    '- No introduzcas algoritmos, estructuras o fórmulas con nombre que no aparezcan literalmente en el fragmento.\n' +
    '- Si el fragmento es conceptual o enumerativo, pide clasificar, extraer, validar, contar o mapear conceptos usando solo vocabulario del fragmento.\n' +
    '- Los casos de prueba deben ser entradas simples y ejecutables: strings, listas, diccionarios o llamadas claras. No uses lambdas ni objetos no serializables.\n' +
    '- Antes de responder, comprueba mentalmente que la solución ejecutada produce EXACTAMENTE la salida esperada de cada caso de prueba.\n' +
    '- Si la solución clasifica por palabras clave, normaliza mayúsculas/minúsculas y asegúrate de que los casos positivos contienen literalmente la palabra o variante que comprueba el código.\n' +
    '- Evita datos arbitrarios que parezcan proceder del PDF. Si necesitas datos inline, preséntalos como datos ficticios del ejercicio.\n\n' +
    'Usa EXACTAMENTE esta forma JSON (sin omitir campos ni cambiar nombres):\n' +
    `{\n` +
    `  "id": "${ctx.ejercicioId}",\n` +
    `  "tipo": "ejercicio_codigo",\n` +
    `  "enunciado": "<ejercicio para el alumno>",\n` +
    `  "cita": {\n` +
    `    "chunkId": "${ctx.chunk.id}",\n` +
    `    "fragmentoLiteral": "<substring literal, legible y exacto del fragmento>",\n` +
    `    "fuente": "<PDF/tema/página/párrafo breve>"\n` +
    `  },\n` +
    `  "dificultad": ${String(ctx.dificultad)},\n` +
    `  "lenguaje": "python",\n` +
    `  "codigoInicial": "<código inicial opcional>",\n` +
    `  "solucion": "<código completo y ejecutable>",\n` +
    `  "casosPrueba": [{"entrada": "<entrada>", "salida": "<salida esperada>"}]\n` +
    `}\n\n` +
    (ctx.razonReintento !== undefined
      ? `IMPORTANTE: el intento anterior falló porque: ${ctx.razonReintento}. Corrige y reintenta.\n\n`
      : '') +
    'Devuelve SOLO el JSON.'
  );
}

/**
 * Despacha el prompt usuario por tipo. Centraliza la elección para
 * que el generador no tenga `switch` desperdigado.
 */
export function promptParaTipo(tipo: TipoEjercicio, ctx: ContextoPrompt): string {
  switch (tipo) {
    case 'test_opcion_multiple':
      return promptOpcionMultiple(ctx);
    case 'pregunta_abierta':
      return promptPreguntaAbierta(ctx);
    case 'problema_calculo':
      return promptProblemaCalculo(ctx);
    case 'ejercicio_codigo':
      return promptCodigo(ctx);
    default: {
      // Exhaustividad: si añadimos un tipo, TS marca este punto.
      const _x: never = tipo;
      throw new Error(`Tipo no soportado: ${String(_x)}`);
    }
  }
}
