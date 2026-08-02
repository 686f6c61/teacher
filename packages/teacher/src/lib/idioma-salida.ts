/**
 * Idioma visible de los artefactos docentes.
 *
 * Las citas literales del temario no se traducen: siguen copiadas del
 * documento fuente para que la verificación sea exacta.
 */
export type IdiomaSalida = 'es' | 'en';

export const IDIOMA_SALIDA_DEFECTO: IdiomaSalida = 'es';

export function normalizarIdiomaSalida(valor: unknown): IdiomaSalida | undefined {
  if (typeof valor !== 'string') return undefined;
  const limpio = valor.trim().toLocaleLowerCase('es');
  if (['es', 'es-es', 'es_es', 'spanish', 'espanol', 'español', 'castellano'].includes(limpio)) {
    return 'es';
  }
  if (['en', 'en-us', 'en_us', 'en-gb', 'en_gb', 'english', 'ingles', 'inglés'].includes(limpio)) {
    return 'en';
  }
  return undefined;
}

export function idiomaSalidaDesdeValor(valor: unknown): IdiomaSalida {
  return normalizarIdiomaSalida(valor) ?? IDIOMA_SALIDA_DEFECTO;
}

export function etiquetaIdiomaSalida(idioma: IdiomaSalida): string {
  return idioma === 'en' ? 'English' : 'Español';
}

export function instruccionIdiomaSalida(idioma: IdiomaSalida): string {
  if (idioma === 'en') {
    return [
      'Output language: English.',
      'Write all teacher-facing and student-facing material in English.',
      'Keep every literal source excerpt exactly as it appears in the original syllabus; do not translate literal citations.',
      'Use English labels for explanations, activities, rubrics and summaries. Source locators may keep PDF/Tema, page and paragraph labels when they come from the store.',
    ].join(' ');
  }
  return [
    'Idioma de salida: español.',
    'Escribe todo el material docente y del alumnado en español claro.',
    'Mantén cada fragmento literal del temario exactamente como aparece en el documento original; no traduzcas citas literales.',
  ].join(' ');
}
