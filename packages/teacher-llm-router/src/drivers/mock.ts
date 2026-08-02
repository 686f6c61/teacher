/**
 * @module @uni-686f6c61/teacher-llm-router/drivers/mock
 *
 * Driver mock determinista. Dado el mismo `ChatArgs`, devuelve el
 * mismo `RespuestaLLM` bit a bit, derivado de un SHA-256 del input.
 *
 * Propiedades clave:
 * - **No abre red**. Tests pueden ejecutarse en CI sin secretos.
 * - **No lee API keys**. El modo mock las ignora deliberadamente.
 * - **Determinismo**: hash del input → texto previsible y contadores
 *   de tokens proporcionales (in/out distintos de cero, para que la
 *   contabilidad de coste tenga sentido en tests).
 *
 */

import { fingerprint, type ProveedorLLM } from '@uni-686f6c61/core';
import type { ChatArgs, DriverLLM, RespuestaLLM } from './base.js';

/**
 * Token counter mock: proporcional al tamaño real del input/output.
 * No exacto (no necesitamos un tokenizer aquí), pero estable.
 */
function contarTokensAprox(texto: string): number {
  // Aproximación universal: ~4 chars por token.
  return Math.max(1, Math.ceil(texto.length / 4));
}

function textoMockDesdeArgs(args: ChatArgs): string {
  const huella = fingerprint(JSON.stringify({ m: args.mensajes, modelo: args.modelo }));
  const prefijo = huella.slice(0, 8);
  const ultimoUsuario = [...args.mensajes].reverse().find((m) => m.rol === 'user')?.contenido ?? '';
  // Texto determinista, multiusos: incluye huella y un eco corto del último mensaje.
  return `[mock:${prefijo}] respuesta determinista del proveedor para "${ultimoUsuario.slice(0, 40)}"`;
}

export function crearDriverMock(proveedor: ProveedorLLM): DriverLLM {
  return {
    proveedor,
    async chat(args: ChatArgs): Promise<RespuestaLLM> {
      const texto = textoMockDesdeArgs(args);
      const entrada = args.mensajes.map((m) => m.contenido).join('\n');
      return {
        texto,
        tokensEntrada: contarTokensAprox(entrada),
        tokensSalida: contarTokensAprox(texto),
        modeloUsado: args.modelo,
        proveedor,
      };
    },
  };
}
