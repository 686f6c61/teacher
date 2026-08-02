/**
 * @module @uni-686f6c61/teacher-correction/corrector
 *
 * Pipeline de corrección de entregas (fase 11 F11-C1).
 *
 * Por cada criterio de la rúbrica:
 *   1. Construye prompt específico con descriptores + texto del
 *      alumno (`promptPorCriterio`).
 *   2. Llama al `DriverLLM` inyectado.
 *   3. Extrae JSON defensivo (admite ```json```, texto antes/después).
 *   4. Valida con zod (`schemaPuntuacionCriterio`).
 *   5. **Defensa anti-alucinación**: el `cita.fragmentoLiteral`
 *      DEBE aparecer literalmente en el texto extraído de la
 *      entrega. Si no, reintento con `razonReintento`. Si vuelve a
 *      fallar, criterio puntuado con 0 + `advertencia
 *      'cita-no-verificable'`.
 *   6. **Coherencia nivel/puntuacion**: la `puntuacion` del nivel
 *      elegido se sobrescribe con la del descriptor de la rúbrica
 *      (defensa contra LLM que invente puntuaciones).
 *
 * Tras puntuar todos los criterios:
 *   - Cálculo de `notaPonderada = Σ(peso_i * puntuacion_i) *
 *     notaMaxima`.
 *   - Validación de rango: `[0, notaMaxima]` con tolerancia IEEE-754.
 *     Si cae fuera, `CORRECTION_NOTA_FUERA_DE_RANGO`.
 *   - Segunda llamada LLM para `resumenGlobal` (100-200 palabras).
 *   - Si la llamada al resumen falla, se emite un resumen
 *     determinista en castellano basado en las puntuaciones (no
 *     aborta).
 *
 * El `reloj` es inyectable para tests deterministas.
 */

import { CODIGOS_ERROR, ErrorTipado } from '@uni-686f6c61/core';
import type { DriverLLM } from '@uni-686f6c61/teacher-llm-router';
import type { Criterio, Rubric } from '@uni-686f6c61/teacher-rubrics';
import { z } from 'zod';
import { extraerTextoEntrega, type ParserPdf } from './extractor.js';
import { promptPorCriterio, promptResumenGlobal, promptSistemaCorrector } from './prompts.js';
import type { CitaEntrega, Entrega, InformeCorreccion, PuntuacionCriterio } from './types.js';

const MAX_INTENTOS_POR_CRITERIO = 2;
const MAX_FRAGMENTO = 16_384;
const TOLERANCIA_NOTA = 1e-6;
const MAX_TOKENS_CRITERIO_DEFECTO = 131_072;
const MAX_TOKENS_RESUMEN_DEFECTO = 131_072;

export interface ArgsCorregirEntrega {
  readonly entrega: Entrega;
  readonly rubric: Rubric;
  readonly driverLlm: DriverLLM;
  readonly modelo: string;
  /** Temperatura (defecto 0.2 para estabilidad). */
  readonly temperatura?: number;
  /** Reloj inyectable. Defecto: `Date.now`. */
  readonly reloj?: () => number;
  /** Parser PDF inyectable (passthrough al extractor). */
  readonly parsearPdf?: ParserPdf;
  /** Presupuesto máximo de tokens de salida por criterio. Defecto 131072. */
  readonly maxTokensCriterio?: number;
  /** Presupuesto máximo de tokens de salida para el resumen global. Defecto 131072. */
  readonly maxTokensResumen?: number;
}

// ---------------------------------------------------------------------
// Schema zod de la respuesta del LLM por criterio.
// ---------------------------------------------------------------------

const SCHEMA_CITA = z.object({
  fragmentoLiteral: z.string().min(1).max(MAX_FRAGMENTO),
  posicionAprox: z.string().min(1).max(100).optional(),
});

const SCHEMA_RESPUESTA_CRITERIO = z.object({
  nivel: z.number().int().min(1).max(20),
  puntuacion: z.number().min(0).max(1),
  justificacion: z.string().min(1).max(65_536),
  cita: SCHEMA_CITA,
  feedbackFormativo: z.string().min(1).max(32_768),
});

type RespuestaLlmCriterio = z.infer<typeof SCHEMA_RESPUESTA_CRITERIO>;

// ---------------------------------------------------------------------
// JSON extractor defensivo (mismo patrón que F11-G1 y F11-R1).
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
// Función principal.
// ---------------------------------------------------------------------

/**
 * Corrige una entrega contra una rúbrica y devuelve un
 * `InformeCorreccion`. Lanza `ErrorTipado` solo ante errores
 * irrecuperables del extractor; cualquier fallo por criterio se
 * captura y produce una `PuntuacionCriterio` con `advertencia`.
 */
export async function corregirEntrega(args: ArgsCorregirEntrega): Promise<InformeCorreccion> {
  const reloj = args.reloj ?? Date.now;
  const inicio = reloj();

  // 1. Extracción de texto (puede lanzar `CORRECTION_ENTREGA_VACIA`,
  //    `CORRECTION_FORMATO_NO_SOPORTADO` o `INGEST_PDF_INVALIDO`).
  const textoEntrega = await extraerTextoEntrega(
    args.entrega,
    args.parsearPdf !== undefined ? { parsearPdf: args.parsearPdf } : {},
  );

  // 2. Puntuar criterio a criterio.
  const puntuaciones: PuntuacionCriterio[] = [];
  for (const criterio of args.rubric.criterios) {
    const p = await puntuarCriterio({
      criterio,
      textoEntrega,
      driverLlm: args.driverLlm,
      modelo: args.modelo,
      temperatura: args.temperatura ?? 0.2,
      maxTokensCriterio: args.maxTokensCriterio ?? MAX_TOKENS_CRITERIO_DEFECTO,
    });
    puntuaciones.push(p);
  }

  // 3. Cálculo de nota ponderada.
  let acumulado = 0;
  for (let i = 0; i < puntuaciones.length; i++) {
    const p = puntuaciones[i];
    const c = args.rubric.criterios[i];
    if (p === undefined || c === undefined) continue;
    acumulado += c.peso * p.puntuacion;
  }
  const notaPonderada = acumulado * args.rubric.notaMaxima;
  const notaFinal = redondear2(notaPonderada);

  // 4. Defensa de rango.
  if (notaFinal < -TOLERANCIA_NOTA || notaFinal > args.rubric.notaMaxima + TOLERANCIA_NOTA) {
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.CORRECTION_NOTA_FUERA_DE_RANGO,
      mensaje: `Nota calculada ${String(notaFinal)} fuera del rango [0, ${String(args.rubric.notaMaxima)}].`,
      metadatos: { notaCalculada: notaFinal, notaMaxima: args.rubric.notaMaxima },
    });
  }

  // 5. Resumen global con segunda llamada al LLM (no aborta si falla).
  const resumenGlobal = await intentarResumenGlobal({
    puntuaciones,
    rubric: args.rubric,
    notaFinal,
    driverLlm: args.driverLlm,
    modelo: args.modelo,
    temperatura: args.temperatura ?? 0.4,
    maxTokensResumen: args.maxTokensResumen ?? MAX_TOKENS_RESUMEN_DEFECTO,
  });

  const fin = reloj();

  return {
    entregaId: args.entrega.id,
    rubricId: args.rubric.id,
    alumnoId: args.entrega.alumnoId,
    ejercicioId: args.entrega.ejercicioId,
    fecha: new Date(inicio).toISOString(),
    puntuaciones,
    notaFinal,
    notaPonderada,
    resumenGlobal,
    modelo: args.modelo,
    tiempoMs: Math.max(0, fin - inicio),
  };
}

// ---------------------------------------------------------------------
// Puntuación de un criterio individual con reintento.
// ---------------------------------------------------------------------

interface ArgsPuntuarCriterio {
  readonly criterio: Criterio;
  readonly textoEntrega: string;
  readonly driverLlm: DriverLLM;
  readonly modelo: string;
  readonly temperatura: number;
  readonly maxTokensCriterio: number;
}

async function puntuarCriterio(args: ArgsPuntuarCriterio): Promise<PuntuacionCriterio> {
  let razonReintento: string | undefined;
  let ultimoFallo: PuntuacionCriterio['advertencia'] = 'llm-json-invalido';

  for (let intento = 1; intento <= MAX_INTENTOS_POR_CRITERIO; intento++) {
    const userPrompt = promptPorCriterio({
      criterio: args.criterio,
      textoEntrega: args.textoEntrega,
      ...(razonReintento !== undefined ? { razonReintento } : {}),
    });

    let textoRespuesta: string;
    try {
      const r = await args.driverLlm.chat({
        modelo: args.modelo,
        temperatura: args.temperatura,
        maxTokens: args.maxTokensCriterio,
        mensajes: [
          { rol: 'system', contenido: promptSistemaCorrector() },
          { rol: 'user', contenido: userPrompt },
        ],
      });
      textoRespuesta = r.texto;
    } catch (causa: unknown) {
      razonReintento = `el driver LLM lanzó ${
        causa instanceof Error ? causa.constructor.name : 'error'
      }`;
      ultimoFallo = 'driver-fallo';
      continue;
    }

    let raw: unknown;
    try {
      raw = extraerJson(textoRespuesta);
    } catch (causa: unknown) {
      razonReintento = `JSON inválido: ${
        causa instanceof Error ? causa.message.slice(0, 200) : 'desconocido'
      }`;
      ultimoFallo = 'llm-json-invalido';
      continue;
    }

    let parsed: RespuestaLlmCriterio;
    try {
      parsed = SCHEMA_RESPUESTA_CRITERIO.parse(raw);
    } catch (causa: unknown) {
      razonReintento = `esquema fallido: ${
        causa instanceof Error ? causa.message.slice(0, 200) : 'desconocido'
      }`;
      ultimoFallo = 'llm-json-invalido';
      continue;
    }

    // Defensa anti-alucinación skin-in-the-game.
    if (!args.textoEntrega.includes(parsed.cita.fragmentoLiteral)) {
      razonReintento = `el fragmentoLiteral citado no aparece literalmente en el texto de la entrega del alumno (criterio "${args.criterio.id}")`;
      ultimoFallo = 'cita-no-verificable';
      continue;
    }

    // Coherencia nivel/puntuación: alinear con el descriptor canónico.
    const descriptor = args.criterio.descriptores.find((d) => d.nivel === parsed.nivel);
    if (descriptor === undefined) {
      razonReintento = `nivel ${String(parsed.nivel)} fuera de los descriptores del criterio "${args.criterio.id}"`;
      ultimoFallo = 'llm-json-invalido';
      continue;
    }

    const cita: CitaEntrega =
      parsed.cita.posicionAprox !== undefined
        ? {
            fragmentoLiteral: parsed.cita.fragmentoLiteral,
            posicionAprox: parsed.cita.posicionAprox,
          }
        : { fragmentoLiteral: parsed.cita.fragmentoLiteral };

    return {
      criterioId: args.criterio.id,
      nivel: descriptor.nivel,
      // Forzamos la puntuación del descriptor: el LLM no decide la escala.
      puntuacion: descriptor.puntuacion,
      justificacion: parsed.justificacion,
      cita,
      feedbackFormativo: parsed.feedbackFormativo,
    };
  }

  // Tras agotar reintentos: criterio con 0 + advertencia tipada.
  return puntuacionCero(args.criterio, ultimoFallo);
}

function puntuacionCero(
  criterio: Criterio,
  advertencia: NonNullable<PuntuacionCriterio['advertencia']>,
): PuntuacionCriterio {
  const motivos: Record<NonNullable<PuntuacionCriterio['advertencia']>, string> = {
    'cita-no-verificable':
      'No se pudo verificar la respuesta del alumno para este criterio: la cita que el corrector aportó no aparece literalmente en la entrega.',
    'llm-json-invalido':
      'No se pudo evaluar este criterio: la respuesta del corrector no cumple el formato esperado.',
    'driver-fallo':
      'No se pudo evaluar este criterio: el corrector no respondió. Reintenta la corrección o cambia de modelo.',
  };
  return {
    criterioId: criterio.id,
    nivel: criterio.descriptores[0]?.nivel ?? 1,
    puntuacion: 0,
    justificacion: 'Criterio no evaluable; ver feedback formativo.',
    cita: {
      fragmentoLiteral: '(no verificable)',
      posicionAprox: 'no disponible',
    },
    feedbackFormativo: motivos[advertencia],
    advertencia,
  };
}

// ---------------------------------------------------------------------
// Resumen global.
// ---------------------------------------------------------------------

interface ArgsResumen {
  readonly puntuaciones: ReadonlyArray<PuntuacionCriterio>;
  readonly rubric: Rubric;
  readonly notaFinal: number;
  readonly driverLlm: DriverLLM;
  readonly modelo: string;
  readonly temperatura: number;
  readonly maxTokensResumen: number;
}

async function intentarResumenGlobal(args: ArgsResumen): Promise<string> {
  const items = args.puntuaciones.map((p) => {
    const crit = args.rubric.criterios.find((c) => c.id === p.criterioId);
    return {
      criterioNombre: crit?.nombre ?? p.criterioId,
      nivel: p.nivel,
      puntuacion: p.puntuacion,
    };
  });
  const prompt = promptResumenGlobal({
    puntuaciones: items,
    notaFinal: args.notaFinal,
    notaMaxima: args.rubric.notaMaxima,
  });
  try {
    const r = await args.driverLlm.chat({
      modelo: args.modelo,
      temperatura: args.temperatura,
      maxTokens: args.maxTokensResumen,
      mensajes: [
        { rol: 'system', contenido: promptSistemaCorrector() },
        { rol: 'user', contenido: prompt },
      ],
    });
    const limpio = r.texto.trim();
    if (limpio.length === 0) {
      return resumenDeterminista(args);
    }
    return limpio;
  } catch {
    return resumenDeterminista(args);
  }
}

function resumenDeterminista(args: ArgsResumen): string {
  // Resumen sin LLM cuando el modelo falla. Castellano RAE neutro.
  const conAdvertencia = args.puntuaciones.filter((p) => p.advertencia !== undefined).length;
  const total = args.puntuaciones.length;
  return (
    `Corrección automatizada: ${String(total - conAdvertencia)} criterio(s) evaluados ` +
    `correctamente de ${String(total)} totales. ` +
    `Nota final ${args.notaFinal.toFixed(2)} sobre ${String(args.rubric.notaMaxima)}. ` +
    `Revisa cada criterio para conocer el detalle y el feedback formativo.`
  );
}

function redondear2(n: number): number {
  return Math.round(n * 100) / 100;
}
