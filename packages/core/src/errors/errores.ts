/**
 * @module @uni-686f6c61/core/errors/errores
 *
 * Clase `ErrorTipado`: única vía permitida para lanzar errores en el
 * código de producción del monorepo. Aglutina `codigo`, `mensaje`,
 * `causa` opcional y `metadatos` de contexto.
 *
 * Reglas duras (ADR-005 + arquitectura fase 1 §11):
 * 1. Cero `throw new Error('...')` en producción.
 * 2. Cero `throw` de strings ni de objetos planos.
 * 3. Los `catch` tipan la variable como `unknown` y la estrechan.
 *
 */

import type { CodigoError } from './codigos.js';

export interface OpcionesErrorTipado {
  readonly codigo: CodigoError;
  readonly mensaje: string;
  readonly causa?: unknown;
  readonly metadatos?: Readonly<Record<string, unknown>>;
}

export interface ErrorTipadoJSON {
  readonly codigo: CodigoError;
  readonly mensaje: string;
  readonly metadatos: Readonly<Record<string, unknown>>;
}

export class ErrorTipado extends Error {
  public readonly codigo: CodigoError;
  public readonly metadatos: Readonly<Record<string, unknown>>;

  constructor(opciones: OpcionesErrorTipado) {
    // `Error` admite `{ cause }` desde ES2022; el modificador `override`
    // sobre el campo `cause` no aplica porque en la firma de TS es solo
    // declaración opcional sin inicialización en la base.
    super(opciones.mensaje, opciones.causa !== undefined ? { cause: opciones.causa } : undefined);
    this.name = 'ErrorTipado';
    this.codigo = opciones.codigo;
    this.metadatos = opciones.metadatos ?? {};
  }

  /**
   * Serialización segura a JSON. Útil para logging estructurado y para
   * transmitir el error en respuestas de API sin exponer el stack trace.
   */
  toJSON(): ErrorTipadoJSON {
    return {
      codigo: this.codigo,
      mensaje: this.message,
      metadatos: this.metadatos,
    };
  }
}

/**
 * Type guard que estrecha un valor desconocido a `ErrorTipado`.
 * Útil dentro de un `catch (e: unknown)` para diferenciar entre errores
 * tipados del sistema y excepciones externas.
 */
export function esErrorTipado(valor: unknown): valor is ErrorTipado {
  return valor instanceof ErrorTipado;
}
