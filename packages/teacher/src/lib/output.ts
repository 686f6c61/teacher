/**
 * @module @uni-686f6c61/teacher/lib/output
 *
 * Política de salida unificada para los handlers de slash commands.
 * Cierra TM-SLASH-05 (ANSI escape) y CA-U3 (ANSI opt-in).
 *
 * Reglas duras:
 *  - **Toda** salida pasa primero por `sanitizarParaTty`.
 *  - Las secuencias ANSI de color las aplica este módulo, nunca el
 *    handler con interpolación de datos del profesor.
 *  - El color es opt-in: TTY + sin `NO_COLOR` + sin `--no-color`.
 */

const ESC = String.fromCharCode(27);

/**
 * Elimina todos los caracteres de control salvo `\n` (LF) y `\t` (TAB).
 * Conserva el texto imprimible (incluido Unicode multibyte).
 */
export function sanitizarParaTty(
  texto: string,
  modo: 'permitir-sgr' | 'estricto' = 'permitir-sgr',
): string {
  let salida = '';
  for (let i = 0; i < texto.length; i++) {
    const codigo = texto.charCodeAt(i);
    if (codigo === 0x0a || codigo === 0x09) {
      salida += texto.charAt(i);
      continue;
    }
    if (codigo === 0x1b) {
      // Secuencias de escape: las SGR (colores/negrita, "ESC [ ... m")
      // son las únicas permitidas — el menú las usa para la jerarquía
      // visual (auditoría UX 2026-06). Cualquier otra secuencia (cursor,
      // borrado, OSC, títulos) se consume ENTERA y se descarta, para no
      // dejar restos visibles tipo "[2J" ni permitir inyección.
      const resto = texto.slice(i + 1);
      const sgr = modo === 'estricto' ? null : /^\[[0-9;]*m/u.exec(resto);
      if (sgr !== null) {
        salida += texto.charAt(i) + sgr[0];
        i += sgr[0].length;
        continue;
      }
      // biome-ignore lint/suspicious/noControlCharactersInRegex: BEL (\x07) cierra las secuencias OSC; hay que consumirlo para no dejar restos visibles.
      const otraSecuencia = /^[[\]][^a-zA-Z\x07]*(?:[a-zA-Z]|\x07)?/u.exec(resto);
      if (otraSecuencia !== null) {
        i += otraSecuencia[0].length;
      }
      continue;
    }
    if (codigo <= 0x1f) continue; // Control C0
    if (codigo === 0x7f) continue; // DEL
    salida += texto.charAt(i);
  }
  return salida;
}

export interface OpcionesOutput {
  readonly noColor: boolean;
  readonly noTty: boolean;
  readonly noColorEnv: boolean;
}

/** Detecta el estado actual del entorno respecto al color. */
export function opcionesPorDefecto(argv: readonly string[] = []): OpcionesOutput {
  const noColorArg = argv.includes('--no-color');
  const noColorEnv = Boolean(process.env['NO_COLOR']) || Boolean(process.env['TEACHER_NO_COLOR']);
  const noTty = !process.stdout.isTTY;
  return { noColor: noColorArg, noTty, noColorEnv };
}

/**
 * Devuelve `texto` envuelto en una secuencia ANSI de color si las
 * condiciones lo permiten. El texto se sanitiza siempre.
 */
export function color(texto: string, ansi: string, opciones: OpcionesOutput): string {
  const limpio = sanitizarParaTty(texto);
  if (opciones.noColor || opciones.noTty || opciones.noColorEnv) return limpio;
  // ansi se controla en el código (no viene del profesor); aún así
  // restringimos a dígitos y `;` para defensa en profundidad.
  if (!/^[0-9;]+$/.test(ansi)) return limpio;
  return `${ESC}[${ansi}m${limpio}${ESC}[0m`;
}

export function info(mensaje: string, opciones: OpcionesOutput = opcionesPorDefecto()): void {
  process.stdout.write(`${sanitizarParaTty(mensaje)}\n`);
  void opciones;
}

export function aviso(mensaje: string, opciones: OpcionesOutput = opcionesPorDefecto()): void {
  process.stderr.write(`${color(`[aviso] ${mensaje}`, '33', opciones)}\n`);
}

export function error(mensaje: string, opciones: OpcionesOutput = opcionesPorDefecto()): void {
  process.stderr.write(`${color(`[error] ${mensaje}`, '31', opciones)}\n`);
}

export function exito(mensaje: string, opciones: OpcionesOutput = opcionesPorDefecto()): void {
  process.stdout.write(`${color(mensaje, '32', opciones)}\n`);
}

export interface ColumnaTabla<T> {
  readonly titulo: string;
  readonly clave: keyof T & string;
}

const ANCHO_MAXIMO_CELDA = 60;

function truncar(texto: string, max: number): string {
  if (texto.length <= max) return texto;
  return `${texto.slice(0, max - 3)}...`;
}

function pad(texto: string, ancho: number): string {
  if (texto.length >= ancho) return texto;
  return `${texto}${' '.repeat(ancho - texto.length)}`;
}

/**
 * Construye una representación textual de una tabla, sin imprimir.
 * Útil para tests (puro) y para componer salidas más grandes.
 */
export function formatearTabla<T extends Record<string, unknown>>(
  filas: readonly T[],
  columnas: readonly ColumnaTabla<T>[],
  opciones: OpcionesOutput,
): string {
  const celdas: string[][] = filas.map((fila) =>
    columnas.map((col) => {
      const valor = fila[col.clave];
      const texto = valor === undefined || valor === null ? '' : String(valor);
      return truncar(sanitizarParaTty(texto, 'estricto'), ANCHO_MAXIMO_CELDA);
    }),
  );

  const cabeceras = columnas.map((col) => sanitizarParaTty(col.titulo, 'estricto'));
  const anchos = cabeceras.map((cab, i) => {
    let max = cab.length;
    for (const fila of celdas) {
      const celda = fila[i] ?? '';
      if (celda.length > max) max = celda.length;
    }
    return Math.min(max, ANCHO_MAXIMO_CELDA);
  });

  const lineas: string[] = [];
  const cabeceraLinea = cabeceras
    .map((cab, i) => color(pad(cab, anchos[i] ?? 0), '1', opciones))
    .join('  ');
  lineas.push(cabeceraLinea);
  for (const fila of celdas) {
    lineas.push(fila.map((celda, i) => pad(celda, anchos[i] ?? 0)).join('  '));
  }
  return lineas.join('\n');
}

export function imprimirTabla<T extends Record<string, unknown>>(
  filas: readonly T[],
  columnas: readonly ColumnaTabla<T>[],
  opciones: OpcionesOutput = opcionesPorDefecto(),
): void {
  process.stdout.write(`${formatearTabla(filas, columnas, opciones)}\n`);
}
