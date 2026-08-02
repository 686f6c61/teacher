/**
 * @module @uni-686f6c61/teacher/lib/args
 *
 * Parser minimalista de argumentos y esquemas zod compartidos por
 * varios handlers. Cubre TM-SLASH-07 (prompt injection downstream
 * vía nombre de tema) y TM-SLASH-08 (DoS por entrada masiva).
 */

import { ErrorTipado } from '@uni-686f6c61/core';
import { z } from 'zod';

export interface ArgsParseados {
  readonly posicional: readonly string[];
  readonly flags: Readonly<Record<string, boolean | string>>;
}

export type ResultadoTokenizado =
  | { readonly ok: true; readonly tokens: readonly string[] }
  | { readonly ok: false; readonly mensaje: string };

function kebabACamel(clave: string): string {
  return clave.replace(/-([a-zA-Z0-9])/g, (_match: string, grupo: string) => grupo.toUpperCase());
}

function asignarFlag(
  flags: Record<string, boolean | string>,
  clave: string,
  valor: boolean | string,
): void {
  flags[clave] = valor;
  const camel = kebabACamel(clave);
  if (camel !== clave && flags[camel] === undefined) {
    flags[camel] = valor;
  }
}

/**
 * Separa argumentos en `--clave[=valor]` y posicionales. No interpreta
 * semánticamente: la validación zod ocurre después por comando.
 */
export function parsearFlags(argv: readonly string[]): ArgsParseados {
  const posicional: string[] = [];
  const flags: Record<string, boolean | string> = {};
  for (let i = 0; i < argv.length; i++) {
    const tok = argv[i];
    if (tok === undefined) continue;
    if (!tok.startsWith('--')) {
      posicional.push(tok);
      continue;
    }
    const sinPrefijo = tok.slice(2);
    const igual = sinPrefijo.indexOf('=');
    if (igual === -1) {
      const siguiente = argv[i + 1];
      if (siguiente !== undefined && !siguiente.startsWith('--')) {
        asignarFlag(flags, sinPrefijo, siguiente);
        i += 1;
      } else {
        asignarFlag(flags, sinPrefijo, true);
      }
    } else {
      asignarFlag(flags, sinPrefijo.slice(0, igual), sinPrefijo.slice(igual + 1));
    }
  }
  return { posicional, flags };
}

/**
 * Tokeniza una línea escrita dentro de la consola interactiva del CLI.
 * Soporta comillas simples/dobles y escapes sencillos, sin ejecutar shell.
 */
export function tokenizarLineaComando(linea: string): ResultadoTokenizado {
  const tokens: string[] = [];
  let actual = '';
  let comilla: '"' | "'" | undefined;
  let escapado = false;

  for (let i = 0; i < linea.length; i++) {
    const ch = linea.charAt(i);
    if (escapado) {
      actual += ch;
      escapado = false;
      continue;
    }
    if (ch === '\\') {
      escapado = true;
      continue;
    }
    if (comilla !== undefined) {
      if (ch === comilla) {
        comilla = undefined;
      } else {
        actual += ch;
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      comilla = ch;
      continue;
    }
    if (/\s/u.test(ch)) {
      if (actual.length > 0) {
        tokens.push(actual);
        actual = '';
      }
      continue;
    }
    actual += ch;
  }

  if (escapado) actual += '\\';
  if (comilla !== undefined) {
    return { ok: false, mensaje: `Falta cerrar la comilla ${comilla}.` };
  }
  if (actual.length > 0) tokens.push(actual);
  return { ok: true, tokens };
}

/**
 * Esquema para nombres de tema (TM-SLASH-07). Limita longitud, exige
 * caracteres unicode imprimibles y rechaza newlines, control chars y
 * zero-width.
 */
export const TemaSchema = z
  .string()
  .min(1)
  .max(200)
  .regex(
    /^[\p{L}\p{N} \-:.,'"()¿?¡!«»]+$/u,
    'El tema solo puede contener letras, números, espacios y signos de puntuación habituales.',
  );

/** Esquema para identificadores cortos (asignatura, tema id). */
export const IdSchema = z
  .string()
  .min(1)
  .max(64)
  .regex(/^[a-zA-Z0-9_-]+$/);

/** Esquema para URLs (http/https) con cota de longitud. */
export const UrlSchema = z
  .string()
  .min(8)
  .max(2048)
  .refine(
    (s) => {
      try {
        const u = new URL(s);
        return u.protocol === 'http:' || u.protocol === 'https:';
      } catch {
        return false;
      }
    },
    { message: 'Solo se admiten URLs http:// o https://.' },
  );

/** Detecta si una cadena contiene caracteres de control (C0 + DEL). */
function tieneCaracterDeControlRuta(texto: string): boolean {
  for (let i = 0; i < texto.length; i++) {
    const c = texto.charCodeAt(i);
    if ((c >= 0 && c <= 0x1f) || c === 0x7f) return true;
  }
  return false;
}

/** Esquema para argumento de ruta antes de la verificación filesystem. */
export const RutaSchema = z
  .string()
  .min(1)
  .max(4096)
  .refine((s) => !tieneCaracterDeControlRuta(s), {
    message: 'La ruta no puede contener caracteres de control.',
  });

/**
 * Valida un argumento contra un esquema zod. Lanza `ErrorTipado` con
 * `SLASH_ARG_INVALIDO` si falla.
 */
export function validarArg<T>(schema: z.ZodType<T>, valor: unknown): T {
  const r = schema.safeParse(valor);
  if (!r.success) {
    throw new ErrorTipado({
      codigo: 'SLASH_ARG_INVALIDO',
      mensaje: r.error.issues.map((i) => i.message).join('; '),
      metadatos: { issues: r.error.issues },
    });
  }
  return r.data;
}
