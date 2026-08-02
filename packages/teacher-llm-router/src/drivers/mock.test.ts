import { describe, expect, it } from 'vitest';
import { crearDriverMock } from './mock.js';

describe('crearDriverMock', () => {
  it('reporta el proveedor que se le pasa', () => {
    const d = crearDriverMock('anthropic');
    expect(d.proveedor).toBe('anthropic');
  });

  it('devuelve respuesta determinista para el mismo input', async () => {
    const d = crearDriverMock('openai');
    const args = {
      modelo: 'gpt-5.5',
      mensajes: [{ rol: 'user' as const, contenido: 'hola' }],
    };
    const r1 = await d.chat(args);
    const r2 = await d.chat(args);
    expect(r1.texto).toBe(r2.texto);
    expect(r1.tokensEntrada).toBe(r2.tokensEntrada);
    expect(r1.tokensSalida).toBe(r2.tokensSalida);
  });

  it('produce textos distintos para inputs distintos', async () => {
    const d = crearDriverMock('openai');
    const r1 = await d.chat({ modelo: 'gpt-5.5', mensajes: [{ rol: 'user', contenido: 'a' }] });
    const r2 = await d.chat({ modelo: 'gpt-5.5', mensajes: [{ rol: 'user', contenido: 'b' }] });
    expect(r1.texto).not.toBe(r2.texto);
  });

  it('reporta tokensEntrada y tokensSalida no nulos', async () => {
    const d = crearDriverMock('google');
    const r = await d.chat({
      modelo: 'gemini-3.1-pro',
      mensajes: [{ rol: 'user', contenido: 'qué tal' }],
    });
    expect(r.tokensEntrada).toBeGreaterThan(0);
    expect(r.tokensSalida).toBeGreaterThan(0);
  });

  it('preserva el modelo en modeloUsado', async () => {
    const d = crearDriverMock('ollama-cloud');
    const r = await d.chat({
      modelo: 'qwen3.5:122b-cloud',
      mensajes: [{ rol: 'user', contenido: 'x' }],
    });
    expect(r.modeloUsado).toBe('qwen3.5:122b-cloud');
    expect(r.proveedor).toBe('ollama-cloud');
  });
});
