/**
 * Tests del verificador de fidelidad al linaje (plan calidad 2026-06):
 * el material debe sostenerse en los fragmentos del temario que lo
 * alimentaron; el juez emite OK/KO por observación.
 */
import type { ChatArgs, DriverLLM, RespuestaLLM } from '@uni-686f6c61/teacher-llm-router';
import { describe, expect, it } from 'vitest';
import { verificarFidelidad } from './fidelidad.js';

function juez(respuesta: object): DriverLLM {
  return {
    proveedor: 'openai',
    async chat(args: ChatArgs): Promise<RespuestaLLM> {
      return {
        texto: JSON.stringify(respuesta),
        tokensEntrada: 10,
        tokensSalida: 20,
        modeloUsado: args.modelo,
        proveedor: 'openai',
      };
    },
  };
}

const LINAJE = [{ tema: 'Tema 4', pagina: 9, parrafo: 1, chunk: 'c1' }];
const FUENTES = new Map([
  ['c1', 'Un sistema distribuido es un conjunto de componentes autónomos.'],
]);

describe('verificarFidelidad', () => {
  it('devuelve OK cuando el juez confirma que el material se sostiene en la fuente', async () => {
    const r = await verificarFidelidad({
      markdown: '# Caso\nUn sistema distribuido tiene componentes autónomos.',
      linaje: LINAJE,
      textosFuente: FUENTES,
      driver: juez({ fiel: true, observaciones: [] }),
      modelo: 'j',
      timeoutMs: 30_000,
    });
    expect(r.fiel).toBe(true);
    expect(r.observaciones).toHaveLength(0);
  });

  it('devuelve KO con observaciones cuando el material afirma lo que la fuente no dice', async () => {
    const r = await verificarFidelidad({
      markdown: '# Caso\nLos sistemas distribuidos fueron inventados en 1492.',
      linaje: LINAJE,
      textosFuente: FUENTES,
      driver: juez({
        fiel: false,
        observaciones: [
          { afirmacion: 'inventados en 1492', veredicto: 'KO', motivo: 'la fuente no lo dice' },
        ],
      }),
      modelo: 'j',
      timeoutMs: 30_000,
    });
    expect(r.fiel).toBe(false);
    expect(r.observaciones[0]?.veredicto).toBe('KO');
  });

  it('el prompt del juez incluye los textos de los fragmentos del linaje', async () => {
    let promptCapturado = '';
    const driver: DriverLLM = {
      proveedor: 'openai',
      async chat(args: ChatArgs): Promise<RespuestaLLM> {
        promptCapturado = args.mensajes.map((m) => m.contenido).join('\n');
        return {
          texto: JSON.stringify({ fiel: true, observaciones: [] }),
          tokensEntrada: 1,
          tokensSalida: 1,
          modeloUsado: args.modelo,
          proveedor: 'openai',
        };
      },
    };
    await verificarFidelidad({
      markdown: '# X',
      linaje: LINAJE,
      textosFuente: FUENTES,
      driver,
      modelo: 'j',
      timeoutMs: 30_000,
    });
    expect(promptCapturado).toContain('componentes autónomos');
    expect(promptCapturado).toContain('p. 9');
  });
});
