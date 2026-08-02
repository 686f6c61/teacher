/**
 * @module @uni-686f6c61/teacher-llm-router/precios/contador
 *
 * `ContadorPresupuestoSesion`: control de gasto USD por instancia de
 * Router. Cierra TM1-06 (coste descontrolado).
 *
 * Flujo:
 * 1. `verificarCabe(costeEstimadoUsd)` antes de tocar red. Lanza
 *    `ErrorTipado(BUDGET_EXCEEDED)` si la suma excedería el techo.
 * 2. La llamada se efectúa (con fallback).
 * 3. `confirmarGasto(costeRealUsd)` al éxito (o al fallo con usage
 *    parcial). Si el acumulado cruza el umbral de aviso (defecto 80 %),
 *    dispara `onAviso` exactamente una vez por sesión.
 *
 * Modelo de suscripción: estimación 0 (no descuenta del presupuesto).
 * Modelo desconocido: estimación `null` → `BUDGET_EXCEEDED` con
 * `metadatos.razon: 'modelo_desconocido'`.
 *
 */

import { CODIGOS_ERROR, ErrorTipado } from '@uni-686f6c61/core';

export interface EstadoPresupuesto {
  readonly maxUsd: number;
  readonly acumuladoUsd: number;
  /** acumulado / max. */
  readonly pct: number;
  readonly llamadas: number;
  readonly avisoDisparado: boolean;
}

export interface OpcionesPresupuestoSesion {
  readonly maxUsd: number;
  /** Fracción acumulada que dispara `onAviso` (defecto 0.80). */
  readonly umbralAvisoPct?: number;
  readonly onAviso?: (estado: EstadoPresupuesto) => void;
}

export class ContadorPresupuestoSesion {
  private readonly maxUsd: number;
  private readonly umbralAvisoPct: number;
  private readonly onAviso?: (estado: EstadoPresupuesto) => void;
  private acumulado = 0;
  private llamadas = 0;
  private avisoDisparado = false;

  constructor(opciones: OpcionesPresupuestoSesion) {
    if (!Number.isFinite(opciones.maxUsd) || opciones.maxUsd <= 0) {
      throw new ErrorTipado({
        codigo: CODIGOS_ERROR.CFG_INVALID,
        mensaje: 'presupuesto_usd_max debe ser un número positivo finito',
        metadatos: { recibido: opciones.maxUsd },
      });
    }
    this.maxUsd = opciones.maxUsd;
    this.umbralAvisoPct = opciones.umbralAvisoPct ?? 0.8;
    if (opciones.onAviso !== undefined) {
      this.onAviso = opciones.onAviso;
    }
  }

  /**
   * Verifica si una llamada con coste estimado `costeEstimadoUsd` cabe.
   * - `null` representa modelo desconocido → siempre rechaza.
   * - `0` (suscripción) cabe siempre.
   * - Si `acumulado + estimado > max` → `BUDGET_EXCEEDED`.
   */
  verificarCabe(costeEstimadoUsd: number | null): void {
    if (costeEstimadoUsd === null) {
      throw new ErrorTipado({
        codigo: CODIGOS_ERROR.BUDGET_EXCEEDED,
        mensaje:
          'No se puede estimar el coste de un modelo no listado. Añade el modelo a la tabla ' +
          'de precios o usa un modelo conocido.',
        metadatos: {
          razon: 'modelo_desconocido',
          acumuladoUsd: this.acumulado,
          maxUsd: this.maxUsd,
        },
      });
    }
    if (this.acumulado + costeEstimadoUsd > this.maxUsd) {
      throw new ErrorTipado({
        codigo: CODIGOS_ERROR.BUDGET_EXCEEDED,
        mensaje:
          `La llamada estimada en ${costeEstimadoUsd} USD haría rebasar el presupuesto ` +
          `de la sesión (acumulado ${this.acumulado} USD, límite ${this.maxUsd} USD). ` +
          'Sube `limites.presupuesto_usd_max` en course.config.yml o reduce maxTokens en la llamada.',
        metadatos: {
          razon: 'limite',
          estimadoUsd: costeEstimadoUsd,
          acumuladoUsd: this.acumulado,
          maxUsd: this.maxUsd,
        },
      });
    }
  }

  /**
   * Acumula el coste real. Si el acumulado cruza el umbral de aviso,
   * dispara `onAviso` una sola vez en la vida de la sesión.
   */
  confirmarGasto(costeRealUsd: number): void {
    if (!Number.isFinite(costeRealUsd) || costeRealUsd < 0) {
      // Defensivo: no acumular valores inválidos.
      return;
    }
    const antes = this.acumulado;
    this.acumulado += costeRealUsd;
    this.llamadas += 1;
    const umbralAbs = this.umbralAvisoPct * this.maxUsd;
    if (!this.avisoDisparado && antes < umbralAbs && this.acumulado >= umbralAbs) {
      this.avisoDisparado = true;
      this.onAviso?.(this.estado());
    }
  }

  estado(): EstadoPresupuesto {
    return {
      maxUsd: this.maxUsd,
      acumuladoUsd: this.acumulado,
      pct: this.maxUsd === 0 ? 0 : this.acumulado / this.maxUsd,
      llamadas: this.llamadas,
      avisoDisparado: this.avisoDisparado,
    };
  }
}
