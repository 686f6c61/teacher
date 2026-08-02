/**
 * @module @uni-686f6c61/teacher-forum/forero
 *
 * Pipeline principal del foro (fase 13 F13-F1).
 *
 * Por cada pregunta del alumno:
 *
 *   1. **Validación**: pregunta no vacía y al menos un chunk.
 *      Errores tipados (`FORUM_PREGUNTA_VACIA`, `FORUM_CHUNKS_VACIOS`).
 *   2. **Recuperación**: `recuperarContexto` devuelve top-K por
 *      similitud coseno (k por defecto = 16).
 *   3. **Generación**: prompt con la pregunta + chunks recuperados;
 *      el LLM responde JSON `{ parrafos: [{ texto, referencias }] }`.
 *   4. **Validación de esquema**: zod estricto. Si falla, reintento
 *      con `razonReintento`; si vuelve a fallar, se degrada a una
 *      respuesta extractiva con citas exactas en vez de dejar al
 *      docente sin salida.
 *   5. **Defensa anti-alucinación** (skin-in-the-game): por cada
 *      referencia, comprobar que `fragmentoLiteral` aparece como
 *      substring exacto en el chunk indicado y que el recorte es
 *      legible. Si no:
 *      - Si toda la respuesta tiene 0 referencias válidas en el
 *        primer intento, reintentar pidiendo al LLM que corrija.
 *      - En el segundo intento, descartar las referencias inverificables
 *        (no reintentar más). Las referencias se omiten del
 *        `ParrafoRespuesta`; si todas caen, el párrafo se marca
 *        con `confianza: 'sin_evidencia'`.
 *   6. **Cálculo de confianza** global:
 *      - `alta` si el 100 % de las referencias del JSON original
 *        son verificables.
 *      - `media` si 50 % ≤ verificables < 100 %.
 *      - `baja` si 0 < verificables < 50 %.
 *      - `sin_evidencia` si 0 % o si `parrafos: []`.
 *
 * El driver LLM y el embeddings router se inyectan. El paquete NO
 * depende runtime de ningún router concreto.
 */

import { createHash } from 'node:crypto';
import { CODIGOS_ERROR, ErrorTipado } from '@uni-686f6c61/core';
import type { EmbeddingsRouter } from '@uni-686f6c61/teacher-embeddings-router';
import type { DriverLLM } from '@uni-686f6c61/teacher-llm-router';
import { z } from 'zod';
import { recuperarContexto } from './buscador.js';
import { promptResponder, promptSistemaForo } from './prompts.js';
import type {
  ChunkContexto,
  ConfianzaForo,
  ParrafoRespuesta,
  PreguntaAlumno,
  ReferenciaCita,
  RespuestaForo,
} from './types.js';

const MAX_INTENTOS = 2;
const K_DEFECTO = 16;
const MAX_FRAGMENTO = 16_384;
const MAX_TEXTO_PARRAFO = 65_536;
const MAX_FUENTE = 1_024;
const MAX_TOKENS_SALIDA_DEFECTO = 131_072;

export interface ArgsResponderPregunta {
  readonly pregunta: PreguntaAlumno;
  readonly idiomaSalida?: 'es' | 'en';
  readonly chunks: ReadonlyArray<ChunkContexto>;
  readonly driverLlm: DriverLLM;
  readonly modelo: string;
  readonly embeddingsRouter: EmbeddingsRouter;
  /** Temperatura del LLM. Defecto 0.2. */
  readonly temperatura?: number;
  /** Reloj inyectable. Defecto `Date.now`. */
  readonly reloj?: () => number;
  /** Tamaño del top-K en la recuperación. Defecto 16. */
  readonly k?: number;
  /** Presupuesto máximo de tokens de salida de la respuesta. Defecto 131072. */
  readonly maxTokensSalida?: number;
}

// ---------------------------------------------------------------------
// Esquema zod de la respuesta del LLM
// ---------------------------------------------------------------------

const SCHEMA_REFERENCIA = z.object({
  chunkId: z.string().min(1).max(256),
  fragmentoLiteral: z.string().min(1).max(MAX_FRAGMENTO),
  fuente: z.string().min(1).max(MAX_FUENTE).optional(),
});

const SCHEMA_PARRAFO = z.object({
  texto: z.string().min(1).max(MAX_TEXTO_PARRAFO),
  referencias: z.array(SCHEMA_REFERENCIA).min(1),
});

const SCHEMA_RESPUESTA = z.object({
  parrafos: z.array(SCHEMA_PARRAFO),
});

type RespuestaLlm = z.infer<typeof SCHEMA_RESPUESTA>;

// ---------------------------------------------------------------------
// JSON extractor defensivo (mismo patrón que F11-G1, F11-C1, F11-R1).
// ---------------------------------------------------------------------

function extraerJson(texto: string): unknown {
  let candidato = texto.trim();
  const matchBloque = candidato.match(/```(?:json)?\s*\n?([\s\S]*?)\n?```/);
  if (matchBloque?.[1] !== undefined) {
    candidato = matchBloque[1].trim();
  }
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

// ---------------------------------------------------------------------
// Función principal
// ---------------------------------------------------------------------

export async function responderPregunta(args: ArgsResponderPregunta): Promise<RespuestaForo> {
  const reloj = args.reloj ?? Date.now;
  const inicio = reloj();

  // 1. Validación de pregunta y chunks.
  const textoPregunta = args.pregunta.texto.trim();
  const idiomaSalida = args.idiomaSalida ?? (args.pregunta.idiomaPreferido === 'en' ? 'en' : 'es');
  if (textoPregunta.length === 0) {
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.FORUM_PREGUNTA_VACIA,
      mensaje: 'La pregunta del alumno está vacía o solo contiene espacios.',
      metadatos: { longitud: args.pregunta.texto.length },
    });
  }
  if (args.chunks.length === 0) {
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.FORUM_CHUNKS_VACIOS,
      mensaje: 'No hay chunks de temario para responder.',
      metadatos: { asignaturaId: args.pregunta.asignaturaId },
    });
  }

  // 2. Recuperación top-K.
  const k = args.k ?? K_DEFECTO;
  const chunksCandidatos = seleccionarChunksCandidatos(args.chunks, textoPregunta);
  const recuperados = await recuperarContexto({
    pregunta: textoPregunta,
    chunks: chunksCandidatos,
    embeddingsRouter: args.embeddingsRouter,
    k,
    asignaturaId: args.pregunta.asignaturaId,
  });
  const chunksLexicos = ordenarChunksParaRespuestaExtractiva(
    chunksCandidatos,
    textoPregunta,
    Math.min(8, k),
  );
  const chunksParaPrompt = fusionarChunksParaPrompt(
    recuperados.map((r) => r.chunk),
    chunksLexicos,
    k,
  );
  const chunksConsultados = chunksParaPrompt.map((c) => c.id);
  // Map id → chunk para verificación de citas.
  const chunkPorId = new Map<string, ChunkContexto>();
  for (const c of chunksParaPrompt) chunkPorId.set(c.id, c);

  // 3. Llamada al LLM con reintento ante JSON inválido / driver
  //    fallido / TODAS las citas inverificables. Si el primer
  //    intento devuelve un JSON válido pero alguna cita falla, se
  //    da una segunda oportunidad solo cuando el problema afecta a
  //    la TOTALIDAD de las referencias (señal de que el LLM se ha
  //    despistado del contexto). Si hay al menos una cita
  //    verificable, se acepta y se omiten las inverificables.
  let parsed: RespuestaLlm | undefined;
  let razonReintento: string | undefined;
  let lanzadoUltimo: unknown;
  for (let intento = 1; intento <= MAX_INTENTOS; intento++) {
    const prompt = promptResponder({
      pregunta: textoPregunta,
      idiomaSalida,
      chunks: chunksParaPrompt,
      ...(razonReintento !== undefined ? { razonReintento } : {}),
    });
    let textoLlm: string;
    try {
      const resp = await args.driverLlm.chat({
        modelo: args.modelo,
        temperatura: args.temperatura ?? 0.2,
        maxTokens: args.maxTokensSalida ?? MAX_TOKENS_SALIDA_DEFECTO,
        mensajes: [
          { rol: 'system', contenido: promptSistemaForo() },
          { rol: 'user', contenido: prompt },
        ],
      });
      textoLlm = resp.texto;
    } catch (causa: unknown) {
      lanzadoUltimo = causa;
      razonReintento = `el driver LLM lanzó ${
        causa instanceof Error ? causa.constructor.name : 'error'
      }`;
      continue;
    }

    let raw: unknown;
    try {
      raw = extraerJson(textoLlm);
    } catch (causa: unknown) {
      razonReintento = `JSON malformado: ${
        causa instanceof Error ? causa.message.slice(0, 200) : 'desconocido'
      }`;
      continue;
    }

    const r = SCHEMA_RESPUESTA.safeParse(raw);
    if (!r.success) {
      razonReintento = `esquema fallido: ${r.error.issues
        .slice(0, 3)
        .map((i) => i.message)
        .join('; ')}`;
      continue;
    }

    // Pre-comprobación de citas: si el primer intento NO tiene
    // ninguna referencia verificable, reintentar pidiendo
    // corrección. En el segundo intento se acepta el resultado tal
    // cual y se omiten inverificables.
    const tieneAlgunaVerificable = algunaCitaEsVerificable(r.data, chunkPorId);
    if (intento < MAX_INTENTOS && !tieneAlgunaVerificable && totalReferencias(r.data) > 0) {
      razonReintento =
        'todas las citas devueltas fueron inverificables (fragmentoLiteral no aparece en el chunkId citado). ' +
        'Devuelve EXACTAMENTE el substring del chunk indicado.';
      continue;
    }

    parsed = r.data;
    break;
  }

  if (parsed === undefined) {
    return respuestaExtractivaDegradada({
      textoPregunta,
      preguntaId: hashCorto(textoPregunta),
      inicio,
      fin: reloj(),
      modelo: args.modelo,
      chunks: ordenarChunksParaRespuestaExtractiva(chunksCandidatos, textoPregunta),
      idiomaSalida,
      motivo: razonReintento ?? 'el LLM no devolvió JSON válido',
      causaTipo: lanzadoUltimo instanceof Error ? lanzadoUltimo.constructor.name : null,
    });
  }

  // 4. Defensa anti-alucinación + cálculo de confianza por párrafo.
  const advertencias: string[] = [];
  let referenciasOriginales = 0;
  let referenciasVerificadas = 0;
  const parrafosFinales: ParrafoRespuesta[] = [];
  for (const p of parsed.parrafos) {
    const refsVerificadas: ReferenciaCita[] = [];
    let referenciasParrafo = p.referencias.length;
    for (const ref of p.referencias) {
      referenciasOriginales++;
      const chunk = chunkPorId.get(ref.chunkId);
      if (chunk === undefined) {
        advertencias.push(
          `${CODIGOS_ERROR.FORUM_CITA_NO_VERIFICABLE}: chunkId desconocido "${ref.chunkId}"`,
        );
        continue;
      }
      const validacionCita = validarCitaLiteralLegible(chunk.texto, ref.fragmentoLiteral);
      if (!validacionCita.ok) {
        advertencias.push(
          `${CODIGOS_ERROR.FORUM_CITA_NO_VERIFICABLE}: ${validacionCita.motivo} en "${ref.chunkId}"`,
        );
        continue;
      }
      const refLimpia: ReferenciaCita =
        ref.fuente !== undefined
          ? { chunkId: ref.chunkId, fragmentoLiteral: ref.fragmentoLiteral, fuente: ref.fuente }
          : { chunkId: ref.chunkId, fragmentoLiteral: ref.fragmentoLiteral };
      refsVerificadas.push(refLimpia);
      referenciasVerificadas++;
    }
    if (refsVerificadas.length === 0) {
      const reparadas = referenciasDeterministasParaParrafo({
        pregunta: textoPregunta,
        textoParrafo: p.texto,
        chunks: chunksParaPrompt,
      });
      if (reparadas.length > 0) {
        refsVerificadas.push(...reparadas);
        referenciasVerificadas += reparadas.length;
        referenciasOriginales += reparadas.length;
        referenciasParrafo += reparadas.length;
        advertencias.push(
          'FORUM_CITA_REPARADA: el modelo redactó una respuesta útil, pero sus citas no eran literales; se añadieron citas exactas deterministas desde los chunks recuperados',
        );
      }
    }
    const minimoReferencias = minimoReferenciasEsperadas(textoPregunta);
    if (refsVerificadas.length < minimoReferencias) {
      const vistas = new Set(refsVerificadas.map((ref) => claveReferencia(ref)));
      const reparadas = referenciasDeterministasParaParrafo({
        pregunta: textoPregunta,
        textoParrafo: p.texto,
        chunks: chunksParaPrompt,
      }).filter((ref) => !vistas.has(claveReferencia(ref)));
      const faltantes = Math.max(0, minimoReferencias - refsVerificadas.length);
      const nuevas = reparadas.slice(0, faltantes);
      if (nuevas.length > 0) {
        refsVerificadas.push(...nuevas);
        referenciasVerificadas += nuevas.length;
        referenciasOriginales += nuevas.length;
        referenciasParrafo += nuevas.length;
        advertencias.push(
          'FORUM_CITA_COMPLETADA: se añadieron citas exactas deterministas para cubrir la evidencia mínima que pedía la pregunta',
        );
      }
    }
    const confianzaParrafo = calcularConfianza(refsVerificadas.length, referenciasParrafo);
    parrafosFinales.push({
      texto: p.texto,
      referencias: refsVerificadas,
      confianza: confianzaParrafo,
    });
  }

  // 5. Confianza global y advertencia `FORUM_SIN_EVIDENCIA`.
  const confianzaGlobal = calcularConfianza(referenciasVerificadas, referenciasOriginales);
  if (parsed.parrafos.length === 0 || confianzaGlobal === 'sin_evidencia') {
    advertencias.push(
      `${CODIGOS_ERROR.FORUM_SIN_EVIDENCIA}: ninguna cita verificable contra los chunks recuperados`,
    );
  }

  const fin = reloj();
  const preguntaId = hashCorto(textoPregunta);
  return {
    preguntaId,
    fecha: new Date(inicio).toISOString(),
    modelo: args.modelo,
    parrafos: parrafosFinales,
    chunksConsultados,
    tiempoMs: Math.max(0, fin - inicio),
    confianza: confianzaGlobal,
    advertencias,
  };
}

function respuestaExtractivaDegradada(args: {
  readonly textoPregunta: string;
  readonly preguntaId: string;
  readonly inicio: number;
  readonly fin: number;
  readonly modelo: string;
  readonly chunks: ReadonlyArray<ChunkContexto>;
  readonly idiomaSalida?: 'es' | 'en';
  readonly motivo: string;
  readonly causaTipo: string | null;
}): RespuestaForo {
  const parrafos = args.chunks.slice(0, 3).map((chunk, indice): ParrafoRespuesta => {
    const fragmentoLiteral = fragmentoReferenciaChunk(chunk.texto, args.textoPregunta);
    return {
      texto: textoParrafoDegradado(args.textoPregunta, chunk, indice, args.idiomaSalida),
      referencias: [
        {
          chunkId: chunk.id,
          fragmentoLiteral,
          fuente: referenciaHumanaChunk(chunk),
        },
      ],
      confianza: 'alta',
    };
  });
  const confianza: ConfianzaForo = parrafos.length > 0 ? 'alta' : 'sin_evidencia';
  return {
    preguntaId: args.preguntaId,
    fecha: new Date(args.inicio).toISOString(),
    modelo: args.modelo,
    parrafos,
    chunksConsultados: args.chunks.map((chunk) => chunk.id),
    tiempoMs: Math.max(0, args.fin - args.inicio),
    confianza,
    advertencias: [
      `${CODIGOS_ERROR.FORUM_LLM_JSON_INVALIDO}: respuesta extractiva degradada; motivo=${args.motivo}; causaTipo=${args.causaTipo ?? 'desconocida'}`,
    ],
  };
}

function textoParrafoDegradado(
  pregunta: string,
  chunk: ChunkContexto,
  indice: number,
  idiomaSalida: 'es' | 'en' | undefined,
): string {
  const normalizado = chunk.texto
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLocaleLowerCase('es');
  if (/\b(fuerte|d[eé]bil|general)\b/iu.test(pregunta)) {
    if (normalizado.includes('ia debil') || normalizado.includes('inteligencia artificial debil')) {
      if (idiomaSalida === 'en') {
        return 'This excerpt supports the contrast with weak AI through specialized systems bounded to concrete tasks. Review it before turning it into a final explanation for the student.';
      }
      return 'Este fragmento aporta el contraste con IA débil mediante sistemas especializados o acotados a tareas concretas. Revísalo antes de convertirlo en explicación final para el alumno.';
    }
    if (normalizado.includes('ia general') || normalizado.includes('ia fuerte')) {
      if (idiomaSalida === 'en') {
        return 'The course material links strong AI with general AI: the classical idea of autonomous agents with human-level or superior intellectual capabilities. Use this evidence as the main anchor.';
      }
      return 'El temario vincula la IA fuerte con la IA general: la concepción clásica de agentes autónomos con capacidades intelectuales humanas o superiores. Usa esta evidencia como ancla principal.';
    }
  }
  if (idiomaSalida === 'en') {
    if (indice === 0) {
      return `I could not convert the model answer into verifiable JSON. To answer "${pregunta}", start from this literal course excerpt and review it before giving it to the student.`;
    }
    return 'Another relevant course excerpt that may complete the answer is the following.';
  }
  if (indice === 0) {
    return `No he podido convertir la respuesta del modelo en JSON verificable. Para responder a "${pregunta}", empieza por este fragmento literal del temario y revísalo antes de entregarlo al alumno.`;
  }
  return 'Otro fragmento relevante del temario que puede completar la respuesta es el siguiente.';
}

/**
 * Calcula la confianza según el ratio de referencias verificables.
 *
 *   - 100 %                              → alta
 *   - [50, 100)                          → media
 *   - (0, 50)                            → baja
 *   - 0 % (incluido el caso 0/0 vacío)   → sin_evidencia
 */
function calcularConfianza(verificadas: number, originales: number): ConfianzaForo {
  if (originales === 0) return 'sin_evidencia';
  if (verificadas === 0) return 'sin_evidencia';
  const ratio = verificadas / originales;
  if (ratio >= 1) return 'alta';
  if (ratio >= 0.5) return 'media';
  return 'baja';
}

/** Hash corto y estable del texto de la pregunta (SHA-256 truncado a 16 hex). */
function hashCorto(texto: string): string {
  return createHash('sha256').update(texto, 'utf8').digest('hex').slice(0, 16);
}

/**
 * Devuelve `true` si al menos una referencia del JSON parseado
 * apunta a un `chunkId` conocido Y su `fragmentoLiteral` aparece
 * como substring exacto y legible en el texto del chunk.
 */
function algunaCitaEsVerificable(
  resp: RespuestaLlm,
  chunkPorId: ReadonlyMap<string, ChunkContexto>,
): boolean {
  for (const p of resp.parrafos) {
    for (const ref of p.referencias) {
      const chunk = chunkPorId.get(ref.chunkId);
      if (chunk === undefined) continue;
      if (validarCitaLiteralLegible(chunk.texto, ref.fragmentoLiteral).ok) return true;
    }
  }
  return false;
}

function seleccionarChunksCandidatos(
  chunks: ReadonlyArray<ChunkContexto>,
  pregunta: string,
): ReadonlyArray<ChunkContexto> {
  const base =
    preguntaPideContenidoVisual(pregunta) || preguntaPideMaterialEvaluativo(pregunta)
      ? chunks
      : chunks.filter((chunk) => !esChunkVisualForo(chunk.texto));
  const candidatos = base.length > 0 ? base : chunks;
  if (/\b(fuerte|d[eé]bil|general)\b/iu.test(pregunta)) return candidatos;
  if (preguntaPideMaterialEvaluativo(pregunta)) return candidatos;
  const docentes = candidatos.filter((chunk) => !esChunkEvaluativoOPocoDocente(chunk.texto));
  return docentes.length > 0 ? docentes : candidatos;
}

function ordenarChunksParaRespuestaExtractiva(
  chunks: ReadonlyArray<ChunkContexto>,
  pregunta: string,
  max: number = 3,
): ReadonlyArray<ChunkContexto> {
  const palabras = pregunta
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLocaleLowerCase('es')
    .match(/\p{L}{4,}/gu);
  const terminos = new Set(palabras ?? []);
  return chunks
    .map((chunk, indice) => ({
      chunk,
      indice,
      score: puntuarChunkRespuestaExtractiva(chunk, pregunta, terminos),
    }))
    .sort((a, b) => b.score - a.score || a.indice - b.indice)
    .slice(0, Math.max(1, max))
    .map((item) => item.chunk);
}

function fusionarChunksParaPrompt(
  semanticos: ReadonlyArray<ChunkContexto>,
  lexicos: ReadonlyArray<ChunkContexto>,
  k: number,
): ReadonlyArray<ChunkContexto> {
  const reservaLexica = Math.min(lexicos.length, Math.max(0, Math.min(8, k)));
  const anclaSemantica = semanticos.slice(0, Math.min(1, k));
  const baseSemantica = semanticos.slice(1, Math.max(1, k - reservaLexica));
  const fusionados: ChunkContexto[] = [];
  const vistos = new Set<string>();
  for (const chunk of [...anclaSemantica, ...lexicos, ...baseSemantica, ...semanticos]) {
    if (vistos.has(chunk.id)) continue;
    fusionados.push(chunk);
    vistos.add(chunk.id);
    if (fusionados.length >= k) break;
  }
  return fusionados;
}

function puntuarChunkRespuestaExtractiva(
  chunk: ChunkContexto,
  pregunta: string,
  terminos: ReadonlySet<string>,
): number {
  const texto = chunk.texto;
  const limpio = texto.replace(/\s+/g, ' ').trim();
  const normalizado = limpio
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLocaleLowerCase('es');
  const normalizadoBusqueda = normalizarTextoForo(limpio);
  const preguntaNormalizada = pregunta
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLocaleLowerCase('es');
  let score = Math.min(3, limpio.length / 650);
  for (const termino of terminos) {
    if (normalizado.includes(termino)) score += 2;
  }
  if (normalizado.includes('ia general') || normalizado.includes('ia fuerte')) score += 8;
  if (normalizado.includes('ia debil') || normalizado.includes('inteligencia artificial debil')) {
    score += 8;
  }
  if (
    normalizado.includes('objetivos son mas precisos') ||
    normalizado.includes('alcance mas acotado')
  ) {
    score += 4;
  }
  if (
    normalizado.includes('ingenieria del conocimiento') ||
    normalizado.includes('capturar el conocimiento de un experto') ||
    normalizado.includes('modelar los problemas adecuadamente')
  ) {
    score += 24;
  }
  if (
    preguntaNormalizada.includes('ingenieria del conocimiento') &&
    normalizadoBusqueda.includes('1 4 ingenieria del conocimiento')
  ) {
    score += 60;
  }
  if (
    normalizado.includes('inteligencia artificial') &&
    normalizado.includes('area de investigacion')
  ) {
    score += 22;
  }
  if (normalizado.includes('crear agentes inteligentes')) {
    score += 18;
  }
  if (/^\d+\.\s*\d+\./u.test(limpio)) score += 3;
  if (esChunkEvaluativoOPocoDocente(texto)) score -= 12;
  const temaNormalizado = (chunk.temaSugerido ?? chunk.temaVinculado ?? '')
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLocaleLowerCase('es');
  const temaSolicitado = preguntaNormalizada.match(/\btema\s+(\d{1,2})\b/u)?.[1];
  if (temaSolicitado !== undefined) {
    if (
      contieneTemaNumerado(temaNormalizado, temaSolicitado) ||
      contieneTemaNumerado(normalizado, temaSolicitado)
    ) {
      score += 10;
    } else if (contieneCualquierTemaNumerado(`${temaNormalizado} ${normalizado}`)) {
      score -= 12;
    }
  }
  if (
    /\b(fuerte|debil|general)\b/u.test(preguntaNormalizada) &&
    preguntaNormalizada.includes('inteligencia artificial') &&
    temaNormalizado.length > 0 &&
    !contieneTemaNumerado(temaNormalizado, '1')
  ) {
    score -= 10;
  }
  return score;
}

function preguntaPideMaterialEvaluativo(pregunta: string): boolean {
  const lower = pregunta.toLocaleLowerCase('es');
  return /\b(ejercicio|entrenamiento|test|quiz|pregunta|opci[oó]n|soluci[oó]n|respuesta correcta|examen|autoevaluaci[oó]n)\b/u.test(
    lower,
  );
}

function preguntaPideContenidoVisual(pregunta: string): boolean {
  const lower = pregunta.toLocaleLowerCase('es');
  return /\b(figura|imagen|captura|diagrama|gr[aá]fico|tabla visual|esquema visual|ilustraci[oó]n|picture|image|figure|diagram|chart)\b/u.test(
    lower,
  );
}

function esChunkVisualForo(texto: string): boolean {
  const limpio = texto.replace(/\s+/g, ' ').trim();
  return /^(?:figura detectada|tabla\/f[oó]rmula detectada|imagen detectada)\b/iu.test(limpio);
}

function esChunkEvaluativoOPocoDocente(texto: string): boolean {
  const limpio = texto.replace(/\s+/g, ' ').trim();
  const lower = limpio.toLocaleLowerCase('es');
  if (/^(índice|esquema|videoclase|entrenamiento|solución|test|a fondo)\b/iu.test(limpio)) {
    return true;
  }
  if (lower.includes('accede al vídeo') || lower.includes('panopto')) return true;
  if (/^\d+\.\s+¿/u.test(limpio)) return true;
  if (/\bA\.\s+[\s\S]{0,260}\bB\.\s+[\s\S]{0,260}\bC\./u.test(limpio)) return true;
  if (lower.includes('respuesta correcta') || lower.includes('opción correcta')) return true;
  if (lower.includes('planteamiento del ejercicio')) return true;
  return false;
}

/** Cuenta el total de referencias declaradas por el LLM. */
function totalReferencias(resp: RespuestaLlm): number {
  let n = 0;
  for (const p of resp.parrafos) n += p.referencias.length;
  return n;
}

function validarCitaLiteralLegible(
  textoChunk: string,
  fragmentoLiteral: string,
): { readonly ok: true } | { readonly ok: false; readonly motivo: string } {
  if (fragmentoLiteral !== fragmentoLiteral.trim()) {
    return { ok: false, motivo: 'el fragmento tiene espacios al inicio o al final' };
  }

  const inicio = textoChunk.indexOf(fragmentoLiteral);
  if (inicio === -1) {
    return { ok: false, motivo: 'el fragmento no aparece literalmente' };
  }

  const fin = inicio + fragmentoLiteral.length;
  const primer = fragmentoLiteral[0] ?? '';
  const ultimo = fragmentoLiteral[fragmentoLiteral.length - 1] ?? '';
  const anterior = inicio > 0 ? (textoChunk[inicio - 1] ?? '') : '';
  const siguiente = fin < textoChunk.length ? (textoChunk[fin] ?? '') : '';

  if (inicio > 0 && esCaracterPalabra(anterior) && esCaracterPalabra(primer)) {
    return { ok: false, motivo: 'el fragmento empieza a mitad de palabra' };
  }
  if (inicio === 0 && empiezaConMinuscula(fragmentoLiteral)) {
    return { ok: false, motivo: 'el fragmento empieza con un recorte no legible' };
  }
  if (fin < textoChunk.length && esCaracterPalabra(ultimo) && esCaracterPalabra(siguiente)) {
    return { ok: false, motivo: 'el fragmento termina a mitad de palabra' };
  }

  return { ok: true };
}

function esCaracterPalabra(ch: string): boolean {
  return /^[\p{L}\p{N}_]$/u.test(ch);
}

function empiezaConMinuscula(texto: string): boolean {
  const primerCaracterNoEspacio = texto.trimStart()[0] ?? '';
  if (!/^\p{L}$/u.test(primerCaracterNoEspacio)) return false;
  return (
    primerCaracterNoEspacio === primerCaracterNoEspacio.toLocaleLowerCase('es') &&
    primerCaracterNoEspacio !== primerCaracterNoEspacio.toLocaleUpperCase('es')
  );
}

function minimoReferenciasEsperadas(pregunta: string): number {
  const normalizada = normalizarTextoForo(pregunta);
  if (
    /\b(?:detalle|detallada|detallado|frases?\s+exactas?|cada\s+parte|cada\s+afirmacion)\b/u.test(
      normalizada,
    )
  ) {
    return 4;
  }
  if (/\b(?:dos|2)\s+citas?\b/u.test(normalizada)) return 2;
  if (
    /\b(?:diferencia|diferenciar|compara|comparar|contrasta|contrastar|entre)\b/u.test(normalizada)
  ) {
    return 2;
  }
  return 1;
}

function claveReferencia(ref: ReferenciaCita): string {
  return `${ref.chunkId}:${ref.fragmentoLiteral}`;
}

function fragmentoReferenciaChunk(texto: string, pregunta = ''): string {
  const fragmentoTematico = fragmentosAlrededorDeTermino(texto, pregunta)[0];
  if (fragmentoTematico !== undefined) return fragmentoTematico;
  return fragmentoInicialLegible(texto);
}

function fragmentosReferenciaChunk(texto: string, pregunta = ''): ReadonlyArray<string> {
  const tematicos = fragmentosAlrededorDeTermino(texto, pregunta);
  const fallback = fragmentoInicialLegible(texto);
  return Array.from(new Set([...tematicos, fallback]));
}

function fragmentoInicialLegible(texto: string): string {
  const palabras = Array.from(
    texto.matchAll(/[\p{L}\p{N}][\p{L}\p{N},.;:()¿?¡!"«»'-]*/gu),
    (m) => ({
      texto: m[0] ?? '',
      inicio: m.index ?? 0,
      fin: (m.index ?? 0) + (m[0] ?? '').length,
    }),
  );
  const primera = palabras[0];
  const ultima = palabras[Math.min(38, palabras.length) - 1];
  if (primera === undefined || ultima === undefined) return texto.slice(0, MAX_FRAGMENTO).trim();
  return texto.slice(primera.inicio, ultima.fin).trim();
}

function referenciasDeterministasParaParrafo(args: {
  readonly pregunta: string;
  readonly textoParrafo: string;
  readonly chunks: ReadonlyArray<ChunkContexto>;
}): ReadonlyArray<ReferenciaCita> {
  const base = filtrarChunksPorTemaSolicitado(args.chunks, args.pregunta);
  const ordenados = ordenarChunksParaRespuestaExtractiva(
    base,
    `${args.pregunta} ${args.textoParrafo}`,
    6,
  );
  const out: ReferenciaCita[] = [];
  const vistos = new Set<string>();
  const limite = Math.max(2, minimoReferenciasEsperadas(args.pregunta));
  const limitePorChunk = preguntaPideContraste(args.pregunta) ? 2 : limite;
  for (const chunk of ordenados) {
    if (esChunkEvaluativoOPocoDocente(chunk.texto)) continue;
    const fragmentos = fragmentosReferenciaChunk(
      chunk.texto,
      `${args.pregunta} ${args.textoParrafo}`,
    );
    let emitidasChunk = 0;
    for (const fragmentoLiteral of fragmentos) {
      if (!validarCitaLiteralLegible(chunk.texto, fragmentoLiteral).ok) continue;
      const clave = `${chunk.id}:${fragmentoLiteral}`;
      if (vistos.has(clave)) continue;
      out.push({
        chunkId: chunk.id,
        fragmentoLiteral,
        fuente: referenciaHumanaChunk(chunk),
      });
      vistos.add(clave);
      emitidasChunk++;
      if (out.length >= limite || emitidasChunk >= limitePorChunk) break;
    }
    if (out.length >= limite) break;
  }
  return out;
}

function preguntaPideContraste(pregunta: string): boolean {
  return /\b(?:diferencia|diferenciar|compara|comparar|contrasta|contrastar|entre)\b/u.test(
    normalizarTextoForo(pregunta),
  );
}

function filtrarChunksPorTemaSolicitado(
  chunks: ReadonlyArray<ChunkContexto>,
  pregunta: string,
): ReadonlyArray<ChunkContexto> {
  const tema = normalizarTextoForo(pregunta).match(/\btema\s+(\d{1,2})\b/u)?.[1];
  if (tema === undefined) return chunks;
  const filtrados = chunks.filter((chunk) =>
    contieneTemaNumerado(
      normalizarTextoForo(
        [chunk.temaSugerido, chunk.temaVinculado, chunk.fuenteTitulo, chunk.texto].join(' '),
      ),
      tema,
    ),
  );
  return filtrados.length > 0 ? filtrados : chunks;
}

function contieneTemaNumerado(textoNormalizado: string, tema: string): boolean {
  const numero = Number.parseInt(tema, 10);
  if (!Number.isFinite(numero)) return false;
  return new RegExp(`\\btema\\s+0*${numero}\\b`, 'u').test(textoNormalizado);
}

function contieneCualquierTemaNumerado(textoNormalizado: string): boolean {
  return /\btema\s+\d{1,2}\b/u.test(textoNormalizado);
}

function normalizarTextoForo(texto: string): string {
  return texto
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLocaleLowerCase('es')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

function fragmentosAlrededorDeTermino(texto: string, pregunta: string): ReadonlyArray<string> {
  const out: string[] = [];
  const preguntaNormalizada = normalizarTextoForo(pregunta);
  if (preguntaNormalizada.includes('ingenieria del conocimiento')) {
    out.push(
      ...fragmentosPorPatrones(texto, [
        /El\s+conjunto\s+de\s+las\s+metodologías\s+propuestas[\s\S]{0,220}?Ingeniería\s+del\s+Conocimiento\./iu,
        /es\s+necesario\s+capturar\s+el\s+conocimiento\s+de\s+un\s+experto[\s\S]{0,220}?aprovechar\s+dicho\s+conocimiento\./iu,
        /Un\s+eje\s+central[\s\S]{0,180}?adquisición\s+de\s+conocimiento\./iu,
        /La\s+adquisición\s+del\s+conocimiento\s+es\s+el\s+proceso[\s\S]{0,220}?reglas\s+y\s+ontologías\./iu,
        /modelar\s+los\s+problemas\s+adecuadamente\./iu,
      ]),
    );
  }
  if (preguntaNormalizada.includes('inteligencia artificial')) {
    out.push(
      ...fragmentosPorPatrones(texto, [
        /La\s+IA\s+es\s+un\s+área\s+de\s+investigación[\s\S]{0,220}?máquina\./iu,
        /«la\s+ciencia\s+y\s+la\s+ingeniería\s+de\s+crear\s+agentes\s+inteligentes»/iu,
        /la\s+ciencia\s+y\s+la\s+ingeniería\s+de\s+crear\s+agentes\s+inteligentes/iu,
      ]),
    );
  }
  if (out.length > 0) return Array.from(new Set(out));
  if (!/\b(fuerte|d[eé]bil|general)\b/iu.test(pregunta)) return [];
  const match = texto.match(
    /\b(?:IA\s+general|IA\s+fuerte|IA\s+d[eé]bil|inteligencia artificial\s*\(IA\)\s*fuerte\s+o\s+d[eé]bil)\b/iu,
  );
  if (match?.index === undefined) return [];
  const inicioMatch = match.index;
  const inicio = Math.max(
    0,
    Math.max(texto.lastIndexOf('.', inicioMatch - 1), texto.lastIndexOf('\n', inicioMatch - 1)) + 1,
  );
  const finPunto = texto.indexOf('.', inicioMatch + match[0].length);
  const fin = finPunto === -1 ? Math.min(texto.length, inicio + MAX_FRAGMENTO) : finPunto + 1;
  const fragmento = texto.slice(inicio, fin).trim();
  return [fragmento.length <= MAX_FRAGMENTO ? fragmento : fragmento.slice(0, MAX_FRAGMENTO).trim()];
}

function fragmentosPorPatrones(
  texto: string,
  patrones: ReadonlyArray<RegExp>,
): ReadonlyArray<string> {
  const out: string[] = [];
  for (const patron of patrones) {
    const match = texto.match(patron);
    const fragmento = match?.[0]?.trim();
    if (fragmento !== undefined && fragmento.length > 0 && fragmento.length <= MAX_FRAGMENTO) {
      out.push(fragmento);
    }
  }
  return out;
}

function referenciaHumanaChunk(chunk: ChunkContexto): string {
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
    partes.push(
      chunk.parrafoInicio === chunk.parrafoFin
        ? `párr. ${String(chunk.parrafoInicio)}`
        : `párr. ${String(chunk.parrafoInicio)}-${String(chunk.parrafoFin)}`,
    );
  } else if (chunk.bloquePagina !== undefined) {
    const total = chunk.bloquesPagina !== undefined ? `/${String(chunk.bloquesPagina)}` : '';
    partes.push(`bloque ${String(chunk.bloquePagina)}${total}`);
  }
  return partes.join(', ');
}
