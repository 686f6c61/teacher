/**
 * Tests del perfil global del profesor (HU wizard `/teacher:setup`).
 *
 * El perfil vive en `XDG_CONFIG_HOME/teacher-cli/profile.yml` (fallback
 * `$HOME/.config/...`). Esquema zod estricto. Permisos 0600. Escritura
 * atómica (write a `.tmp` + rename). CA-22 sigue vigente: jamás se
 * persiste el valor de una API key en el YAML. Las credenciales viajan
 * a un fichero adyacente `credentials.env` con parser estricto y
 * permisos 0600.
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
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  cargarCredenciales,
  escribirCredencialesAtomico,
  escribirPerfilAtomico,
  existePerfil,
  leerPerfil,
  obtenerRutaCredenciales,
  obtenerRutaPerfil,
  type PerfilGlobal,
} from './profile.js';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function crearDirTemporal(): string {
  return mkdtempSync(join(tmpdir(), 'teacher-cli-profile-test-'));
}

function perfilDeEjemplo(): PerfilGlobal {
  return {
    version: 1,
    profesor: { nombre: 'Rafael Benítez', idioma: 'es-ES' },
    pdfs: { raiz: '/tmp/uni-pdfs-test' },
    proveedores: {
      'ollama-cloud': {
        activo: true,
        modelo_default: 'gpt-oss-120b',
        env_var_clave: 'OLLAMA_API_KEY',
      },
    },
    cifrado_reposo: { activado: false },
  };
}

const ENV_PRESERVADO: ReadonlyArray<string> = [
  'XDG_CONFIG_HOME',
  'HOME',
  'OLLAMA_API_KEY',
  'ANTHROPIC_API_KEY',
  'OPENAI_API_KEY',
  'GOOGLE_API_KEY',
  'OPENROUTER_API_KEY',
];

interface SnapshotEnv {
  readonly previo: Map<string, string | undefined>;
}

function snapshotEnv(): SnapshotEnv {
  const previo = new Map<string, string | undefined>();
  for (const k of ENV_PRESERVADO) {
    previo.set(k, process.env[k]);
  }
  return { previo };
}

function restaurarEnv(snap: SnapshotEnv): void {
  for (const [k, v] of snap.previo) {
    if (v === undefined) {
      delete process.env[k];
    } else {
      process.env[k] = v;
    }
  }
}

// ---------------------------------------------------------------------------
// obtenerRutaPerfil — XDG_CONFIG_HOME y fallback a $HOME/.config
// ---------------------------------------------------------------------------

describe('obtenerRutaPerfil: XDG_CONFIG_HOME y fallback HOME', () => {
  let snap: SnapshotEnv;

  beforeEach(() => {
    snap = snapshotEnv();
  });

  afterEach(() => {
    restaurarEnv(snap);
  });

  it('usa XDG_CONFIG_HOME si está definido y no vacío', () => {
    process.env['XDG_CONFIG_HOME'] = '/tmp/xdg-x1';
    expect(obtenerRutaPerfil()).toBe('/tmp/xdg-x1/teacher-cli/profile.yml');
  });

  it('fallback a $HOME/.config si XDG_CONFIG_HOME no está', () => {
    delete process.env['XDG_CONFIG_HOME'];
    process.env['HOME'] = '/tmp/casa';
    expect(obtenerRutaPerfil()).toBe('/tmp/casa/.config/teacher-cli/profile.yml');
  });

  it('XDG_CONFIG_HOME vacío también cae al fallback', () => {
    process.env['XDG_CONFIG_HOME'] = '';
    process.env['HOME'] = '/tmp/casa2';
    expect(obtenerRutaPerfil()).toBe('/tmp/casa2/.config/teacher-cli/profile.yml');
  });

  it('obtenerRutaCredenciales devuelve credentials.env adyacente', () => {
    const ruta = obtenerRutaCredenciales('/tmp/x1/teacher-cli/profile.yml');
    expect(ruta).toBe('/tmp/x1/teacher-cli/credentials.env');
  });

  it('migra perfil y credenciales desde el namespace legacy si existe', () => {
    const base = mkdtempSync(join(tmpdir(), 'teacher-cli-xdg-'));
    try {
      process.env['XDG_CONFIG_HOME'] = base;
      const legacyDir = join(base, 'uni-686f6c61');
      mkdirSync(legacyDir, { recursive: true, mode: 0o700 });
      writeFileSync(join(legacyDir, 'profile.yml'), 'version: 1\n', { mode: 0o600 });
      writeFileSync(join(legacyDir, 'credentials.env'), 'OLLAMA_API_KEY=legacy\n', {
        mode: 0o600,
      });

      const ruta = obtenerRutaPerfil();
      const dirNuevo = join(base, 'teacher-cli');

      expect(ruta).toBe(join(dirNuevo, 'profile.yml'));
      expect(readFileSync(ruta, 'utf8')).toBe('version: 1\n');
      expect(readFileSync(join(dirNuevo, 'credentials.env'), 'utf8')).toBe(
        'OLLAMA_API_KEY=legacy\n',
      );
      expect(statSync(ruta).mode & 0o777).toBe(0o600);
      expect(statSync(join(dirNuevo, 'credentials.env')).mode & 0o777).toBe(0o600);
    } finally {
      rmSync(base, { recursive: true, force: true });
    }
  });
});

// ---------------------------------------------------------------------------
// existePerfil
// ---------------------------------------------------------------------------

describe('existePerfil', () => {
  let dir: string;

  beforeEach(() => {
    dir = crearDirTemporal();
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it('false si no existe', () => {
    expect(existePerfil(join(dir, 'profile.yml'))).toBe(false);
  });

  it('true si existe', () => {
    const ruta = join(dir, 'profile.yml');
    writeFileSync(ruta, 'version: 1\n');
    expect(existePerfil(ruta)).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// escribirPerfilAtomico: validación, permisos y atomicidad
// ---------------------------------------------------------------------------

describe('escribirPerfilAtomico: validación, permisos 0600 y atomicidad', () => {
  let dir: string;

  beforeEach(() => {
    dir = crearDirTemporal();
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it('escribe un perfil válido con permisos 0600', () => {
    const ruta = join(dir, 'profile.yml');
    escribirPerfilAtomico(ruta, perfilDeEjemplo());
    expect(existsSync(ruta)).toBe(true);
    const modo = statSync(ruta).mode & 0o777;
    expect(modo).toBe(0o600);
  });

  it('crea el directorio padre si no existe (mode 0700)', () => {
    const ruta = join(dir, 'sub', 'sub2', 'profile.yml');
    escribirPerfilAtomico(ruta, perfilDeEjemplo());
    expect(existsSync(ruta)).toBe(true);
    const modoDir = statSync(join(dir, 'sub')).mode & 0o777;
    expect(modoDir).toBe(0o700);
  });

  it('rechaza un perfil con campo prohibido OPENAI_API_KEY como nombre', () => {
    const ruta = join(dir, 'profile.yml');
    const perfilMalo = {
      ...perfilDeEjemplo(),
      OPENAI_API_KEY: 'sk-leak',
    } as unknown as PerfilGlobal;
    expect(() => escribirPerfilAtomico(ruta, perfilMalo)).toThrow();
    expect(existsSync(ruta)).toBe(false);
  });

  it('rechaza un perfil con cualquier patrón *_API_KEY', () => {
    const ruta = join(dir, 'profile.yml');
    const perfilMalo = {
      ...perfilDeEjemplo(),
      ALGO_API_KEY: 'leak',
    } as unknown as PerfilGlobal;
    expect(() => escribirPerfilAtomico(ruta, perfilMalo)).toThrow();
  });

  it('rechaza un proveedor con campo "clave" o "api_key" en lugar de env_var_clave', () => {
    const ruta = join(dir, 'profile.yml');
    const perfilMalo = {
      ...perfilDeEjemplo(),
      proveedores: {
        'ollama-cloud': {
          activo: true,
          modelo_default: 'gpt-oss-120b',
          api_key: 'sk-fuga',
          env_var_clave: 'OLLAMA_API_KEY',
        },
      },
    } as unknown as PerfilGlobal;
    expect(() => escribirPerfilAtomico(ruta, perfilMalo)).toThrow();
  });

  it('rechaza un proveedor sin env_var_clave si está activo', () => {
    const ruta = join(dir, 'profile.yml');
    const perfilMalo = {
      ...perfilDeEjemplo(),
      proveedores: {
        'ollama-cloud': {
          activo: true,
          modelo_default: 'gpt-oss-120b',
        },
      },
    } as unknown as PerfilGlobal;
    expect(() => escribirPerfilAtomico(ruta, perfilMalo)).toThrow();
  });
});

// ---------------------------------------------------------------------------
// leerPerfil
// ---------------------------------------------------------------------------

describe('leerPerfil', () => {
  let dir: string;

  beforeEach(() => {
    dir = crearDirTemporal();
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it('lee y valida un perfil escrito previamente', () => {
    const ruta = join(dir, 'profile.yml');
    const original = perfilDeEjemplo();
    escribirPerfilAtomico(ruta, original);
    const leido = leerPerfil(ruta);
    expect(leido.version).toBe(1);
    expect(leido.profesor.nombre).toBe('Rafael Benítez');
    expect(leido.proveedores['ollama-cloud']?.activo).toBe(true);
    expect(leido.proveedores['ollama-cloud']?.env_var_clave).toBe('OLLAMA_API_KEY');
  });

  it('lanza si el fichero no existe', () => {
    expect(() => leerPerfil(join(dir, 'no-existe.yml'))).toThrow();
  });

  it('lanza si el YAML tiene un patrón prohibido en una clave de proveedor', () => {
    const ruta = join(dir, 'profile.yml');
    writeFileSync(
      ruta,
      [
        'version: 1',
        'profesor:',
        '  nombre: X',
        '  idioma: es-ES',
        'proveedores:',
        '  ollama-cloud:',
        '    activo: true',
        '    api_key: sk-fugada-manual',
        '    modelo_default: gpt-oss-120b',
        '    env_var_clave: OLLAMA_API_KEY',
        'cifrado_reposo:',
        '  activado: false',
      ].join('\n'),
    );
    expect(() => leerPerfil(ruta)).toThrow();
  });

  it('lanza si version no es 1 (forward compat: si encuentras v2 paras)', () => {
    const ruta = join(dir, 'profile.yml');
    writeFileSync(
      ruta,
      [
        'version: 2',
        'profesor:',
        '  nombre: X',
        '  idioma: es-ES',
        'proveedores: {}',
        'cifrado_reposo:',
        '  activado: false',
      ].join('\n'),
    );
    expect(() => leerPerfil(ruta)).toThrow();
  });
});

// ---------------------------------------------------------------------------
// escribirCredencialesAtomico
// ---------------------------------------------------------------------------

describe('escribirCredencialesAtomico: parser estricto KEY=value sin shell', () => {
  let dir: string;

  beforeEach(() => {
    dir = crearDirTemporal();
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it('escribe pares válidos con permisos 0600', () => {
    const ruta = join(dir, 'credentials.env');
    escribirCredencialesAtomico(ruta, {
      OLLAMA_API_KEY: 'abc123',
      ANTHROPIC_API_KEY: 'sk-ant-XYZ',
    });
    expect(existsSync(ruta)).toBe(true);
    const modo = statSync(ruta).mode & 0o777;
    expect(modo).toBe(0o600);
    const contenido = readFileSync(ruta, 'utf8');
    expect(contenido).toContain('OLLAMA_API_KEY=abc123');
    expect(contenido).toContain('ANTHROPIC_API_KEY=sk-ant-XYZ');
  });

  it('rechaza valor con \\n', () => {
    const ruta = join(dir, 'credentials.env');
    expect(() =>
      escribirCredencialesAtomico(ruta, { ANTHROPIC_API_KEY: 'linea1\nlinea2' }),
    ).toThrow();
  });

  it('rechaza valor con \\r', () => {
    const ruta = join(dir, 'credentials.env');
    expect(() =>
      escribirCredencialesAtomico(ruta, { ANTHROPIC_API_KEY: 'linea1\rlinea2' }),
    ).toThrow();
  });

  it('rechaza valor con $(...) (sospecha de expansión)', () => {
    const ruta = join(dir, 'credentials.env');
    expect(() => escribirCredencialesAtomico(ruta, { ANTHROPIC_API_KEY: '$(whoami)' })).toThrow();
  });

  it('rechaza nombre de clave fuera del patrón [A-Z_][A-Z0-9_]*', () => {
    const ruta = join(dir, 'credentials.env');
    expect(() => escribirCredencialesAtomico(ruta, { 'algo-malo': 'x' })).toThrow();
    expect(() => escribirCredencialesAtomico(ruta, { 'algo malo': 'x' })).toThrow();
  });

  it('rechaza valor vacío', () => {
    const ruta = join(dir, 'credentials.env');
    expect(() => escribirCredencialesAtomico(ruta, { ANTHROPIC_API_KEY: '' })).toThrow();
  });
});

// ---------------------------------------------------------------------------
// cargarCredenciales: respetar profile.yml, permisos 0600, parser estricto
// ---------------------------------------------------------------------------

describe('cargarCredenciales: lectura y carga en process.env', () => {
  let dir: string;
  let snap: SnapshotEnv;

  beforeEach(() => {
    dir = crearDirTemporal();
    snap = snapshotEnv();
    delete process.env['OLLAMA_API_KEY'];
    delete process.env['ANTHROPIC_API_KEY'];
    delete process.env['OPENAI_API_KEY'];
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
    restaurarEnv(snap);
  });

  it('carga sólo las env vars declaradas en profile.yml; ignora las demás', () => {
    const rutaPerfil = join(dir, 'profile.yml');
    escribirPerfilAtomico(rutaPerfil, perfilDeEjemplo()); // declara OLLAMA_API_KEY
    const rutaCreds = obtenerRutaCredenciales(rutaPerfil);
    escribirCredencialesAtomico(rutaCreds, {
      OLLAMA_API_KEY: 'cargada',
      ANTHROPIC_API_KEY: 'no-declarada-debe-ignorarse',
    });
    const resultado = cargarCredenciales(rutaPerfil);
    expect(process.env['OLLAMA_API_KEY']).toBe('cargada');
    expect(process.env['ANTHROPIC_API_KEY']).toBeUndefined();
    expect(resultado.cargadas).toBe(1);
    expect(resultado.ignoradas).toEqual(['ANTHROPIC_API_KEY']);
  });

  it('rechaza si credentials.env tiene permisos != 0600', () => {
    const rutaPerfil = join(dir, 'profile.yml');
    escribirPerfilAtomico(rutaPerfil, perfilDeEjemplo());
    const rutaCreds = obtenerRutaCredenciales(rutaPerfil);
    escribirCredencialesAtomico(rutaCreds, { OLLAMA_API_KEY: 'x' });
    chmodSync(rutaCreds, 0o644);
    expect(() => cargarCredenciales(rutaPerfil)).toThrow();
  });

  it('no falla si credentials.env no existe (silencioso, no carga nada)', () => {
    const rutaPerfil = join(dir, 'profile.yml');
    escribirPerfilAtomico(rutaPerfil, perfilDeEjemplo());
    const resultado = cargarCredenciales(rutaPerfil);
    expect(resultado.cargadas).toBe(0);
    expect(resultado.ignoradas).toEqual([]);
  });

  it('rechaza fichero con línea inválida (con espacios o sin =)', () => {
    const rutaPerfil = join(dir, 'profile.yml');
    escribirPerfilAtomico(rutaPerfil, perfilDeEjemplo());
    const rutaCreds = obtenerRutaCredenciales(rutaPerfil);
    // Escritura directa (sin pasar por escribirCredencialesAtomico).
    writeFileSync(rutaCreds, 'OLLAMA_API_KEY = con-espacios\n', { mode: 0o600 });
    expect(() => cargarCredenciales(rutaPerfil)).toThrow();
  });

  it('rechaza fichero con valor entre comillas', () => {
    const rutaPerfil = join(dir, 'profile.yml');
    escribirPerfilAtomico(rutaPerfil, perfilDeEjemplo());
    const rutaCreds = obtenerRutaCredenciales(rutaPerfil);
    writeFileSync(rutaCreds, 'OLLAMA_API_KEY="con-comillas"\n', { mode: 0o600 });
    expect(() => cargarCredenciales(rutaPerfil)).toThrow();
  });
});
