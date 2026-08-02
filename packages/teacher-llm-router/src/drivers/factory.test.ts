import { ErrorTipado } from '@uni-686f6c61/core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { crearDriver } from './factory.js';

describe('crearDriver (factory)', () => {
  const envAnterior = process.env['TEACHER_DRIVERS_MOCK'];
  const envLegacyAnterior = process.env['UNI_686F6C61_DRIVERS_MOCK'];
  const envMockAnterior = process.env['UNI_MOCK_MODE'];
  const envCiAnterior = process.env['CI'];
  const envNodeEnvAnterior = process.env['NODE_ENV'];

  afterEach(() => {
    const restaurar = (clave: string, valor: string | undefined): void => {
      if (valor === undefined) {
        delete process.env[clave];
      } else {
        process.env[clave] = valor;
      }
    };
    restaurar('TEACHER_DRIVERS_MOCK', envAnterior);
    restaurar('UNI_686F6C61_DRIVERS_MOCK', envLegacyAnterior);
    restaurar('UNI_MOCK_MODE', envMockAnterior);
    restaurar('CI', envCiAnterior);
    restaurar('NODE_ENV', envNodeEnvAnterior);
  });

  it('devuelve un driver mock cuando mock=true para cada proveedor', () => {
    for (const proveedor of [
      'anthropic',
      'openai',
      'google',
      'nan',
      'ollama-local',
      'ollama-cloud',
      'openrouter',
    ] as const) {
      const d = crearDriver({ proveedor, mock: true });
      expect(d.proveedor).toBe(proveedor);
    }
  });

  it('activa el modo mock con env var TEACHER_DRIVERS_MOCK=1', () => {
    process.env['TEACHER_DRIVERS_MOCK'] = '1';
    process.env['NODE_ENV'] = 'test';
    const d = crearDriver({ proveedor: 'anthropic' });
    expect(d.proveedor).toBe('anthropic');
  });

  it('los drivers mock devuelven respuesta sin tocar red', async () => {
    const d = crearDriver({ proveedor: 'openai', mock: true });
    const r = await d.chat({
      modelo: 'gpt-5.5',
      mensajes: [{ rol: 'user', contenido: 'ping' }],
    });
    expect(typeof r.texto).toBe('string');
    expect(r.texto).toContain('[mock:');
  });
});

// SF1-01 (TM1-03): doble llave del modo mock para impedir su activación
// accidental en producción.
describe('crearDriver — doble llave UNI_MOCK_MODE (SF1-01)', () => {
  const claves = [
    'TEACHER_DRIVERS_MOCK',
    'UNI_686F6C61_DRIVERS_MOCK',
    'UNI_MOCK_MODE',
    'CI',
    'NODE_ENV',
  ];
  const anteriores = new Map<string, string | undefined>();

  beforeEach(() => {
    for (const c of claves) {
      anteriores.set(c, process.env[c]);
      delete process.env[c];
    }
  });
  afterEach(() => {
    for (const c of claves) {
      const v = anteriores.get(c);
      if (v === undefined) {
        delete process.env[c];
      } else {
        process.env[c] = v;
      }
    }
  });

  it('UNI_MOCK_MODE=1 + NODE_ENV=test → mock OK', () => {
    process.env['UNI_MOCK_MODE'] = '1';
    process.env['NODE_ENV'] = 'test';
    const d = crearDriver({ proveedor: 'anthropic' });
    expect(d.proveedor).toBe('anthropic');
    // Llamada al mock no toca red ni claves.
  });

  it('UNI_MOCK_MODE=1 + CI=true → mock OK', () => {
    process.env['UNI_MOCK_MODE'] = '1';
    process.env['CI'] = 'true';
    const d = crearDriver({ proveedor: 'anthropic' });
    expect(d.proveedor).toBe('anthropic');
  });

  it('UNI_MOCK_MODE=1 SOLO (NODE_ENV=production) → MOCK_MODE_FORBIDDEN_IN_PRODUCTION', () => {
    process.env['UNI_MOCK_MODE'] = '1';
    process.env['NODE_ENV'] = 'production';
    expect(() => crearDriver({ proveedor: 'anthropic' })).toThrowError(ErrorTipado);
    try {
      crearDriver({ proveedor: 'anthropic' });
    } catch (e: unknown) {
      if (e instanceof ErrorTipado) {
        expect(e.codigo).toBe('MOCK_MODE_FORBIDDEN_IN_PRODUCTION');
      }
    }
  });

  it('UNI_MOCK_MODE=1 SOLO (NODE_ENV ausente, sin CI) → MOCK_MODE_FORBIDDEN_IN_PRODUCTION', () => {
    process.env['UNI_MOCK_MODE'] = '1';
    expect(() => crearDriver({ proveedor: 'anthropic' })).toThrowError(ErrorTipado);
  });

  it('mock=true explícito sigue funcionando incluso en producción (caller intencional)', () => {
    process.env['NODE_ENV'] = 'production';
    // Pasar `mock: true` programáticamente refleja una decisión consciente
    // del caller (tests dentro del paquete, herramientas internas).
    const d = crearDriver({ proveedor: 'anthropic', mock: true });
    expect(d.proveedor).toBe('anthropic');
  });
});

describe('crearDriver real (fail-fast sin env vars)', () => {
  const llaves = ['ANTHROPIC_API_KEY', 'OPENAI_API_KEY', 'GOOGLE_API_KEY', 'OPENROUTER_API_KEY'];
  const anteriores = new Map<string, string | undefined>();

  beforeEach(() => {
    for (const k of llaves) {
      anteriores.set(k, process.env[k]);
      delete process.env[k];
    }
    delete process.env['TEACHER_DRIVERS_MOCK'];
    delete process.env['UNI_686F6C61_DRIVERS_MOCK'];
  });
  afterEach(() => {
    for (const k of llaves) {
      const v = anteriores.get(k);
      if (v === undefined) {
        delete process.env[k];
      } else {
        process.env[k] = v;
      }
    }
  });

  it('Anthropic real lanza MISSING_API_KEY al primer chat sin ANTHROPIC_API_KEY', async () => {
    const d = crearDriver({ proveedor: 'anthropic' });
    await expect(
      d.chat({ modelo: 'claude-opus-4-7', mensajes: [{ rol: 'user', contenido: 'x' }] }),
    ).rejects.toBeInstanceOf(ErrorTipado);
  });

  it('OpenAI real lanza MISSING_API_KEY al primer chat sin OPENAI_API_KEY', async () => {
    const d = crearDriver({ proveedor: 'openai' });
    await expect(
      d.chat({ modelo: 'gpt-5.5', mensajes: [{ rol: 'user', contenido: 'x' }] }),
    ).rejects.toBeInstanceOf(ErrorTipado);
  });

  it('Google real lanza MISSING_API_KEY al primer chat sin GOOGLE_API_KEY', async () => {
    const d = crearDriver({ proveedor: 'google' });
    await expect(
      d.chat({ modelo: 'gemini-3.1-pro', mensajes: [{ rol: 'user', contenido: 'x' }] }),
    ).rejects.toBeInstanceOf(ErrorTipado);
  });
});

describe('crearDriver — opciones Ollama', () => {
  const claves = ['OLLAMA_API_KEY', 'OLLAMA_THINK', 'UNI_ALLOW_REMOTE_OLLAMA'];
  const anteriores = new Map<string, string | undefined>();

  beforeEach(() => {
    for (const k of claves) {
      anteriores.set(k, process.env[k]);
      delete process.env[k];
    }
  });

  afterEach(() => {
    for (const k of claves) {
      const v = anteriores.get(k);
      if (v === undefined) {
        delete process.env[k];
      } else {
        process.env[k] = v;
      }
    }
  });

  it('propaga OLLAMA_THINK=0 como think=false al driver Ollama', async () => {
    let cuerpoCapturado: unknown;
    process.env['OLLAMA_API_KEY'] = 'ollama-test-key';
    process.env['OLLAMA_THINK'] = '0';
    process.env['UNI_ALLOW_REMOTE_OLLAMA'] = '1';
    const fetch = (async (_url: string | URL | Request, init?: RequestInit) => {
      cuerpoCapturado = JSON.parse(String(init?.body ?? '{}'));
      return {
        ok: true,
        status: 200,
        async json() {
          return { message: { content: '{"ok":true}' } };
        },
      } as Response;
    }) as typeof globalThis.fetch;

    const d = crearDriver({
      proveedor: 'ollama-cloud',
      baseUrl: 'https://ollama.com',
      fetch,
    });
    await d.chat({ modelo: 'kimi-k2.6:cloud', mensajes: [{ rol: 'user', contenido: 'json' }] });

    expect(cuerpoCapturado).toMatchObject({ think: false });
  });

  it('ollama-cloud usa https://ollama.com y think=false por defecto', async () => {
    let urlCapturada = '';
    let cuerpoCapturado: unknown;
    process.env['OLLAMA_API_KEY'] = 'ollama-test-key';
    const fetch = (async (url: string | URL | Request, init?: RequestInit) => {
      urlCapturada = String(url);
      cuerpoCapturado = JSON.parse(String(init?.body ?? '{}'));
      return {
        ok: true,
        status: 200,
        async json() {
          return { message: { content: '{"ok":true}' } };
        },
      } as Response;
    }) as typeof globalThis.fetch;

    const d = crearDriver({
      proveedor: 'ollama-cloud',
      fetch,
    });
    await d.chat({ modelo: 'kimi-k2.6:cloud', mensajes: [{ rol: 'user', contenido: 'json' }] });

    expect(urlCapturada).toBe('https://ollama.com/api/chat');
    expect(cuerpoCapturado).toMatchObject({ think: false });
  });
});

// SF1-06: cualquier error que cruce el borde de la factory debe ser
// `ErrorTipado`. Antes el `default` del switch lanzaba `Error` plano.
describe('crearDriver — proveedor desconocido (SF1-06)', () => {
  it('lanza ErrorTipado con código LLM_PROVEEDOR_DESCONOCIDO', () => {
    // Forzamos el caso del default sorteando el tipado del compilador:
    // en producción el `never` impide llegar aquí, pero un caller en
    // JavaScript (o config corrupta) puede colarlo. El error debe ser
    // tipado igualmente.
    const opcionesIlegales = { proveedor: 'inventado' } as unknown as Parameters<
      typeof crearDriver
    >[0];
    expect(() => crearDriver(opcionesIlegales)).toThrow(ErrorTipado);
    try {
      crearDriver(opcionesIlegales);
    } catch (e: unknown) {
      expect(e).toBeInstanceOf(ErrorTipado);
      expect(e).toBeInstanceOf(Error);
      if (e instanceof ErrorTipado) {
        expect(e.codigo).toBe('LLM_PROVEEDOR_DESCONOCIDO');
        expect(e.metadatos['proveedor']).toBe('inventado');
      }
    }
  });
});
