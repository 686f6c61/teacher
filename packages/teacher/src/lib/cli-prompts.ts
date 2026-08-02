/**
 * @module @uni-686f6c61/teacher/lib/cli-prompts
 *
 * Helpers de prompts CLI para el wizard `/teacher:setup` (fase 10
 * bloques B1 + B2).
 *
 * Cierra TD-CLI-01, TD-UX-LISTA-MODELOS-01 y TD-UX-PROGRESO-01:
 *
 *   - `pregunta`: lectura de texto saneada (trim + sin ANSI/control).
 *   - `preguntaSecreta`: lectura sin trim, sin echo (eco se gestiona
 *     en el caller con `mutableStdout` en producción real).
 *   - `preguntaConfirmacion`: prompt `[s/N]` / `[S/n]` con re-pregunta.
 *   - `mostrarListaPaginada`: paginación de >20 modelos con comandos
 *     `m` (siguiente), `b` (anterior), `f <texto>` (filtro), número
 *     o id de modelo (selección).
 *   - `indicadorProgreso`: emite "Consultando ..." si la operación
 *     supera `umbralMs`, con puntos progresivos cada segundo.
 *   - `expandirTilde`: `~/foo` → `$HOME/foo`. `~user/foo` NO se
 *     expande (no somos shell).
 *   - `sanitizarLineaUsuario`: defensa contra inyección ANSI/control.
 *
 * Los helpers operan sobre la **interfaz `LectorPrompts`** (que en
 * producción se implementa con `node:readline/promises`), permitiendo
 * tests con mocks deterministas sin tocar TTY real.
 *
 */

import { homedir } from 'node:os';
import { createInterface } from 'node:readline/promises';
import { Writable } from 'node:stream';
import { CODIGOS_ERROR, ErrorTipado, esErrorTipado } from '@uni-686f6c61/core';

/**
 * Contrato mínimo del lector de prompts. En producción se construye
 * con `node:readline/promises.createInterface({ input, output })`. En
 * tests, mock determinista.
 */
export interface LectorPrompts {
  question(prompt: string): Promise<string>;
  close(): void;
  /**
   * Opcional. Si está presente, indica al lector que silencie el eco
   * del input mientras `muted === true`. En mocks de test es no-op;
   * en producción real alterna la bandera de un `mutableStdout` que
   * intercepta `write` para no reflejar caracteres tecleados.
   */
  setMuted?(muted: boolean): void;
}

// ---------- Saneado ----------------------------------------------------

// Los caracteres de control son INTENCIONALES en estos regex: forman
// parte de la defensa anti-inyección (eliminar ANSI/CSI y bytes
// patológicos antes de procesar input del usuario).
// biome-ignore lint/suspicious/noControlCharactersInRegex: defensa anti-inyección ANSI/control
const REGEX_ANSI_CSI = /\x1b\[[\d;?]*[A-Za-z]/g;
// biome-ignore lint/suspicious/noControlCharactersInRegex: defensa anti-inyección ANSI/control
const REGEX_CONTROL = /[\x00-\x1f\x7f]/g;

/**
 * Limpia una línea introducida por el usuario:
 *   1. Elimina secuencias ANSI/CSI (`\x1b[...x`).
 *   2. Elimina caracteres de control (`\x00..\x1f`, `\x7f`), lo que
 *      incluye `\n`, `\r`, `\t`, y bytes patológicos.
 *   3. Aplica `trim()` final.
 *
 * NO aplica codificación: el caller decide si la línea es texto
 * libre o un identificador con regex propia.
 */
export function sanitizarLineaUsuario(linea: string): string {
  return linea.replace(REGEX_ANSI_CSI, '').replace(REGEX_CONTROL, '').trim();
}

/**
 * Saneado para campos secretos (passphrases). Igual que
 * `sanitizarLineaUsuario` pero SIN trim: los espacios al principio/
 * final pueden ser parte legítima del secreto.
 */
function sanitizarSecreta(linea: string): string {
  return linea.replace(REGEX_ANSI_CSI, '').replace(REGEX_CONTROL, '');
}

// ---------- Prompts base ----------------------------------------------

/**
 * Pregunta una línea de texto saneada y trimeada.
 */
export async function pregunta(lector: LectorPrompts, textoPrompt: string): Promise<string> {
  const respuestaCruda = await lector.question(textoPrompt);
  return sanitizarLineaUsuario(respuestaCruda);
}

/**
 * Pregunta una passphrase / API key sin trim. El eco se suprime en
 * producción con `mutableStdout` (el caller construye el lector con
 * `output: mutableStdout`); aquí solo garantizamos la sanitización
 * mínima de caracteres de control.
 */
export async function preguntaSecreta(lector: LectorPrompts, textoPrompt: string): Promise<string> {
  // Silencia el eco durante la lectura. Tras leer, restaura el eco
  // para que la siguiente `pregunta` muestre lo que el usuario teclee.
  // Imprimimos un salto de línea manual al terminar porque la línea
  // del enter no se muestra cuando el output está silenciado.
  if (lector.setMuted !== undefined) lector.setMuted(true);
  try {
    const respuestaCruda = await lector.question(textoPrompt);
    return sanitizarSecreta(respuestaCruda);
  } finally {
    if (lector.setMuted !== undefined) {
      lector.setMuted(false);
      // Salto de línea visible para que el siguiente prompt aparezca
      // en una nueva línea (al silenciar el output, el enter del
      // usuario no se ha mostrado).
      process.stdout.write('\n');
    }
  }
}

/**
 * Pregunta de confirmación con defecto.
 *
 *   - defecto `'s'` → prompt termina con `[S/n]` y enter vacío = true.
 *   - defecto `'n'` → prompt termina con `[s/N]` y enter vacío = false.
 *   - `s`/`S`/`si`/`sí`/`y`/`yes` → true.
 *   - `n`/`N`/`no` → false.
 *   - Cualquier otra cosa → re-pregunta.
 */
export async function preguntaConfirmacion(
  lector: LectorPrompts,
  textoPrompt: string,
  defecto: 's' | 'n',
): Promise<boolean> {
  const sufijo = defecto === 's' ? '[S/n]' : '[s/N]';
  const prompt = `${textoPrompt} ${sufijo} `;
  while (true) {
    const respuesta = await pregunta(lector, prompt);
    if (respuesta === '') return defecto === 's';
    const norm = respuesta.toLowerCase();
    if (norm === 's' || norm === 'si' || norm === 'sí' || norm === 'y' || norm === 'yes') {
      return true;
    }
    if (norm === 'n' || norm === 'no') {
      return false;
    }
    // Re-pregunta sin error.
  }
}

// ---------- expansión de tilde ----------------------------------------

/**
 * `~/foo` → `${homedir()}/foo`. `~` exacto → `homedir()`.
 *
 * **NO** se intenta resolver cuentas distintas (`~bob/foo`): el
 * comportamiento de bash de buscar el home de otro usuario en
 * `/etc/passwd` queda fuera del alcance. Devolvemos la cadena tal
 * cual y dejamos que `fs.stat` falle si no existe.
 */
export function expandirTilde(ruta: string): string {
  if (ruta === '') return '';
  if (ruta === '~') return homedir();
  if (ruta.startsWith('~/')) {
    return `${homedir()}${ruta.slice(1)}`;
  }
  return ruta;
}

// ---------- Indicador de progreso -------------------------------------

export interface OpcionesIndicadorProgreso<T> {
  /** Mensaje base que se muestra cuando se supera el umbral. */
  readonly mensaje: string;
  /** Milisegundos antes de empezar a mostrar progreso. Defecto 2000. */
  readonly umbralMs?: number;
  /** Función que escribe el progreso (defecto: `process.stderr.write`). */
  readonly escribir?: (linea: string) => void;
  /** Operación a vigilar. */
  readonly operacion: () => Promise<T>;
}

/**
 * Envuelve una operación asíncrona con indicador de progreso. Si la
 * operación termina antes de `umbralMs` (defecto 2000), no se emite
 * nada (UX limpia). Si tarda más, emite el mensaje y un punto
 * adicional cada 1000 ms.
 */
export async function indicadorProgreso<T>(opciones: OpcionesIndicadorProgreso<T>): Promise<T> {
  const umbral = opciones.umbralMs ?? 2000;
  const escribir =
    opciones.escribir ??
    ((s: string) => {
      process.stderr.write(`${s}\n`);
    });
  let timerInicial: NodeJS.Timeout | undefined;
  let timerPuntos: NodeJS.Timeout | undefined;
  let puntos = 0;

  function limpiarTimers(): void {
    if (timerInicial !== undefined) clearTimeout(timerInicial);
    if (timerPuntos !== undefined) clearInterval(timerPuntos);
  }

  timerInicial = setTimeout(() => {
    escribir(`${opciones.mensaje}...`);
    timerPuntos = setInterval(() => {
      puntos++;
      escribir('.'.repeat(Math.min(puntos, 3)));
    }, 1000);
  }, umbral);

  try {
    return await opciones.operacion();
  } finally {
    limpiarTimers();
  }
}

// ---------- Paginación de modelos (B2) --------------------------------

export interface ItemPaginable {
  readonly id: string;
  readonly etiqueta?: string;
}

export interface OpcionesPaginacion {
  /** Lector inyectado. */
  readonly lector: LectorPrompts;
  /** Texto inicial mostrado antes de la lista. */
  readonly encabezado: string;
  /** Items a mostrar (no se mutan). */
  readonly items: ReadonlyArray<ItemPaginable>;
  /** Tamaño de página. Defecto 20. */
  readonly tamPagina?: number;
  /** Escribir información al usuario. Defecto stdout. */
  readonly escribir?: (s: string) => void;
}

/**
 * Bucle interactivo de selección con paginación + filtro. Devuelve
 * el `id` del item elegido, o `undefined` si el profesor sale sin
 * elegir (línea vacía repetida).
 *
 * Comandos aceptados en cada iteración:
 *   - número (1..N): selecciona el item en esa posición de la página.
 *   - id literal de un item visible: selecciona ese item.
 *   - `m`: siguiente página.
 *   - `b`: página anterior.
 *   - `f <texto>`: filtra por substring case-insensitive en
 *     `id` o `etiqueta`. Reinicia a página 0 dentro del filtrado.
 *   - `f` (sin texto): limpia el filtro.
 *   - cadena vacía: cancela y devuelve `undefined`.
 */
export async function mostrarYElegirConPaginacion(
  opciones: OpcionesPaginacion,
): Promise<string | undefined> {
  const tamPagina = opciones.tamPagina ?? 20;
  const escribir =
    opciones.escribir ??
    ((s: string) => {
      process.stdout.write(`${s}\n`);
    });

  let filtro = '';
  let pagina = 0;

  while (true) {
    const filtrados =
      filtro === ''
        ? opciones.items
        : opciones.items.filter((it) => {
            const haystack = `${it.id} ${it.etiqueta ?? ''}`.toLowerCase();
            return haystack.includes(filtro.toLowerCase());
          });

    if (filtrados.length === 0) {
      escribir('(sin resultados para el filtro actual)');
    }
    const totalPaginas = Math.max(1, Math.ceil(filtrados.length / tamPagina));
    if (pagina >= totalPaginas) pagina = totalPaginas - 1;
    if (pagina < 0) pagina = 0;

    escribir('');
    escribir(opciones.encabezado);
    if (filtro !== '') {
      escribir(`  (filtro activo: "${filtro}" — ${String(filtrados.length)} coincidencias)`);
    }
    escribir(`  Página ${String(pagina + 1)} / ${String(totalPaginas)}`);
    const inicio = pagina * tamPagina;
    const fin = Math.min(inicio + tamPagina, filtrados.length);
    for (let i = inicio; i < fin; i++) {
      const item = filtrados[i];
      if (item === undefined) continue;
      const etiq = item.etiqueta !== undefined ? ` — ${item.etiqueta}` : '';
      escribir(`  ${String(i - inicio + 1).padStart(2, ' ')}. ${item.id}${etiq}`);
    }
    escribir('');
    const ayuda = totalPaginas > 1 ? ' [m]siguiente [b]anterior' : '';
    const respuesta = await pregunta(
      opciones.lector,
      `Elige por número o id (${ayuda} [f <texto>] filtrar / vacío sale): `,
    );

    if (respuesta === '') return undefined;
    if (respuesta === 'm') {
      if (pagina < totalPaginas - 1) pagina++;
      continue;
    }
    if (respuesta === 'b') {
      if (pagina > 0) pagina--;
      continue;
    }
    if (respuesta === 'f') {
      filtro = '';
      pagina = 0;
      continue;
    }
    if (respuesta.startsWith('f ')) {
      filtro = respuesta.slice(2).trim();
      pagina = 0;
      continue;
    }

    // Número.
    const num = Number.parseInt(respuesta, 10);
    if (Number.isFinite(num) && String(num) === respuesta) {
      const idxAbs = inicio + (num - 1);
      if (num >= 1 && num <= fin - inicio) {
        const item = filtrados[idxAbs];
        if (item !== undefined) return item.id;
      }
      escribir(`  Número fuera de rango (1..${String(fin - inicio)}). Reintenta.`);
      continue;
    }

    // Id literal.
    const porId = filtrados.find((it) => it.id === respuesta);
    if (porId !== undefined) return porId.id;
    escribir(`  No coincide ningún modelo de la página actual. Reintenta o usa "f".`);
  }
}

// ---------- Fábrica del lector real (readline + mutableStdout) --------

/**
 * Construye un `LectorPrompts` real respaldado por
 * `node:readline/promises`. El output usa un `Writable` envoltorio
 * (`mutableStdout`) que descarta los caracteres tecleados cuando
 * `muted === true`, ocultando passphrases y API keys.
 *
 * **El caller es responsable de llamar `close()`** en `try/finally`
 * para evitar procesos zombi.
 */
export interface OpcionesLectorReadline {
  /** Stream de entrada. Defecto: `process.stdin`. Inyectable para tests. */
  readonly input?: NodeJS.ReadableStream;
  /** Stream de salida visible. Defecto: `process.stdout`. */
  readonly output?: NodeJS.WritableStream;
}

function errorEntradaCerrada(): ErrorTipado {
  return new ErrorTipado({
    codigo: CODIGOS_ERROR.KB_SETUP_ENTRADA_INTERACTIVA_CERRADA,
    mensaje: 'la entrada interactiva se cerró antes de responder al asistente',
    metadatos: {},
  });
}

export function crearLectorReadline(opciones: OpcionesLectorReadline = {}): LectorPrompts {
  const entrada = opciones.input ?? process.stdin;
  const salidaVisible = opciones.output ?? process.stdout;
  let muted = false;
  const mutableStdout = new Writable({
    write(chunk: unknown, encoding: BufferEncoding, callback: (err?: Error | null) => void) {
      if (!muted) {
        const datos =
          chunk instanceof Uint8Array
            ? chunk
            : typeof chunk === 'string'
              ? Buffer.from(chunk, encoding)
              : Buffer.from(String(chunk));
        salidaVisible.write(datos, callback);
      } else {
        callback();
      }
    },
  });
  // El prompt SIEMPRE se debe mostrar, incluso con muted activo: si
  // no, el usuario teclea a ciegas y sin saber qué se le pregunta.
  // Solución: el prompt se imprime DIRECTAMENTE a la salida visible
  // antes de leer, y `mutableStdout` solo silencia el eco posterior.
  const rl = createInterface({ input: entrada, output: mutableStdout, terminal: true });
  let entradaCerrada = false;
  rl.once('close', () => {
    entradaCerrada = true;
  });
  return {
    async question(prompt: string) {
      // Imprime el prompt sin silenciar (incluso si muted=true), para
      // que el usuario sepa qué se le pide.
      salidaVisible.write(prompt);
      if (entradaCerrada) throw errorEntradaCerrada();
      // El cierre de stdin (Ctrl+D, pipe agotado, CI) debe producir un
      // error tipado con acción clara, no una promesa colgada ni un
      // "error inesperado" (hallazgo D-1 de la auditoría 2026-06).
      let alCerrar: (() => void) | undefined;
      const cierre = new Promise<never>((_, reject) => {
        alCerrar = () => reject(errorEntradaCerrada());
        rl.once('close', alCerrar);
      });
      try {
        return await Promise.race([rl.question(''), cierre]);
      } catch (e: unknown) {
        if (esErrorTipado(e)) throw e;
        throw errorEntradaCerrada();
      } finally {
        if (alCerrar !== undefined) rl.removeListener('close', alCerrar);
      }
    },
    close() {
      rl.close();
    },
    setMuted(m: boolean) {
      muted = m;
    },
  };
}
