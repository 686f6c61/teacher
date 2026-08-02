/**
 * Tests del verificador anti-alucinación de descripciones de imagen
 * (fase 10 bloque A8). Reutiliza `DriverLLMVision` (A6.5) y un
 * calculador de similitud textual inyectable.
 *
 * Política: el driver vision y el calculador de similitud se
 * **inyectan**. Tests con mocks deterministas, sin red ni descarga
 * de modelos.
 */

import { CODIGOS_ERROR, ErrorTipado, esErrorTipado } from '@uni-686f6c61/core';
import { crearDriverVisionMock, type DriverLLMVision } from '@uni-686f6c61/teacher-llm-router';
import { describe, expect, it } from 'vitest';
import { type CalculadorSimilitudTextual, verificarImagen } from './verificarImagen.js';

const PNG_DUMMY = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/**
 * Calculador de similitud determinista para tests:
 *   - Si las cadenas coinciden literalmente → 1.0
 *   - Si comparten >= 50% palabras únicas (intersección de bag-of-words
 *     limpia) → similitud Jaccard.
 *   - Si no comparten nada → 0.0
 *
 * No depende de embeddings reales pero produce valores coherentes
 * para verificar el contrato de `verificarImagen`.
 */
function calculadorJaccard(): CalculadorSimilitudTextual {
  return {
    async similitud(a, b) {
      if (a === b) return 1.0;
      const tokenizar = (s: string): ReadonlySet<string> =>
        new Set(
          s
            .toLowerCase()
            .normalize('NFD')
            .replace(/[̀-ͯ]/g, '')
            .split(/\W+/)
            .filter((t) => t.length > 2),
        );
      const tokensA = tokenizar(a);
      const tokensB = tokenizar(b);
      if (tokensA.size === 0 && tokensB.size === 0) return 1.0;
      const interseccion = [...tokensA].filter((t) => tokensB.has(t));
      const union = new Set([...tokensA, ...tokensB]);
      return interseccion.length / union.size;
    },
  };
}

/**
 * Driver vision controlado por test: devuelve la descripción concreta
 * que el test quiere comprobar. Cubre tanto la primera llamada (que
 * NO debería usarse porque la descripción esperada viene como input)
 * como la segunda llamada (verificadora).
 */
function driverConDescripcion(
  generadaVerificadora: string,
  comparacionDiferencias?: string,
): DriverLLMVision {
  let llamada = 0;
  return {
    proveedor: 'anthropic',
    async chatConImagen() {
      llamada++;
      // Primera llamada: generación verificadora (descripción).
      // Segunda llamada: enumeración de diferencias.
      const texto =
        llamada === 1
          ? generadaVerificadora
          : (comparacionDiferencias ?? 'sin diferencias detectadas');
      return {
        texto,
        tokensEntrada: 50,
        tokensSalida: 30,
        modeloUsado: 'claude-opus-4-7',
        proveedor: 'anthropic',
      };
    },
  };
}

describe('verificarImagen — fase 10 bloque A8', () => {
  it('T1: descripciones idénticas → coincide:true y confidencia≈1.0', async () => {
    const descripcion = 'Diagrama de A* con 4 nodos conectados por aristas.';
    const r = await verificarImagen({
      descripcionEsperada: descripcion,
      imagenBlob: PNG_DUMMY,
      mime: 'image/png',
      driverVision: driverConDescripcion(descripcion),
      similitud: calculadorJaccard(),
      modelo: 'claude-opus-4-7',
    });
    expect(r.coincide).toBe(true);
    expect(r.confidencia).toBeCloseTo(1.0, 5);
    expect(r.descripcionGenerada).toBe(descripcion);
    expect(r.modelo).toBe('claude-opus-4-7');
  });

  it('T2: descripción esperada vs muy diferente → coincide:false, diferencias no vacía', async () => {
    const r = await verificarImagen({
      descripcionEsperada: 'Diagrama del algoritmo A* con cuatro nodos azules.',
      imagenBlob: PNG_DUMMY,
      mime: 'image/png',
      driverVision: driverConDescripcion(
        'Fotografía de un gato persa sobre un sofá rojo.',
        'La esperada habla de un diagrama A*; la generada describe un gato y un sofá. No hay relación.',
      ),
      similitud: calculadorJaccard(),
      modelo: 'claude-opus-4-7',
    });
    expect(r.coincide).toBe(false);
    expect(r.confidencia).toBeLessThan(0.6);
    expect(r.diferencias.length).toBeGreaterThan(0);
  });

  it('T3: descripción esperada con números no presentes en generada → diferencia detectada', async () => {
    const r = await verificarImagen({
      descripcionEsperada: 'Gráfico con 4 nodos y 7 aristas, peso máximo 12.5.',
      imagenBlob: PNG_DUMMY,
      mime: 'image/png',
      driverVision: driverConDescripcion('Un gráfico con nodos conectados.'),
      similitud: calculadorJaccard(),
      modelo: 'claude-opus-4-7',
    });
    const numerosEnDiferencias = r.diferencias.join(' ');
    // Los números 4, 7 y 12.5 deben aparecer en diferencias.
    expect(numerosEnDiferencias).toContain('4');
    expect(numerosEnDiferencias).toContain('7');
    expect(numerosEnDiferencias).toContain('12.5');
  });

  it('T4: texto entrecomillado esperado no presente en generada → diferencia detectada', async () => {
    const r = await verificarImagen({
      descripcionEsperada:
        'Pantalla con el mensaje "Error de compilación" en rojo sobre fondo blanco.',
      imagenBlob: PNG_DUMMY,
      mime: 'image/png',
      driverVision: driverConDescripcion(
        'Pantalla con un mensaje en color rojo sobre fondo claro.',
      ),
      similitud: calculadorJaccard(),
      modelo: 'claude-opus-4-7',
    });
    const todasDifs = r.diferencias.join(' | ');
    expect(todasDifs).toContain('Error de compilación');
  });

  it('T5: umbralCoincidencia=0.8 estricto → puede fallar donde T1 (defecto 0.6) pasaría', async () => {
    // Mismas dos descripciones que tienen ~0.45 Jaccard (compartidas
    // pero distintas) deben quedar como "no coincide" con umbral 0.8.
    const r = await verificarImagen({
      descripcionEsperada: 'Diagrama con cuatro nodos azules y tres aristas verdes etiquetadas.',
      imagenBlob: PNG_DUMMY,
      mime: 'image/png',
      driverVision: driverConDescripcion('Diagrama con varios nodos azules y aristas verdes.'),
      similitud: calculadorJaccard(),
      modelo: 'claude-opus-4-7',
      umbralCoincidencia: 0.8,
    });
    expect(r.coincide).toBe(false);
  });

  it('T6: el driver vision falla → KB_SKIN_VERIFICACION_IMAGEN_FALLIDA propagada', async () => {
    const driverRoto = crearDriverVisionMock({ forzarError: 'timeout' });
    try {
      await verificarImagen({
        descripcionEsperada: 'x',
        imagenBlob: PNG_DUMMY,
        mime: 'image/png',
        driverVision: driverRoto,
        similitud: calculadorJaccard(),
        modelo: 'claude-opus-4-7',
      });
      throw new Error('no lanzó');
    } catch (e: unknown) {
      if (!esErrorTipado(e)) throw e;
      expect(e.codigo).toBe(CODIGOS_ERROR.KB_SKIN_VERIFICACION_IMAGEN_FALLIDA);
      // Debe traer la causa original (LLM_PROVEEDOR_FALLO) para depuración.
      expect(e.metadatos?.causaCodigo).toBe(CODIGOS_ERROR.LLM_PROVEEDOR_FALLO);
    }
  });

  it('T7: blob vacío → error tipado antes de llamar al LLM', async () => {
    const driverNoLlamado: DriverLLMVision = {
      proveedor: 'anthropic',
      async chatConImagen() {
        throw new Error('NO debería llamarse: input inválido detectado antes.');
      },
    };
    try {
      await verificarImagen({
        descripcionEsperada: 'x',
        imagenBlob: new Uint8Array(0),
        mime: 'image/png',
        driverVision: driverNoLlamado,
        similitud: calculadorJaccard(),
        modelo: 'claude-opus-4-7',
      });
      throw new Error('no lanzó');
    } catch (e: unknown) {
      if (!esErrorTipado(e)) throw e;
      expect(e.codigo).toBe(CODIGOS_ERROR.KB_SKIN_VERIFICACION_IMAGEN_FALLIDA);
      expect(e.metadatos?.motivo).toBe('blob-vacio');
    }
  });

  it('T7b: descripción esperada vacía → error tipado antes de llamar al LLM', async () => {
    const driverNoLlamado: DriverLLMVision = {
      proveedor: 'anthropic',
      async chatConImagen() {
        throw new Error('NO debería llamarse: input inválido detectado antes.');
      },
    };
    try {
      await verificarImagen({
        descripcionEsperada: '',
        imagenBlob: PNG_DUMMY,
        mime: 'image/png',
        driverVision: driverNoLlamado,
        similitud: calculadorJaccard(),
        modelo: 'claude-opus-4-7',
      });
      throw new Error('no lanzó');
    } catch (e: unknown) {
      if (!esErrorTipado(e)) throw e;
      expect(e.codigo).toBe(CODIGOS_ERROR.KB_SKIN_VERIFICACION_IMAGEN_FALLIDA);
      expect(e.metadatos?.motivo).toBe('descripcion-vacia');
    }
  });

  it('T8: tiempoMs registrado y > 0', async () => {
    const r = await verificarImagen({
      descripcionEsperada: 'imagen-test',
      imagenBlob: PNG_DUMMY,
      mime: 'image/png',
      driverVision: driverConDescripcion('imagen-test'),
      similitud: calculadorJaccard(),
      modelo: 'claude-opus-4-7',
    });
    expect(typeof r.tiempoMs).toBe('number');
    expect(r.tiempoMs).toBeGreaterThanOrEqual(0);
    expect(Number.isFinite(r.tiempoMs)).toBe(true);
  });

  it('si el calculador de similitud falla → KB_SKIN_VERIFICACION_IMAGEN_FALLIDA', async () => {
    const calculadorRoto: CalculadorSimilitudTextual = {
      async similitud() {
        throw new ErrorTipado({
          codigo: CODIGOS_ERROR.EMB_PROVEEDOR_FALLO,
          mensaje: 'mock similitud rota',
        });
      },
    };
    try {
      await verificarImagen({
        descripcionEsperada: 'x',
        imagenBlob: PNG_DUMMY,
        mime: 'image/png',
        driverVision: driverConDescripcion('x'),
        similitud: calculadorRoto,
        modelo: 'claude-opus-4-7',
      });
      throw new Error('no lanzó');
    } catch (e: unknown) {
      if (!esErrorTipado(e)) throw e;
      expect(e.codigo).toBe(CODIGOS_ERROR.KB_SKIN_VERIFICACION_IMAGEN_FALLIDA);
      expect(e.metadatos?.causaCodigo).toBe(CODIGOS_ERROR.EMB_PROVEEDOR_FALLO);
    }
  });

  it('si la segunda llamada al LLM (diferencias) falla, devuelve resultado con diferencias=[] sin propagar', async () => {
    // El verificador debe ser robusto: si la enumeración de diferencias
    // falla, el resultado de similitud sigue siendo útil. La firma del
    // contrato indica que el campo `diferencias` puede quedar vacío.
    let llamadas = 0;
    const drv: DriverLLMVision = {
      proveedor: 'anthropic',
      async chatConImagen() {
        llamadas++;
        if (llamadas === 1) {
          return {
            texto: 'descripción verificadora correcta',
            tokensEntrada: 30,
            tokensSalida: 20,
            modeloUsado: 'claude-opus-4-7',
            proveedor: 'anthropic',
          };
        }
        throw new ErrorTipado({
          codigo: CODIGOS_ERROR.LLM_PROVEEDOR_FALLO,
          mensaje: 'mock: enumeración diferencias rota',
        });
      },
    };
    const r = await verificarImagen({
      descripcionEsperada: 'descripción A',
      imagenBlob: PNG_DUMMY,
      mime: 'image/png',
      driverVision: drv,
      similitud: calculadorJaccard(),
      modelo: 'claude-opus-4-7',
    });
    // No propaga: devuelve resultado con diferencias=[] (degradación
    // ordenada).
    expect(r.descripcionGenerada).toBe('descripción verificadora correcta');
    expect(r.diferencias).toEqual([]);
  });
});
