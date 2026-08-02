/**
 * @module @uni-686f6c61/teacher-kb/skin-in-the-game/math-verify
 *
 * Verificador de formulas con `mathjs@15.2.0` (pin exacto).
 *
 * Aplica el allowlist de ADR-030 sobre el AST devuelto por `mathjs.parse`
 * ANTES de evaluar, neutralizando CVE-2026-40897 y CVE-2026-41139.
 *
 * Politica de allowlist:
 *   - OperatorNode, ConstantNode, ArrayNode, ParenthesisNode, BlockNode,
 *     RangeNode, AssignmentNode: permitidos por defecto.
 *   - SymbolNode: nombre debe estar en `IDENTIFICADORES_PERMITIDOS` o
 *     ser una variable del contexto.
 *   - FunctionNode: el nombre del callee (SymbolNode subyacente) debe
 *     estar en `FUNCIONES_PERMITIDAS`.
 *   - AccessorNode, IndexNode con strings: PROHIBIDOS (acceso a
 *     propiedades arbitrarias tipo `a.constructor`).
 *   - FunctionAssignmentNode: PROHIBIDO (definir funciones).
 *   - ObjectNode: PROHIBIDO.
 *
 * Cota dura: la expresion no puede exceder `MAX_EXPRESION_CHARS=1024`.
 *
 */

import { CODIGOS_ERROR, type CodigoError } from '@uni-686f6c61/core';
import { parse } from 'mathjs';

/** Cota dura para la longitud de la expresion (defensa cheap-DoS). */
export const MAX_EXPRESION_CHARS = 1024;

/**
 * Constantes simbolicas del allowlist. Cualquier otro SymbolNode debe
 * existir en el contexto pasado por el caller, o se rechaza.
 */
const IDENTIFICADORES_PERMITIDOS = new Set<string>([
  'pi',
  'e',
  'tau',
  'true',
  'false',
  'Infinity',
  'NaN',
]);

/**
 * Funciones puras del allowlist (ADR-030). Cualquier llamada cuyo nombre
 * no este aqui es rechazada con `KB_SKIN_FORMULA_FUERA_DE_ALLOWLIST`.
 */
const FUNCIONES_PERMITIDAS = new Set<string>([
  // Aritmetica basica
  'abs',
  'add',
  'subtract',
  'multiply',
  'divide',
  'mod',
  'pow',
  'sqrt',
  'cbrt',
  'square',
  'cube',
  'sign',
  'unaryMinus',
  'unaryPlus',
  // Redondeo
  'round',
  'floor',
  'ceil',
  'fix',
  // Trigonometria y exponenciales
  'sin',
  'cos',
  'tan',
  'asin',
  'acos',
  'atan',
  'atan2',
  'exp',
  'log',
  'log2',
  'log10',
  'ln',
  // Combinatorias / estadistica basica
  'min',
  'max',
  'sum',
  'mean',
  'median',
  'variance',
  'std',
  // Algebra lineal (ADR-030)
  'det',
  'inv',
  'transpose',
  'matrix',
  'cross',
  'dot',
  'norm',
  'identity',
  'zeros',
  'ones',
  'size',
  'range',
]);

/** Resultado tipado de `verificarFormula`. */
export interface ResultadoFormula {
  /** `true` si parseo + allowlist + evaluacion fueron exitosos. */
  readonly valido: boolean;
  /**
   * Valor calculado: numero, Matrix de mathjs, o boolean para comparaciones.
   *
   * Nota: si la expresion es solo un nombre de funcion del allowlist sin
   * llamada (por ejemplo `"sin"` o `"sqrt"`), `valor` contiene el objeto
   * funcion nativo de mathjs, no un numero. La funcion NO se ejecuta de
   * nuevo desde aqui (no hay vector RCE), pero los consumidores que esperen
   * un valor escalar deben validar `typeof valor === 'number'` antes de usarlo.
   */
  readonly valor?: unknown;
  /** Mensaje de error human-readable cuando `valido=false`. */
  readonly error?: string;
  /** Codigo tipado del catalogo cuando `valido=false`. */
  readonly codigo?: CodigoError;
}

/**
 * AST node minimo necesario para el visitor. Evita arrastrar tipos
 * internos de mathjs en la API publica.
 */
interface NodoAST {
  readonly type?: string;
  readonly name?: string;
  readonly fn?: NodoAST;
  readonly args?: ReadonlyArray<NodoAST>;
  readonly object?: NodoAST;
  readonly value?: unknown;
  readonly items?: ReadonlyArray<NodoAST>;
}

/**
 * Recorre el AST y verifica que cada nodo encaja con el allowlist
 * declarado en ADR-030. Devuelve `null` si todo OK, o un mensaje de
 * error human-readable que indica el primer nodo no permitido.
 *
 * @param nodo - Nodo raiz devuelto por `mathjs.parse`.
 * @param variablesContexto - Nombres de variables aceptables vía contexto.
 * @returns `null` si valido; string con la razon si rechazado.
 */
function recorrerYValidar(nodo: NodoAST, variablesContexto: ReadonlySet<string>): string | null {
  const tipo = nodo.type;
  if (tipo === undefined) {
    // Algunos nodos llevan la etiqueta como `mathjs` en lugar de `type`
    // cuando se serializan; en runtime, `type` esta presente.
    return 'nodo sin type';
  }

  switch (tipo) {
    case 'ConstantNode':
    case 'OperatorNode':
    case 'ParenthesisNode':
    case 'ArrayNode':
    case 'RangeNode':
    case 'BlockNode':
    case 'ConditionalNode':
    case 'RelationalNode':
      break;
    case 'SymbolNode': {
      const nombre = nodo.name ?? '';
      if (
        !IDENTIFICADORES_PERMITIDOS.has(nombre) &&
        !variablesContexto.has(nombre) &&
        !FUNCIONES_PERMITIDAS.has(nombre)
      ) {
        return `identificador no permitido: ${nombre}`;
      }
      break;
    }
    case 'FunctionNode': {
      const nombre = nodo.fn?.name ?? '';
      if (!FUNCIONES_PERMITIDAS.has(nombre)) {
        return `funcion no permitida: ${nombre}`;
      }
      break;
    }
    case 'AccessorNode':
    case 'IndexNode':
      // Acceso a propiedades arbitrarias o indexado con strings; bloqueado.
      // El indexado numerico de matrices se hace via funciones del allowlist.
      return `acceso a propiedades prohibido: ${tipo}`;
    case 'AssignmentNode':
    case 'FunctionAssignmentNode':
    case 'ObjectNode':
      return `construccion prohibida: ${tipo}`;
    default:
      return `nodo no permitido: ${tipo}`;
  }

  // Recorrido recursivo de hijos. Mathjs expone `forEach` en cada nodo;
  // como ya hemos validado el tipo, podemos descender con el visitor
  // generico que provee la libreria.
  const conForEach = nodo as unknown as {
    forEach?: (cb: (hijo: NodoAST) => void) => void;
  };
  if (typeof conForEach.forEach === 'function') {
    let errorHijo: string | null = null;
    conForEach.forEach((hijo) => {
      if (errorHijo !== null) return;
      const r = recorrerYValidar(hijo, variablesContexto);
      if (r !== null) errorHijo = r;
    });
    if (errorHijo !== null) return errorHijo;
  }
  return null;
}

/**
 * Verifica una expresion matematica contra el allowlist de ADR-030 y la
 * evalua con `mathjs@15.2.0` si pasa el visitor.
 *
 * @param expresion - Cadena que sera parseada por `mathjs.parse`.
 * @param contexto - Mapa nombre->numero de variables disponibles.
 * @returns Resultado tipado con `valido`, `valor` o `error`/`codigo`.
 * @throws TypeError si `expresion` no es una cadena.
 */
export function verificarFormula(
  expresion: string,
  contexto?: Readonly<Record<string, number>>,
): ResultadoFormula {
  if (typeof expresion !== 'string') {
    throw new TypeError(
      `verificarFormula: expresion debe ser string, recibido ${typeof expresion}`,
    );
  }
  const limpio = expresion.trim();
  if (limpio.length === 0) {
    return {
      valido: false,
      error: 'expresion vacia',
      codigo: CODIGOS_ERROR.KB_SKIN_FORMULA_INVALIDA,
    };
  }
  if (limpio.length > MAX_EXPRESION_CHARS) {
    return {
      valido: false,
      error: `expresion excede ${MAX_EXPRESION_CHARS} caracteres`,
      codigo: CODIGOS_ERROR.KB_SKIN_FORMULA_INVALIDA,
    };
  }

  let raiz: NodoAST;
  try {
    raiz = parse(limpio) as unknown as NodoAST;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return {
      valido: false,
      error: `parse falló: ${msg}`,
      codigo: CODIGOS_ERROR.KB_SKIN_FORMULA_INVALIDA,
    };
  }

  const variablesContexto = new Set<string>(contexto !== undefined ? Object.keys(contexto) : []);
  const errorAllowlist = recorrerYValidar(raiz, variablesContexto);
  if (errorAllowlist !== null) {
    return {
      valido: false,
      error: errorAllowlist,
      codigo: CODIGOS_ERROR.KB_SKIN_FORMULA_FUERA_DE_ALLOWLIST,
    };
  }

  try {
    const compilado = (
      raiz as unknown as { compile: () => { evaluate: (s?: object) => unknown } }
    ).compile();
    const valor = compilado.evaluate(contexto ?? {});
    return { valido: true, valor };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return {
      valido: false,
      error: `evaluate falló: ${msg}`,
      codigo: CODIGOS_ERROR.KB_SKIN_FORMULA_INVALIDA,
    };
  }
}
