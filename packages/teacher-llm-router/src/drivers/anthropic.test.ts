import { ErrorTipado } from '@uni-686f6c61/core';
import { describe, expect, it } from 'vitest';
import { type ClienteAnthropic, crearDriverAnthropic } from './anthropic.js';

function clienteFake(opciones: {
  texto?: string;
  inputTokens?: number;
  outputTokens?: number;
  lanzar?: Error;
}): ClienteAnthropic {
  return {
    messages: {
      async create() {
        if (opciones.lanzar !== undefined) {
          throw opciones.lanzar;
        }
        return {
          content: [{ type: 'text', text: opciones.texto ?? 'respuesta-fake' }],
          usage: {
            input_tokens: opciones.inputTokens ?? 10,
            output_tokens: opciones.outputTokens ?? 5,
          },
        };
      },
    },
  };
}

describe('crearDriverAnthropic', () => {
  it('mapea correctamente la respuesta del SDK a RespuestaLLM', async () => {
    const cliente = clienteFake({ texto: 'hola desde claude', inputTokens: 12, outputTokens: 8 });
    const d = crearDriverAnthropic({ cliente });
    const r = await d.chat({
      modelo: 'claude-opus-4-7',
      mensajes: [
        { rol: 'system', contenido: 'eres un asistente' },
        { rol: 'user', contenido: 'hola' },
      ],
    });
    expect(r.texto).toBe('hola desde claude');
    expect(r.tokensEntrada).toBe(12);
    expect(r.tokensSalida).toBe(8);
    expect(r.modeloUsado).toBe('claude-opus-4-7');
    expect(r.proveedor).toBe('anthropic');
  });

  it('envuelve fallos del SDK en ErrorTipado(LLM_PROVEEDOR_FALLO)', async () => {
    const d = crearDriverAnthropic({ cliente: clienteFake({ lanzar: new Error('boom') }) });
    try {
      await d.chat({
        modelo: 'claude-opus-4-7',
        mensajes: [{ rol: 'user', contenido: 'x' }],
      });
      throw new Error('debió fallar');
    } catch (e: unknown) {
      expect(e).toBeInstanceOf(ErrorTipado);
      if (e instanceof ErrorTipado) {
        expect(e.codigo).toBe('LLM_PROVEEDOR_FALLO');
        expect(e.metadatos['proveedor']).toBe('anthropic');
      }
    }
  });

  it('expone proveedor "anthropic"', () => {
    const d = crearDriverAnthropic({ cliente: clienteFake({}) });
    expect(d.proveedor).toBe('anthropic');
  });

  it('lanza MISSING_API_KEY si ANTHROPIC_API_KEY no está al hacer chat', async () => {
    const original = process.env['ANTHROPIC_API_KEY'];
    delete process.env['ANTHROPIC_API_KEY'];
    try {
      const d = crearDriverAnthropic({ envVar: 'ANTHROPIC_API_KEY' });
      await expect(
        d.chat({ modelo: 'claude-opus-4-7', mensajes: [{ rol: 'user', contenido: 'x' }] }),
      ).rejects.toBeInstanceOf(ErrorTipado);
    } finally {
      if (original !== undefined) {
        process.env['ANTHROPIC_API_KEY'] = original;
      }
    }
  });
});

describe('temperatura deprecada (modelos Claude 4.7+)', () => {
  it('reintenta sin temperature cuando el modelo la rechaza como deprecada', async () => {
    const bodies: Record<string, unknown>[] = [];
    const cliente: ClienteAnthropic = {
      messages: {
        async create(args) {
          bodies.push(args as Record<string, unknown>);
          if (bodies.length === 1) {
            const err = new Error(
              '400 {"type":"error","error":{"type":"invalid_request_error","message":"`temperature` is deprecated for this model."}}',
            ) as Error & { status?: number };
            err.status = 400;
            throw err;
          }
          return {
            content: [{ type: 'text', text: 'ok sin temperatura' }],
            usage: { input_tokens: 1, output_tokens: 1 },
          };
        },
      },
    };
    const d = crearDriverAnthropic({ cliente });
    const r = await d.chat({
      modelo: 'claude-opus-4-7',
      temperatura: 0.2,
      mensajes: [{ rol: 'user', contenido: 'hola' }],
    });
    expect(r.texto).toBe('ok sin temperatura');
    expect(bodies).toHaveLength(2);
    expect(bodies[0]?.['temperature']).toBe(0.2);
    expect(bodies[1]?.['temperature']).toBeUndefined();
  });
});

describe('streaming para salidas largas (SDK lo exige sobre ~16k tokens)', () => {
  it('cuando create exige streaming, reintenta vía stream y devuelve el mensaje final', async () => {
    let creates = 0;
    let streams = 0;
    const cliente: ClienteAnthropic = {
      messages: {
        async create() {
          creates++;
          throw new Error(
            'Streaming is required for operations that may take longer than 10 minutes.',
          );
        },
        stream() {
          streams++;
          return {
            async finalMessage() {
              return {
                content: [{ type: 'text', text: 'respuesta larga vía stream' }],
                usage: { input_tokens: 100, output_tokens: 30000 },
              };
            },
          };
        },
      },
    };
    const d = crearDriverAnthropic({ cliente });
    const r = await d.chat({
      modelo: 'claude-opus-4-7',
      maxTokens: 65536,
      mensajes: [{ rol: 'user', contenido: 'genera un material largo' }],
    });
    expect(creates).toBe(1);
    expect(streams).toBe(1);
    expect(r.texto).toBe('respuesta larga vía stream');
    expect(r.tokensSalida).toBe(30000);
  });
});
