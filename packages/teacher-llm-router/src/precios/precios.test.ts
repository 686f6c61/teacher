import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ErrorTipado } from '@uni-686f6c61/core';
import { describe, expect, it } from 'vitest';
import { ContadorPresupuestoSesion } from './contador.js';
import {
  buscarPrecio,
  calcularCoste,
  estimarCosteMax,
  FECHA_VERIFICACION_PRECIOS,
  FUENTE_PRECIOS,
  PRECIOS,
} from './tabla.js';

describe('Tabla de precios', () => {
  it('ancla FECHA_VERIFICACION_PRECIOS a 2026-05-11', () => {
    expect(FECHA_VERIFICACION_PRECIOS).toBe('2026-05-11');
  });

  it('referencia la fuente del design 5.1', () => {
    expect(FUENTE_PRECIOS).toContain('design');
    expect(FUENTE_PRECIOS).toContain('5.1');
  });

  it('contiene los precios esperados de Anthropic', () => {
    const opus = buscarPrecio('claude-opus-4-7');
    expect(opus?.precioEntradaUsdPorMillon).toBe(5);
    expect(opus?.precioSalidaUsdPorMillon).toBe(25);
    expect(opus?.tier).toBe('frontier');
  });

  it('contiene los modelos de suscripción de Ollama Cloud', () => {
    const deepseek = buscarPrecio('deepseek-v4-pro:cloud');
    expect(deepseek?.modeloDeFacturacion).toBe('suscripcion');
    expect(deepseek?.precioEntradaUsdPorMillon).toBeNull();
  });

  it('no contiene duplicados de modelo', () => {
    const ids = PRECIOS.map((p) => p.modelo);
    expect(new Set(ids).size).toBe(ids.length);
  });
});

// T-LLM-05 (ADR-009 mecanismo 2): protección contra drift de precios.
describe('precios.snapshot.json — anti-drift (ADR-009)', () => {
  it('coincide con la tabla PRECIOS actual (fecha, fuente y filas)', () => {
    const aqui = dirname(fileURLToPath(import.meta.url));
    const rutaSnapshot = join(aqui, 'precios.snapshot.json');
    const snapshot = JSON.parse(readFileSync(rutaSnapshot, 'utf8')) as {
      fechaVerificacion: string;
      fuente: string;
      precios: ReadonlyArray<unknown>;
    };
    const mensaje =
      'Los precios han cambiado pero precios.snapshot.json no. Regenera el snapshot a ' +
      'mano (con `JSON.stringify({fechaVerificacion, fuente, precios}, null, 2)` y ' +
      'actualiza FECHA_VERIFICACION_PRECIOS y FUENTE_PRECIOS).';
    expect(snapshot.fechaVerificacion, mensaje).toBe(FECHA_VERIFICACION_PRECIOS);
    expect(snapshot.fuente, mensaje).toBe(FUENTE_PRECIOS);
    // Comparación profunda fila a fila (JSON.parse(JSON.stringify(...)) para
    // perder readonly y comparar sin choque de tipos).
    expect(snapshot.precios, mensaje).toEqual(JSON.parse(JSON.stringify(PRECIOS)));
  });
});

describe('calcularCoste', () => {
  it('calcula coste para un modelo por token con tolerancia 0 a 6 decimales', () => {
    // 100k in * 5 USD/M = 0.5; 50k out * 25 USD/M = 1.25 → total 1.75
    const r = calcularCoste('claude-opus-4-7', 100_000, 50_000);
    expect(r.costeUsd).toBe(1.75);
    expect(r.modeloDeFacturacion).toBe('token');
  });

  it('devuelve 0 con factura suscripcion para modelos cloud', () => {
    const r = calcularCoste('deepseek-v4-pro:cloud', 100, 50);
    expect(r.costeUsd).toBe(0);
    expect(r.modeloDeFacturacion).toBe('suscripcion');
  });

  it('devuelve null/desconocido para modelos no listados', () => {
    const r = calcularCoste('inexistente-x', 100, 50);
    expect(r.costeUsd).toBeNull();
    expect(r.modeloDeFacturacion).toBe('desconocido');
  });
});

describe('estimarCosteMax (sobreestimación conservadora)', () => {
  it('estima con maxTokens en lugar de tokens reales de salida', () => {
    // 1000 in * 5/M = 0.005; 1000 max_out * 25/M = 0.025 → 0.03
    const r = estimarCosteMax('claude-opus-4-7', 1000, 1000);
    expect(r.costeUsd).toBe(0.03);
  });

  it('estima 0 para suscripciones', () => {
    const r = estimarCosteMax('deepseek-v4-pro:cloud', 1000, 1000);
    expect(r.costeUsd).toBe(0);
  });

  it('estima null para modelos desconocidos', () => {
    const r = estimarCosteMax('inexistente', 1000, 1000);
    expect(r.costeUsd).toBeNull();
  });
});

describe('ContadorPresupuestoSesion (ADR-009 v1.1)', () => {
  it('rechaza una segunda llamada que excedería el presupuesto', () => {
    const c = new ContadorPresupuestoSesion({ maxUsd: 1.0 });
    c.verificarCabe(0.6);
    c.confirmarGasto(0.6);
    expect(() => c.verificarCabe(0.6)).toThrowError(ErrorTipado);
  });

  it('dispara onAviso exactamente una vez al cruzar el 80% del presupuesto', () => {
    let avisos = 0;
    const c = new ContadorPresupuestoSesion({ maxUsd: 1.0, onAviso: () => avisos++ });
    c.verificarCabe(0.4);
    c.confirmarGasto(0.4);
    expect(avisos).toBe(0);
    c.verificarCabe(0.41);
    c.confirmarGasto(0.41);
    expect(avisos).toBe(1);
    c.verificarCabe(0.05);
    c.confirmarGasto(0.05);
    expect(avisos).toBe(1); // sigue siendo 1
  });

  it('rechaza estimación null con razón "modelo_desconocido"', () => {
    const c = new ContadorPresupuestoSesion({ maxUsd: 5 });
    try {
      c.verificarCabe(null);
      throw new Error('debió fallar');
    } catch (e: unknown) {
      expect(e).toBeInstanceOf(ErrorTipado);
      if (e instanceof ErrorTipado) {
        expect(e.codigo).toBe('BUDGET_EXCEEDED');
        expect(e.metadatos['razon']).toBe('modelo_desconocido');
      }
    }
  });

  it('acepta llamadas a suscripción (estimación 0) sin descontar', () => {
    const c = new ContadorPresupuestoSesion({ maxUsd: 1.0 });
    for (let i = 0; i < 10; i++) {
      c.verificarCabe(0);
      c.confirmarGasto(0);
    }
    expect(c.estado().acumuladoUsd).toBe(0);
    expect(c.estado().llamadas).toBe(10);
  });

  it('rechaza presupuesto <= 0 o no finito', () => {
    expect(() => new ContadorPresupuestoSesion({ maxUsd: 0 })).toThrowError(ErrorTipado);
    expect(() => new ContadorPresupuestoSesion({ maxUsd: -1 })).toThrowError(ErrorTipado);
    expect(() => new ContadorPresupuestoSesion({ maxUsd: Number.POSITIVE_INFINITY })).toThrowError(
      ErrorTipado,
    );
  });

  it('estado() refleja pct = acumulado / max', () => {
    const c = new ContadorPresupuestoSesion({ maxUsd: 2 });
    c.confirmarGasto(0.5);
    expect(c.estado().pct).toBe(0.25);
  });
});
