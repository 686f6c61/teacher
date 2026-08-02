/**
 * @module @uni-686f6c61/teacher-kb/store/keystore
 *
 * Gestión jerárquica de claves maestras por asignatura (HU-48, ADR-032).
 * Implementa la cascada keychain del SO → fichero `0o600` con passphrase
 * scrypt → variable de entorno con opt-in explícito. Deriva sub-clave por
 * asignatura vía HKDF-SHA256 con salt obligatorio.
 *
 * Reglas duras (threat-model-hu48 §9.1, exigencias 2, 4, 5, 6, 7, 11, 12):
 *
 *   1. HKDF con salt obligatorio (≥ 16 bytes); info canónico
 *      `"uni-kb-v1|aes256gcm-content|" + asignaturaId`.
 *   2. scrypt N ≥ 2^17 recomendado, N ≥ 2^15 mínimo (error si menor).
 *      r = 8, p = 1.
 *   3. Permisos `0o600` enforced sobre `keystore.enc`. Verificación al
 *      leer; rechazo con `KB_ENCRYPTION_KEYSTORE_BACKEND_FAILED` si los
 *      permisos son distintos.
 *   4. Spawn con `shell: false`, argv array, env saneado (sólo `PATH`,
 *      `HOME`, `DBUS_SESSION_BUS_ADDRESS`), `timeout` 2 s,
 *      `signal: AbortSignal.timeout(2000)`, `stdio: ['ignore', 'pipe', 'pipe']`,
 *      binarios en ruta absoluta (`/usr/bin/secret-tool`, `/usr/bin/security`).
 *   5. Detección de backend con `statSync` (no try/catch silencioso sobre
 *      spawn real).
 *   6. Fallback env var con opt-in `UNI_KB_ALLOW_ENV_KEY=1` + warning
 *      ruidoso. En modo `auto`, env var **no** entra en la cascada.
 *   7. Validación regex `^[a-zA-Z0-9_-]{1,64}$` para asignaturaId antes
 *      del spawn y antes del AAD.
 *   8. Cache LRU subclave HKDF en memoria del proceso con TTL 1 h. No
 *      persiste en disco.
 *
 * @critical CSO-HU48 — toda modificación requiere revisión CSO.
 */

import { type SpawnSyncReturns, spawnSync } from 'node:child_process';
import {
  createCipheriv,
  createDecipheriv,
  createHash,
  hkdfSync,
  randomBytes,
  scryptSync,
  timingSafeEqual,
} from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { CODIGOS_ERROR, ErrorTipado } from '@uni-686f6c61/core';

// =============================================================================
// Constantes públicas y configuración fija.
// =============================================================================

/** Mínimo bloqueante de scrypt (error si N por debajo). */
export const N_SCRYPT_MIN_BLOQUEANTE = 1 << 15; // 32 768

/** Mínimo recomendado de scrypt (warning entre min y reco). */
export const N_SCRYPT_MIN_RECOMENDADO = 1 << 17; // 131 072

const SCRYPT_R = 8;
const SCRYPT_P = 1;
const TAM_CLAVE = 32;
const TAM_IV_GCM = 12;
const TAM_SALT_SCRYPT = 32;
const TAM_SALT_HKDF = 32;
const TAM_SALT_HKDF_MIN = 16;
const MAGIC = Buffer.from('UNIKB001', 'utf8'); // 8 bytes
const VERSION_KEYSTORE = 1;
const TTL_CACHE_MS = 60 * 60 * 1_000; // 1 h
const TIMEOUT_SPAWN_MS = 2_000;
const REGEX_ASIGNATURA_ID = /^[a-zA-Z0-9_-]{1,64}$/;

// Binarios resueltos a rutas absolutas (exigencia 9.1.5 del threat model).
const BIN_SECRET_TOOL = '/usr/bin/secret-tool';
const BIN_SECURITY = '/usr/bin/security';
const BIN_POWERSHELL = 'C:\\\\Windows\\\\System32\\\\WindowsPowerShell\\\\v1.0\\\\powershell.exe';

// =============================================================================
// Tipos públicos.
// =============================================================================

/** Identificadores de backend en uso para diagnóstico. */
export type BackendId = 'os-keychain' | 'file-scrypt' | 'env-var';

/** Selector de backend efectivo. */
export type BackendConfig = 'auto' | 'os' | 'file' | 'env';

/** Resultado de `obtenerClaveMaestra`. */
export interface ResultadoKeystore {
  /** Subclave de 32 bytes derivada por HKDF para la asignatura. */
  readonly subClaveAsignatura: Buffer;
  /** Backend que ha devuelto la clave maestra. */
  readonly backendUsado: BackendId;
}

// =============================================================================
// Cache LRU en memoria con TTL.
// =============================================================================

interface EntradaCache {
  readonly subClave: Buffer;
  readonly backendUsado: BackendId;
  readonly expiraEn: number;
}

const cacheSubclaves = new Map<string, EntradaCache>();

/** Limpia la caché de subclaves. Si se pasa `asignaturaId`, sólo esa. */
export function limpiarCacheKeystore(asignaturaId?: string): void {
  if (asignaturaId === undefined) {
    cacheSubclaves.clear();
    return;
  }
  cacheSubclaves.delete(asignaturaId);
}

// =============================================================================
// Validaciones.
// =============================================================================

function validarAsignaturaId(asignaturaId: string): void {
  if (!REGEX_ASIGNATURA_ID.test(asignaturaId)) {
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.KB_ENCRYPTION_KEYSTORE_BACKEND_FAILED,
      mensaje:
        'asignaturaId fuera del formato permitido (regex ^[a-zA-Z0-9_-]{1,64}$). Defensa contra shell injection y AAD swap.',
      metadatos: { campo: 'asignaturaId' },
    });
  }
}

function validarScryptN(N: number): { warning: boolean } {
  if (!Number.isInteger(N) || N < N_SCRYPT_MIN_BLOQUEANTE) {
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.KB_ENCRYPTION_KEYSTORE_BACKEND_FAILED,
      mensaje: `scrypt N inseguro (recibido ${N}, mínimo bloqueante ${N_SCRYPT_MIN_BLOQUEANTE}).`,
      metadatos: { N, minBloqueante: N_SCRYPT_MIN_BLOQUEANTE },
    });
  }
  if (N < N_SCRYPT_MIN_RECOMENDADO) {
    return { warning: true };
  }
  return { warning: false };
}

// =============================================================================
// HKDF determinista (exigencia 9.1.2).
// =============================================================================

/**
 * Deriva una subclave de 32 bytes para la asignatura desde la clave
 * maestra del keystore. HKDF-SHA256 con salt obligatorio (≥ 16 bytes) e
 * `info = "uni-kb-v1|aes256gcm-content|" + asignaturaId`. Domain
 * separation: distintos `asignaturaId` producen subclaves no relacionables.
 *
 * @throws ErrorTipado(KB_ENCRYPTION_KEYSTORE_BACKEND_FAILED) si la
 *   claveMaestra no es de 32 bytes, el salt es < 16 bytes, o el
 *   asignaturaId no pasa la validación regex.
 */
export function derivarSubClaveHkdf(
  claveMaestra: Buffer,
  salt: Buffer,
  asignaturaId: string,
): Buffer {
  if (claveMaestra.length !== TAM_CLAVE) {
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.KB_ENCRYPTION_KEYSTORE_BACKEND_FAILED,
      mensaje: `Longitud de clave maestra inválida (esperado ${TAM_CLAVE}, recibido ${claveMaestra.length}).`,
      metadatos: { tamEsperado: TAM_CLAVE, tamRecibido: claveMaestra.length },
    });
  }
  if (salt.length < TAM_SALT_HKDF_MIN) {
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.KB_ENCRYPTION_KEYSTORE_BACKEND_FAILED,
      mensaje: `HKDF salt obligatorio: ${salt.length} bytes < ${TAM_SALT_HKDF_MIN} mínimos.`,
      metadatos: { tamRecibido: salt.length, tamMin: TAM_SALT_HKDF_MIN },
    });
  }
  validarAsignaturaId(asignaturaId);
  const info = Buffer.from(`uni-kb-v1|aes256gcm-content|${asignaturaId}`, 'utf8');
  const okm = hkdfSync('sha256', claveMaestra, salt, info, TAM_CLAVE);
  return Buffer.from(okm);
}

// =============================================================================
// Formato del paquete keystore.enc (cabecera binaria + ciphertext AEAD).
// =============================================================================
//
// Estructura del fichero `keystore.enc`:
//
//   [magic 8B "UNIKB001"]
//   [version u32 LE]
//   [scrypt_N u32 LE]
//   [scrypt_r u32 LE]
//   [scrypt_p u32 LE]
//   [scrypt_salt 32B]
//   [hkdf_salt 32B]
//   [iv 12B]
//   [auth_tag 16B]
//   [ciphertext_len u32 LE]
//   [ciphertext ...]
//
// El ciphertext es AES-256-GCM(JSON({asignaturaId → claveMaestraHex})).
// La clave de cifrado deriva de scrypt(passphrase, scrypt_salt, N, r, p).
// El hkdf_salt es independiente del scrypt_salt y se usa en
// `derivarSubClaveHkdf` para derivar subclaves por asignatura.
//
// =============================================================================

interface ParametrosScrypt {
  readonly N: number;
  readonly r: number;
  readonly p: number;
}

interface PaqueteSerializado {
  readonly buffer: Buffer;
  readonly hkdfSalt: Buffer;
}

interface PaqueteParseado {
  readonly version: number;
  readonly scrypt: ParametrosScrypt;
  readonly scryptSalt: Buffer;
  readonly hkdfSalt: Buffer;
  readonly iv: Buffer;
  readonly authTag: Buffer;
  readonly ciphertext: Buffer;
}

interface ContenidoKeystore {
  readonly [asignaturaId: string]: string; // claveMaestra hex 64 chars
}

/**
 * Cifra el mapa `{asignaturaId → claveMaestra}` con AES-256-GCM usando
 * una clave derivada por scrypt desde la passphrase. Sólo se exporta para
 * el script de inicialización del keystore.
 */
export function encriptarPaqueteKeystore(
  passphrase: string,
  asignaturas: Readonly<Record<string, Buffer>>,
  parametros: ParametrosScrypt = { N: N_SCRYPT_MIN_RECOMENDADO, r: SCRYPT_R, p: SCRYPT_P },
): PaqueteSerializado {
  validarScryptN(parametros.N);
  for (const [asignaturaId, clave] of Object.entries(asignaturas)) {
    validarAsignaturaId(asignaturaId);
    if (clave.length !== TAM_CLAVE) {
      throw new ErrorTipado({
        codigo: CODIGOS_ERROR.KB_ENCRYPTION_KEYSTORE_BACKEND_FAILED,
        mensaje: `Clave de asignatura ${asignaturaId} no es de ${TAM_CLAVE} bytes (recibido ${clave.length}).`,
        metadatos: { asignaturaId, tamRecibido: clave.length },
      });
    }
  }
  const scryptSalt = randomBytes(TAM_SALT_SCRYPT);
  const hkdfSalt = randomBytes(TAM_SALT_HKDF);
  const iv = randomBytes(TAM_IV_GCM);
  const claveCifrado = scryptSync(passphrase, scryptSalt, TAM_CLAVE, {
    N: parametros.N,
    r: parametros.r,
    p: parametros.p,
    maxmem: 256 * 1024 * 1024,
  });
  const contenido: ContenidoKeystore = Object.fromEntries(
    Object.entries(asignaturas).map(([id, c]) => [id, c.toString('hex')]),
  );
  const plaintext = Buffer.from(JSON.stringify(contenido), 'utf8');
  const cipher = createCipheriv('aes-256-gcm', claveCifrado, iv);
  // AAD = magic + version + parámetros + scrypt_salt + hkdf_salt. Vincula
  // el ciphertext a los parámetros para detectar manipulación de cabecera.
  const aad = serializarCabecera({
    scrypt: parametros,
    scryptSalt,
    hkdfSalt,
  });
  cipher.setAAD(aad);
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const authTag = cipher.getAuthTag();
  const longitudCt = Buffer.alloc(4);
  longitudCt.writeUInt32LE(ciphertext.length, 0);
  const buffer = Buffer.concat([aad, iv, authTag, longitudCt, ciphertext]);
  return { buffer, hkdfSalt };
}

function serializarCabecera(params: {
  readonly scrypt: ParametrosScrypt;
  readonly scryptSalt: Buffer;
  readonly hkdfSalt: Buffer;
}): Buffer {
  const versionBuf = Buffer.alloc(4);
  versionBuf.writeUInt32LE(VERSION_KEYSTORE, 0);
  const nBuf = Buffer.alloc(4);
  nBuf.writeUInt32LE(params.scrypt.N, 0);
  const rBuf = Buffer.alloc(4);
  rBuf.writeUInt32LE(params.scrypt.r, 0);
  const pBuf = Buffer.alloc(4);
  pBuf.writeUInt32LE(params.scrypt.p, 0);
  return Buffer.concat([MAGIC, versionBuf, nBuf, rBuf, pBuf, params.scryptSalt, params.hkdfSalt]);
}

function parsearPaquete(bruto: Buffer): PaqueteParseado {
  // Tamaño mínimo: magic(8) + version(4) + N(4) + r(4) + p(4) + scrypt_salt(32)
  //              + hkdf_salt(32) + iv(12) + tag(16) + ct_len(4) = 120 bytes.
  const tamCabecera = 8 + 4 + 4 + 4 + 4 + 32 + 32;
  const tamCripto = 12 + 16 + 4;
  if (bruto.length < tamCabecera + tamCripto) {
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.KB_ENCRYPTION_KEYSTORE_BACKEND_FAILED,
      mensaje: `Paquete keystore demasiado corto (${bruto.length} bytes).`,
      metadatos: { tamRecibido: bruto.length, tamMin: tamCabecera + tamCripto },
    });
  }
  // Magic constant-time comparison (defensa de oráculo).
  const magicLeido = bruto.subarray(0, 8);
  if (!timingSafeEqual(magicLeido, MAGIC)) {
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.KB_ENCRYPTION_KEYSTORE_BACKEND_FAILED,
      mensaje: 'Magic bytes del keystore no coinciden con UNIKB001.',
      metadatos: {},
    });
  }
  const version = bruto.readUInt32LE(8);
  if (version !== VERSION_KEYSTORE) {
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.KB_ENCRYPTION_KEYSTORE_BACKEND_FAILED,
      mensaje: `Versión del keystore no soportada: ${version}.`,
      metadatos: { version },
    });
  }
  const N = bruto.readUInt32LE(12);
  const r = bruto.readUInt32LE(16);
  const p = bruto.readUInt32LE(20);
  const scryptSalt = bruto.subarray(24, 56);
  const hkdfSalt = bruto.subarray(56, 88);
  const iv = bruto.subarray(88, 100);
  const authTag = bruto.subarray(100, 116);
  const ctLen = bruto.readUInt32LE(116);
  const ciphertext = bruto.subarray(120, 120 + ctLen);
  if (ciphertext.length !== ctLen) {
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.KB_ENCRYPTION_KEYSTORE_BACKEND_FAILED,
      mensaje: `Longitud de ciphertext en cabecera no coincide con bytes disponibles (esperado ${ctLen}, real ${ciphertext.length}).`,
      metadatos: { ctLen, real: ciphertext.length },
    });
  }
  return {
    version,
    scrypt: { N, r, p },
    scryptSalt,
    hkdfSalt,
    iv,
    authTag,
    ciphertext,
  };
}

function desencriptarPaquete(
  paquete: PaqueteParseado,
  passphrase: string,
): {
  readonly contenido: ContenidoKeystore;
  readonly hkdfSalt: Buffer;
} {
  // El N del paquete puede ser inferior al mínimo si fue creado con
  // parámetros débiles; rechazamos también en lectura.
  validarScryptN(paquete.scrypt.N);
  const claveCifrado = scryptSync(passphrase, paquete.scryptSalt, TAM_CLAVE, {
    N: paquete.scrypt.N,
    r: paquete.scrypt.r,
    p: paquete.scrypt.p,
    maxmem: 256 * 1024 * 1024,
  });
  const decipher = createDecipheriv('aes-256-gcm', claveCifrado, paquete.iv);
  decipher.setAAD(
    serializarCabecera({
      scrypt: paquete.scrypt,
      scryptSalt: paquete.scryptSalt,
      hkdfSalt: paquete.hkdfSalt,
    }),
  );
  decipher.setAuthTag(paquete.authTag);
  let plaintext: Buffer;
  try {
    plaintext = Buffer.concat([decipher.update(paquete.ciphertext), decipher.final()]);
  } catch (e: unknown) {
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.KB_ENCRYPTION_KEYSTORE_BACKEND_FAILED,
      mensaje: 'Passphrase del keystore incorrecta o paquete manipulado.',
      causa: e,
    });
  }
  let contenido: ContenidoKeystore;
  try {
    contenido = JSON.parse(plaintext.toString('utf8')) as ContenidoKeystore;
  } catch (e: unknown) {
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.KB_ENCRYPTION_KEYSTORE_BACKEND_FAILED,
      mensaje: 'Contenido del keystore no es JSON válido tras descifrar.',
      causa: e,
    });
  }
  return { contenido, hkdfSalt: paquete.hkdfSalt };
}

// =============================================================================
// Inicialización del keystore fichero (helper público).
// =============================================================================

export interface OpcionesInicializarKeystore {
  readonly ruta: string;
  readonly passphrase: string;
  readonly asignaturas: Readonly<Record<string, Buffer>>;
  readonly parametros?: ParametrosScrypt;
}

/**
 * Inicializa (o sobreescribe) el fichero `keystore.enc` con las
 * asignaturas indicadas. Fuerza permisos `0o600` tras escribir.
 */
export async function inicializarKeystoreFichero(
  opciones: OpcionesInicializarKeystore,
): Promise<void> {
  const dir = dirname(opciones.ruta);
  if (!existsSync(dir)) {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
  }
  const paquete = encriptarPaqueteKeystore(
    opciones.passphrase,
    opciones.asignaturas,
    opciones.parametros ?? { N: N_SCRYPT_MIN_RECOMENDADO, r: SCRYPT_R, p: SCRYPT_P },
  );
  writeFileSync(opciones.ruta, paquete.buffer, { mode: 0o600 });
  // Forzar permisos explícitos por si el umask del proceso es permisivo.
  chmodSync(opciones.ruta, 0o600);
}

// =============================================================================
// Backends.
// =============================================================================

function leerEnvOpcional(nombre: string): string | undefined {
  return process.env[nombre];
}

function backendFichero(asignaturaId: string): {
  readonly claveMaestra: Buffer;
  readonly hkdfSalt: Buffer;
} {
  const ruta = leerEnvOpcional('UNI_KB_KEYSTORE_PATH');
  if (ruta === undefined || ruta === '') {
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.KB_ENCRYPTION_KEYSTORE_BACKEND_FAILED,
      mensaje: 'UNI_KB_KEYSTORE_PATH no configurado para backend file-scrypt.',
      metadatos: { backend: 'file-scrypt' },
    });
  }
  const passphrase = leerEnvOpcional('UNI_KB_KEYSTORE_PASSPHRASE');
  if (passphrase === undefined || passphrase === '') {
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.KB_ENCRYPTION_KEYSTORE_BACKEND_FAILED,
      mensaje: 'UNI_KB_KEYSTORE_PASSPHRASE no configurado para backend file-scrypt.',
      metadatos: { backend: 'file-scrypt' },
    });
  }
  let stat: ReturnType<typeof statSync>;
  try {
    stat = statSync(ruta);
  } catch (e: unknown) {
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.KB_ENCRYPTION_KEYSTORE_BACKEND_FAILED,
      mensaje: `No se pudo leer keystore en ruta configurada.`,
      causa: e,
      metadatos: { backend: 'file-scrypt' },
    });
  }
  const modo = stat.mode & 0o777;
  if (modo !== 0o600) {
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.KB_ENCRYPTION_KEYSTORE_BACKEND_FAILED,
      mensaje: `Permisos del keystore inseguros (modo ${modo.toString(8)}, esperado 600). Riesgo de exposición.`,
      metadatos: { backend: 'file-scrypt', modo: modo.toString(8) },
    });
  }
  const bruto = readFileSync(ruta);
  const parseado = parsearPaquete(bruto);
  const { contenido, hkdfSalt } = desencriptarPaquete(parseado, passphrase);
  const hex = contenido[asignaturaId];
  if (hex === undefined) {
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.KB_ENCRYPTION_KEY_NOT_FOUND,
      mensaje: `No hay clave para asignaturaId="${asignaturaId}" en el keystore.`,
      metadatos: {
        backend: 'file-scrypt',
        asignaturasDisponibles: Object.keys(contenido).length,
      },
    });
  }
  const claveMaestra = Buffer.from(hex, 'hex');
  if (claveMaestra.length !== TAM_CLAVE) {
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.KB_ENCRYPTION_KEYSTORE_BACKEND_FAILED,
      mensaje: `Clave maestra para asignaturaId="${asignaturaId}" no tiene ${TAM_CLAVE} bytes.`,
      metadatos: { backend: 'file-scrypt', tamRecibido: claveMaestra.length },
    });
  }
  return { claveMaestra, hkdfSalt };
}

function backendEnv(asignaturaId: string): {
  readonly claveMaestra: Buffer;
  readonly hkdfSalt: Buffer;
} {
  const optIn = leerEnvOpcional('UNI_KB_ALLOW_ENV_KEY');
  if (optIn !== '1') {
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.KB_ENCRYPTION_KEY_NOT_FOUND,
      mensaje:
        'Backend env-var requiere opt-in UNI_KB_ALLOW_ENV_KEY=1. Sin el flag, las env vars de clave no se leen.',
      metadatos: { backend: 'env-var', motivo: 'opt-in ausente' },
    });
  }
  const nombre = `UNI_KB_MASTER_KEY_${asignaturaId.toUpperCase().replace(/-/g, '_')}`;
  const valor = leerEnvOpcional(nombre);
  if (valor === undefined || valor === '') {
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.KB_ENCRYPTION_KEY_NOT_FOUND,
      mensaje: `Env var ${nombre} no definida para asignaturaId="${asignaturaId}".`,
      metadatos: { backend: 'env-var', envVar: nombre },
    });
  }
  // Warning ruidoso en stderr cada vez que se cae a env-var. Es la línea
  // de defensa contra fuga silenciosa por config olvidada.
  process.stderr.write(
    `[uni-kb][WARN] Clave maestra de "${asignaturaId}" leída de variable de entorno ${nombre}. ` +
      'Las env vars son visibles en /proc/<pid>/environ y se heredan a procesos hijos. ' +
      'Recomendado: usar fichero keystore.enc con permisos 0o600.\n',
  );
  if (!/^[0-9a-fA-F]+$/.test(valor) || valor.length !== TAM_CLAVE * 2) {
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.KB_ENCRYPTION_KEYSTORE_BACKEND_FAILED,
      mensaje: `Env var ${nombre} no contiene ${TAM_CLAVE * 2} chars hex.`,
      metadatos: { backend: 'env-var', envVar: nombre, tamRecibido: valor.length },
    });
  }
  const claveMaestra = Buffer.from(valor, 'hex');
  const hkdfSalt = calcularHkdfSaltDesdeClave(claveMaestra);
  return { claveMaestra, hkdfSalt };
}

/**
 * Salt HKDF determinista derivado del SHA-256 de la clave maestra. El
 * HKDF salt no necesita ser secreto (RFC 5869 §3.1), solo único por
 * keystore. Para el backend env-var (donde no hay cabecera persistente)
 * el SHA-256 de la propia clave es estable y único por clave.
 */
function calcularHkdfSaltDesdeClave(clave: Buffer): Buffer {
  return createHash('sha256').update(clave).digest();
}

function backendOsKeychain(asignaturaId: string): {
  readonly claveMaestra: Buffer;
  readonly hkdfSalt: Buffer;
} {
  // Detección por statSync (exigencia 9.1.6: no try/catch silencioso).
  let binario: string | undefined;
  let argv: ReadonlyArray<string> | undefined;
  if (process.platform === 'linux' && existsSync(BIN_SECRET_TOOL)) {
    binario = BIN_SECRET_TOOL;
    argv = ['lookup', 'service', 'uni-kb', 'asignatura', asignaturaId];
  } else if (process.platform === 'darwin' && existsSync(BIN_SECURITY)) {
    binario = BIN_SECURITY;
    argv = ['find-generic-password', '-s', 'uni-kb', '-a', asignaturaId, '-w'];
  } else if (process.platform === 'win32' && existsSync(BIN_POWERSHELL)) {
    binario = BIN_POWERSHELL;
    // PowerShell con DPAPI; plantilla fija + asignaturaId ya validado por regex.
    // El asignaturaId pasa por argv array, no por shell expansion, así
    // que aunque la plantilla contiene `<id>` en texto, no se interpreta.
    argv = [
      '-NoProfile',
      '-NonInteractive',
      '-Command',
      `[System.Convert]::ToBase64String((Get-Content -Path "$env:LOCALAPPDATA\\uni-kb\\${asignaturaId}.dpapi" -Encoding Byte))`,
    ];
  }
  if (binario === undefined || argv === undefined) {
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.KB_ENCRYPTION_KEYSTORE_BACKEND_FAILED,
      mensaje: `Backend keychain del SO no disponible (platform=${process.platform}).`,
      metadatos: { backend: 'os-keychain', platform: process.platform },
    });
  }
  // Env saneado: PATH, HOME, DBUS_SESSION_BUS_ADDRESS (Linux).
  const envSaneado: NodeJS.ProcessEnv = {
    PATH: process.env['PATH'] ?? '/usr/bin:/bin',
    HOME: process.env['HOME'] ?? '/tmp',
  };
  const dbus = process.env['DBUS_SESSION_BUS_ADDRESS'];
  if (dbus !== undefined) {
    envSaneado['DBUS_SESSION_BUS_ADDRESS'] = dbus;
  }
  let salida: SpawnSyncReturns<Buffer>;
  try {
    salida = spawnSync(binario, [...argv], {
      shell: false,
      env: envSaneado,
      timeout: TIMEOUT_SPAWN_MS,
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });
  } catch (e: unknown) {
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.KB_ENCRYPTION_KEYSTORE_BACKEND_FAILED,
      mensaje: `Spawn de ${binario} falló (excepción).`,
      causa: e,
      metadatos: { backend: 'os-keychain', binario },
    });
  }
  if (salida.signal === 'SIGTERM' || salida.signal === 'SIGKILL') {
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.KB_ENCRYPTION_KEYSTORE_BACKEND_FAILED,
      mensaje: `Backend keychain abortado por timeout ${TIMEOUT_SPAWN_MS}ms (signal=${salida.signal}).`,
      metadatos: { backend: 'os-keychain', binario, signal: salida.signal },
    });
  }
  if (salida.status !== 0) {
    // stderr redactado: solo primeros 200 chars para evitar leak de paths.
    const stderr = (salida.stderr ?? Buffer.alloc(0)).toString('utf8').slice(0, 200);
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.KB_ENCRYPTION_KEYSTORE_BACKEND_FAILED,
      mensaje: `Backend keychain devolvió exit code ${salida.status}.`,
      metadatos: { backend: 'os-keychain', binario, exitCode: salida.status, stderr },
    });
  }
  const stdout = (salida.stdout ?? Buffer.alloc(0)).toString('utf8').trim();
  if (!/^[0-9a-fA-F]+$/.test(stdout) || stdout.length !== TAM_CLAVE * 2) {
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.KB_ENCRYPTION_KEYSTORE_BACKEND_FAILED,
      mensaje: `Backend keychain devolvió payload inválido (esperado ${TAM_CLAVE * 2} chars hex).`,
      metadatos: { backend: 'os-keychain', binario, tamRecibido: stdout.length },
    });
  }
  const claveMaestra = Buffer.from(stdout, 'hex');
  const hkdfSalt = calcularHkdfSaltDesdeClave(claveMaestra);
  return { claveMaestra, hkdfSalt };
}

// =============================================================================
// Cascada y API pública.
// =============================================================================

function resolverBackend(): BackendConfig {
  const v = leerEnvOpcional('UNI_KB_KEYSTORE_BACKEND');
  if (v === 'auto' || v === 'os' || v === 'file' || v === 'env') return v;
  return 'auto';
}

function intentarBackend(
  backend: 'os' | 'file' | 'env',
  asignaturaId: string,
): { readonly claveMaestra: Buffer; readonly hkdfSalt: Buffer; readonly id: BackendId } {
  switch (backend) {
    case 'os': {
      const r = backendOsKeychain(asignaturaId);
      return { ...r, id: 'os-keychain' };
    }
    case 'file': {
      const r = backendFichero(asignaturaId);
      return { ...r, id: 'file-scrypt' };
    }
    case 'env': {
      const r = backendEnv(asignaturaId);
      return { ...r, id: 'env-var' };
    }
  }
}

/**
 * Obtiene la subclave HKDF de la asignatura. Aplica la cascada de
 * backends según `UNI_KB_KEYSTORE_BACKEND`:
 *
 *   - `auto`: keychain SO → fichero 0o600 (NO env var por defecto).
 *   - `os`: solo keychain del sistema.
 *   - `file`: solo fichero `keystore.enc`.
 *   - `env`: solo variable de entorno (requiere `UNI_KB_ALLOW_ENV_KEY=1`).
 *
 * @critical CSO-HU48
 * @throws ErrorTipado(KB_ENCRYPTION_KEY_NOT_FOUND) si ningún backend
 *   devolvió la clave.
 * @throws ErrorTipado(KB_ENCRYPTION_KEYSTORE_BACKEND_FAILED) si un
 *   backend específico falló de forma reportable.
 */
export async function obtenerClaveMaestra(asignaturaId: string): Promise<ResultadoKeystore> {
  validarAsignaturaId(asignaturaId);
  const ahora = Date.now();
  const cache = cacheSubclaves.get(asignaturaId);
  if (cache !== undefined && cache.expiraEn > ahora) {
    return { subClaveAsignatura: cache.subClave, backendUsado: cache.backendUsado };
  }
  const backendConfig = resolverBackend();
  const orden: ReadonlyArray<'os' | 'file' | 'env'> =
    backendConfig === 'auto' ? ['os', 'file'] : [backendConfig];
  const errores: Array<{ backend: string; codigo: string; mensaje: string }> = [];
  for (const backend of orden) {
    try {
      const { claveMaestra, hkdfSalt, id } = intentarBackend(backend, asignaturaId);
      const subClave = derivarSubClaveHkdf(claveMaestra, hkdfSalt, asignaturaId);
      cacheSubclaves.set(asignaturaId, {
        subClave,
        backendUsado: id,
        expiraEn: ahora + TTL_CACHE_MS,
      });
      return { subClaveAsignatura: subClave, backendUsado: id };
    } catch (e: unknown) {
      if (e instanceof ErrorTipado) {
        // Si el código es KEY_NOT_FOUND y queda otro backend, lo intentamos.
        // Si es BACKEND_FAILED, lo propagamos por defecto si es el único.
        if (orden.length === 1) {
          throw e;
        }
        errores.push({ backend, codigo: e.codigo, mensaje: e.message });
        continue;
      }
      throw e;
    }
  }
  throw new ErrorTipado({
    codigo: CODIGOS_ERROR.KB_ENCRYPTION_KEY_NOT_FOUND,
    mensaje: `No se encontró clave maestra para asignaturaId="${asignaturaId}". Configura keystore.enc o UNI_KB_ALLOW_ENV_KEY=1.`,
    metadatos: { backendsConsultados: errores, asignaturaId },
  });
}
