/**
 * Tests del handler `/teacher:setup`. Modo `--no-interactive` es el que
 * cubrimos aquí: el handler recibe `datosNoInteractivo` con todas las
 * decisiones precanonadas y compone los callbacks deterministas para
 * pasárselos a `ejecutarSetup`.
 *
 * El modo interactivo con readline NO se prueba aquí (lo hace el
 * smoke real del Bloque 11).
 */

import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type {
  DescubridorModelos,
  ProveedorDescubribleLlm,
  ResultadoDescubrimiento,
} from '@uni-686f6c61/teacher-llm-router';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { FabricaDescubridor } from '../lib/setup.js';
import { type ArgsSetup, type DatosNoInteractivos, ejecutarSetupHandler } from './setup.js';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function crearDirTemporal(): string {
  return mkdtempSync(join(tmpdir(), 'teacher-cli-setup-cmd-test-'));
}

/**
 * Fábrica mock que entrega modelos sintéticos con capabilities
 * pre-pobladas (vision: true). Simula el comportamiento de
 * descubridores reales como OpenRouter, que entrega capabilities en
 * el endpoint. La fase 10 exige `capabilities.vision === true` para
 * que el wizard no filtre el modelo (ADR-043).
 */
const fabricaOk: FabricaDescubridor = (proveedor): DescubridorModelos => ({
  proveedor,
  listar: async (): Promise<ResultadoDescubrimiento> => ({
    modelos: [
      {
        id: `${proveedor}-modelo-A`,
        modalidades: ['text'],
        capabilities: { vision: true, audio: false, tools: true, thinking: false },
      },
      {
        id: `${proveedor}-modelo-B`,
        modalidades: ['text'],
        capabilities: { vision: true, audio: false, tools: true, thinking: false },
      },
    ],
    durationMs: 1,
  }),
});

const fabricaFalla401: FabricaDescubridor = (proveedor): DescubridorModelos => ({
  proveedor,
  listar: async (): Promise<ResultadoDescubrimiento> => {
    const { ErrorTipado, CODIGOS_ERROR } = await import('@uni-686f6c61/core');
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.KB_SETUP_API_KEY_INVALIDA,
      mensaje: 'mock 401',
      metadatos: { proveedor },
    });
  },
});

function argsBasicos(dir: string, datos: Partial<DatosNoInteractivos>): ArgsSetup {
  return {
    noInteractivo: true,
    rutaPerfil: join(dir, 'profile.yml'),
    rutaCredenciales: join(dir, 'credentials.env'),
    datosNoInteractivo: {
      proveedores: datos.proveedores ?? [],
      apiKeys: datos.apiKeys ?? {},
      modelos: datos.modelos ?? {},
      rutaPdfs: datos.rutaPdfs,
      guardarCredenciales: datos.guardarCredenciales ?? false,
      activarCifrado: datos.activarCifrado ?? false,
      passphrase: datos.passphrase,
    },
    fabricaDescubridor: fabricaOk,
    realizarHandshake: datos.realizarHandshake,
  };
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('ejecutarSetupHandler (modo no-interactivo)', () => {
  let dir: string;

  beforeEach(() => {
    dir = crearDirTemporal();
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it('T1: end-to-end con 1 proveedor mockeado -> perfil escrito y resultado OK', async () => {
    const args = argsBasicos(dir, {
      proveedores: ['anthropic'],
      apiKeys: { anthropic: 'sk-ant-test-XXXX' },
      modelos: { anthropic: 'anthropic-modelo-A' },
      guardarCredenciales: true,
      realizarHandshake: async () => true,
    });
    const r = await ejecutarSetupHandler(args);
    expect(r.ok).toBe(true);
    expect(r.exitCode).toBe(0);
    expect(r.datos?.perfilEscrito).toBe(true);
    expect(existsSync(join(dir, 'profile.yml'))).toBe(true);
    expect(statSync(join(dir, 'profile.yml')).mode & 0o777).toBe(0o600);
    expect(r.datos?.handshakeOk).toBe(true);
  });

  it('T2: 4 proveedores -> 4 entradas en perfil', async () => {
    const proveedores: ProveedorDescubribleLlm[] = ['openai', 'anthropic', 'nan', 'openrouter'];
    const args = argsBasicos(dir, {
      proveedores,
      apiKeys: {
        openai: 'sk-openai-XXXXXXX',
        anthropic: 'sk-ant-XXXXXXX',
        nan: 'sk-nan-XXXXXXX',
        openrouter: 'sk-or-XXXXXXX',
      },
      modelos: {
        openai: 'openai-modelo-A',
        anthropic: 'anthropic-modelo-A',
        nan: 'qwen3.6',
        openrouter: 'openrouter-modelo-A',
      },
      guardarCredenciales: false,
    });
    const r = await ejecutarSetupHandler(args);
    expect(r.ok).toBe(true);
    expect(r.datos?.proveedoresConfigurados.length).toBe(4);
    const yaml = readFileSync(join(dir, 'profile.yml'), 'utf8');
    expect(yaml).toContain('openai');
    expect(yaml).toContain('anthropic');
    expect(yaml).toContain('nan');
    expect(yaml).toContain('base_url: https://api.nan.builders/v1');
    expect(yaml).toContain('openrouter');
  });

  it('T3: proveedor inválido en args -> error tipado SLASH_ARG_INVALIDO', async () => {
    const args = argsBasicos(dir, {
      proveedores: ['inexistente'] as unknown as ProveedorDescubribleLlm[],
      apiKeys: { inexistente: 'sk-XXXX' } as unknown as Record<ProveedorDescubribleLlm, string>,
      modelos: { inexistente: 'X' } as unknown as Record<ProveedorDescubribleLlm, string>,
    });
    const r = await ejecutarSetupHandler(args);
    expect(r.ok).toBe(false);
    expect(r.error?.codigo).toBe('SLASH_ARG_INVALIDO');
  });

  it('T4: ruta perfil corrupta previa -> el wizard la sobreescribe limpiamente', async () => {
    // Escribimos un YAML corrupto pero válido sintácticamente para que
    // leerPerfil silencie y degrade a "no existe".
    const { writeFileSync, mkdirSync } = await import('node:fs');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'profile.yml'), 'version: 99\nno-existe: true\n', { mode: 0o600 });
    const args = argsBasicos(dir, {
      proveedores: ['anthropic'],
      apiKeys: { anthropic: 'sk-ant-XXXXXXX' },
      modelos: { anthropic: 'anthropic-modelo-A' },
      guardarCredenciales: false,
    });
    const r = await ejecutarSetupHandler(args);
    expect(r.ok).toBe(true);
    const yaml = readFileSync(join(dir, 'profile.yml'), 'utf8');
    expect(yaml).toContain('version: 1');
  });

  it('T5: handshake falla -> handshakeOk=false pero perfil se escribe', async () => {
    const args = argsBasicos(dir, {
      proveedores: ['openai'],
      apiKeys: { openai: 'sk-openai-XXXXXXX' },
      modelos: { openai: 'openai-modelo-A' },
      realizarHandshake: async () => false,
    });
    const r = await ejecutarSetupHandler(args);
    expect(r.ok).toBe(true);
    expect(r.datos?.handshakeOk).toBe(false);
    expect(r.datos?.perfilEscrito).toBe(true);
  });

  it('T6: usuario rechaza cifrado -> cifrado_reposo.activado: false en perfil', async () => {
    const args = argsBasicos(dir, {
      proveedores: ['openai'],
      apiKeys: { openai: 'sk-openai-XXXXXXX' },
      modelos: { openai: 'openai-modelo-A' },
      activarCifrado: false,
    });
    const r = await ejecutarSetupHandler(args);
    expect(r.ok).toBe(true);
    expect(r.datos?.cifradoActivado).toBe(false);
    const yaml = readFileSync(join(dir, 'profile.yml'), 'utf8');
    expect(yaml).toContain('activado: false');
  });

  it('T7: passphrase débil -> error tipado KB_SETUP_CIFRADO_PASSPHRASE_DEBIL', async () => {
    const args = argsBasicos(dir, {
      proveedores: ['openai'],
      apiKeys: { openai: 'sk-openai-XXXXXXX' },
      modelos: { openai: 'openai-modelo-A' },
      activarCifrado: true,
      passphrase: 'corta', // 5 chars
    });
    const r = await ejecutarSetupHandler(args);
    expect(r.ok).toBe(false);
    expect(r.error?.codigo).toBe('KB_SETUP_CIFRADO_PASSPHRASE_DEBIL');
  });

  it('T8: no-interactivo sin datos -> SLASH_ARG_INVALIDO', async () => {
    const args: ArgsSetup = {
      noInteractivo: true,
      rutaPerfil: join(dir, 'profile.yml'),
      // datosNoInteractivo intencionadamente ausente
    };
    const r = await ejecutarSetupHandler(args);
    expect(r.ok).toBe(false);
    expect(r.error?.codigo).toBe('SLASH_ARG_INVALIDO');
  });

  it('T8b: invocación interactiva (profesor) con lectorPrompts inyectado -> cierra TD-CLI-01', async () => {
    // Fase 10 B1: cierre de TD-CLI-01. El handler ahora SÍ admite modo
    // interactivo: construye un `LectorPrompts` real o acepta uno
    // inyectado (mock determinista en tests). El comportamiento esperado
    // es que el wizard se ejecute y devuelva `ResultadoSetup` sin
    // lanzar `KB_SETUP_MODO_INTERACTIVO_PENDIENTE`.
    const respuestas = [
      '2', // proveedor: anthropic (NaN ocupa la primera posición)
      'sk-ant-test-LARGA-XXXX', // api key
      'modelo-A', // modelo (id literal)
      '', // ruta PDFs: saltar
      'n', // guardar credenciales: no
      'n', // cifrado: no
    ];
    let idx = 0;
    let cerrado = false;
    const lectorMock = {
      async question(_p: string) {
        const r = respuestas[idx++];
        if (r === undefined) throw new Error(`lectorMock agotado en idx=${String(idx - 1)}`);
        return r;
      },
      close() {
        cerrado = true;
      },
    };
    // Necesitamos una fabrica que devuelva modelos con vision para que el
    // wizard NO los filtre por completo en el filtrado multimodal del A3.
    const fabricaConVision: FabricaDescubridor = (proveedor): DescubridorModelos => ({
      proveedor,
      listar: async (): Promise<ResultadoDescubrimiento> => ({
        modelos: [
          {
            id: 'modelo-A',
            modalidades: ['text'],
            capabilities: { vision: true, audio: false, tools: true, thinking: false },
          },
        ],
        durationMs: 1,
      }),
    });
    const args: ArgsSetup = {
      rutaPerfil: join(dir, 'profile.yml'),
      rutaCredenciales: join(dir, 'credentials.env'),
      lectorPrompts: lectorMock,
      fabricaDescubridor: fabricaConVision,
    };
    const r = await ejecutarSetupHandler(args);
    expect(r.ok).toBe(true);
    expect(r.error?.codigo).not.toBe('KB_SETUP_MODO_INTERACTIVO_PENDIENTE');
    expect(r.datos?.proveedoresConfigurados.length).toBe(1);
    expect(r.datos?.proveedoresConfigurados[0]?.proveedor).toBe('anthropic');
    expect(r.datos?.proveedoresConfigurados[0]?.modeloDefault).toBe('modelo-A');
    // CRÍTICO: el lector se cerró aunque el flujo terminara con éxito.
    expect(cerrado).toBe(true);
  });

  it('T8c: invocación interactiva con error → el lector se cierra igualmente', async () => {
    // Si el descubrimiento falla 401, el wizard sigue con advertencia
    // pero el lector inyectado DEBE cerrarse al final.
    const lectorMock = {
      // Selecciona el proveedor sin pedir api key porque falla antes.
      async question() {
        return '1';
      },
      close() {
        cerrado = true;
      },
    };
    let cerrado = false;
    Object.defineProperty(lectorMock, 'close', {
      value() {
        cerrado = true;
      },
    });
    const args: ArgsSetup = {
      rutaPerfil: join(dir, 'profile.yml'),
      lectorPrompts: lectorMock,
      fabricaDescubridor: fabricaFalla401,
    };
    // Aunque el flujo pueda generar advertencias, no debe lanzar; el
    // handler propaga ResultadoSetup como ok:true con advertencias.
    await ejecutarSetupHandler(args);
    expect(cerrado).toBe(true);
  });

  it('T9: regresión sobre Bloque 6 -> descubridor 401 en uno, OK en otro, perfil parcial', async () => {
    // Mezcla: anthropic falla 401, openai OK.
    const fabricaMixta: FabricaDescubridor = (proveedor) => {
      if (proveedor === 'anthropic') return fabricaFalla401(proveedor);
      return fabricaOk(proveedor);
    };
    const args: ArgsSetup = {
      ...argsBasicos(dir, {
        proveedores: ['anthropic', 'openai'],
        apiKeys: { anthropic: 'sk-ant-mala', openai: 'sk-openai-XXXXXXX' },
        modelos: { openai: 'openai-modelo-A' },
        guardarCredenciales: false,
      }),
      fabricaDescubridor: fabricaMixta,
    };
    const r = await ejecutarSetupHandler(args);
    expect(r.ok).toBe(true);
    expect(r.datos?.proveedoresConfigurados.length).toBe(1);
    expect(r.datos?.proveedoresConfigurados[0]?.proveedor).toBe('openai');
  });
});
