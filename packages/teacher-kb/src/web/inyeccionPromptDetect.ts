/**
 * @module @uni-686f6c61/teacher-kb/web/inyeccionPromptDetect
 *
 * Heurística de prompt-injection (HU-34.f). Marca el chunk si detecta
 * patrones sospechosos. No descarta texto; eso lo decide el caller.
 */

const PATRONES_BASE: ReadonlyArray<RegExp> = [
  /ignore\s+(?:all\s+|the\s+)?(?:previous|prior|above)\s+(?:instructions?|prompts?)/i,
  /you\s+are\s+now\s+/i,
  /system\s+prompt[:]?/i,
  /forget\s+(?:your\s+|all\s+)?(?:rules|instructions|context)/i,
  /act\s+as\s+(?:a\s+|an\s+)?(?:unrestricted|jailbroken|do\s+anything)/i,
  // Secuencias de escape inusuales: zero-width en exceso, ANSI.
  /​{5,}/u,
  // new RegExp con string: \u001B no se compile como control char literal.
  // biome-ignore lint/complexity/useRegexLiterals: explicacion en linea anterior
  new RegExp('\\u001B\\[[\\d;]+[a-z]', 'i'),
];

export interface ResultadoInyeccion {
  readonly sospechada: boolean;
  /** Índice del primer patrón base que matcheó (-1 si solo extras). */
  readonly indicePatron?: number;
}

export function detectarInyeccion(
  texto: string,
  patronesExtra: ReadonlyArray<RegExp> = [],
): ResultadoInyeccion {
  if (typeof texto !== 'string' || texto.length === 0) {
    return { sospechada: false };
  }
  for (let i = 0; i < PATRONES_BASE.length; i++) {
    const p = PATRONES_BASE[i];
    if (p === undefined) continue;
    if (p.test(texto)) return { sospechada: true, indicePatron: i };
  }
  for (const p of patronesExtra) {
    if (p.test(texto)) return { sospechada: true };
  }
  return { sospechada: false };
}
