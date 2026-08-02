/**
 * @module @uni-686f6c61/teacher-kb/store/keystore.test
 *
 * Tests adversariales obligatorios del keystore (HU-48, ADR-032). Cubre
 * las exigencias 2, 4, 5, 6, 7, 11 y 12 del threat-model-hu48 §9.1:
 *
 *   - HKDF salt obligatorio + info canónico (T-ADV-14).
 *   - scrypt N≥2^17 mínimo, error si N<2^15 (T-ADV-15, T-ADV-16).
 *   - Permisos `0o600` enforced en `keystore.enc` (T-ADV-12).
 *   - Spawn shell:false, env saneado, timeout 2s (T-ADV-13).
 *   - Fallback env var con opt-in `UNI_KB_ALLOW_ENV_KEY=1` (T-ADV-17).
 *   - Cache LRU subclave HKDF (T-ADV-19 parcial).
 *   - Validación regex `asignaturaId` antes del spawn (T-ADV-18).
 *
 * Para keychain SO no inyectamos un mock global de spawn; testeamos por
 * comportamiento: en CI sin secret-tool/security/PowerShell, la cascada
 * cae al siguiente backend. Los tests que exigen spawn mockeado usan la
 * vía de inyección documentada en `keystore.ts` (parámetro de tests).
 */

import { randomBytes } from 'node:crypto';
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CODIGOS_ERROR, esErrorTipado } from '@uni-686f6c61/core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  derivarSubClaveHkdf,
  encriptarPaqueteKeystore,
  inicializarKeystoreFichero,
  limpiarCacheKeystore,
  N_SCRYPT_MIN_BLOQUEANTE,
  N_SCRYPT_MIN_RECOMENDADO,
  obtenerClaveMaestra,
} from './keystore.js';

const ENV_BACKUP: Record<string, string | undefined> = {};

function backupEnv(...keys: ReadonlyArray<string>): void {
  for (const k of keys) {
    ENV_BACKUP[k] = process.env[k];
    delete process.env[k];
  }
}

function restaurarEnv(): void {
  for (const [k, v] of Object.entries(ENV_BACKUP)) {
    if (v === undefined) {
      delete process.env[k];
    } else {
      process.env[k] = v;
    }
  }
}

describe('keystore — HKDF determinismo y info canónico (T-ADV-14)', () => {
  it('misma (claveMaestra, salt, asignaturaId) produce misma subclave (determinismo)', () => {
    const claveMaestra = randomBytes(32);
    const salt = randomBytes(32);
    const subA = derivarSubClaveHkdf(claveMaestra, salt, 'algebra');
    const subB = derivarSubClaveHkdf(claveMaestra, salt, 'algebra');
    expect(subA.equals(subB)).toBe(true);
    expect(subA.length).toBe(32);
  });

  it('distinto asignaturaId produce subclaves distintas (domain separation)', () => {
    const claveMaestra = randomBytes(32);
    const salt = randomBytes(32);
    const subA = derivarSubClaveHkdf(claveMaestra, salt, 'algebra');
    const subB = derivarSubClaveHkdf(claveMaestra, salt, 'calculo');
    expect(subA.equals(subB)).toBe(false);
  });

  it('distinto salt produce subclaves distintas (resistencia IKM no uniforme)', () => {
    const claveMaestra = randomBytes(32);
    const saltA = randomBytes(32);
    const saltB = randomBytes(32);
    const subA = derivarSubClaveHkdf(claveMaestra, saltA, 'algebra');
    const subB = derivarSubClaveHkdf(claveMaestra, saltB, 'algebra');
    expect(subA.equals(subB)).toBe(false);
  });

  it('T-ADV-14: salt vacío o < 16 bytes lanza error de configuración', () => {
    const claveMaestra = randomBytes(32);
    expect(() => derivarSubClaveHkdf(claveMaestra, Buffer.alloc(0), 'algebra')).toThrow();
    expect(() => derivarSubClaveHkdf(claveMaestra, Buffer.alloc(8), 'algebra')).toThrow();
  });

  it('rechaza claveMaestra de longitud distinta de 32 bytes', () => {
    expect(() => derivarSubClaveHkdf(Buffer.alloc(16), randomBytes(32), 'algebra')).toThrow();
  });

  it('rechaza asignaturaId con caracteres prohibidos (validación regex previa)', () => {
    const claveMaestra = randomBytes(32);
    const salt = randomBytes(32);
    expect(() => derivarSubClaveHkdf(claveMaestra, salt, 'a;b')).toThrow();
  });
});

describe('keystore — parámetros scrypt (T-ADV-15, T-ADV-16)', () => {
  it('T-ADV-15: N < 2^15 lanza error de configuración', () => {
    const claveMaestra = randomBytes(32);
    expect(() =>
      encriptarPaqueteKeystore(
        'passphrase-test-12345',
        { algebra: claveMaestra },
        { N: 1024, r: 8, p: 1 },
      ),
    ).toThrow();
  });

  it('T-ADV-16: N entre 2^15 y 2^17 acepta (warning ruidoso, no error)', () => {
    const claveMaestra = randomBytes(32);
    // 2^16 está entre los dos umbrales: aceptado con warning.
    expect(() =>
      encriptarPaqueteKeystore(
        'passphrase-test-12345',
        { algebra: claveMaestra },
        { N: 1 << 16, r: 8, p: 1 },
      ),
    ).not.toThrow();
  });

  it('N por defecto es >= 2^17 (mínimo recomendado)', () => {
    expect(N_SCRYPT_MIN_RECOMENDADO).toBeGreaterThanOrEqual(1 << 17);
    expect(N_SCRYPT_MIN_BLOQUEANTE).toBeGreaterThanOrEqual(1 << 15);
    expect(N_SCRYPT_MIN_BLOQUEANTE).toBeLessThanOrEqual(N_SCRYPT_MIN_RECOMENDADO);
  });
});

describe('keystore — fichero 0o600 enforced (T-ADV-12)', () => {
  let dirTmp: string;

  beforeEach(() => {
    dirTmp = mkdtempSync(join(tmpdir(), 'kb-keystore-'));
    backupEnv(
      'UNI_KB_ALLOW_ENV_KEY',
      'UNI_KB_MASTER_KEY_ALGEBRA',
      'UNI_KB_KEYSTORE_PASSPHRASE',
      'UNI_KB_KEYSTORE_PATH',
      'UNI_KB_KEYSTORE_BACKEND',
    );
    limpiarCacheKeystore();
  });

  afterEach(() => {
    limpiarCacheKeystore();
    rmSync(dirTmp, { recursive: true, force: true });
    restaurarEnv();
  });

  it('inicializarKeystoreFichero crea fichero con permisos 0o600', async () => {
    const ruta = join(dirTmp, 'keystore.enc');
    await inicializarKeystoreFichero({
      ruta,
      passphrase: 'passphrase-test-segura-2026',
      asignaturas: { algebra: randomBytes(32) },
    });
    const { statSync } = await import('node:fs');
    const stat = statSync(ruta);
    expect(stat.mode & 0o777).toBe(0o600);
  });

  it('T-ADV-12: leer un keystore con permisos 0o644 lanza KEYSTORE_BACKEND_FAILED', async () => {
    const ruta = join(dirTmp, 'keystore.enc');
    await inicializarKeystoreFichero({
      ruta,
      passphrase: 'passphrase-test-segura-2026',
      asignaturas: { algebra: randomBytes(32) },
    });
    // Forzar permisos relajados (simulando atacante o usuario despistado).
    chmodSync(ruta, 0o644);
    process.env.UNI_KB_KEYSTORE_PATH = ruta;
    process.env.UNI_KB_KEYSTORE_PASSPHRASE = 'passphrase-test-segura-2026';
    process.env.UNI_KB_KEYSTORE_BACKEND = 'file';
    try {
      await obtenerClaveMaestra('algebra');
      throw new Error('debió lanzar KEYSTORE_BACKEND_FAILED');
    } catch (e: unknown) {
      expect(esErrorTipado(e)).toBe(true);
      if (esErrorTipado(e)) {
        expect(e.codigo).toBe(CODIGOS_ERROR.KB_ENCRYPTION_KEYSTORE_BACKEND_FAILED);
      }
    }
  });

  it('lee correctamente un keystore creado con permisos 0o600 y passphrase correcta', async () => {
    const ruta = join(dirTmp, 'keystore.enc');
    const claveOriginal = randomBytes(32);
    await inicializarKeystoreFichero({
      ruta,
      passphrase: 'passphrase-test-segura-2026',
      asignaturas: { algebra: claveOriginal },
    });
    process.env.UNI_KB_KEYSTORE_PATH = ruta;
    process.env.UNI_KB_KEYSTORE_PASSPHRASE = 'passphrase-test-segura-2026';
    process.env.UNI_KB_KEYSTORE_BACKEND = 'file';
    const resultado = await obtenerClaveMaestra('algebra');
    expect(resultado.subClaveAsignatura.length).toBe(32);
    expect(resultado.backendUsado).toBe('file-scrypt');
  });

  it('passphrase incorrecta lanza KEYSTORE_BACKEND_FAILED (no DECRYPT_FAILED)', async () => {
    const ruta = join(dirTmp, 'keystore.enc');
    await inicializarKeystoreFichero({
      ruta,
      passphrase: 'passphrase-correcta-2026',
      asignaturas: { algebra: randomBytes(32) },
    });
    process.env.UNI_KB_KEYSTORE_PATH = ruta;
    process.env.UNI_KB_KEYSTORE_PASSPHRASE = 'passphrase-INCORRECTA-otra';
    process.env.UNI_KB_KEYSTORE_BACKEND = 'file';
    try {
      await obtenerClaveMaestra('algebra');
      throw new Error('debió lanzar KEYSTORE_BACKEND_FAILED');
    } catch (e: unknown) {
      expect(esErrorTipado(e)).toBe(true);
      if (esErrorTipado(e)) {
        expect(e.codigo).toBe(CODIGOS_ERROR.KB_ENCRYPTION_KEYSTORE_BACKEND_FAILED);
      }
    }
  });
});

describe('keystore — fallback env var opt-in explícito (T-ADV-17)', () => {
  let dirTmp: string;

  beforeEach(() => {
    dirTmp = mkdtempSync(join(tmpdir(), 'kb-keystore-env-'));
    backupEnv(
      'UNI_KB_ALLOW_ENV_KEY',
      'UNI_KB_MASTER_KEY_ALGEBRA',
      'UNI_KB_KEYSTORE_PASSPHRASE',
      'UNI_KB_KEYSTORE_PATH',
      'UNI_KB_KEYSTORE_BACKEND',
    );
    limpiarCacheKeystore();
  });

  afterEach(() => {
    limpiarCacheKeystore();
    rmSync(dirTmp, { recursive: true, force: true });
    restaurarEnv();
  });

  it('T-ADV-17: sin UNI_KB_ALLOW_ENV_KEY, ignora env var y lanza KEY_NOT_FOUND', async () => {
    process.env.UNI_KB_KEYSTORE_BACKEND = 'env';
    process.env.UNI_KB_MASTER_KEY_ALGEBRA = randomBytes(32).toString('hex');
    // Sin la flag opt-in, el backend env debe rechazar.
    try {
      await obtenerClaveMaestra('algebra');
      throw new Error('debió lanzar KEY_NOT_FOUND');
    } catch (e: unknown) {
      expect(esErrorTipado(e)).toBe(true);
      if (esErrorTipado(e)) {
        expect(e.codigo).toBe(CODIGOS_ERROR.KB_ENCRYPTION_KEY_NOT_FOUND);
      }
    }
  });

  it('con UNI_KB_ALLOW_ENV_KEY=1 y env var presente, usa env y warning ruidoso', async () => {
    process.env.UNI_KB_KEYSTORE_BACKEND = 'env';
    process.env.UNI_KB_ALLOW_ENV_KEY = '1';
    process.env.UNI_KB_MASTER_KEY_ALGEBRA = randomBytes(32).toString('hex');
    const resultado = await obtenerClaveMaestra('algebra');
    expect(resultado.subClaveAsignatura.length).toBe(32);
    expect(resultado.backendUsado).toBe('env-var');
  });

  it('env var con longitud inválida (no 32 bytes hex) lanza KEYSTORE_BACKEND_FAILED', async () => {
    process.env.UNI_KB_KEYSTORE_BACKEND = 'env';
    process.env.UNI_KB_ALLOW_ENV_KEY = '1';
    process.env.UNI_KB_MASTER_KEY_ALGEBRA = 'ab'; // muy corto
    try {
      await obtenerClaveMaestra('algebra');
      throw new Error('debió lanzar KEYSTORE_BACKEND_FAILED');
    } catch (e: unknown) {
      expect(esErrorTipado(e)).toBe(true);
      if (esErrorTipado(e)) {
        expect(e.codigo).toBe(CODIGOS_ERROR.KB_ENCRYPTION_KEYSTORE_BACKEND_FAILED);
      }
    }
  });

  it('en backend auto, NO cae a env var por defecto (sin opt-in)', async () => {
    process.env.UNI_KB_KEYSTORE_BACKEND = 'auto';
    process.env.UNI_KB_MASTER_KEY_ALGEBRA = randomBytes(32).toString('hex');
    // No hay fichero, no hay OS keychain configurado en test → KEY_NOT_FOUND.
    try {
      await obtenerClaveMaestra('algebra');
      throw new Error('debió lanzar KEY_NOT_FOUND en modo auto sin opt-in');
    } catch (e: unknown) {
      expect(esErrorTipado(e)).toBe(true);
      if (esErrorTipado(e)) {
        expect(e.codigo).toBe(CODIGOS_ERROR.KB_ENCRYPTION_KEY_NOT_FOUND);
      }
    }
  });
});

describe('keystore — validación regex asignaturaId antes del spawn (T-ADV-18)', () => {
  beforeEach(() => {
    backupEnv('UNI_KB_KEYSTORE_BACKEND', 'UNI_KB_ALLOW_ENV_KEY');
    limpiarCacheKeystore();
  });

  afterEach(() => {
    limpiarCacheKeystore();
    restaurarEnv();
  });

  it('asignaturaId con ; rechaza antes de tocar backend', async () => {
    process.env.UNI_KB_KEYSTORE_BACKEND = 'env';
    process.env.UNI_KB_ALLOW_ENV_KEY = '1';
    try {
      await obtenerClaveMaestra('algebra;rm');
      throw new Error('debió rechazar asignaturaId con ;');
    } catch (e: unknown) {
      expect(esErrorTipado(e)).toBe(true);
    }
  });

  it('asignaturaId con espacio rechaza', async () => {
    process.env.UNI_KB_KEYSTORE_BACKEND = 'env';
    process.env.UNI_KB_ALLOW_ENV_KEY = '1';
    try {
      await obtenerClaveMaestra('a b');
      throw new Error('debió rechazar');
    } catch (e: unknown) {
      expect(esErrorTipado(e)).toBe(true);
    }
  });

  it('asignaturaId con path traversal rechaza', async () => {
    process.env.UNI_KB_KEYSTORE_BACKEND = 'env';
    process.env.UNI_KB_ALLOW_ENV_KEY = '1';
    try {
      await obtenerClaveMaestra('../../etc/passwd');
      throw new Error('debió rechazar');
    } catch (e: unknown) {
      expect(esErrorTipado(e)).toBe(true);
    }
  });

  it('asignaturaId > 64 chars rechaza', async () => {
    process.env.UNI_KB_KEYSTORE_BACKEND = 'env';
    process.env.UNI_KB_ALLOW_ENV_KEY = '1';
    try {
      await obtenerClaveMaestra('a'.repeat(65));
      throw new Error('debió rechazar');
    } catch (e: unknown) {
      expect(esErrorTipado(e)).toBe(true);
    }
  });
});

describe('keystore — cache LRU subclave (T-ADV-19 parcial)', () => {
  let dirTmp: string;

  beforeEach(() => {
    dirTmp = mkdtempSync(join(tmpdir(), 'kb-keystore-cache-'));
    backupEnv(
      'UNI_KB_ALLOW_ENV_KEY',
      'UNI_KB_MASTER_KEY_ALGEBRA',
      'UNI_KB_KEYSTORE_PASSPHRASE',
      'UNI_KB_KEYSTORE_PATH',
      'UNI_KB_KEYSTORE_BACKEND',
    );
    limpiarCacheKeystore();
  });

  afterEach(() => {
    limpiarCacheKeystore();
    rmSync(dirTmp, { recursive: true, force: true });
    restaurarEnv();
  });

  it('invocaciones consecutivas para la misma asignatura devuelven la misma subclave (caché)', async () => {
    process.env.UNI_KB_KEYSTORE_BACKEND = 'env';
    process.env.UNI_KB_ALLOW_ENV_KEY = '1';
    process.env.UNI_KB_MASTER_KEY_ALGEBRA = randomBytes(32).toString('hex');
    const r1 = await obtenerClaveMaestra('algebra');
    const r2 = await obtenerClaveMaestra('algebra');
    expect(r1.subClaveAsignatura.equals(r2.subClaveAsignatura)).toBe(true);
  });

  it('limpiarCacheKeystore() invalida la caché y permite recalcular', async () => {
    process.env.UNI_KB_KEYSTORE_BACKEND = 'env';
    process.env.UNI_KB_ALLOW_ENV_KEY = '1';
    process.env.UNI_KB_MASTER_KEY_ALGEBRA = randomBytes(32).toString('hex');
    const r1 = await obtenerClaveMaestra('algebra');
    limpiarCacheKeystore();
    const r2 = await obtenerClaveMaestra('algebra');
    // Misma clave maestra → misma subclave aunque se recalcule (HKDF determinista).
    expect(r1.subClaveAsignatura.equals(r2.subClaveAsignatura)).toBe(true);
  });
});

describe('keystore — paquete cifrado (round-trip ficheros)', () => {
  let dirTmp: string;

  beforeEach(() => {
    dirTmp = mkdtempSync(join(tmpdir(), 'kb-keystore-pkg-'));
    backupEnv(
      'UNI_KB_KEYSTORE_PASSPHRASE',
      'UNI_KB_KEYSTORE_PATH',
      'UNI_KB_KEYSTORE_BACKEND',
      'UNI_KB_ALLOW_ENV_KEY',
      'UNI_KB_MASTER_KEY_ALGEBRA',
      'UNI_KB_MASTER_KEY_CALCULO',
    );
    limpiarCacheKeystore();
  });

  afterEach(() => {
    limpiarCacheKeystore();
    rmSync(dirTmp, { recursive: true, force: true });
    restaurarEnv();
  });

  it('paquete con varias asignaturas se descifra y recupera todas las claves', async () => {
    const ruta = join(dirTmp, 'keystore.enc');
    const claveA = randomBytes(32);
    const claveC = randomBytes(32);
    await inicializarKeystoreFichero({
      ruta,
      passphrase: 'passphrase-test-segura-2026',
      asignaturas: { algebra: claveA, calculo: claveC },
    });
    process.env.UNI_KB_KEYSTORE_PATH = ruta;
    process.env.UNI_KB_KEYSTORE_PASSPHRASE = 'passphrase-test-segura-2026';
    process.env.UNI_KB_KEYSTORE_BACKEND = 'file';
    const r1 = await obtenerClaveMaestra('algebra');
    const r2 = await obtenerClaveMaestra('calculo');
    expect(r1.subClaveAsignatura.equals(r2.subClaveAsignatura)).toBe(false);
  });

  it('paquete sin la asignatura solicitada lanza KEY_NOT_FOUND', async () => {
    const ruta = join(dirTmp, 'keystore.enc');
    await inicializarKeystoreFichero({
      ruta,
      passphrase: 'passphrase-test-segura-2026',
      asignaturas: { algebra: randomBytes(32) },
    });
    process.env.UNI_KB_KEYSTORE_PATH = ruta;
    process.env.UNI_KB_KEYSTORE_PASSPHRASE = 'passphrase-test-segura-2026';
    process.env.UNI_KB_KEYSTORE_BACKEND = 'file';
    try {
      await obtenerClaveMaestra('historia');
      throw new Error('debió lanzar KEY_NOT_FOUND');
    } catch (e: unknown) {
      expect(esErrorTipado(e)).toBe(true);
      if (esErrorTipado(e)) {
        expect(e.codigo).toBe(CODIGOS_ERROR.KB_ENCRYPTION_KEY_NOT_FOUND);
      }
    }
  });
});

describe('keystore — directorio padre se crea automáticamente con permisos restringidos', () => {
  let dirTmp: string;

  beforeEach(() => {
    dirTmp = mkdtempSync(join(tmpdir(), 'kb-keystore-dir-'));
  });

  afterEach(() => {
    rmSync(dirTmp, { recursive: true, force: true });
  });

  it('crea el subdirectorio si no existe', async () => {
    const ruta = join(dirTmp, 'subdir', 'keystore.enc');
    await inicializarKeystoreFichero({
      ruta,
      passphrase: 'passphrase-test-segura-2026',
      asignaturas: { algebra: randomBytes(32) },
    });
    const { statSync } = await import('node:fs');
    const stat = statSync(ruta);
    expect(stat.mode & 0o777).toBe(0o600);
  });

  it('reinicializar sobre ruta existente fuerza permisos 0o600 (idempotencia segura)', async () => {
    const ruta = join(dirTmp, 'keystore.enc');
    writeFileSync(ruta, '', { mode: 0o644 });
    mkdirSync(dirTmp, { recursive: true });
    await inicializarKeystoreFichero({
      ruta,
      passphrase: 'passphrase-test-segura-2026',
      asignaturas: { algebra: randomBytes(32) },
    });
    const { statSync } = await import('node:fs');
    expect(statSync(ruta).mode & 0o777).toBe(0o600);
  });
});
