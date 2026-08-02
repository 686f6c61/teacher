/**
 * @module @uni-686f6c61/teacher-correction/exportador-json
 *
 * Exportador estable de `InformeCorreccion` a JSON (fase 11 F11-C1).
 *
 * Garantías:
 *   - Claves ordenadas alfabéticamente en cada nivel: ideal para
 *     diffs en revisiones y para auditoría reproducible.
 *   - Indentación de 2 espacios para legibilidad humana.
 *   - Termina con `\n` (convención POSIX).
 *   - No introduce campos extras: round-trip JSON.parse devuelve
 *     un objeto equivalente al informe original.
 */

import type { InformeCorreccion } from './types.js';

/** Serializa un `InformeCorreccion` a JSON estable. */
export function exportarInformeJson(informe: InformeCorreccion): string {
  const normalizado = ordenarClaves(informe as unknown);
  return `${JSON.stringify(normalizado, null, 2)}\n`;
}

/**
 * Recorre recursivamente el valor reordenando las claves de los
 * objetos planos. No toca arrays (su orden es semántico).
 */
function ordenarClaves(valor: unknown): unknown {
  if (Array.isArray(valor)) {
    return valor.map((v) => ordenarClaves(v));
  }
  if (typeof valor === 'object' && valor !== null) {
    const obj = valor as Record<string, unknown>;
    const out: Record<string, unknown> = {};
    for (const k of Object.keys(obj).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))) {
      out[k] = ordenarClaves(obj[k]);
    }
    return out;
  }
  return valor;
}
