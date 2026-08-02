/**
 * @module @uni-686f6c61/teacher-llm-router/drivers/vision-mock
 *
 * Driver vision mock determinista (fase 10 bloque A6). El piloto IA
 * y los tests de pipeline lo usan para describir imágenes sin
 * tocar APIs reales.
 *
 * Comportamiento:
 *   - Si el caller proporciona un `Map` de `precanonadas` con clave
 *     "prefijo del hash hex SHA-256 del blob", devuelve esa
 *     descripción tal cual. Permite que el piloto declare una
 *     correspondencia fija imagen→descripción esperada.
 *   - Si no hay match, genera una descripción determinista a partir
 *     del hash + el texto contextual: misma entrada → misma salida.
 *
 * Errores simulables:
 *   - `modelosSinVision`: rechaza la llamada con `LLM_PROVEEDOR_FALLO`
 *     si el modelo está en el set. Útil para test "pipeline degrada
 *     ordenadamente".
 *   - `forzarError: 'timeout' | '4xx' | '5xx'`: lanza
 *     `LLM_PROVEEDOR_FALLO` con `metadatos.simulado`. Útil para test
 *     "imagen registrada con error".
 *
 * @see packages/teacher-llm-router/src/drivers/vision-base.ts
 */

import { createHash } from 'node:crypto';
import { CODIGOS_ERROR, ErrorTipado, type ProveedorLLM } from '@uni-686f6c61/core';
import type { ChatVisionArgs, DriverLLMVision, RespuestaVision } from './vision-base.js';

export interface OpcionesVisionMock {
  /**
   * Map de "prefijo de hash hex SHA-256 (cualquier longitud)" → texto
   * precanonado. El driver hashea el blob y, si el hash empieza por
   * alguna clave del Map, devuelve el valor asociado. La primera clave
   * coincidente gana (orden de inserción del Map).
   */
  readonly precanonadas?: ReadonlyMap<string, string>;
  /** Modelos que el mock simula como "no vision" (rechaza). */
  readonly modelosSinVision?: ReadonlySet<string>;
  /** Forzar siempre fallo simulado. */
  readonly forzarError?: 'timeout' | '4xx' | '5xx';
  /**
   * Proveedor a reportar en la respuesta. Por defecto `anthropic`
   * (el típico para Claude multimodal en el wizard).
   */
  readonly proveedor?: ProveedorLLM;
}

const PROVEEDOR_DEFECTO: ProveedorLLM = 'anthropic';

function sha256Hex(buf: Uint8Array): string {
  return createHash('sha256').update(buf).digest('hex');
}

/**
 * Generador determinista de descripción para tests que no precanonan.
 * Produce un texto corto en castellano dependiente del hash, dentro
 * de un catálogo cerrado de 8 plantillas.
 */
export function descripcionPrecanonadaPorHash(hashHex: string): string {
  const plantillas: ReadonlyArray<string> = [
    'Diagrama esquemático con varios nodos conectados por aristas etiquetadas.',
    'Imagen de un grafo dirigido en blanco y negro, vértices alineados horizontalmente.',
    'Fórmula matemática enmarcada, escrita en notación estándar.',
    'Captura de pantalla de un editor de texto con un fragmento de código resaltado.',
    'Fotografía de una pizarra con anotaciones manuscritas en azul.',
    'Tabla con varias columnas numéricas y cabecera en negrita.',
    'Mapa conceptual de un tema técnico con cajas etiquetadas y flechas.',
    'Ilustración de una arquitectura de software por capas, de arriba a abajo.',
  ];
  const indice = parseInt(hashHex.charAt(0), 16) % plantillas.length;
  return plantillas[indice] ?? plantillas[0] ?? '';
}

export function crearDriverVisionMock(opciones: OpcionesVisionMock = {}): DriverLLMVision {
  const proveedorReportado: ProveedorLLM = opciones.proveedor ?? PROVEEDOR_DEFECTO;
  return {
    proveedor: proveedorReportado,
    async chatConImagen(args: ChatVisionArgs): Promise<RespuestaVision> {
      // 1. Aborto temprano si señal ya disparada.
      if (args.señalAbort?.aborted === true) {
        throw new ErrorTipado({
          codigo: CODIGOS_ERROR.LLM_PROVEEDOR_FALLO,
          mensaje: 'vision-mock: señal de aborto recibida antes de iniciar.',
          metadatos: { proveedor: proveedorReportado, motivo: 'abortado' },
        });
      }

      // 2. Modelo no vision configurado → fallo simulado.
      if (opciones.modelosSinVision?.has(args.modelo) === true) {
        throw new ErrorTipado({
          codigo: CODIGOS_ERROR.LLM_PROVEEDOR_FALLO,
          mensaje:
            `vision-mock: modelo "${args.modelo}" marcado como NO multimodal en el set ` +
            'de tests.',
          metadatos: { proveedor: proveedorReportado, modelo: args.modelo },
        });
      }

      // 3. Forzar error simulado.
      if (opciones.forzarError !== undefined) {
        throw new ErrorTipado({
          codigo: CODIGOS_ERROR.LLM_PROVEEDOR_FALLO,
          mensaje: `vision-mock: error simulado tipo "${opciones.forzarError}".`,
          metadatos: {
            proveedor: proveedorReportado,
            modelo: args.modelo,
            simulado: opciones.forzarError,
          },
        });
      }

      // 4. Resolver descripción: precanonado por prefijo de hash o
      //    plantilla determinista.
      const hash = sha256Hex(args.imagen.blob);
      let texto: string | undefined;
      if (opciones.precanonadas !== undefined) {
        for (const [prefijo, valor] of opciones.precanonadas) {
          if (hash.startsWith(prefijo)) {
            texto = valor;
            break;
          }
        }
      }
      if (texto === undefined) {
        texto = descripcionPrecanonadaPorHash(hash);
      }

      // 5. Métricas mock (tokens = longitudes / 4 como aproximación).
      const tokensEntrada = Math.max(1, Math.ceil(args.texto.length / 4));
      const tokensSalida = Math.max(1, Math.ceil(texto.length / 4));

      return {
        texto,
        tokensEntrada,
        tokensSalida,
        modeloUsado: args.modelo,
        proveedor: proveedorReportado,
      };
    },
  };
}
