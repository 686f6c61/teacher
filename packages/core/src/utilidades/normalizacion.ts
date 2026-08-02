/**
 * @module @uni-686f6c61/core/utilidades/normalizacion
 *
 * Normalización de strings según RAE para usos como búsqueda canónica,
 * comparación de títulos y deduplicación de chunks similares.
 *
 * Pasos:
 * 1. Eliminación de emojis y pictogramas extendidos (HU-18).
 *    Rangos Unicode estándar `\p{Emoji_Presentation}` y
 *    `\p{Extended_Pictographic}`, más los selectores de variación y
 *    los puntos de unión ZWJ usados en secuencias compuestas
 *    (bandera, profesiones, familias, etc.).
 * 2. Normalización Unicode NFC (forma canónica compuesta) →
 *    estabiliza grafemas con tildes y diéresis.
 * 3. `toLowerCase` con localización es-ES (no toca caracteres latinos
 *    especiales como ñ).
 * 4. Procesado opcional de latinismos: marcar, eliminar o ignorar.
 * 5. Colapso de espacios en blanco y trim.
 *
 * No retira acentos: la RAE exige conservar tildes. Quien necesite una
 * comparación "loose" sin acentos debe combinarlo con NFD + supresión
 * de diacríticos arriba en la pila.
 *
 */

/**
 * Lista canónica de latinismos prohibidos por la guía de estilo del
 * proyecto. Los consumidores pueden extenderla pasando `opciones.lista`
 * a `normalizarRAE`.
 */
export const LATINISMOS_RAE: ReadonlyArray<string> = [
  'ad hoc',
  'a priori',
  'de facto',
  'et al.',
  'per se',
  'ipso facto',
  'sine qua non',
  'vox populi',
  'alma mater',
  'ex profeso',
];

export interface OpcionesNormalizarRAE {
  /**
   * Política con latinismos detectados:
   * - `'ignorar'` (defecto): los deja en el texto sin tocar.
   * - `'marcar'`: los reemplaza por `[LATINISMO:<latinismo>]`.
   * - `'eliminar'`: los retira del texto.
   */
  readonly latinismos?: 'ignorar' | 'marcar' | 'eliminar';
  /** Lista de latinismos a considerar. Defecto: `LATINISMOS_RAE`. */
  readonly lista?: ReadonlyArray<string>;
}

// Regex de emojis: alternación entre pictogramas extendidos, presentación
// emoji y selectores/ZWJ. Usamos alternación en lugar de un único character
// class para evitar el warning de Biome sobre combining characters
// (`noMisleadingCharacterClass`).
const REGEX_EMOJI = /\p{Extended_Pictographic}|\p{Emoji_Presentation}|\u{FE0E}|\u{FE0F}|\u{200D}/gu;

function escaparRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Normaliza un texto según la guía de estilo RAE del proyecto.
 *
 * Pasos aplicados en orden:
 * 1. Elimina emojis y pictogramas extendidos (rangos Unicode `\p{Emoji_Presentation}`,
 *    `\p{Extended_Pictographic}`, selectores de variación y ZWJ).
 * 2. Normalización Unicode NFC (grafemas con tildes estabilizados).
 * 3. Conversión a minúsculas con locale `es-ES`.
 * 4. Procesado de latinismos según `opciones.latinismos` (defecto: `'ignorar'`).
 * 5. Colapso de espacios múltiples y `trim`.
 *
 * @param texto - Cadena de entrada a normalizar.
 * @param opciones - Política de latinismos y lista opcional de términos.
 * @returns Cadena normalizada sin emojis, en minúsculas y con latinismos gestionados.
 *
 * @example
 * normalizarRAE('Guía De Estilo con emoji '); // "guía de estilo con emoji"
 * normalizarRAE('Texto ad hoc', { latinismos: 'marcar' });
 * // "texto [latinismo:ad hoc]"
 */
export function normalizarRAE(texto: string, opciones: OpcionesNormalizarRAE = {}): string {
  const modo = opciones.latinismos ?? 'ignorar';
  const lista = opciones.lista ?? LATINISMOS_RAE;

  let trabajo = texto.replace(REGEX_EMOJI, ' ');
  trabajo = trabajo.normalize('NFC').toLocaleLowerCase('es-ES');

  if (modo !== 'ignorar') {
    for (const latinismo of lista) {
      // Comparamos en minúsculas (el texto ya está normalizado).
      const objetivo = latinismo.toLocaleLowerCase('es-ES');
      const regex = new RegExp(escaparRegex(objetivo), 'g');
      if (modo === 'marcar') {
        trabajo = trabajo.replace(regex, `[latinismo:${objetivo}]`);
      } else {
        // 'eliminar'
        trabajo = trabajo.replace(regex, ' ');
      }
    }
  }

  return trabajo.replace(/\s+/g, ' ').trim();
}
