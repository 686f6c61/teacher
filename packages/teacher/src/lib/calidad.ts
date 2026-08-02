/**
 * @module @uni-686f6c61/teacher/lib/calidad
 *
 * Evaluador de calidad por rúbrica (plan de calidad 2026-06).
 *
 * Dos capas en orden:
 *  1. **Determinista** (sin coste de tokens): reglas de código mapeadas
 *     por nombre desde la rúbrica (conteos, citas, tablas).
 *  2. **Juez IA** (una llamada, temperatura 0): solo los criterios no
 *     mecanizables, con escala cerrada 0/1/2 por criterio y salida JSON
 *     estricta. Mismo YAML que anuncia el prompt: una fuente de verdad.
 *
 * Los criterios `puede_no_aplicar` que el material justifica puntúan
 * como N/A y su peso se reparte (agnosticidad de facultad/grado/tema).
 * El resultado es una nota 0-100 con desglose, pensada para informar
 * (y disparar el reintento correctivo bajo umbral), nunca para
 * descartar material sin que el docente lo vea.
 */

import type { ChatArgs, DriverLLM } from '@uni-686f6c61/teacher-llm-router';
import { type CriterioRubrica, obtenerRubrica, type Rubrica } from './rubricas.js';

export type EstadoCriterio = 'ok' | 'parcial' | 'fallo' | 'no-aplica' | 'revisar';

export interface ResultadoCriterio {
  readonly id: string;
  readonly descripcion: string;
  readonly peso: number;
  /** 0, 1 o 2 sobre 2 (escala cerrada del juez); deterministas: 0 o 2. */
  readonly puntos: number;
  readonly estado: EstadoCriterio;
  readonly motivo?: string;
}

export interface ResultadoCalidad {
  readonly tipo: string;
  readonly nota: number;
  readonly criterios: ReadonlyArray<ResultadoCriterio>;
  readonly evaluadoEn: string;
  readonly modeloJuez?: string;
}

export interface OpcionesEvaluarCalidad {
  readonly tipo: string;
  readonly markdown: string;
  /** Sin driver, los criterios llm quedan en estado "revisar". */
  readonly driver?: DriverLLM;
  readonly modelo?: string;
  readonly timeoutMs?: number;
}

/** Regla determinista: devuelve undefined si cumple, o el motivo del fallo. */
export type ReglaDeterminista = (markdown: string) => string | undefined;

const reglasDeterministas = new Map<string, ReglaDeterminista>();

/** Registra una regla determinista por nombre (las referencian las rúbricas). */
export function registrarReglaDeterminista(nombre: string, regla: ReglaDeterminista): void {
  reglasDeterministas.set(nombre, regla);
}

function evaluarDeterminista(criterio: CriterioRubrica, markdown: string): ResultadoCriterio {
  const base = { id: criterio.id, descripcion: criterio.descripcion, peso: criterio.peso };
  const regla = criterio.regla !== undefined ? reglasDeterministas.get(criterio.regla) : undefined;
  if (regla === undefined) {
    // Regla aún no implementada en código: no se inventa un veredicto.
    return { ...base, puntos: 0, estado: 'revisar', motivo: 'regla determinista no disponible' };
  }
  const motivo = regla(markdown);
  return motivo === undefined
    ? { ...base, puntos: 2, estado: 'ok' }
    : { ...base, puntos: 0, estado: 'fallo', motivo };
}

interface VeredictoJuez {
  readonly id: string;
  readonly puntos: number;
  readonly no_aplica?: boolean;
  readonly motivo?: string;
}

function construirPromptJuez(
  rubrica: Rubrica,
  criteriosLlm: ReadonlyArray<CriterioRubrica>,
  markdown: string,
): ChatArgs['mensajes'] {
  return [
    {
      rol: 'system',
      contenido:
        'Eres un evaluador docente estricto y consistente. Puntúas material universitario contra criterios cerrados. Respondes SOLO con JSON válido, sin texto adicional.',
    },
    {
      rol: 'user',
      contenido: [
        `Evalúa este material del tipo "${rubrica.artefacto}" contra los criterios siguientes.`,
        'Para cada criterio devuelve puntos en escala cerrada: 2 = lo cumple claramente; 1 = lo cumple a medias; 0 = no lo cumple.',
        'Si el material declara en "Criterios no aplicables" que un criterio no aplica a este tema y la justificación es razonable, devuelve no_aplica: true para ese criterio.',
        '',
        'Criterios (responde por cada id):',
        JSON.stringify(
          criteriosLlm.map((c) => ({ id: c.id, criterio: c.descripcion })),
          null,
          2,
        ),
        '',
        'Formato de respuesta EXACTO:',
        '{"veredictos": [{"id": "...", "puntos": 0|1|2, "no_aplica": false, "motivo": "una frase"}]}',
        '',
        'Material a evaluar:',
        '---',
        markdown,
        '---',
      ].join('\n'),
    },
  ];
}

function parsearVeredictos(texto: string): ReadonlyArray<VeredictoJuez> {
  const inicio = texto.indexOf('{');
  const fin = texto.lastIndexOf('}');
  if (inicio === -1 || fin <= inicio) return [];
  try {
    const datos = JSON.parse(texto.slice(inicio, fin + 1)) as { veredictos?: VeredictoJuez[] };
    return Array.isArray(datos.veredictos) ? datos.veredictos : [];
  } catch {
    return [];
  }
}

async function evaluarConJuez(
  rubrica: Rubrica,
  criteriosLlm: ReadonlyArray<CriterioRubrica>,
  opciones: OpcionesEvaluarCalidad,
): Promise<ReadonlyArray<ResultadoCriterio>> {
  const base = (c: CriterioRubrica) => ({ id: c.id, descripcion: c.descripcion, peso: c.peso });
  if (opciones.driver === undefined || criteriosLlm.length === 0) {
    return criteriosLlm.map((c) => ({
      ...base(c),
      puntos: 0,
      estado: 'revisar' as const,
      motivo: 'sin juez disponible',
    }));
  }
  const respuesta = await opciones.driver.chat({
    modelo: opciones.modelo ?? 'desconocido',
    temperatura: 0,
    maxTokens: 4096,
    mensajes: construirPromptJuez(rubrica, criteriosLlm, opciones.markdown),
  });
  const veredictos = new Map(parsearVeredictos(respuesta.texto).map((v) => [v.id, v]));
  return criteriosLlm.map((c) => {
    const v = veredictos.get(c.id);
    if (v === undefined) {
      return {
        ...base(c),
        puntos: 0,
        estado: 'revisar' as const,
        motivo: 'el juez no respondió este criterio',
      };
    }
    if (v.no_aplica === true && c.puede_no_aplicar) {
      return { ...base(c), puntos: 0, estado: 'no-aplica' as const, motivo: v.motivo ?? '' };
    }
    const puntos = Math.max(0, Math.min(2, Math.round(v.puntos)));
    const estado: EstadoCriterio = puntos === 2 ? 'ok' : puntos === 1 ? 'parcial' : 'fallo';
    return { ...base(c), puntos, estado, ...(v.motivo !== undefined ? { motivo: v.motivo } : {}) };
  });
}

/**
 * Calcula la nota 0-100: suma ponderada de puntos/2, normalizada sobre
 * los pesos APLICABLES (los N/A reparten su peso; los "revisar" no
 * puntúan ni penalizan: quedan fuera del denominador).
 */
export function calcularNota(criterios: ReadonlyArray<ResultadoCriterio>): number {
  const puntuables = criterios.filter((c) => c.estado !== 'no-aplica' && c.estado !== 'revisar');
  const pesoTotal = puntuables.reduce((acc, c) => acc + c.peso, 0);
  if (pesoTotal === 0) return 0;
  const logrado = puntuables.reduce((acc, c) => acc + (c.peso * c.puntos) / 2, 0);
  return Math.round((logrado / pesoTotal) * 100);
}

/** Evalúa un material contra su rúbrica. Lanza si el tipo no tiene rúbrica. */
export async function evaluarCalidad(opciones: OpcionesEvaluarCalidad): Promise<ResultadoCalidad> {
  const rubrica = obtenerRubrica(opciones.tipo);
  if (rubrica === undefined) {
    throw new Error(`El artefacto "${opciones.tipo}" no tiene rúbrica de calidad.`);
  }
  const deterministas = rubrica.criterios.filter((c) => c.comprobacion === 'determinista');
  const llm = rubrica.criterios.filter((c) => c.comprobacion === 'llm');
  const resultadosDeterministas = deterministas.map((c) =>
    evaluarDeterminista(c, opciones.markdown),
  );
  const resultadosJuez = await evaluarConJuez(rubrica, llm, opciones);
  const criterios = [...resultadosDeterministas, ...resultadosJuez];
  return {
    tipo: opciones.tipo,
    nota: calcularNota(criterios),
    criterios,
    evaluadoEn: new Date().toISOString(),
    ...(opciones.driver !== undefined && opciones.modelo !== undefined
      ? { modeloJuez: opciones.modelo }
      : {}),
  };
}

let calidadPendiente: ResultadoCalidad | undefined;

/** Deja el resultado para que el escritor del artefacto lo persista. */
export function registrarCalidadPendiente(r: ResultadoCalidad): void {
  calidadPendiente = r;
}

/** Devuelve y limpia la calidad de la última generación (o undefined). */
export function consumirCalidadPendiente(): ResultadoCalidad | undefined {
  const r = calidadPendiente;
  calidadPendiente = undefined;
  return r;
}

/**
 * Inserta la nota de calidad en la sección "## Auditoría docente" del
 * artefacto (o al final si no existe), con el desglose de fallos y N/A.
 */
export function insertarNotaEnAuditoria(markdown: string, resultado: ResultadoCalidad): string {
  const fallos = resultado.criterios.filter((c) => c.estado === 'fallo' || c.estado === 'parcial');
  const noAplican = resultado.criterios.filter((c) => c.estado === 'no-aplica');
  const lineas = [
    `- Calidad: ${String(resultado.nota)}/100 (rúbrica de ${resultado.tipo}).`,
    ...fallos.map(
      (c) => `  - Mejorable: ${c.descripcion}${c.motivo !== undefined ? ` (${c.motivo})` : ''}.`,
    ),
    ...noAplican.map((c) => `  - No aplica: ${c.id}.`),
  ];
  if (/^## Auditoría docente$/mu.test(markdown)) {
    return markdown.replace(
      /^## Auditoría docente$/mu,
      `## Auditoría docente\n\n${lineas.join('\n')}`,
    );
  }
  return `${markdown}\n\n## Auditoría docente\n\n${lineas.join('\n')}\n`;
}

/**
 * Evalúa el material recién generado contra su rúbrica y anota la nota
 * en la Auditoría docente. Activa por defecto; TEACHER_SIN_CALIDAD=1 o
 * calidad.evaluar: false en course.config.yml la desactivan. Si el
 * juez falla, la generación NO se rompe.
 */
export async function evaluarYAnotarCalidad(args: {
  readonly tipo: string;
  readonly markdown: string;
  readonly driver: DriverLLM;
  readonly modelo: string;
  readonly timeoutMs: number;
}): Promise<string> {
  if (process.env['TEACHER_SIN_CALIDAD'] === '1') return args.markdown;
  try {
    const { readFileSync: leer } = await import('node:fs');
    const { join: unir } = await import('node:path');
    const YAML = await import('yaml');
    const config = YAML.parse(leer(unir(process.cwd(), 'course.config.yml'), 'utf8')) as {
      calidad?: { evaluar?: boolean };
    };
    if (config?.calidad?.evaluar === false) return args.markdown;
  } catch {
    // sin config o ilegible: se evalúa (defecto seguro)
  }
  try {
    const resultado = await evaluarCalidad({
      tipo: args.tipo,
      markdown: args.markdown,
      driver: args.driver,
      modelo: args.modelo,
      timeoutMs: args.timeoutMs,
    });
    registrarCalidadPendiente(resultado);
    return insertarNotaEnAuditoria(args.markdown, resultado);
  } catch {
    return args.markdown;
  }
}
