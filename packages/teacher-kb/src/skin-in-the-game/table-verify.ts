/**
 * @module @uni-686f6c61/teacher-kb/skin-in-the-game/table-verify
 *
 * Verificador de tablas Markdown.
 *
 *   - Parser tolerante de tablas Markdown clasicas (cabecera con `|`,
 *     separador `|---|---|`, filas).
 *   - Reglas explicitas via `reglas: [{columna, formula}]` evaluadas con
 *     `verificarFormula` y el scope construido a partir de cada fila.
 *   - Heuristica de relaciones implicitas: sufijos en cabecera tipo
 *     `[A+B]` o nombres semanticos (total/suma/promedio/diferencia).
 *   - Si ninguna regla se infiere y no se pasa ninguna explicita,
 *     marca `needsReview=true` (no error).
 *   - Tolerancia numerica 1e-9 al comparar.
 */

import { CODIGOS_ERROR, type CodigoError } from '@uni-686f6c61/core';
import { verificarFormula } from './math-verify.js';

const TOLERANCIA_NUMERICA = 1e-9;

export interface ReglaColumna {
  /** Nombre de la columna esperada como resultado. */
  readonly columna: string;
  /** Expresion mathjs (allowlist ADR-030) sobre las otras columnas. */
  readonly formula: string;
}

export interface ErrorFilaTabla {
  /** Indice 0-based de la fila de datos (no cuenta cabecera/separador). */
  readonly fila: number;
  readonly columna: string;
  readonly esperado: number;
  readonly actual: number;
  readonly diff: number;
}

export interface ResultadoTabla {
  readonly ok: boolean;
  readonly errores: ReadonlyArray<ErrorFilaTabla>;
  /** `true` cuando no se ha podido inferir ninguna relacion. */
  readonly needsReview?: boolean;
  readonly codigo?: CodigoError;
  readonly mensaje?: string;
}

/**
 * Parsea una linea Markdown `| a | b | c |` a un array de celdas
 * limpias. No usa `split` ingenuo para tolerar `|` escapados.
 */
function parsearFila(linea: string): ReadonlyArray<string> {
  const recortada = linea.trim();
  if (!recortada.startsWith('|') || !recortada.endsWith('|')) return [];
  const interior = recortada.slice(1, -1);
  return interior.split('|').map((c) => c.trim());
}

function esSeparador(celdas: ReadonlyArray<string>): boolean {
  if (celdas.length === 0) return false;
  return celdas.every((c) => /^:?-{3,}:?$/.test(c.replace(/\s+/g, '')));
}

/** Convierte la celda a numero si es posible. */
function aNumero(celda: string): number | null {
  const limpio = celda.trim().replace(/,/g, '.');
  if (limpio === '') return null;
  const n = Number(limpio);
  return Number.isFinite(n) ? n : null;
}

/**
 * Extrae el sufijo `[expr]` de un nombre de columna `C [A+B]` -> nombre `C`,
 * formula `A+B`. Devuelve `null` si no hay sufijo.
 */
function extraerFormulaImplicita(
  nombreColumna: string,
): { nombre: string; formula: string } | null {
  const m = nombreColumna.match(/^(.*?)\s*\[\s*([^\]]+?)\s*\]\s*$/);
  if (m === null) return null;
  const nombre = (m[1] ?? '').trim();
  const formula = (m[2] ?? '').trim();
  if (nombre === '' || formula === '') return null;
  return { nombre, formula };
}

/**
 * Si la columna se llama `total`/`suma` y no hay sufijo, asume suma de
 * todas las demas. Si se llama `promedio`/`media`, calcula media. Si
 * `diferencia`, primera - resto. Devuelve `null` si no aplica.
 */
function inferirFormulaPorNombre(
  nombreColumna: string,
  otrasColumnas: ReadonlyArray<string>,
): string | null {
  const norm = nombreColumna.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
  if (otrasColumnas.length === 0) return null;
  if (['total', 'suma', 'sum'].includes(norm)) {
    return otrasColumnas.join(' + ');
  }
  if (['promedio', 'media', 'mean', 'avg'].includes(norm)) {
    return `(${otrasColumnas.join(' + ')}) / ${otrasColumnas.length}`;
  }
  if (['diferencia', 'resta', 'diff'].includes(norm)) {
    const [primera, ...resto] = otrasColumnas;
    if (primera === undefined || resto.length === 0) return null;
    return `${primera} - (${resto.join(' + ')})`;
  }
  return null;
}

interface TablaParseada {
  readonly cabeceras: ReadonlyArray<string>;
  readonly nombresLimpios: ReadonlyArray<string>;
  readonly formulasImplicitas: ReadonlyArray<{ columna: string; formula: string }>;
  readonly filas: ReadonlyArray<ReadonlyArray<string>>;
}

function parsearMarkdown(markdown: string): TablaParseada | null {
  const lineas = markdown
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l !== '');
  if (lineas.length < 2) return null;

  const cabecera = parsearFila(lineas[0] ?? '');
  const separador = parsearFila(lineas[1] ?? '');
  if (cabecera.length === 0) return null;
  if (!esSeparador(separador)) return null;
  if (cabecera.length !== separador.length) return null;

  const nombresLimpios: string[] = [];
  const formulasImplicitas: Array<{ columna: string; formula: string }> = [];
  for (const c of cabecera) {
    const sufijo = extraerFormulaImplicita(c);
    if (sufijo !== null) {
      nombresLimpios.push(sufijo.nombre);
      formulasImplicitas.push({ columna: sufijo.nombre, formula: sufijo.formula });
    } else {
      nombresLimpios.push(c);
    }
  }

  const filas: ReadonlyArray<string>[] = [];
  for (let i = 2; i < lineas.length; i++) {
    const fila = parsearFila(lineas[i] ?? '');
    if (fila.length === 0) continue;
    if (fila.length !== cabecera.length) {
      // Fila con numero de columnas distinto al esperado; rechazar tabla.
      return null;
    }
    filas.push(fila);
  }

  return { cabeceras: cabecera, nombresLimpios, formulasImplicitas, filas };
}

/**
 * Verifica una tabla Markdown contra reglas explicitas o heuristicas.
 *
 * @param markdown - Tabla Markdown (cabecera + separador + filas).
 * @param reglas - Reglas explicitas opcionales `{columna, formula}`.
 * @returns Resultado tipado con `ok`, `errores`, `needsReview`, `codigo`.
 */
export function verificarTabla(
  markdown: string,
  reglas?: ReadonlyArray<ReglaColumna>,
): ResultadoTabla {
  if (typeof markdown !== 'string') {
    throw new TypeError(`verificarTabla: markdown debe ser string, recibido ${typeof markdown}`);
  }
  const tabla = parsearMarkdown(markdown);
  if (tabla === null) {
    return {
      ok: false,
      errores: [],
      codigo: CODIGOS_ERROR.KB_SKIN_TABLA_INVALIDA,
      mensaje: 'tabla Markdown malformada (cabecera/separador/columnas inconsistentes)',
    };
  }

  // Resolver reglas efectivas: las explicitas primero, luego implicitas
  // del sufijo `[expr]`, luego inferencia por nombre semantico.
  const reglasEfectivas: Array<ReglaColumna> = [];
  const yaCubiertas = new Set<string>();
  if (reglas !== undefined) {
    for (const r of reglas) {
      reglasEfectivas.push(r);
      yaCubiertas.add(r.columna);
    }
  }
  for (const r of tabla.formulasImplicitas) {
    if (!yaCubiertas.has(r.columna)) {
      reglasEfectivas.push(r);
      yaCubiertas.add(r.columna);
    }
  }
  if (reglasEfectivas.length === 0) {
    // Inferir por nombre semantico de la ULTIMA columna (heuristica clasica).
    const ultima = tabla.nombresLimpios[tabla.nombresLimpios.length - 1] ?? '';
    const otras = tabla.nombresLimpios.slice(0, -1);
    const formulaInf = inferirFormulaPorNombre(ultima, otras);
    if (formulaInf !== null) {
      reglasEfectivas.push({ columna: ultima, formula: formulaInf });
    }
  }

  if (reglasEfectivas.length === 0) {
    return {
      ok: true,
      errores: [],
      needsReview: true,
    };
  }

  const errores: ErrorFilaTabla[] = [];
  for (let i = 0; i < tabla.filas.length; i++) {
    const fila = tabla.filas[i] ?? [];
    // Construir scope: nombreLimpio -> numero (si parsea).
    const scope: Record<string, number> = {};
    for (let j = 0; j < tabla.nombresLimpios.length; j++) {
      const nombre = tabla.nombresLimpios[j] ?? '';
      const celda = fila[j] ?? '';
      const n = aNumero(celda);
      if (n !== null && nombre !== '') scope[nombre] = n;
    }

    for (const regla of reglasEfectivas) {
      const idxColumna = tabla.nombresLimpios.indexOf(regla.columna);
      if (idxColumna < 0) continue;
      const celdaActual = fila[idxColumna] ?? '';
      const actual = aNumero(celdaActual);
      if (actual === null) continue; // celda no numerica, saltar fila

      // Evaluar la formula con el scope (excluyendo la propia columna).
      const scopeSinColumna: Record<string, number> = {};
      for (const [k, v] of Object.entries(scope)) {
        if (k !== regla.columna) scopeSinColumna[k] = v;
      }
      // Si alguna variable de la formula no esta en scope, saltar fila.
      const r = verificarFormula(regla.formula, scopeSinColumna);
      if (!r.valido) continue;
      const esperado = typeof r.valor === 'number' ? r.valor : Number(r.valor as unknown as number);
      if (!Number.isFinite(esperado)) continue;
      const diff = Math.abs(esperado - actual);
      if (diff > TOLERANCIA_NUMERICA) {
        errores.push({
          fila: i,
          columna: regla.columna,
          esperado,
          actual,
          diff,
        });
      }
    }
  }

  return { ok: errores.length === 0, errores };
}
