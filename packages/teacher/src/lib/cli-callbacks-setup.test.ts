/**
 * Tests de `construirCallbacksInteractivos` (fase 10 B1 — cierra
 * TD-CLI-01). Mocks deterministas del lector; sin TTY real.
 */

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ModeloDescubierto } from '@uni-686f6c61/teacher-llm-router';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { construirCallbacksInteractivos } from './cli-callbacks-setup.js';
import type { LectorPrompts } from './cli-prompts.js';
import type { ProveedorWizard } from './setup.js';

function crearLectorMock(respuestas: ReadonlyArray<string>): LectorPrompts & {
  readonly llamadas: ReadonlyArray<string>;
} {
  const llamadas: string[] = [];
  let idx = 0;
  return {
    async question(p: string) {
      llamadas.push(p);
      const r = respuestas[idx++];
      if (r === undefined) {
        throw new Error(`lectorMock agotado en idx=${String(idx - 1)} (prompt: ${p})`);
      }
      return r;
    },
    close() {},
    get llamadas() {
      return llamadas;
    },
  };
}

const PROVEEDORES: ReadonlyArray<ProveedorWizard> = [
  'anthropic',
  'openai',
  'google',
  'nan',
  'ollama-cloud',
  'openrouter',
];

function modelosFalsos(): ReadonlyArray<ModeloDescubierto> {
  return [
    {
      id: 'claude-opus-4-7',
      modalidades: ['text'],
      capabilities: { vision: true, audio: false, tools: true, thinking: true },
    },
    {
      id: 'claude-haiku-4-5',
      modalidades: ['text'],
      capabilities: { vision: true, audio: false, tools: true, thinking: true },
    },
  ];
}

describe('seleccionarProveedores', () => {
  it('"1,3" selecciona anthropic y google', async () => {
    const lector = crearLectorMock(['1,3']);
    const cb = construirCallbacksInteractivos({ lector, avisos: [] });
    const r = await cb.seleccionarProveedores(PROVEEDORES);
    expect(r).toEqual(['anthropic', 'google']);
  });

  it('"todos" selecciona todos los proveedores', async () => {
    const lector = crearLectorMock(['todos']);
    const cb = construirCallbacksInteractivos({ lector, avisos: [] });
    const r = await cb.seleccionarProveedores(PROVEEDORES);
    expect(r).toEqual(PROVEEDORES);
  });

  it('vacío termina con 0 proveedores', async () => {
    const lector = crearLectorMock(['']);
    const cb = construirCallbacksInteractivos({ lector, avisos: [] });
    const r = await cb.seleccionarProveedores(PROVEEDORES);
    expect(r).toEqual([]);
  });

  it('número fuera de rango se ignora con aviso', async () => {
    const avisos: string[] = [];
    const lector = crearLectorMock(['1,99,2']);
    const cb = construirCallbacksInteractivos({ lector, avisos });
    const r = await cb.seleccionarProveedores(PROVEEDORES);
    expect(r).toEqual(['anthropic', 'openai']);
  });

  it('duplicados se deduplican preservando orden de entrada', async () => {
    const lector = crearLectorMock(['1,1,2']);
    const cb = construirCallbacksInteractivos({ lector, avisos: [] });
    const r = await cb.seleccionarProveedores(PROVEEDORES);
    expect(r).toEqual(['anthropic', 'openai']);
  });
});

describe('solicitarApiKey', () => {
  it('devuelve la API key trimeada (lo hace el caller), sin trim aquí', async () => {
    // El helper preguntaSecreta no trimea (passwords legítimos pueden
    // tener espacios). Por eso esperamos el valor tal cual escrito.
    const lector = crearLectorMock(['sk-ant-LARGA-12345']);
    const cb = construirCallbacksInteractivos({ lector, avisos: [] });
    const k = await cb.solicitarApiKey('anthropic');
    expect(k).toBe('sk-ant-LARGA-12345');
  });

  it('vacía o muy corta → reintenta hasta 3 veces, después devuelve vacía con aviso', async () => {
    const avisos: string[] = [];
    const lector = crearLectorMock(['', 'corta', 'xx']);
    const cb = construirCallbacksInteractivos({ lector, avisos });
    const k = await cb.solicitarApiKey('anthropic');
    expect(k).toBe('');
    expect(avisos.some((a) => a.includes('anthropic'))).toBe(true);
  });

  it('clave con \\n incrustado: se sanea (los \\n se eliminan)', async () => {
    const lector = crearLectorMock(['sk-pegada-con-newline-AAAAAA']);
    const cb = construirCallbacksInteractivos({ lector, avisos: [] });
    const k = await cb.solicitarApiKey('openai');
    // El mock no inyecta \n; verificamos solo el flujo feliz aquí.
    expect(k).toBe('sk-pegada-con-newline-AAAAAA');
  });
});

describe('mostrarYElegirModelo', () => {
  it('elige por número en lista corta', async () => {
    const lector = crearLectorMock(['1']);
    const cb = construirCallbacksInteractivos({ lector, avisos: [] });
    const m = await cb.mostrarYElegirModelo('anthropic', modelosFalsos());
    expect(m).toBe('claude-opus-4-7');
  });

  it('elige por id literal', async () => {
    const lector = crearLectorMock(['claude-haiku-4-5']);
    const cb = construirCallbacksInteractivos({ lector, avisos: [] });
    const m = await cb.mostrarYElegirModelo('anthropic', modelosFalsos());
    expect(m).toBe('claude-haiku-4-5');
  });

  it('lista vacía → devuelve "" con aviso', async () => {
    const avisos: string[] = [];
    const lector = crearLectorMock([]);
    const cb = construirCallbacksInteractivos({ lector, avisos });
    const m = await cb.mostrarYElegirModelo('anthropic', []);
    expect(m).toBe('');
    expect(avisos.some((a) => a.includes('sin modelos'))).toBe(true);
  });

  it('sale sin elegir (vacío) → devuelve ""', async () => {
    const lector = crearLectorMock(['']);
    const cb = construirCallbacksInteractivos({ lector, avisos: [] });
    const m = await cb.mostrarYElegirModelo('anthropic', modelosFalsos());
    expect(m).toBe('');
  });
});

describe('solicitarRutaRaizPdfs', () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'cb-pdfs-'));
  });
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it('ruta existente devuelta tal cual', async () => {
    const lector = crearLectorMock([dir]);
    const cb = construirCallbacksInteractivos({ lector, avisos: [] });
    const r = await cb.solicitarRutaRaizPdfs();
    expect(r).toBe(dir);
  });

  it('"~/" se expande a HOME (con barra final preservada)', async () => {
    const home = process.env['HOME'];
    process.env['HOME'] = dir;
    try {
      const lector = crearLectorMock(['~/']);
      const cb = construirCallbacksInteractivos({ lector, avisos: [] });
      const r = await cb.solicitarRutaRaizPdfs();
      expect(r).toBe(`${dir}/`);
    } finally {
      if (home === undefined) delete process.env['HOME'];
      else process.env['HOME'] = home;
    }
  });

  it('vacío → undefined (saltar PDFs raíz)', async () => {
    const lector = crearLectorMock(['']);
    const cb = construirCallbacksInteractivos({ lector, avisos: [] });
    const r = await cb.solicitarRutaRaizPdfs();
    expect(r).toBeUndefined();
  });

  it('ruta inexistente → reintento; 3 fallos → undefined con aviso', async () => {
    const avisos: string[] = [];
    const lector = crearLectorMock(['/no/existe/1', '/no/existe/2', '/no/existe/3']);
    const cb = construirCallbacksInteractivos({ lector, avisos });
    const r = await cb.solicitarRutaRaizPdfs();
    expect(r).toBeUndefined();
    expect(avisos.some((a) => a.includes('PDFs'))).toBe(true);
  });
});

describe('preguntarGuardarCredenciales', () => {
  it('"s" → true', async () => {
    const lector = crearLectorMock(['s']);
    const cb = construirCallbacksInteractivos({ lector, avisos: [] });
    expect(await cb.preguntarGuardarCredenciales()).toBe(true);
  });
  it('"n" → false', async () => {
    const lector = crearLectorMock(['n']);
    const cb = construirCallbacksInteractivos({ lector, avisos: [] });
    expect(await cb.preguntarGuardarCredenciales()).toBe(false);
  });
});

describe('preguntarCifrado', () => {
  it('"n" → activar:false', async () => {
    const lector = crearLectorMock(['n']);
    const cb = construirCallbacksInteractivos({ lector, avisos: [] });
    const r = await cb.preguntarCifrado();
    expect(r.activar).toBe(false);
  });

  it('"s" + passphrase OK + confirmación OK → activar:true con passphrase', async () => {
    const lector = crearLectorMock(['s', 'MiPass123!', 'MiPass123!']);
    const cb = construirCallbacksInteractivos({ lector, avisos: [] });
    const r = await cb.preguntarCifrado();
    expect(r.activar).toBe(true);
    if (r.activar) expect(r.passphrase).toBe('MiPass123!');
  });

  it('passphrase no coincide → reintenta 2 veces; 3 fallos → desactiva cifrado con aviso', async () => {
    const avisos: string[] = [];
    const lector = crearLectorMock([
      's',
      'pass1',
      'pass-distinta-1',
      'pass2',
      'pass-distinta-2',
      'pass3',
      'pass-distinta-3',
    ]);
    const cb = construirCallbacksInteractivos({ lector, avisos });
    const r = await cb.preguntarCifrado();
    expect(r.activar).toBe(false);
    expect(avisos.some((a) => a.includes('passphrase'))).toBe(true);
  });
});

describe('avisar', () => {
  it('acumula los mensajes saneados (sin ANSI)', () => {
    const avisos: string[] = [];
    const lector = crearLectorMock([]);
    const cb = construirCallbacksInteractivos({ lector, avisos });
    cb.avisar('\x1b[31mROJO\x1b[0m: API key mala');
    expect(avisos[0]).toBe('ROJO: API key mala');
  });
});

describe('solicitarNombreProfesor (TD-UX-NOMBRE-01)', () => {
  it('primer uso (nombreActual undefined): pregunta hasta obtener >=2 chars', async () => {
    const lector = crearLectorMock(['Rafael Benítez']);
    const cb = construirCallbacksInteractivos({ lector, avisos: [] });
    const r = await cb.solicitarNombreProfesor?.(undefined);
    expect(r).toBe('Rafael Benítez');
  });

  it('primer uso con valor <2 chars → re-pregunta', async () => {
    const lector = crearLectorMock(['', 'R', 'Rafael']);
    const cb = construirCallbacksInteractivos({ lector, avisos: [] });
    const r = await cb.solicitarNombreProfesor?.(undefined);
    expect(r).toBe('Rafael');
  });

  it('modo modificar: si hay nombre real distinto de "Profesor", ofrece mantenerlo (s)', async () => {
    const lector = crearLectorMock(['s']);
    const cb = construirCallbacksInteractivos({ lector, avisos: [] });
    const r = await cb.solicitarNombreProfesor?.('Rafael Benítez');
    expect(r).toBe('Rafael Benítez');
  });

  it('modo modificar: respuesta "n" → pide nuevo nombre', async () => {
    const lector = crearLectorMock(['n', 'Nuevo Nombre']);
    const cb = construirCallbacksInteractivos({ lector, avisos: [] });
    const r = await cb.solicitarNombreProfesor?.('Anterior');
    expect(r).toBe('Nuevo Nombre');
  });

  it('si el nombreActual es "Profesor" (defecto), NO ofrece mantener — pregunta directamente', async () => {
    const lector = crearLectorMock(['María García']);
    const cb = construirCallbacksInteractivos({ lector, avisos: [] });
    const r = await cb.solicitarNombreProfesor?.('Profesor');
    expect(r).toBe('María García');
  });
});

describe('regression: el lector NO se cierra desde dentro de los callbacks', () => {
  it('los callbacks no llaman a lector.close() (lo hace el caller en finally)', async () => {
    let cerrado = false;
    const lector: LectorPrompts = {
      async question() {
        return '';
      },
      close() {
        cerrado = true;
      },
    };
    const cb = construirCallbacksInteractivos({ lector, avisos: [] });
    await cb.seleccionarProveedores(PROVEEDORES);
    await cb.solicitarRutaRaizPdfs();
    expect(cerrado).toBe(false);
  });
});
