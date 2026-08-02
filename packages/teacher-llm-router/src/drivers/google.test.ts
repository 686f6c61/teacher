import { ErrorTipado } from '@uni-686f6c61/core';
import { describe, expect, it } from 'vitest';
import { type ClienteGoogle, crearDriverGoogle } from './google.js';

function clienteFake(opciones: {
  texto?: string;
  prompt?: number;
  candidates?: number;
  lanzar?: Error;
}): ClienteGoogle {
  return {
    models: {
      async generateContent() {
        if (opciones.lanzar !== undefined) {
          throw opciones.lanzar;
        }
        return {
          text: opciones.texto ?? 'respuesta-gemini',
          usageMetadata: {
            promptTokenCount: opciones.prompt ?? 7,
            candidatesTokenCount: opciones.candidates ?? 3,
          },
        };
      },
    },
  };
}

const lookupPublica = async (): Promise<
  ReadonlyArray<{ readonly address: string; readonly family: 4 }>
> => [{ address: '8.8.8.8', family: 4 }];

describe('crearDriverGoogle', () => {
  it('mapea la respuesta del SDK', async () => {
    const d = crearDriverGoogle({ cliente: clienteFake({ texto: 'hola gemini' }) });
    const r = await d.chat({
      modelo: 'gemini-3.1-pro',
      mensajes: [{ rol: 'user', contenido: 'x' }],
    });
    expect(r.texto).toBe('hola gemini');
    expect(r.tokensEntrada).toBe(7);
    expect(r.tokensSalida).toBe(3);
    expect(r.proveedor).toBe('google');
  });

  it('envuelve fallos en LLM_PROVEEDOR_FALLO', async () => {
    const d = crearDriverGoogle({ cliente: clienteFake({ lanzar: new Error('boom') }) });
    await expect(
      d.chat({ modelo: 'gemini-3.1-pro', mensajes: [{ rol: 'user', contenido: 'x' }] }),
    ).rejects.toBeInstanceOf(ErrorTipado);
  });

  it('usa REST sin instalar @google/genai cuando no se inyecta cliente', async () => {
    let urlRecibida = '';
    let bodyRecibido = '';
    const d = crearDriverGoogle({
      apiKey: 'test-key',
      lookup: lookupPublica,
      fetch: async (url, init) => {
        urlRecibida = String(url);
        bodyRecibido = String(init?.body ?? '');
        return new Response(
          JSON.stringify({
            modelVersion: 'models/gemini-3.1-pro',
            candidates: [{ content: { parts: [{ text: 'respuesta-rest' }] } }],
            usageMetadata: { promptTokenCount: 11, candidatesTokenCount: 5 },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      },
    });
    const r = await d.chat({
      modelo: 'gemini-3.1-pro',
      mensajes: [
        { rol: 'system', contenido: 'Sé preciso.' },
        { rol: 'user', contenido: 'Hola' },
      ],
      maxTokens: 200,
      temperatura: 0.2,
    });
    expect(urlRecibida).toContain('/gemini-3.1-pro:generateContent?key=');
    expect(bodyRecibido).toContain('systemInstruction');
    expect(bodyRecibido).toContain('maxOutputTokens');
    expect(r.texto).toBe('respuesta-rest');
    expect(r.tokensEntrada).toBe(11);
    expect(r.tokensSalida).toBe(5);
    expect(r.modeloUsado).toBe('models/gemini-3.1-pro');
  });
});
