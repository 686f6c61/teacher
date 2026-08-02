/**
 * Parseador mínimo de argumentos estilo CLI para el adaptador Pi.
 *
 * Convierte una cadena como:
 *   "--asignatura-id ia-101 --num-ejercicios 5 --formato md"
 * en un objeto `Record<string, string | number | boolean>`:
 *   { asignaturaId: 'ia-101', numEjercicios: 5, formato: 'md' }
 *
 * Reglas:
 * - Flags se reconocen con prefijo `--`.
 * - Valor siguiente al flag (si no empieza con `--`) se asigna como string.
 * - Si dos flags consecutivos (`--foo --bar`), `foo` queda como `true`.
 * - Nombres en kebab-case (`--asignatura-id`) se convierten a camelCase
 *   (`asignaturaId`).
 * - Valores numéricos puros se convierten a Number.
 * - `true`/`false` literales se convierten a boolean.
 */

export function parsearArgsCli(linea: string): Readonly<Record<string, string | number | boolean>> {
  const resultado: Record<string, string | number | boolean> = {};
  const tokens = linea
    .trim()
    .split(/\s+/)
    .filter((t) => t.length > 0);

  let i = 0;
  while (i < tokens.length) {
    const t = tokens[i];
    if (t === undefined) {
      i += 1;
      continue;
    }
    if (!t.startsWith('--')) {
      i += 1;
      continue;
    }
    const nombreKebab = t.slice(2);
    if (nombreKebab.length === 0) {
      i += 1;
      continue;
    }
    const nombreCamel = aCamelCase(nombreKebab);
    const siguiente = tokens[i + 1];
    if (siguiente === undefined || siguiente.startsWith('--')) {
      resultado[nombreCamel] = true;
      i += 1;
    } else {
      resultado[nombreCamel] = convertirValor(siguiente);
      i += 2;
    }
  }
  return resultado;
}

function aCamelCase(s: string): string {
  return s.replace(/-([a-z])/g, (_, c: string) => c.toUpperCase());
}

function convertirValor(s: string): string | number | boolean {
  if (s === 'true') return true;
  if (s === 'false') return false;
  if (/^-?\d+(\.\d+)?$/.test(s)) {
    const n = Number(s);
    if (Number.isFinite(n)) return n;
  }
  return s;
}
