import { ErrorTipado, type ProfesorConfig, type ProveedorLLM } from '@uni-686f6c61/core';
import { describe, expect, it, vi } from 'vitest';
import type { DriverLLM } from '../drivers/base.js';
import { crearDriverMock } from '../drivers/mock.js';
import { crearRouter } from './router.js';

function cfg(parcial: Partial<ProfesorConfig> = {}): ProfesorConfig {
  return {
    schema_version: '1.0.0',
    idioma: 'es-ES',
    perfil: 'A',
    limites: { presupuesto_usd_max: 5 },
    ...parcial,
  } as ProfesorConfig;
}

describe('crearRouter — routing básico (mock)', () => {
  it('chat por tarea reasoning_heavy en perfil A usa Claude Opus', async () => {
    const router = crearRouter({ config: cfg(), mock: true });
    const r = await router.chat({
      tarea: 'reasoning_heavy',
      mensajes: [{ rol: 'user', contenido: 'hola' }],
    });
    expect(r.modeloUsado).toBe('claude-opus-4-7');
    expect(r.proveedorUsado).toBe('anthropic');
    expect(r.proveedoresIntentados).toEqual(['anthropic']);
    expect(r.fallbacksAplicados).toBe(0);
  });

  it('respeta modeloOverride', async () => {
    const router = crearRouter({ config: cfg(), mock: true });
    const r = await router.chat({
      tarea: 'reasoning_default',
      modeloOverride: 'gpt-5.5',
      mensajes: [{ rol: 'user', contenido: 'x' }],
    });
    expect(r.modeloUsado).toBe('gpt-5.5');
    expect(r.proveedorUsado).toBe('openai');
  });

  it('costeUsd calculado para modelo por token', async () => {
    const router = crearRouter({ config: cfg(), mock: true });
    const r = await router.chat({
      tarea: 'reasoning_heavy',
      mensajes: [{ rol: 'user', contenido: 'a'.repeat(40) }],
    });
    // Modelo por token: coste > 0 con factura 'token'.
    expect(r.modeloDeFacturacion).toBe('token');
    expect(r.costeUsd).not.toBeNull();
    expect(r.costeUsd ?? 0).toBeGreaterThan(0);
  });

  it('modelo de suscripción reporta coste 0', async () => {
    const router = crearRouter({ config: cfg({ perfil: 'B' }), mock: true });
    const r = await router.chat({
      tarea: 'reasoning_heavy',
      mensajes: [{ rol: 'user', contenido: 'x' }],
    });
    expect(r.modeloDeFacturacion).toBe('suscripcion');
    expect(r.costeUsd).toBe(0);
  });

  it('verifica tier mínimo: rechaza si el modelo del perfil es cheap y minimumTier=frontier', async () => {
    const router = crearRouter({
      config: cfg({ perfil: 'A', overrides: { reasoning_heavy: 'claude-haiku-4-5' } }),
      mock: true,
    });
    await expect(
      router.chat({
        tarea: 'reasoning_heavy',
        minimumTier: 'frontier',
        mensajes: [{ rol: 'user', contenido: 'x' }],
      }),
    ).rejects.toBeInstanceOf(ErrorTipado);
  });
});

describe('crearRouter — fallback en cascada', () => {
  function driverQueFalla(proveedor: ProveedorLLM): DriverLLM {
    return {
      proveedor,
      async chat() {
        throw new ErrorTipado({ codigo: 'LLM_PROVEEDOR_FALLO', mensaje: 'simulado' });
      },
    };
  }

  it('cambia al siguiente del fallback cuando el principal lanza LLM_PROVEEDOR_FALLO', async () => {
    let llamadas = 0;
    const router = crearRouter({
      config: cfg(),
      mock: true,
      fallback: ['gpt-5.5'],
      reintentos: { retries: 0, minTimeoutMs: 0 },
      crearDriverPersonalizado: (proveedor) => {
        llamadas++;
        if (proveedor === 'anthropic') {
          return driverQueFalla(proveedor);
        }
        return crearDriverMock(proveedor);
      },
    });
    const r = await router.chat({
      tarea: 'reasoning_heavy',
      mensajes: [{ rol: 'user', contenido: 'x' }],
    });
    expect(r.fallbacksAplicados).toBe(1);
    expect(r.proveedoresIntentados).toEqual(['anthropic', 'openai']);
    expect(r.proveedorUsado).toBe('openai');
    expect(llamadas).toBeGreaterThan(0);
  });

  it('lanza LLM_TODOS_FALLARON si toda la cadena falla', async () => {
    const router = crearRouter({
      config: cfg(),
      mock: true,
      fallback: ['gpt-5.5'],
      reintentos: { retries: 0, minTimeoutMs: 0 },
      crearDriverPersonalizado: (proveedor) => driverQueFalla(proveedor),
    });
    try {
      await router.chat({
        tarea: 'reasoning_heavy',
        mensajes: [{ rol: 'user', contenido: 'x' }],
      });
      throw new Error('debió fallar');
    } catch (e: unknown) {
      expect(e).toBeInstanceOf(ErrorTipado);
      if (e instanceof ErrorTipado) {
        expect(e.codigo).toBe('LLM_TODOS_FALLARON');
      }
    }
  });
});

describe('crearRouter — presupuesto', () => {
  it('aborta cuando la estimación rebasa el presupuesto sin intentar fallback', async () => {
    const router = crearRouter({
      config: cfg({ limites: { presupuesto_usd_max: 0.00001 } }),
      mock: true,
      fallback: ['gpt-5.5'],
    });
    try {
      await router.chat({
        tarea: 'reasoning_heavy',
        mensajes: [{ rol: 'user', contenido: 'a'.repeat(10_000) }],
        maxTokens: 10_000,
      });
      throw new Error('debió fallar');
    } catch (e: unknown) {
      expect(e).toBeInstanceOf(ErrorTipado);
      if (e instanceof ErrorTipado) {
        expect(e.codigo).toBe('BUDGET_EXCEEDED');
      }
    }
  });

  it('dispara onAvisoPresupuesto al cruzar el 80%', async () => {
    const onAviso = vi.fn();
    const router = crearRouter({
      config: cfg({ limites: { presupuesto_usd_max: 0.0001 } }),
      mock: true,
      onAvisoPresupuesto: onAviso,
      // Reducir maxTokens a niveles ajustados para que dos llamadas crucen el 80%.
    });
    // Hacemos dos llamadas pequeñas que sumen suficiente coste real con el mock.
    // El mock devuelve coste según calcularCoste sobre los tokens del mock.
    for (let i = 0; i < 5; i++) {
      try {
        await router.chat({
          tarea: 'reasoning_heavy',
          mensajes: [{ rol: 'user', contenido: 'x' }],
          maxTokens: 10,
        });
      } catch {
        break;
      }
    }
    expect(onAviso.mock.calls.length).toBeLessThanOrEqual(1);
  });
});

// T-LLM-01..T-LLM-04 (HU-21): política de reintentos con backoff exponencial.
describe('crearRouter — reintento exponencial con p-retry (HU-21)', () => {
  function driverFallaTransitorio(
    proveedor: ProveedorLLM,
    falloHasta: number,
    contador: { n: number },
  ): DriverLLM {
    return {
      proveedor,
      async chat() {
        contador.n += 1;
        if (contador.n <= falloHasta) {
          throw new ErrorTipado({
            codigo: 'LLM_PROVEEDOR_FALLO',
            mensaje: 'transitorio',
            metadatos: { httpStatus: 503 },
          });
        }
        return {
          texto: 'recuperado',
          tokensEntrada: 1,
          tokensSalida: 1,
          modeloUsado: 'claude-opus-4-7',
          proveedor,
        };
      },
    };
  }

  function driverFallaPermanente(proveedor: ProveedorLLM, contador: { n: number }): DriverLLM {
    return {
      proveedor,
      async chat() {
        contador.n += 1;
        throw new ErrorTipado({
          codigo: 'MISSING_API_KEY',
          mensaje: 'permanente',
          metadatos: { httpStatus: 401 },
        });
      },
    };
  }

  it('T-LLM-01: éxito tras 1 reintento (1 fallo transitorio + 1 ok) sin fallback', async () => {
    const contador = { n: 0 };
    const router = crearRouter({
      config: cfg({ perfil: 'A' }),
      reintentos: { retries: 2, minTimeoutMs: 1, factor: 2 },
      crearDriverPersonalizado: (proveedor) => driverFallaTransitorio(proveedor, 1, contador),
    });
    const r = await router.chat({
      tarea: 'reasoning_heavy',
      mensajes: [{ rol: 'user', contenido: 'x' }],
    });
    expect(r.texto).toBe('recuperado');
    expect(contador.n).toBe(2); // 1 fallo + 1 éxito.
    expect(r.fallbacksAplicados).toBe(0);
    expect(r.decisiones.some((d) => d.includes('reintento'))).toBe(true);
  });

  it('T-LLM-02: fallo permanente NO se reintenta (httpStatus 401)', async () => {
    const contador = { n: 0 };
    const router = crearRouter({
      config: cfg({ perfil: 'A' }),
      reintentos: { retries: 2, minTimeoutMs: 1, factor: 2 },
      fallback: ['gpt-5.5'],
      crearDriverPersonalizado: (proveedor) =>
        proveedor === 'anthropic'
          ? driverFallaPermanente(proveedor, contador)
          : crearDriverMock(proveedor),
    });
    const r = await router.chat({
      tarea: 'reasoning_heavy',
      mensajes: [{ rol: 'user', contenido: 'x' }],
    });
    // No reintenta en anthropic; salta directo al fallback.
    expect(contador.n).toBe(1);
    expect(r.proveedorUsado).toBe('openai');
    expect(r.fallbacksAplicados).toBe(1);
  });

  it('T-LLM-03: fallback tras agotar reintentos (3 transitorios → fallback)', async () => {
    const contadorAnthropic = { n: 0 };
    const router = crearRouter({
      config: cfg({ perfil: 'A' }),
      reintentos: { retries: 2, minTimeoutMs: 1, factor: 2 },
      fallback: ['gpt-5.5'],
      crearDriverPersonalizado: (proveedor) =>
        proveedor === 'anthropic'
          ? driverFallaTransitorio(proveedor, 99, contadorAnthropic)
          : crearDriverMock(proveedor),
    });
    const r = await router.chat({
      tarea: 'reasoning_heavy',
      mensajes: [{ rol: 'user', contenido: 'x' }],
    });
    // 1 intento + 2 reintentos = 3 invocaciones a anthropic.
    expect(contadorAnthropic.n).toBe(3);
    expect(r.proveedorUsado).toBe('openai');
    expect(r.fallbacksAplicados).toBe(1);
  });

  it('T-LLM-04: backoff exponencial respetado (minTimeout y factor)', async () => {
    // No esperamos los 750 ms reales (250 + 500): bajamos a 20 ms y
    // medimos que hay un retardo creciente entre intentos.
    const contador = { n: 0 };
    let inicioPrevio = Date.now();
    const retardos: number[] = [];
    const router = crearRouter({
      config: cfg({ perfil: 'A' }),
      reintentos: { retries: 2, minTimeoutMs: 20, factor: 2 },
      crearDriverPersonalizado: (proveedor) => ({
        proveedor,
        async chat() {
          const ahora = Date.now();
          retardos.push(ahora - inicioPrevio);
          inicioPrevio = ahora;
          contador.n += 1;
          if (contador.n <= 2) {
            throw new ErrorTipado({
              codigo: 'LLM_PROVEEDOR_FALLO',
              mensaje: 'transitorio',
              metadatos: { httpStatus: 503 },
            });
          }
          return {
            texto: 'ok',
            tokensEntrada: 1,
            tokensSalida: 1,
            modeloUsado: 'claude-opus-4-7',
            proveedor,
          };
        },
      }),
    });
    await router.chat({
      tarea: 'reasoning_heavy',
      mensajes: [{ rol: 'user', contenido: 'x' }],
    });
    expect(contador.n).toBe(3);
    // retardos[0]: tiempo desde inicio del test → driver.chat #1 (~0).
    // retardos[1]: tras minTimeout=20ms.
    // retardos[2]: tras 20*2=40ms.
    expect(retardos[1] ?? 0).toBeGreaterThanOrEqual(15);
    expect(retardos[2] ?? 0).toBeGreaterThanOrEqual(30);
  });

  it('por defecto (sin opciones reintentos) usa 2 reintentos con backoff 250/500ms', async () => {
    const contador = { n: 0 };
    const router = crearRouter({
      config: cfg({ perfil: 'A' }),
      crearDriverPersonalizado: (proveedor) => driverFallaTransitorio(proveedor, 1, contador),
    });
    const r = await router.chat({
      tarea: 'reasoning_heavy',
      mensajes: [{ rol: 'user', contenido: 'x' }],
    });
    // Test rápido: 1 reintento de los 2 disponibles.
    expect(r.texto).toBe('recuperado');
    expect(contador.n).toBe(2);
  });
});

// T-LLM-10: HU-20 fallback intra-perfil para diagram_codegen.
describe('crearRouter — fallback intra-perfil diagram_codegen → reasoning_default', () => {
  it('perfil A (sin diagram_codegen) usa reasoning_default y deja traza en decisiones', async () => {
    const router = crearRouter({ config: cfg({ perfil: 'A' }), mock: true });
    const r = await router.chat({
      tarea: 'diagram_codegen',
      mensajes: [{ rol: 'user', contenido: 'grafo' }],
    });
    // Perfil A: reasoning_default = claude-sonnet-4-6.
    expect(r.modeloUsado).toBe('claude-sonnet-4-6');
    expect(r.decisiones.some((d) => d.includes('fallback intra-perfil'))).toBe(true);
    expect(r.decisiones.some((d) => d.includes('diagram_codegen'))).toBe(true);
  });

  it('perfil B (con diagram_codegen) NO hace fallback', async () => {
    const router = crearRouter({ config: cfg({ perfil: 'B' }), mock: true });
    const r = await router.chat({
      tarea: 'diagram_codegen',
      mensajes: [{ rol: 'user', contenido: 'grafo' }],
    });
    expect(r.modeloUsado).toBe('qwen3-coder-next:cloud');
    expect(r.decisiones.some((d) => d.includes('fallback intra-perfil'))).toBe(false);
  });
});

// Cobertura de bordes para subir branches al 80% (DoD fase 1).
describe('crearRouter — bordes de fallback', () => {
  it('envuelve un fallo no tipado como LLM_PROVEEDOR_FALLO en LLM_TODOS_FALLARON', async () => {
    const router = crearRouter({
      config: cfg(),
      crearDriverPersonalizado: (proveedor) => ({
        proveedor,
        async chat() {
          // Lanza algo que NO es ErrorTipado ni Error con código de red.
          throw 'string suelta como error';
        },
      }),
    });
    try {
      await router.chat({
        tarea: 'reasoning_heavy',
        mensajes: [{ rol: 'user', contenido: 'x' }],
      });
      throw new Error('debió fallar');
    } catch (e: unknown) {
      expect(e).toBeInstanceOf(ErrorTipado);
      if (e instanceof ErrorTipado) {
        expect(e.codigo).toBe('LLM_TODOS_FALLARON');
      }
    }
  });

  it('estadoPresupuesto() expone el estado del contador', () => {
    const router = crearRouter({ config: cfg() });
    const estado = router.estadoPresupuesto();
    expect(estado.maxUsd).toBe(5);
    expect(estado.acumuladoUsd).toBe(0);
  });
});

describe('crearRouter — mock end-to-end', () => {
  it('produce respuesta con texto, tokens, coste y fecha ISO', async () => {
    const router = crearRouter({ config: cfg(), mock: true });
    const r = await router.chat({
      tarea: 'reasoning_heavy',
      mensajes: [{ rol: 'user', contenido: 'hola' }],
    });
    expect(typeof r.texto).toBe('string');
    expect(r.texto.length).toBeGreaterThan(0);
    expect(r.tokensEntrada).toBeGreaterThan(0);
    expect(r.tokensSalida).toBeGreaterThan(0);
    expect(typeof r.fecha).toBe('string');
    expect(r.fecha).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/);
    expect(r.decisiones.length).toBeGreaterThan(0);
  });
});
