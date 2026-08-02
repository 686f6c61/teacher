/**
 * @module @uni-686f6c61/teacher/lib/rubricas
 *
 * Motor de rúbricas de calidad por artefacto (plan de calidad 2026-06).
 *
 * Cada artefacto que genera contenido tiene una rúbrica YAML en
 * `rubricas/` con los criterios que su contenido debe cumplir. La
 * rúbrica es la ÚNICA fuente de verdad: el prompt la anuncia y el
 * evaluador la puntúa desde el mismo fichero (lección de la auditoría
 * de 2026-06: prompt y validador desincronizados descartan todo el
 * material del modelo).
 *
 * Reglas del esquema:
 *  - los pesos de los criterios suman exactamente 100;
 *  - los ids de criterio son únicos dentro de la rúbrica;
 *  - `comprobacion` decide quién evalúa: `determinista` (código, sin
 *    coste de tokens) o `llm` (juez IA a temperatura 0);
 *  - `puede_no_aplicar` marca los criterios que un tema concreto puede
 *    no admitir (el sistema es agnóstico de facultad, grado y tema):
 *    el artefacto debe justificarlo y el criterio puntúa como N/A.
 */

import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as YAML from 'yaml';
import { z } from 'zod';

/** Tipos de artefacto con rúbrica de contenido (19) y deterministas (4). */
export const TIPOS_ARTEFACTO_CON_RUBRICA = [
  'guion-docente',
  'vocabulario',
  'bibliografia',
  'introductor-tema',
  'caso',
  'diapositivas',
  'ficha-actividad',
  'preguntas-dinamizar',
  'simulador',
  'errores-frecuentes',
  'ejemplos-contraejemplos',
  'ticket-salida',
  'banco-analogias',
  'matriz-competencias',
  'laboratorio',
  'test-opcion-unica',
  'ejercicios',
  'foro',
  'rubrica-evaluacion',
  'evaluacion-entregas',
  'grafo-conceptual',
  'banco-moodle',
  'pack-practicas',
  'calendario',
] as const;

export type TipoArtefactoConRubrica = (typeof TIPOS_ARTEFACTO_CON_RUBRICA)[number];

const esquemaCriterio = z.object({
  id: z.string().min(1),
  descripcion: z.string().min(8),
  peso: z.number().int().min(0).max(100),
  comprobacion: z.enum(['determinista', 'llm']),
  puede_no_aplicar: z.boolean(),
  /** Para criterios deterministas: nombre de la regla implementada en código. */
  regla: z.string().optional(),
});

const esquemaRubrica = z.object({
  artefacto: z.string().min(1),
  version: z.number().int().min(1),
  /** Rúbricas heredadas: el artefacto reporta la nota de otro (p. ej. banco-moodle). */
  hereda_de: z.string().optional(),
  criterios: z.array(esquemaCriterio),
});

export type CriterioRubrica = z.infer<typeof esquemaCriterio>;
export type Rubrica = z.infer<typeof esquemaRubrica>;

/**
 * Valida una rúbrica contra el esquema y sus invariantes (pesos = 100,
 * ids únicos). Lanza con mensaje accionable si no cumple.
 */
export function validarRubrica(datos: unknown): Rubrica {
  const rubrica = esquemaRubrica.parse(datos);
  if (rubrica.hereda_de === undefined) {
    const suma = rubrica.criterios.reduce((acc, c) => acc + c.peso, 0);
    if (suma !== 100) {
      throw new Error(
        `La rúbrica de "${rubrica.artefacto}" suma ${String(suma)} puntos; deben sumar exactamente 100.`,
      );
    }
  }
  const ids = rubrica.criterios.map((c) => c.id);
  if (new Set(ids).size !== ids.length) {
    throw new Error(`La rúbrica de "${rubrica.artefacto}" tiene ids de criterio duplicados.`);
  }
  return rubrica;
}

function directorioRubricas(): string {
  // En desarrollo: packages/teacher/rubricas; tras build, dist/ está un
  // nivel más abajo y rubricas/ se publica junto a workflows/.
  const base = dirname(fileURLToPath(import.meta.url));
  for (const candidato of [
    join(base, '..', '..', 'rubricas'),
    join(base, '..', '..', '..', 'rubricas'),
  ]) {
    try {
      readdirSync(candidato);
      return candidato;
    } catch {
      // probar siguiente
    }
  }
  throw new Error('No encuentro el directorio de rúbricas del paquete.');
}

let cacheRubricas: Map<string, Rubrica> | undefined;

/** Carga (con caché de proceso) todas las rúbricas empaquetadas. */
export function cargarRubricas(): Map<string, Rubrica> {
  if (cacheRubricas !== undefined) return cacheRubricas;
  const dir = directorioRubricas();
  const mapa = new Map<string, Rubrica>();
  for (const fichero of readdirSync(dir)) {
    if (!fichero.endsWith('.yml')) continue;
    const rubrica = validarRubrica(YAML.parse(readFileSync(join(dir, fichero), 'utf8')));
    mapa.set(rubrica.artefacto, rubrica);
  }
  cacheRubricas = mapa;
  return mapa;
}

/** Devuelve la rúbrica de un artefacto, o undefined si no tiene. */
export function obtenerRubrica(tipo: string): Rubrica | undefined {
  return cargarRubricas().get(tipo);
}

/**
 * Sección de prompt con los criterios de calidad del artefacto, generada
 * desde la MISMA rúbrica que después usará el evaluador. Incluye la
 * regla de agnosticidad: si un criterio no aplica al tema, el modelo lo
 * declara y justifica en vez de forzarlo.
 */
export function seccionCriteriosCalidad(tipo: string): string {
  const rubrica = obtenerRubrica(tipo);
  if (rubrica === undefined) return '';
  const lineas = rubrica.criterios.map(
    (criterio) =>
      `- ${criterio.descripcion}${criterio.puede_no_aplicar ? ' (si no aplica a este tema, decláralo)' : ''}`,
  );
  return [
    'Criterios de calidad que este material debe cumplir (se evaluarán):',
    ...lineas,
    'Si algún criterio marcado no aplica a este tema concreto, añade al final una sección "## Criterios no aplicables" donde lo nombres y justifiques brevemente por qué no aplica. No fuerces contenido artificial para cumplir un criterio que el tema no admite.',
  ].join('\n');
}
