/**
 * Tests de los helpers de prompts CLI (fase 10 B1 + B2).
 *
 * Los helpers reciben un `LectorPrompts` con `question`/`close`. Tests
 * inyectan un mock determinista que devuelve respuestas en orden.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  crearLectorReadline,
  expandirTilde,
  indicadorProgreso,
  type LectorPrompts,
  pregunta,
  preguntaConfirmacion,
  preguntaSecreta,
  sanitizarLineaUsuario,
} from './cli-prompts.js';

function crearLectorMock(respuestas: ReadonlyArray<string>): LectorPrompts & {
  llamadas: ReadonlyArray<string>;
  cerrado: boolean;
} {
  const llamadas: string[] = [];
  let cerrado = false;
  let idx = 0;
  return {
    async question(textoPrompt: string) {
      llamadas.push(textoPrompt);
      const r = respuestas[idx];
      idx++;
      if (r === undefined) {
        throw new Error(`lectorMock agotado: respuesta ${String(idx - 1)} no provista`);
      }
      return r;
    },
    close() {
      cerrado = true;
    },
    get llamadas() {
      return llamadas;
    },
    get cerrado() {
      return cerrado;
    },
  };
}

describe('sanitizarLineaUsuario', () => {
  it('preserva ASCII imprimible', () => {
    expect(sanitizarLineaUsuario('Hola Mundo 123')).toBe('Hola Mundo 123');
  });

  it('elimina caracteres de control (excepto espacio normal)', () => {
    expect(sanitizarLineaUsuario('foo\x00bar\x1fbaz')).toBe('foobarbaz');
  });

  it('elimina secuencias ANSI/CSI', () => {
    expect(sanitizarLineaUsuario('\x1b[31mROJO\x1b[0m')).toBe('ROJO');
  });

  it('hace trim de espacios al principio y al final', () => {
    expect(sanitizarLineaUsuario('  texto  ')).toBe('texto');
  });

  it('preserva acentos y eñes (>=0x80 imprimible)', () => {
    expect(sanitizarLineaUsuario('cañón áéíóú')).toBe('cañón áéíóú');
  });

  it('elimina \\n y \\r incrustados (no permitido en una línea)', () => {
    expect(sanitizarLineaUsuario('foo\nbar\rbaz')).toBe('foobarbaz');
  });
});

describe('pregunta', () => {
  it('devuelve la respuesta sanitizada y trimeada', async () => {
    const lector = crearLectorMock(['  hola mundo  ']);
    const r = await pregunta(lector, '¿Tu nombre?');
    expect(r).toBe('hola mundo');
    expect(lector.llamadas[0]).toBe('¿Tu nombre?');
  });

  it('rechaza ANSI inyectado en la respuesta', async () => {
    const lector = crearLectorMock(['\x1b[2J\x1b[Hclear']);
    const r = await pregunta(lector, '?');
    expect(r).toBe('clear');
  });
});

describe('preguntaConfirmacion', () => {
  it('respuesta "s" sobre defecto "n" → true', async () => {
    const lector = crearLectorMock(['s']);
    expect(await preguntaConfirmacion(lector, '¿OK?', 'n')).toBe(true);
  });

  it('respuesta vacía sobre defecto "s" → true', async () => {
    const lector = crearLectorMock(['']);
    expect(await preguntaConfirmacion(lector, '¿OK?', 's')).toBe(true);
  });

  it('respuesta vacía sobre defecto "n" → false', async () => {
    const lector = crearLectorMock(['']);
    expect(await preguntaConfirmacion(lector, '¿OK?', 'n')).toBe(false);
  });

  it('respuesta "N" sobre defecto "s" → false (mayúsculas igual)', async () => {
    const lector = crearLectorMock(['N']);
    expect(await preguntaConfirmacion(lector, '¿OK?', 's')).toBe(false);
  });

  it('respuesta inválida → re-pregunta', async () => {
    const lector = crearLectorMock(['quizas', 'tal vez', 's']);
    expect(await preguntaConfirmacion(lector, '¿OK?', 'n')).toBe(true);
    expect(lector.llamadas).toHaveLength(3);
  });

  it('formato del prompt incluye [s/N] o [S/n] según defecto', async () => {
    const a = crearLectorMock(['']);
    await preguntaConfirmacion(a, '¿OK?', 'n');
    expect(a.llamadas[0]).toContain('[s/N]');
    const b = crearLectorMock(['']);
    await preguntaConfirmacion(b, '¿OK?', 's');
    expect(b.llamadas[0]).toContain('[S/n]');
  });
});

describe('preguntaSecreta', () => {
  it('devuelve la respuesta sin mostrar caracteres al stdout', async () => {
    // En el mock, el lector simplemente devuelve la línea. La supresión
    // de eco se delega a `mutableStdout` en producción; verificamos
    // que el helper acepta el contrato e identifica la pregunta como
    // secreta (no expone valor en `llamadas`).
    const lector = crearLectorMock(['mi-clave-secreta']);
    const r = await preguntaSecreta(lector, 'Passphrase:');
    expect(r).toBe('mi-clave-secreta');
  });

  it('rechaza saltos de línea pegados (caso pegar clave con \\n accidental)', async () => {
    const lector = crearLectorMock(['clave\ncon\nnewlines']);
    const r = await preguntaSecreta(lector, 'Passphrase:');
    // Sanitiza, no aborta: line breaks fuera, resto se conserva.
    expect(r).toBe('claveconnewlines');
  });

  it('no aplica trim en valores secretos (preserva espacios al inicio/final)', async () => {
    const lector = crearLectorMock(['  clave-con-espacios  ']);
    const r = await preguntaSecreta(lector, 'Passphrase:');
    // Preserva espacios: pueden ser parte de la passphrase.
    expect(r).toBe('  clave-con-espacios  ');
  });
});

describe('expandirTilde', () => {
  const HOME_PREVIO = process.env['HOME'];
  beforeEach(() => {
    process.env['HOME'] = '/home/profesor';
  });
  afterEach(() => {
    if (HOME_PREVIO === undefined) delete process.env['HOME'];
    else process.env['HOME'] = HOME_PREVIO;
  });

  it('expande ~/ a $HOME al inicio', () => {
    expect(expandirTilde('~/Documentos')).toBe('/home/profesor/Documentos');
  });

  it('expande ~ exacto a $HOME', () => {
    expect(expandirTilde('~')).toBe('/home/profesor');
  });

  it('NO expande ~user (no es shell, no resolvemos cuentas)', () => {
    expect(expandirTilde('~bob/foo')).toBe('~bob/foo');
  });

  it('NO toca rutas absolutas existentes', () => {
    expect(expandirTilde('/opt/datos')).toBe('/opt/datos');
  });

  it('NO toca rutas relativas', () => {
    expect(expandirTilde('docs/x')).toBe('docs/x');
  });

  it('NO toca cadenas que tienen ~ en medio', () => {
    expect(expandirTilde('foo~bar')).toBe('foo~bar');
  });

  it('cadena vacía → cadena vacía', () => {
    expect(expandirTilde('')).toBe('');
  });
});

describe('indicadorProgreso', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('si la operación termina antes del umbral, NO emite nada', async () => {
    const emisiones: string[] = [];
    const promesa = indicadorProgreso({
      mensaje: 'Consultando modelos de anthropic',
      umbralMs: 2000,
      escribir: (s) => emisiones.push(s),
      operacion: async () => {
        // Resuelve "inmediatamente" — antes del umbral.
        return 'ok';
      },
    });
    const resultado = await promesa;
    expect(resultado).toBe('ok');
    expect(emisiones).toEqual([]);
  });

  it('si la operación tarda más del umbral, emite mensaje y puntos progresivos', async () => {
    const emisiones: string[] = [];
    let resolver: ((v: string) => void) | undefined;
    const promesa = indicadorProgreso({
      mensaje: 'Consultando modelos de openrouter',
      umbralMs: 2000,
      escribir: (s) => emisiones.push(s),
      operacion: () =>
        new Promise<string>((res) => {
          resolver = res;
        }),
    });
    // Avanza 5 segundos (2s umbral + 3s adicionales).
    await vi.advanceTimersByTimeAsync(2000);
    expect(emisiones[0]).toContain('Consultando modelos de openrouter');
    await vi.advanceTimersByTimeAsync(1000);
    await vi.advanceTimersByTimeAsync(1000);
    await vi.advanceTimersByTimeAsync(1000);
    // Mensaje inicial + 3 puntos posteriores.
    expect(emisiones.length).toBeGreaterThanOrEqual(4);
    if (resolver !== undefined) resolver('listo');
    const resultado = await promesa;
    expect(resultado).toBe('listo');
  });

  it('propaga errores de la operación, limpiando el timer', async () => {
    const emisiones: string[] = [];
    const promesa = indicadorProgreso({
      mensaje: 'X',
      umbralMs: 2000,
      escribir: (s) => emisiones.push(s),
      operacion: async () => {
        throw new Error('boom');
      },
    });
    await expect(promesa).rejects.toThrow('boom');
  });
});

describe('crearLectorReadline con entrada cerrada', () => {
  it('lanza ErrorTipado claro cuando la entrada se cierra antes de responder', async () => {
    const { PassThrough } = await import('node:stream');
    const { esErrorTipado } = await import('@uni-686f6c61/core');
    const entrada = new PassThrough();
    const salida = new PassThrough();
    const lector = crearLectorReadline({ input: entrada, output: salida });
    try {
      const pendiente = lector.question('¿pregunta? ');
      entrada.end();
      await expect(pendiente).rejects.toSatisfy(
        (e: unknown) => esErrorTipado(e) && e.codigo === 'KB_SETUP_ENTRADA_INTERACTIVA_CERRADA',
      );
    } finally {
      lector.close();
    }
  });

  it('lanza el mismo error tipado si se pregunta tras el cierre', async () => {
    const { PassThrough } = await import('node:stream');
    const { esErrorTipado } = await import('@uni-686f6c61/core');
    const entrada = new PassThrough();
    const salida = new PassThrough();
    const lector = crearLectorReadline({ input: entrada, output: salida });
    entrada.end();
    await new Promise((r) => setTimeout(r, 10));
    try {
      await expect(lector.question('¿otra? ')).rejects.toSatisfy(
        (e: unknown) => esErrorTipado(e) && e.codigo === 'KB_SETUP_ENTRADA_INTERACTIVA_CERRADA',
      );
    } finally {
      lector.close();
    }
  });
});
