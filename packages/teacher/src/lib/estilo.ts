/**
 * @module @uni-686f6c61/teacher/lib/estilo
 *
 * Estilo visual del menú interactivo (auditoría UX 2026-06). Toda la
 * jerarquía visual del CLI pasa por aquí: títulos en negrita, números
 * de opción en cian, atajos en amarillo, descripciones atenuadas y
 * estados en verde/amarillo/rojo.
 *
 * Usa `util.styleText` (nativo de Node 22, sin dependencias). Sin TTY,
 * con NO_COLOR o con TERM=dumb se degrada a texto plano idéntico, de
 * modo que los tests y los pipes (`teacher ... | less`) no ven códigos
 * de escape.
 */

import { styleText } from 'node:util';

export interface Estilo {
  /** Negrita: títulos de pantalla y de grupo. */
  titulo(texto: string): string;
  /** Cian: los números de opción `[1]`. */
  numero(texto: string): string;
  /** Amarillo: atajos de texto (`clase`, `menu`). */
  atajo(texto: string): string;
  /** Atenuado: descripciones y ayudas secundarias. */
  descripcion(texto: string): string;
  /** Verde: estados correctos. */
  exito(texto: string): string;
  /** Amarillo: avisos. */
  aviso(texto: string): string;
  /** Rojo: fallos. */
  fallo(texto: string): string;
}

/**
 * Decide si el color está activo: TTY real, sin NO_COLOR y con un TERM
 * capaz. FORCE_COLOR lo fuerza (útil en capturas y demos).
 */
export function colorActivo(): boolean {
  if (process.env['FORCE_COLOR'] !== undefined && process.env['FORCE_COLOR'] !== '0') {
    return true;
  }
  if (process.env['NO_COLOR'] !== undefined) return false;
  if (process.env['TERM'] === 'dumb') return false;
  return process.stdout.isTTY === true;
}

/**
 * Crea el conjunto de estilos. Con `activo=false` cada función devuelve
 * el texto sin tocar (determinista para tests y salida no interactiva).
 */
export function crearEstilo(activo: boolean): Estilo {
  // validateStream: false porque la decisión TTY/NO_COLOR ya es nuestra
  // (colorActivo); sin esto, styleText ignoraría el formato en tests y
  // capturas sin TTY aunque el color se pida explícitamente.
  const aplicar = (formato: Parameters<typeof styleText>[0], texto: string): string =>
    activo ? styleText(formato, texto, { validateStream: false }) : texto;
  return {
    titulo: (t) => aplicar('bold', t),
    numero: (t) => aplicar('cyan', t),
    atajo: (t) => aplicar('yellow', t),
    descripcion: (t) => aplicar('dim', t),
    exito: (t) => aplicar('green', t),
    aviso: (t) => aplicar('yellow', t),
    fallo: (t) => aplicar('red', t),
  };
}

/** Estilo por defecto del proceso, según la terminal real. */
export function estiloTerminal(): Estilo {
  return crearEstilo(colorActivo());
}
