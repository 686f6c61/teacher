/**
 * @module @uni-686f6c61/teacher-forum/prompts
 *
 * Prompts del foro en castellano RAE estricto (fase 13 F13-F1).
 *
 * **Agnosticidad de dominio (lección F12)**: los prompts NO
 * contienen ejemplos de ninguna asignatura concreta. La regla
 * skin-in-the-game (`fragmentoLiteral` substring exacto del chunk
 * citado) se enseña con instrucciones genéricas, no con A*, MSE,
 * pIS u otros casos verticales.
 */

import type { ChunkContexto } from './types.js';

const SISTEMA =
  'Eres un asistente del foro de un curso universitario. Respondes en el idioma de salida indicado por el usuario. ' +
  'SIEMPRE respondes con un único objeto JSON sin texto adicional. ' +
  'NO inventas hechos: te limitas estrictamente a los fragmentos del temario que se te proporcionan. ' +
  'Si los fragmentos contienen evidencia parcial, respondes con prudencia y citas; solo devuelves `parrafos: []` si ningún fragmento permite contestar. ' +
  'NO usas latinismos.';

export function promptSistemaForo(): string {
  return SISTEMA;
}

export interface ContextoPromptForo {
  readonly pregunta: string;
  readonly idiomaSalida?: 'es' | 'en';
  readonly chunks: ReadonlyArray<ChunkContexto>;
  /** Si se reintenta tras un fallo previo, el caller pasa la razón. */
  readonly razonReintento?: string;
}

function bloqueChunk(chunk: ChunkContexto): string {
  const tema = chunk.temaSugerido !== undefined ? ` (tema: "${chunk.temaSugerido}")` : '';
  const pagina = chunk.pagina !== undefined ? `, p. ${String(chunk.pagina)}` : '';
  const localizador = localizadorHumano(chunk);
  return [
    `--- Chunk "${chunk.id}"${tema}${pagina} ---`,
    `Referencia humana: ${localizador}`,
    chunk.texto,
    '--- Fin del chunk ---',
  ].join('\n');
}

/**
 * Prompt de usuario para responder UNA pregunta del alumno. Pasa
 * la pregunta y los chunks top-K recuperados como contexto. Pide
 * un JSON con `parrafos` y `referencias`.
 */
export function promptResponder(ctx: ContextoPromptForo): string {
  const bloques = ctx.chunks.map((c) => bloqueChunk(c)).join('\n\n');
  const idioma =
    ctx.idiomaSalida === 'en'
      ? 'Idioma de salida: English. Escribe el campo "texto" en inglés claro para profesorado y alumnado. Mantén "fragmentoLiteral" exactamente como aparece en el chunk citado, sin traducirlo ni corregirlo.'
      : 'Idioma de salida: español. Escribe el campo "texto" en español claro para profesorado y alumnado. Mantén "fragmentoLiteral" exactamente como aparece en el chunk citado, sin traducirlo ni corregirlo.';
  const intro =
    ctx.razonReintento !== undefined
      ? `RECORDATORIO: tu intento anterior falló (${ctx.razonReintento}). Corrige ese fallo.\n\n`
      : '';
  return (
    `${intro}Pregunta del alumno:\n` +
    `"""\n${ctx.pregunta}\n"""\n\n` +
    `${idioma}\n\n` +
    `Fragmentos del temario disponibles:\n\n` +
    `${bloques}\n\n` +
    `Devuelve un objeto JSON con la siguiente forma EXACTA:\n` +
    `{\n` +
    `  "parrafos": [\n` +
    `    {\n` +
    `      "texto": "<párrafo completo en el idioma de salida, tan largo como necesite la respuesta>",\n` +
    `      "referencias": [\n` +
    `        {\n` +
    `          "chunkId": "<id EXACTO de uno de los chunks anteriores>",\n` +
    `          "fragmentoLiteral": "<substring LITERAL del chunk: frase o párrafo suficiente para sostener la afirmación>",\n` +
    `          "fuente": "<texto humano breve, opcional>"\n` +
    `        }\n` +
    `      ]\n` +
    `    }\n` +
    `  ]\n` +
    `}\n\n` +
    `Reglas duras:\n` +
    `- Si devuelves un párrafo, su array "referencias" NO puede estar vacío: cada párrafo debe tener al menos una cita verificable.\n` +
    `- Cada afirmación del párrafo DEBE apoyarse en al menos una referencia con "fragmentoLiteral" que aparezca LITERALMENTE en el chunk citado (substring exacto, sin parafrasear, sin traducir, sin añadir puntuación).\n` +
    `- No pongas frases entre comillas dentro de "texto" salvo que esa misma frase aparezca literalmente como "fragmentoLiteral" en una referencia.\n` +
    `- Si la pregunta pide comparar o diferenciar conceptos, puedes combinar citas de chunks distintos: una para cada concepto contrastado.\n` +
    `- Elige como "fragmentoLiteral" la frase exacta que sostiene la afirmación principal, no el inicio del chunk si esa frase aparece más adelante.\n` +
    `- Cada "fragmentoLiteral" debe ser legible: empieza y termina en límite de palabra o frase; evita recortes que comiencen o acaben a mitad de palabra.\n` +
    `- El "chunkId" debe ser uno de los ids que aparecen entre líneas \`--- Chunk "..." ---\` arriba. NO inventes ids.\n` +
    `- El campo "fuente" debe copiar la "Referencia humana" del chunk citado para que el docente vea PDF, tema, página y párrafo/bloque.\n` +
    `- Si NO puedes responder con el temario, devuelve \`"parrafos": []\`. NUNCA inventes contenido fuera del temario.\n` +
    `- Devuelve SOLO el JSON, sin markdown ni texto adicional.`
  );
}

function localizadorHumano(chunk: ChunkContexto): string {
  const partes: string[] = [];
  if (chunk.fuenteTitulo !== undefined && chunk.fuenteTitulo.trim().length > 0) {
    partes.push(`PDF/Tema: ${chunk.fuenteTitulo.trim()}`);
  } else if (chunk.fuenteRuta !== undefined && chunk.fuenteRuta.trim().length > 0) {
    partes.push(`PDF: ${chunk.fuenteRuta.trim().split('/').at(-1) ?? chunk.fuenteRuta.trim()}`);
  } else if (chunk.temaSugerido !== undefined && chunk.temaSugerido.trim().length > 0) {
    partes.push(`tema: ${chunk.temaSugerido.trim()}`);
  }
  if (chunk.pagina !== undefined) partes.push(`p. ${String(chunk.pagina)}`);
  if (chunk.parrafoInicio !== undefined && chunk.parrafoFin !== undefined) {
    const parrafo =
      chunk.parrafoInicio === chunk.parrafoFin
        ? `párr. ${String(chunk.parrafoInicio)}`
        : `párr. ${String(chunk.parrafoInicio)}-${String(chunk.parrafoFin)}`;
    partes.push(parrafo);
  } else if (chunk.bloquePagina !== undefined) {
    const total = chunk.bloquesPagina !== undefined ? `/${String(chunk.bloquesPagina)}` : '';
    partes.push(`bloque ${String(chunk.bloquePagina)}${total}`);
  }
  return partes.join(', ');
}
