/**
 * Tests del orquestador puro del wizard `/teacher:setup`. Cero I/O
 * interactiva: toda la interacción pasa por callbacks deterministas.
 * Las llamadas HTTP de los descubridores se mockean inyectando `fetch`
 * y `lookup` a través de `opciones.fetchHandshake` y de un descubridor
 * inyectable (pasado por opciones del propio test).
 */

import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CODIGOS_ERROR, esErrorTipado } from '@uni-686f6c61/core';
import type {
  DescubridorModelos,
  ModeloDescubierto,
  ProveedorDescubribleLlm,
  ResultadoDescubrimiento,
} from '@uni-686f6c61/teacher-llm-router';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  type CallbacksSetup,
  type ConfiguracionProveedorElegida,
  ejecutarSetup,
  type FabricaDescubridor,
  type OpcionesSetup,
  type ProveedorWizard,
  type ResultadoSetup,
} from './setup.js';

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

function crearDirTemporal(): string {
  return mkdtempSync(join(tmpdir(), 'teacher-cli-setup-test-'));
}

/**
 * Modelos falsos para cada proveedor. Importante para fase 10: TODOS
 * los modelos elegidos por los callbacks de tests deben tener vision
 * (cuando se resuelven por catálogo estático), porque el wizard
 * filtra a `capabilities.vision === true` antes de entregar la lista
 * al callback. claude-3-5-sonnet, claude-3-haiku, gpt-4o, gpt-4o-mini,
 * gemini-1.5-pro: todos verificados con vision en
 * `discovery/capabilities-catalog.ts`.
 */
function modelosFalsosPara(proveedor: ProveedorDescubribleLlm): ReadonlyArray<ModeloDescubierto> {
  switch (proveedor) {
    case 'anthropic':
      return [
        { id: 'claude-3-5-sonnet-20241022', modalidades: ['text'] },
        { id: 'claude-3-haiku-20240307', modalidades: ['text'] },
      ];
    case 'openai':
      return [
        { id: 'gpt-4o', modalidades: ['text'] },
        { id: 'gpt-4o-mini', modalidades: ['text'] },
      ];
    case 'google':
      return [{ id: 'gemini-1.5-pro', modalidades: ['text', 'vision'], contextWindow: 2_097_152 }];
    case 'nan':
      return [
        {
          id: 'qwen3.6',
          modalidades: ['text', 'vision', 'tool'],
          capabilities: { vision: true, audio: false, tools: true, thinking: true },
        },
        {
          id: 'gemma4',
          modalidades: ['text', 'vision'],
          capabilities: { vision: true, audio: false, tools: false, thinking: true },
        },
      ];
    case 'ollama-cloud':
      // Fase 10: kimi-k2.6 y gemma3 sustituyen a gpt-oss/qwen3-coder
      // (que no tienen vision). Ambos están en el catálogo
      // verificado y exponen vision: true.
      return [
        { id: 'kimi-k2.6:cloud', modalidades: ['text'] },
        { id: 'gemma3:cloud', modalidades: ['text'] },
      ];
    case 'openrouter':
      // openrouter: el descubridor real expondría capabilities; aquí
      // lo damos prefilled para que el filtro encuentre vision.
      return [
        {
          id: 'meta-llama/llama-3.1-70b-instruct',
          modalidades: ['text'],
          capabilities: { vision: true, audio: false, tools: true, thinking: false },
        },
      ];
  }
}

/**
 * Fábrica de descubridores totalmente determinista: devuelve la lista
 * `modelosFalsosPara(proveedor)` para cualquier API key.
 */
const fabricaOk: FabricaDescubridor = (proveedor) => ({
  proveedor,
  listar: async (): Promise<ResultadoDescubrimiento> => ({
    modelos: modelosFalsosPara(proveedor),
    durationMs: 1,
  }),
});

/**
 * Fábrica que lanza `KB_SETUP_API_KEY_INVALIDA` para cualquier proveedor.
 */
const fabricaApiKeyInvalida: FabricaDescubridor = (proveedor): DescubridorModelos => ({
  proveedor,
  listar: async (): Promise<ResultadoDescubrimiento> => {
    const { ErrorTipado } = await import('@uni-686f6c61/core');
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.KB_SETUP_API_KEY_INVALIDA,
      mensaje: 'Clave inválida (mock).',
      metadatos: { proveedor },
    });
  },
});

/**
 * Callback set "primera vez con un solo proveedor": activa Anthropic,
 * pide saltar PDFs, rechaza cifrado, guarda credenciales.
 */
function callbacksMonoProveedor(
  proveedor: ProveedorWizard,
  modeloEsperado: string,
  apiKey = 'sk-test-AAAAAAAA',
): { callbacks: CallbacksSetup; avisos: string[] } {
  const avisos: string[] = [];
  const callbacks: CallbacksSetup = {
    seleccionarProveedores: async () => [proveedor],
    solicitarApiKey: async () => apiKey,
    mostrarYElegirModelo: async () => modeloEsperado,
    solicitarRutaRaizPdfs: async () => undefined,
    preguntarGuardarCredenciales: async () => true,
    preguntarCifrado: async () => ({ activar: false }),
    avisar: (m) => avisos.push(m),
  };
  return { callbacks, avisos };
}

function pathsTemporales(dir: string): {
  readonly rutaPerfil: string;
  readonly rutaCredenciales: string;
} {
  return {
    rutaPerfil: join(dir, 'profile.yml'),
    rutaCredenciales: join(dir, 'credentials.env'),
  };
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('ejecutarSetup: orquestador puro del wizard /teacher:setup', () => {
  let dir: string;

  beforeEach(() => {
    dir = crearDirTemporal();
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it('T1: primera vez completa con 1 proveedor (Anthropic) -> perfil y credenciales escritos', async () => {
    const paths = pathsTemporales(dir);
    const { callbacks } = callbacksMonoProveedor('anthropic', 'claude-3-5-sonnet-20241022');
    const opciones: OpcionesSetup = { ...paths, fabricaDescubridor: fabricaOk };

    const r: ResultadoSetup = await ejecutarSetup(callbacks, opciones);

    expect(r.perfilEscrito).toBe(true);
    expect(r.credencialesGuardadas).toBe(true);
    expect(r.proveedoresConfigurados.length).toBe(1);
    expect(r.proveedoresConfigurados[0]?.proveedor).toBe('anthropic');
    expect(r.proveedoresConfigurados[0]?.modeloDefault).toBe('claude-3-5-sonnet-20241022');
    expect(r.proveedoresConfigurados[0]?.envVarClave).toBe('ANTHROPIC_API_KEY');
    expect(existsSync(paths.rutaPerfil)).toBe(true);
    expect(statSync(paths.rutaPerfil).mode & 0o777).toBe(0o600);
    expect(existsSync(paths.rutaCredenciales)).toBe(true);
    expect(statSync(paths.rutaCredenciales).mode & 0o777).toBe(0o600);
    const contenido = readFileSync(paths.rutaCredenciales, 'utf8');
    expect(contenido).toContain('ANTHROPIC_API_KEY=sk-test-AAAAAAAA');
  });

  it('configura NaN con NAN_API_KEY, qwen3.6 y base_url OpenAI-compatible', async () => {
    const paths = pathsTemporales(dir);
    const { callbacks } = callbacksMonoProveedor('nan', 'qwen3.6', 'sk-nan-AAAAAAAA');
    const opciones: OpcionesSetup = { ...paths, fabricaDescubridor: fabricaOk };

    const r = await ejecutarSetup(callbacks, opciones);

    expect(r.perfilEscrito).toBe(true);
    expect(r.proveedoresConfigurados[0]?.proveedor).toBe('nan');
    expect(r.proveedoresConfigurados[0]?.envVarClave).toBe('NAN_API_KEY');
    expect(r.proveedoresConfigurados[0]?.baseUrl).toBe('https://api.nan.builders/v1');
    const yaml = readFileSync(paths.rutaPerfil, 'utf8');
    expect(yaml).toContain('nan:');
    expect(yaml).toContain('modelo_default: qwen3.6');
    expect(yaml).toContain('env_var_clave: NAN_API_KEY');
    expect(yaml).toContain('base_url: https://api.nan.builders/v1');
    const creds = readFileSync(paths.rutaCredenciales, 'utf8');
    expect(creds).toContain('NAN_API_KEY=sk-nan-AAAAAAAA');
  });

  it('T2: primera vez con 3 proveedores -> los 3 quedan en profile.yml en orden', async () => {
    const paths = pathsTemporales(dir);
    const avisos: string[] = [];
    const callbacks: CallbacksSetup = {
      seleccionarProveedores: async () => ['openai', 'anthropic', 'openrouter'],
      solicitarApiKey: async (p) => `key-${p}-XXXXXXX`,
      mostrarYElegirModelo: async (_p, modelos) => modelos[0]?.id ?? 'fallback',
      solicitarRutaRaizPdfs: async () => undefined,
      preguntarGuardarCredenciales: async () => true,
      preguntarCifrado: async () => ({ activar: false }),
      avisar: (m) => avisos.push(m),
    };
    const opciones: OpcionesSetup = { ...paths, fabricaDescubridor: fabricaOk };

    const r = await ejecutarSetup(callbacks, opciones);

    expect(r.proveedoresConfigurados.length).toBe(3);
    const ids = r.proveedoresConfigurados.map((p) => p.proveedor);
    expect(ids).toEqual(['openai', 'anthropic', 'openrouter']);
    // Verificar el modelo elegido por proveedor coincide con el primero
    // de la lista falsa.
    expect(r.proveedoresConfigurados[0]?.modeloDefault).toBe('gpt-4o');
    expect(r.proveedoresConfigurados[1]?.modeloDefault).toBe('claude-3-5-sonnet-20241022');
    expect(r.proveedoresConfigurados[2]?.modeloDefault).toBe('meta-llama/llama-3.1-70b-instruct');
  });

  it('T3: modo modificar sobre perfil existente -> sobrescribe sólo proveedores tocados', async () => {
    const paths = pathsTemporales(dir);
    // Perfil previo con Anthropic + Google ya configurados.
    const previo = [
      'version: 1',
      'profesor:',
      '  nombre: Profesor',
      '  idioma: es-ES',
      'proveedores:',
      '  anthropic:',
      '    activo: true',
      '    modelo_default: claude-3-haiku-20240307',
      '    env_var_clave: ANTHROPIC_API_KEY',
      '  google:',
      '    activo: true',
      '    modelo_default: gemini-1.5-pro',
      '    env_var_clave: GOOGLE_API_KEY',
      'cifrado_reposo:',
      '  activado: false',
    ].join('\n');
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    writeFileSync(paths.rutaPerfil, previo, { mode: 0o600 });

    // El wizard re-configura solo openai. Anthropic y Google deben permanecer.
    const avisos: string[] = [];
    const callbacks: CallbacksSetup = {
      seleccionarProveedores: async () => ['openai'],
      solicitarApiKey: async () => 'sk-openai-NEW',
      mostrarYElegirModelo: async () => 'gpt-4o',
      solicitarRutaRaizPdfs: async () => undefined,
      preguntarGuardarCredenciales: async () => false,
      preguntarCifrado: async () => ({ activar: false }),
      avisar: (m) => avisos.push(m),
    };
    const opciones: OpcionesSetup = { ...paths, fabricaDescubridor: fabricaOk };

    const r = await ejecutarSetup(callbacks, opciones);

    expect(r.proveedoresConfigurados.length).toBe(1);
    expect(r.proveedoresConfigurados[0]?.proveedor).toBe('openai');
    // El YAML final debe contener los 3 proveedores: anthropic, google y openai.
    const yaml = readFileSync(paths.rutaPerfil, 'utf8');
    expect(yaml).toContain('anthropic');
    expect(yaml).toContain('google');
    expect(yaml).toContain('openai');
    expect(yaml).toContain('gpt-4o');
    expect(yaml).toContain('claude-3-haiku-20240307'); // del previo
    expect(yaml).toContain('gemini-1.5-pro'); // del previo
  });

  it('T4: selección vacía -> NO escribe perfil y emite advertencia', async () => {
    const paths = pathsTemporales(dir);
    const avisos: string[] = [];
    const callbacks: CallbacksSetup = {
      seleccionarProveedores: async () => [],
      solicitarApiKey: async () => {
        throw new Error('no debería llamarse');
      },
      mostrarYElegirModelo: async () => {
        throw new Error('no debería llamarse');
      },
      solicitarRutaRaizPdfs: async () => undefined,
      preguntarGuardarCredenciales: async () => false,
      preguntarCifrado: async () => ({ activar: false }),
      avisar: (m) => avisos.push(m),
    };

    const r = await ejecutarSetup(callbacks, { ...paths, fabricaDescubridor: fabricaOk });

    expect(r.perfilEscrito).toBe(false);
    expect(r.proveedoresConfigurados.length).toBe(0);
    expect(existsSync(paths.rutaPerfil)).toBe(false);
    expect(r.advertencias.some((a) => /ning(ú|u)n proveedor/i.test(a))).toBe(true);
  });

  it('T5: API key vacía -> error tipado KB_SETUP_API_KEY_INVALIDA (validación local)', async () => {
    const paths = pathsTemporales(dir);
    const avisos: string[] = [];
    const callbacks: CallbacksSetup = {
      seleccionarProveedores: async () => ['anthropic'],
      solicitarApiKey: async () => '',
      mostrarYElegirModelo: async () => {
        throw new Error('no debería llamarse');
      },
      solicitarRutaRaizPdfs: async () => undefined,
      preguntarGuardarCredenciales: async () => false,
      preguntarCifrado: async () => ({ activar: false }),
      avisar: (m) => avisos.push(m),
    };

    const r = await ejecutarSetup(callbacks, { ...paths, fabricaDescubridor: fabricaOk });

    expect(r.proveedoresConfigurados.length).toBe(0);
    expect(r.advertencias.some((a) => a.includes('anthropic'))).toBe(true);
  });

  it('T6: descubridor lanza 401 -> pasa al siguiente proveedor, advertencia, perfil parcial', async () => {
    const paths = pathsTemporales(dir);
    const avisos: string[] = [];
    // Mezcla: anthropic falla con 401, openai funciona.
    const fabricaMixta: FabricaDescubridor = (proveedor) => {
      if (proveedor === 'anthropic') {
        return fabricaApiKeyInvalida(proveedor);
      }
      return fabricaOk(proveedor);
    };
    const callbacks: CallbacksSetup = {
      seleccionarProveedores: async () => ['anthropic', 'openai'],
      solicitarApiKey: async () => 'sk-XYZXYZX',
      mostrarYElegirModelo: async (_p, modelos) => modelos[0]?.id ?? 'x',
      solicitarRutaRaizPdfs: async () => undefined,
      preguntarGuardarCredenciales: async () => false,
      preguntarCifrado: async () => ({ activar: false }),
      avisar: (m) => avisos.push(m),
    };

    const r = await ejecutarSetup(callbacks, { ...paths, fabricaDescubridor: fabricaMixta });

    expect(r.proveedoresConfigurados.length).toBe(1);
    expect(r.proveedoresConfigurados[0]?.proveedor).toBe('openai');
    expect(r.advertencias.some((a) => a.toLowerCase().includes('anthropic'))).toBe(true);
    expect(r.perfilEscrito).toBe(true);
  });

  it('T7: ruta PDFs inexistente -> advertencia, rutaPdfsConfigurada=false, perfil sin pdfs.raiz', async () => {
    const paths = pathsTemporales(dir);
    const { callbacks, avisos } = callbacksMonoProveedor('openai', 'gpt-4o');
    const rutaFalsa = join(dir, 'no-existe-en-absoluto');
    const callbacksConPdfs: CallbacksSetup = {
      ...callbacks,
      solicitarRutaRaizPdfs: async () => rutaFalsa,
    };

    const r = await ejecutarSetup(callbacksConPdfs, { ...paths, fabricaDescubridor: fabricaOk });

    expect(r.rutaPdfsConfigurada).toBe(false);
    const yaml = readFileSync(paths.rutaPerfil, 'utf8');
    expect(yaml).not.toContain('raiz:');
    expect(avisos.length + r.advertencias.length).toBeGreaterThan(0);
    expect(r.advertencias.some((a) => /pdfs|carpeta|ruta/i.test(a))).toBe(true);
  });

  it('T8: passphrase débil (15 chars) -> error tipado KB_SETUP_CIFRADO_PASSPHRASE_DEBIL', async () => {
    const paths = pathsTemporales(dir);
    const { callbacks } = callbacksMonoProveedor('openai', 'gpt-4o');
    const callbacksConCifradoDebil: CallbacksSetup = {
      ...callbacks,
      preguntarCifrado: async () => ({ activar: true, passphrase: 'Abc123!Abc123!' }), // 14 chars
    };

    try {
      await ejecutarSetup(callbacksConCifradoDebil, { ...paths, fabricaDescubridor: fabricaOk });
      throw new Error('debió lanzar');
    } catch (e: unknown) {
      if (!esErrorTipado(e)) {
        throw e;
      }
      expect(e.codigo).toBe(CODIGOS_ERROR.KB_SETUP_CIFRADO_PASSPHRASE_DEBIL);
      expect(e.metadatos).toBeDefined();
    }
  });

  it('T9: passphrase válida (16+ chars, 3 clases) -> cifradoActivado=true', async () => {
    const paths = pathsTemporales(dir);
    const { callbacks } = callbacksMonoProveedor('openai', 'gpt-4o');
    const callbacksConCifradoOk: CallbacksSetup = {
      ...callbacks,
      preguntarCifrado: async () => ({ activar: true, passphrase: 'Hola-Mundo-Seguro-2026!' }),
    };

    const r = await ejecutarSetup(callbacksConCifradoOk, {
      ...paths,
      fabricaDescubridor: fabricaOk,
    });

    expect(r.cifradoActivado).toBe(true);
    const yaml = readFileSync(paths.rutaPerfil, 'utf8');
    expect(yaml).toContain('cifrado_reposo:');
    expect(yaml).toContain('activado: true');
  });

  it('T10: usuario rechaza guardar credenciales -> perfil con env_var_clave pero credentials.env NO se escribe', async () => {
    const paths = pathsTemporales(dir);
    const { callbacks } = callbacksMonoProveedor('anthropic', 'claude-3-5-sonnet-20241022');
    const callbacksSinGuardar: CallbacksSetup = {
      ...callbacks,
      preguntarGuardarCredenciales: async () => false,
    };

    const r = await ejecutarSetup(callbacksSinGuardar, { ...paths, fabricaDescubridor: fabricaOk });

    expect(r.perfilEscrito).toBe(true);
    expect(r.credencialesGuardadas).toBe(false);
    expect(existsSync(paths.rutaPerfil)).toBe(true);
    expect(existsSync(paths.rutaCredenciales)).toBe(false);
    const yaml = readFileSync(paths.rutaPerfil, 'utf8');
    expect(yaml).toContain('env_var_clave: ANTHROPIC_API_KEY');
  });

  it('T11: handshake falla -> handshakeOk=false y advertencia con texto traducido (H-07 ux-review)', async () => {
    const paths = pathsTemporales(dir);
    const { callbacks } = callbacksMonoProveedor('openai', 'gpt-4o');
    const handshakeQueFalla = async (
      _cfg: ConfiguracionProveedorElegida,
      _apiKey: string,
    ): Promise<boolean> => {
      throw new Error('mock 500');
    };

    const r = await ejecutarSetup(callbacks, {
      ...paths,
      fabricaDescubridor: fabricaOk,
      realizarHandshake: handshakeQueFalla,
    });

    expect(r.handshakeOk).toBe(false);
    expect(r.perfilEscrito).toBe(true);
    // H-07: la advertencia usa el mensaje traducido del catálogo i18n
    // de `KB_SETUP_HANDSHAKE_FALLIDO`, no texto libre.
    const { I18N_ERRORS } = await import('./i18n-errors.js');
    const esperado = I18N_ERRORS.KB_SETUP_HANDSHAKE_FALLIDO.mensaje;
    expect(r.advertencias.some((a) => a.includes(esperado))).toBe(true);
  });

  it('T11b: handshake devuelve false (sin lanzar) -> advertencia traducida (H-07 ux-review)', async () => {
    const paths = pathsTemporales(dir);
    const { callbacks } = callbacksMonoProveedor('openai', 'gpt-4o');
    const handshakeFalse = async (): Promise<boolean> => false;

    const r = await ejecutarSetup(callbacks, {
      ...paths,
      fabricaDescubridor: fabricaOk,
      realizarHandshake: handshakeFalse,
    });

    expect(r.handshakeOk).toBe(false);
    expect(r.perfilEscrito).toBe(true);
    const { I18N_ERRORS } = await import('./i18n-errors.js');
    const esperado = I18N_ERRORS.KB_SETUP_HANDSHAKE_FALLIDO.mensaje;
    expect(r.advertencias.some((a) => a.includes(esperado))).toBe(true);
  });

  it('T12: carpeta PDFs con permisos 000 -> tratada como inaccesible con advertencia', async () => {
    const paths = pathsTemporales(dir);
    const carpetaPdfs = join(dir, 'pdfs-sin-permisos');
    mkdirSync(carpetaPdfs, { recursive: true, mode: 0o700 });
    chmodSync(carpetaPdfs, 0o000);

    const { callbacks } = callbacksMonoProveedor('openai', 'gpt-4o');
    const callbacksConPdfsCerrados: CallbacksSetup = {
      ...callbacks,
      solicitarRutaRaizPdfs: async () => carpetaPdfs,
    };

    const r = await ejecutarSetup(callbacksConPdfsCerrados, {
      ...paths,
      fabricaDescubridor: fabricaOk,
    });

    // Devolvemos permisos para que afterEach pueda borrar.
    chmodSync(carpetaPdfs, 0o700);
    expect(r.rutaPdfsConfigurada).toBe(false);
    expect(r.advertencias.some((a) => /pdfs|carpeta|ruta|permiso/i.test(a))).toBe(true);
  });

  // --------------------------------------------------------------------------
  // Fase 10 / bloque A3: filtrado multimodal obligatorio.
  // --------------------------------------------------------------------------

  it('A3-1: la lista entregada al callback contiene SOLO modelos con vision', async () => {
    const paths = pathsTemporales(dir);
    const avisos: string[] = [];
    let modelosVistosPorCallback: ReadonlyArray<ModeloDescubierto> = [];

    // Fábrica que devuelve mezcla de modelos con y sin vision.
    const fabricaMezclada: FabricaDescubridor = (proveedor) => ({
      proveedor,
      listar: async () => ({
        modelos: [
          { id: 'gpt-3.5-turbo', modalidades: ['text'] }, // sin vision (catálogo)
          { id: 'gpt-4o', modalidades: ['text'] }, // vision (catálogo)
          { id: 'gpt-4.1', modalidades: ['text'] }, // vision (catálogo)
          { id: 'text-embedding-3-large', modalidades: ['embedding'] }, // sin vision
        ],
        durationMs: 1,
      }),
    });

    const callbacks: CallbacksSetup = {
      seleccionarProveedores: async () => ['openai'],
      solicitarApiKey: async () => 'sk-test-LARGA',
      mostrarYElegirModelo: async (_p, modelos) => {
        modelosVistosPorCallback = modelos;
        return modelos[0]?.id ?? 'fallback';
      },
      solicitarRutaRaizPdfs: async () => undefined,
      preguntarGuardarCredenciales: async () => false,
      preguntarCifrado: async () => ({ activar: false }),
      avisar: (m) => avisos.push(m),
    };

    await ejecutarSetup(callbacks, { ...paths, fabricaDescubridor: fabricaMezclada });

    const ids = modelosVistosPorCallback.map((m) => m.id);
    expect(ids).toContain('gpt-4o');
    expect(ids).toContain('gpt-4.1');
    expect(ids).not.toContain('gpt-3.5-turbo');
    expect(ids).not.toContain('text-embedding-3-large');
    expect(modelosVistosPorCallback.length).toBe(2);
  });

  it('A3-2: proveedor sin ningún modelo multimodal -> advertencia con código tipado', async () => {
    const paths = pathsTemporales(dir);
    const avisos: string[] = [];
    const fabricaSinVision: FabricaDescubridor = (proveedor) => ({
      proveedor,
      listar: async () => ({
        modelos: [
          { id: 'gpt-3.5-turbo', modalidades: ['text'] },
          { id: 'text-embedding-3-large', modalidades: ['embedding'] },
        ],
        durationMs: 1,
      }),
    });

    const callbacks: CallbacksSetup = {
      seleccionarProveedores: async () => ['openai'],
      solicitarApiKey: async () => 'sk-test-LARGA',
      mostrarYElegirModelo: async () => {
        throw new Error('NO debería llamarse: la lista filtrada quedó vacía');
      },
      solicitarRutaRaizPdfs: async () => undefined,
      preguntarGuardarCredenciales: async () => false,
      preguntarCifrado: async () => ({ activar: false }),
      avisar: (m) => avisos.push(m),
    };

    const r = await ejecutarSetup(callbacks, { ...paths, fabricaDescubridor: fabricaSinVision });

    expect(r.proveedoresConfigurados.length).toBe(0);
    // Advertencia con código tipado y metadatos esperados.
    const aviso = r.advertencias.find((a) =>
      a.includes('KB_SETUP_PROVEEDOR_SIN_MODELO_MULTIMODAL'),
    );
    expect(aviso).toBeDefined();
    expect(aviso).toContain('openai');
    expect(aviso).toMatch(/descartados.*2|2.*descartados/);
  });

  it('A3-3: respeta capabilities ya presentes (no re-aplica catálogo si endpoint da info)', async () => {
    const paths = pathsTemporales(dir);
    const avisos: string[] = [];
    let modelosVistosPorCallback: ReadonlyArray<ModeloDescubierto> = [];

    // Fábrica que ya entrega capabilities directamente (caso OpenRouter).
    const fabricaConCaps: FabricaDescubridor = (proveedor) => ({
      proveedor,
      listar: async () => ({
        modelos: [
          {
            id: 'experimental/raro',
            modalidades: ['text'],
            capabilities: { vision: true, audio: false, tools: true, thinking: false },
          },
          {
            id: 'experimental/triste',
            modalidades: ['text'],
            capabilities: { vision: false, audio: false, tools: false, thinking: false },
          },
        ],
        durationMs: 1,
      }),
    });

    const callbacks: CallbacksSetup = {
      seleccionarProveedores: async () => ['openrouter'],
      solicitarApiKey: async () => 'sk-or-LARGA',
      mostrarYElegirModelo: async (_p, modelos) => {
        modelosVistosPorCallback = modelos;
        return modelos[0]?.id ?? 'fallback';
      },
      solicitarRutaRaizPdfs: async () => undefined,
      preguntarGuardarCredenciales: async () => false,
      preguntarCifrado: async () => ({ activar: false }),
      avisar: (m) => avisos.push(m),
    };

    await ejecutarSetup(callbacks, { ...paths, fabricaDescubridor: fabricaConCaps });

    const ids = modelosVistosPorCallback.map((m) => m.id);
    expect(ids).toEqual(['experimental/raro']);
  });

  it('A3-4: 2 proveedores, uno sin vision pasa al siguiente y perfil queda con el válido', async () => {
    const paths = pathsTemporales(dir);
    const avisos: string[] = [];

    const fabricaMixta: FabricaDescubridor = (proveedor) => ({
      proveedor,
      listar: async () => {
        if (proveedor === 'openai') {
          return {
            modelos: [
              { id: 'gpt-3.5-turbo', modalidades: ['text'] }, // sin vision
            ],
            durationMs: 1,
          };
        }
        // anthropic: con vision
        return {
          modelos: [
            { id: 'claude-haiku-4-5', modalidades: ['text'] }, // vision
          ],
          durationMs: 1,
        };
      },
    });

    const callbacks: CallbacksSetup = {
      seleccionarProveedores: async () => ['openai', 'anthropic'],
      solicitarApiKey: async () => 'sk-XXXXXXX-LARGA',
      mostrarYElegirModelo: async (_p, modelos) => modelos[0]?.id ?? 'fallback',
      solicitarRutaRaizPdfs: async () => undefined,
      preguntarGuardarCredenciales: async () => false,
      preguntarCifrado: async () => ({ activar: false }),
      avisar: (m) => avisos.push(m),
    };

    const r = await ejecutarSetup(callbacks, { ...paths, fabricaDescubridor: fabricaMixta });

    expect(r.proveedoresConfigurados.length).toBe(1);
    expect(r.proveedoresConfigurados[0]?.proveedor).toBe('anthropic');
    expect(r.proveedoresConfigurados[0]?.modeloDefault).toBe('claude-haiku-4-5');
    expect(r.advertencias.some((a) => a.includes('openai') && a.includes('MULTIMODAL'))).toBe(true);
  });

  // --------------------------------------------------------------------------
  // Fase 10 B3: cableado de `indicadorProgreso` en descubridor.listar y
  // handshake (cierre TD-UX-PROGRESO-01).
  // --------------------------------------------------------------------------

  it('B3-progreso: descubrimientos rápidos (<2s) NO emiten mensaje "Consultando..."', async () => {
    const paths = pathsTemporales(dir);
    const { callbacks, avisos } = callbacksMonoProveedor('anthropic', 'claude-3-5-sonnet-20241022');
    await ejecutarSetup(callbacks, { ...paths, fabricaDescubridor: fabricaOk });
    // Los descubridores responden en ms; el indicador NO debe haber emitido
    // mensaje "Consultando modelos de ...".
    expect(avisos.some((a) => a.includes('Consultando modelos de'))).toBe(false);
  });

  it('B3-progreso: descubrimiento lento (>umbral) emite "Consultando modelos de <p>..."', async () => {
    const paths = pathsTemporales(dir);
    const fabricaLenta: FabricaDescubridor = (proveedor) => ({
      proveedor,
      listar: async () => {
        // Simula latencia > umbral 100 ms (test usa umbralProgresoMs=50).
        await new Promise<void>((res) => setTimeout(res, 100));
        return {
          modelos: [{ id: 'modelo-A', modalidades: ['text'], capabilities: { vision: true } }],
          durationMs: 100,
        };
      },
    });
    const { callbacks, avisos } = callbacksMonoProveedor('anthropic', 'modelo-A');
    await ejecutarSetup(callbacks, {
      ...paths,
      fabricaDescubridor: fabricaLenta,
      umbralProgresoMs: 50,
    });
    expect(avisos.some((a) => a.includes('Consultando modelos de anthropic'))).toBe(true);
  });

  // --------------------------------------------------------------------------
  // Fase 10 B4 (cierre TD-UX-NO-PROV-01): reintento tras 0 proveedores.
  // --------------------------------------------------------------------------

  it('B4-no-prov: usuario completa en 2º intento → perfil escrito', async () => {
    const paths = pathsTemporales(dir);
    const avisos: string[] = [];
    let llamadasSeleccion = 0;
    const callbacks: CallbacksSetup = {
      seleccionarProveedores: async () => {
        llamadasSeleccion++;
        return llamadasSeleccion === 1 ? [] : ['anthropic'];
      },
      solicitarApiKey: async () => 'sk-test-XXXXXXX-LARGA',
      mostrarYElegirModelo: async (_p, modelos) => modelos[0]?.id ?? '',
      solicitarRutaRaizPdfs: async () => undefined,
      preguntarGuardarCredenciales: async () => false,
      preguntarCifrado: async () => ({ activar: false }),
      preguntarReintentarSeleccion: async () => true,
      avisar: (m) => avisos.push(m),
    };
    const r = await ejecutarSetup(callbacks, { ...paths, fabricaDescubridor: fabricaOk });
    expect(r.perfilEscrito).toBe(true);
    expect(r.proveedoresConfigurados[0]?.proveedor).toBe('anthropic');
    expect(llamadasSeleccion).toBe(2);
  });

  it('B4-no-prov: usuario decide NO reintentar → KB_SETUP_NINGUN_PROVEEDOR_CONFIGURADO', async () => {
    const paths = pathsTemporales(dir);
    const avisos: string[] = [];
    const callbacks: CallbacksSetup = {
      seleccionarProveedores: async () => [],
      solicitarApiKey: async () => '',
      mostrarYElegirModelo: async () => '',
      solicitarRutaRaizPdfs: async () => undefined,
      preguntarGuardarCredenciales: async () => false,
      preguntarCifrado: async () => ({ activar: false }),
      preguntarReintentarSeleccion: async () => false,
      avisar: (m) => avisos.push(m),
    };
    const r = await ejecutarSetup(callbacks, { ...paths, fabricaDescubridor: fabricaOk });
    expect(r.perfilEscrito).toBe(false);
    expect(r.advertencias.some((a) => a.includes('KB_SETUP_NINGUN_PROVEEDOR_CONFIGURADO'))).toBe(
      true,
    );
  });

  it('B4-no-prov: 2 intentos fallidos → reintentos agotados, aborto con código tipado', async () => {
    const paths = pathsTemporales(dir);
    const avisos: string[] = [];
    let intentos = 0;
    const callbacks: CallbacksSetup = {
      seleccionarProveedores: async () => [],
      solicitarApiKey: async () => '',
      mostrarYElegirModelo: async () => '',
      solicitarRutaRaizPdfs: async () => undefined,
      preguntarGuardarCredenciales: async () => false,
      preguntarCifrado: async () => ({ activar: false }),
      preguntarReintentarSeleccion: async () => {
        intentos++;
        return true;
      },
      avisar: (m) => avisos.push(m),
    };
    const r = await ejecutarSetup(callbacks, { ...paths, fabricaDescubridor: fabricaOk });
    expect(r.perfilEscrito).toBe(false);
    expect(r.advertencias.some((a) => a.includes('KB_SETUP_NINGUN_PROVEEDOR_CONFIGURADO'))).toBe(
      true,
    );
    // El callback de reintento solo se llamó 1 vez (1º intento → reintento → 2º intento que NO reintenta más).
    expect(intentos).toBe(1);
  });

  it('B4-no-prov: sin callback `preguntarReintentarSeleccion` → comportamiento previo (no reintenta)', async () => {
    const paths = pathsTemporales(dir);
    const avisos: string[] = [];
    let llamadasSeleccion = 0;
    const callbacks: CallbacksSetup = {
      seleccionarProveedores: async () => {
        llamadasSeleccion++;
        return [];
      },
      solicitarApiKey: async () => '',
      mostrarYElegirModelo: async () => '',
      solicitarRutaRaizPdfs: async () => undefined,
      preguntarGuardarCredenciales: async () => false,
      preguntarCifrado: async () => ({ activar: false }),
      avisar: (m) => avisos.push(m),
    };
    const r = await ejecutarSetup(callbacks, { ...paths, fabricaDescubridor: fabricaOk });
    expect(r.perfilEscrito).toBe(false);
    // Sin callback de reintento: sale al primer intento.
    expect(llamadasSeleccion).toBe(1);
  });
});
