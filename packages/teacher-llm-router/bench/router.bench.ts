/**
 * @bench @uni-686f6c61/teacher-llm-router
 *
 * Benchmarks de latencia del routing LLM.
 * Todos los drivers son mock (sin red, sin API keys).
 *
 * Escenarios:
 * 1. chat_perfil_A_reasoning_default  — ciclo completo: resolverPerfil +
 *    resolverModelo + verificarTierMinimo + estimarCosteMax + driver.chat
 *    + calcularCoste + construir RespuestaRouter.
 * 2. chat_perfil_A_con_minimumTier    — igual pero con minimumTier='balanced',
 *    que activa la comprobación en CATALOGO_MODELOS.
 * 3. chat_con_fallback_cascade        — encadena dos drivers mock: el primero
 *    rechaza (LLM_PROVEEDOR_FALLO), el segundo resuelve.
 * 4. chat_perfil_B_suscripcion        — modelo de suscripción: coste 0 en todos
 *    los checks.
 *
 * Umbral esperado: < 1 ms por iteración en todos los escenarios.
 */

import type { ProveedorLLM } from '@uni-686f6c61/core';
import { CODIGOS_ERROR, ErrorTipado } from '@uni-686f6c61/core';
import { bench, describe } from 'vitest';
import type { DriverLLM } from '../src/drivers/base.js';
import { calcularCoste, estimarCosteMax } from '../src/precios/tabla.js';
import { buscarModelo } from '../src/router/catalogo.js';
import { verificarTierMinimo } from '../src/router/minimum_tier.js';
import { resolverModelo, resolverPerfil } from '../src/router/perfil.js';
import { crearRouter } from '../src/router/router.js';

// Config mínima válida para perfil A
const CONFIG_A = {
  schema_version: '1.0.0',
  idioma: 'es-ES',
  perfil: 'A' as const,
  limites: { presupuesto_usd_max: 100 },
};

// Config mínima válida para perfil B (ollama-cloud, suscripción)
const CONFIG_B = {
  schema_version: '1.0.0',
  idioma: 'es-ES',
  perfil: 'B' as const,
  limites: { presupuesto_usd_max: 100 },
};

// Driver mock que siempre resuelve
function driverMockOk(proveedor: ProveedorLLM): DriverLLM {
  return {
    proveedor,
    async chat(args) {
      return {
        texto: 'respuesta mock',
        tokensEntrada: 10,
        tokensSalida: 5,
        modeloUsado: args.modelo,
        proveedor,
      };
    },
  };
}

// Driver mock que siempre falla con LLM_PROVEEDOR_FALLO
function driverMockFallo(proveedor: ProveedorLLM): DriverLLM {
  return {
    proveedor,
    async chat() {
      throw new ErrorTipado({
        codigo: CODIGOS_ERROR.LLM_PROVEEDOR_FALLO,
        mensaje: 'mock de fallo intencional',
        metadatos: { proveedor },
      });
    },
  };
}

// Mensajes de prueba representativos
const MENSAJES = [
  { rol: 'system' as const, contenido: 'Eres un asistente pedagógico universitario.' },
  { rol: 'user' as const, contenido: 'Explica el teorema de Bayes en 50 palabras.' },
];

describe('Router LLM — latencia de chat (driver mock, sin red)', () => {
  bench('perfil A — reasoning_default — ciclo completo', async () => {
    const router = crearRouter({
      config: CONFIG_A,
      mock: false,
      crearDriverPersonalizado: (proveedor) => driverMockOk(proveedor),
    });
    await router.chat({ tarea: 'reasoning_default', mensajes: MENSAJES });
  });

  bench('perfil A — reasoning_default — con minimumTier balanced', async () => {
    const router = crearRouter({
      config: CONFIG_A,
      mock: false,
      crearDriverPersonalizado: (proveedor) => driverMockOk(proveedor),
    });
    await router.chat({
      tarea: 'reasoning_default',
      mensajes: MENSAJES,
      minimumTier: 'balanced',
    });
  });

  bench('perfil B — reasoning_default — modelo suscripcion (coste 0)', async () => {
    const router = crearRouter({
      config: CONFIG_B,
      mock: false,
      crearDriverPersonalizado: (proveedor) => driverMockOk(proveedor),
    });
    await router.chat({ tarea: 'reasoning_default', mensajes: MENSAJES });
  });

  bench(
    'perfil A — fallback en cascada (1 fallo + 1 ok)',
    async () => {
      // Cada iteración crea un router fresco: el closure de `intentos` se reinicia
      let intentos = 0;
      const router = crearRouter({
        config: CONFIG_A,
        mock: false,
        fallback: ['claude-haiku-4-5'],
        crearDriverPersonalizado: (proveedor) => {
          intentos += 1;
          return intentos === 1 ? driverMockFallo(proveedor) : driverMockOk(proveedor);
        },
      });
      await router.chat({ tarea: 'reasoning_default', mensajes: MENSAJES });
    },
    { iterations: 500 },
  );
});

describe('Router LLM — overhead de componentes aislados', () => {
  bench('resolverPerfil + resolverModelo (sin driver)', () => {
    const perfil = resolverPerfil(CONFIG_A);
    resolverModelo(perfil, 'reasoning_default');
  });

  bench('calcularCoste — modelo por token (claude-sonnet-4-6)', () => {
    calcularCoste('claude-sonnet-4-6', 500, 200);
  });

  bench('calcularCoste — modelo suscripcion (deepseek-v4-pro:cloud)', () => {
    calcularCoste('deepseek-v4-pro:cloud', 500, 200);
  });

  bench('estimarCosteMax — modelo por token', () => {
    estimarCosteMax('claude-sonnet-4-6', 500, 1024);
  });

  bench('verificarTierMinimo — ok (balanced >= balanced)', () => {
    verificarTierMinimo('claude-sonnet-4-6', 'balanced');
  });

  bench('verificarTierMinimo — sin minimumTier (noop)', () => {
    verificarTierMinimo('claude-sonnet-4-6', undefined);
  });

  bench('buscarModelo — catalogo linear find (11 items, ultimo)', () => {
    buscarModelo('qwen3-coder-next:cloud');
  });

  bench('buscarModelo — catalogo linear find (11 items, primero)', () => {
    buscarModelo('claude-opus-4-7');
  });
});
