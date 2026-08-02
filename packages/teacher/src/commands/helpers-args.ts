/**
 * @module @uni-686f6c61/teacher/commands/helpers-args
 *
 * Lectores puros de argumentos y flags de comandos. Primer paso del
 * troceo de `dependencias-prod.ts` (C6, docs/plan-troceo-monolitos.md):
 * las funciones se movieron tal cual, sin cambios de comportamiento.
 */

export function leerString(
  args: Readonly<Record<string, unknown>>,
  clave: string,
): string | undefined {
  const valor = args[clave];
  return typeof valor === 'string' && valor.trim().length > 0 ? valor.trim() : undefined;
}

export function leerNumero(
  args: Readonly<Record<string, unknown>>,
  clave: string,
): number | undefined {
  const valor = args[clave];
  if (typeof valor === 'number' && Number.isFinite(valor)) return valor;
  if (typeof valor !== 'string' || valor.trim().length === 0) return undefined;
  const numero = Number(valor);
  return Number.isFinite(numero) ? numero : undefined;
}

export function leerNumeroEntero(
  args: Readonly<Record<string, unknown>>,
  clave: string,
): number | undefined {
  const numero = leerNumero(args, clave);
  if (numero === undefined || !Number.isInteger(numero) || numero <= 0) return undefined;
  return numero;
}

export function leerListaStrings(
  args: Readonly<Record<string, unknown>>,
  clave: string,
): ReadonlyArray<string> {
  const valor = args[clave];
  if (Array.isArray(valor)) return valor.filter((v): v is string => typeof v === 'string');
  if (typeof valor !== 'string') return [];
  return valor
    .split(',')
    .map((v) => v.trim())
    .filter((v) => v.length > 0);
}

export function flagActivado(valor: unknown): boolean {
  return valor === true || valor === '' || valor === 'true' || valor === '1';
}

export function quiereHtml(args: Readonly<Record<string, unknown>>): boolean {
  const formato = leerString(args, 'formato')?.toLocaleLowerCase('es');
  return (
    args['html'] === true ||
    args['exportHtml'] === true ||
    args['withHtml'] === true ||
    formato === 'html' ||
    formato === 'md+html'
  );
}

export function quiereGexf(args: Readonly<Record<string, unknown>>): boolean {
  const formato = leerString(args, 'formato')?.toLocaleLowerCase('es') ?? '';
  return (
    args['gexf'] === true ||
    args['gephi'] === true ||
    formato
      .split(/[,+]/u)
      .map((f) => f.trim())
      .some((f) => f === 'gexf' || f === 'gephi')
  );
}

export function quiereInteractivo(args: Readonly<Record<string, unknown>>): boolean {
  const formato = leerString(args, 'formato')?.toLocaleLowerCase('es') ?? '';
  return (
    args['interactivo'] === true ||
    args['interactive'] === true ||
    args['htmlInteractivo'] === true ||
    formato
      .split(/[,+]/u)
      .map((f) => f.trim())
      .some((f) => f === 'interactivo' || f === 'interactive' || f === 'html-interactivo')
  );
}
