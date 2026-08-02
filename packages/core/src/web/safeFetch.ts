/**
 * @module @uni-686f6c61/core/web/safeFetch
 *
 * Wrapper sobre `fetch` global con defensa SSRF (ADR-020 + ADR-034 +
 * ADR-035). Fase 10 B5: este módulo se ha movido desde `teacher-kb` a
 * `core` (cierre de TD-WEB-01) para que cualquier paquete del
 * monorepo lo use sin acoplarse a la capa de KB. El paquete
 * `teacher-kb/src/web/safeFetch.ts` queda como re-export
 * retrocompatible para los callers que aún apunten al path antiguo.
 *
 * Único punto del repo que toca la red para ingesta de URLs externas.
 * Todo el resto del pipeline consume `safeFetch` (nunca `fetch` global).
 *
 * Defensa en profundidad — pipeline interna:
 *   1. `parseUrl` (WHATWG URL).
 *   2. Comparación EXACTA de `protocol` contra whitelist (TM3-07).
 *   3. Rechazo de `user:pass@` en authority.
 *   4. `normalizarHostnameCanonico`: IPv4 decimal/hex/octal,
 *      IPv4-mapped IPv6, NAT64, 6to4, Teredo (TM3-01 + TM3-04).
 *   5. Allowlist negativa de hostnames de metadata cloud
 *      (`metadata.google.internal`, `metadata.azure.com`, `consul`,
 *      `localhost.localdomain`) (TM3-03).
 *   6. `dnsLookup({ all: true })` → revisión IP a IP con `esIpPrivada`.
 *      Cubre RFC1918, loopback, link-local, ULA, CGNAT, broadcast,
 *      AWS/GCP/Oracle/Alibaba metadata (TM3-03).
 *   7. `hostAllowlist` opt-in para hosts internos confiables.
 *   8. Pin de IP en el socket (anti DNS rebinding / TOCTOU): con el
 *      `fetch` por defecto, la conexión usa `http`/`https` nativos con
 *      `lookup` fijado a la primera IP pública validada; SNI y Host
 *      conservan el hostname original. Si el caller inyecta `fetch`,
 *      el pin no aplica (tests y clientes mock).
 *   9. `fetch`/`request` con `redirect: 'manual'` y timeout duro.
 *  10. Validación de `Content-Encoding`: se aceptan `gzip`, `deflate`,
 *      `br` e `identity` porque el runtime fetch de Node entrega el
 *      stream ya descodificado; se rechazan encodings desconocidos.
 *  11. `Content-Length` vs `maxBytes` (defensa preventiva).
 *  12. Lectura de stream con contador acumulado (cota `maxBytes`).
 *  13. En 3xx: parseo del `Location` con `new URL(loc, baseUrl)`
 *      para resolver relativos (TM3-06), revalidación completa,
 *      contador de redirects con cota `maxRedirects` (3 por defecto
 *      según ADR-035).
 *
 * Logs/eventos:
 *   - Emite `URL_FETCH_BLOCKED` al bus inyectado con
 *     `{ urlHostname, motivo, asignaturaId }`. Nunca URL completa ni
 *     cuerpo ni query string (TM3-10).
 *
 */

import { promises as dnsPromises } from 'node:dns';
import http from 'node:http';
import https from 'node:https';
import { isIP } from 'node:net';
import { CODIGOS_ERROR } from '../errors/codigos.js';
import { ErrorTipado } from '../errors/errores.js';

// ---------------------------------------------------------------------------
// Constantes (ADR-035)
// ---------------------------------------------------------------------------

/** Tamaño máximo de cuerpo por defecto (16 MiB). ADR-035 §C. */
export const MAX_BYTES_DEFECTO = 16 * 1024 * 1024;
/** Timeout duro por defecto en ms. ADR-035 §C. */
export const TIMEOUT_MS_DEFECTO = 30_000;
/** Máximo de redirects seguidos por defecto. ADR-035 §C. */
export const MAX_REDIRECTS_DEFECTO = 3;

/** Whitelist cerrada de esquemas. TM3-07: comparación EXACTA. */
const ESQUEMAS_PERMITIDOS = new Set(['http:', 'https:']);

/**
 * Allowlist negativa de hostnames especiales que NUNCA deben pasar la
 * validación SSRF (TM3-03). El sistema rechaza la URL sin importar la
 * IP resuelta — el atacante no puede burlar esto con DNS rebinding,
 * porque el bloqueo es por hostname canónico.
 */
const HOSTNAMES_PROHIBIDOS = new Set([
  'metadata.google.internal',
  'metadata.azure.com',
  'metadata.aws',
  'instance-data',
  'consul',
  'consul.localdomain',
  'localhost',
  'localhost.localdomain',
  'ip6-localhost',
  'ip6-loopback',
]);

/** Cabeceras prohibidas: nunca se aceptan en headers opt-in. */
const HEADERS_PROHIBIDAS = new Set(['authorization', 'cookie', 'proxy-authorization']);

/**
 * Whitelist cerrada de cabeceras de autenticación permitidas cuando
 * `permitirHeadersAuth: true` (ADR-041). Cualquier cabecera fuera de
 * esta whitelist sigue bloqueada por `HEADERS_PROHIBIDAS`. Lowercase
 * exacto: la comparación se hace tras `toLowerCase()`.
 */
const HEADERS_AUTH_WHITELIST = new Set([
  'authorization',
  'x-api-key',
  'x-goog-api-key',
  'anthropic-version',
]);

/** Métodos permitidos (ADR-020 §regla 9). */
const METODOS_PERMITIDOS = new Set(['GET', 'HEAD']);

// ---------------------------------------------------------------------------
// Tipos públicos
// ---------------------------------------------------------------------------

/**
 * Firma del lookup DNS inyectable. La forma `{ all: true }` devuelve
 * todas las direcciones para que `safeFetch` valide IP a IP.
 */
export type LookupSeguro = (
  hostname: string,
  opciones: { readonly all: true },
) => Promise<ReadonlyArray<{ readonly address: string; readonly family: 4 | 6 }>>;

export interface BusSafeFetch {
  emit(evento: string, payload: object): Promise<void>;
}

export interface OpcionesSafeFetch {
  readonly headers?: ReadonlyArray<readonly [string, string]>;
  readonly method?: 'GET' | 'HEAD' | 'POST';
  readonly timeoutMs?: number;
  readonly maxBytes?: number;
  readonly maxRedirects?: number;
  readonly allowHttp?: boolean;
  readonly hostAllowlist?: ReadonlyArray<string>;
  readonly fetch?: typeof globalThis.fetch;
  readonly lookup?: LookupSeguro;
  readonly bus?: BusSafeFetch;
  readonly asignaturaId?: string;
  /**
   * ADR-041: opt-in para descubrimiento de modelos LLM. Cuando es `true`,
   * `safeFetch` deja pasar las cabeceras de la `HEADERS_AUTH_WHITELIST`
   * (`authorization`, `x-api-key`, `x-goog-api-key`, `anthropic-version`).
   * El resto de cabeceras prohibidas (`cookie`, `proxy-authorization`,
   * `host`) sigue bloqueado y el resto de la cadena SSRF no se altera.
   * Defecto: `false` (retrocompatibilidad estricta).
   */
  readonly permitirHeadersAuth?: boolean;
  /**
   * ADR-042: opt-in para handshake LLM del wizard. Cuando es `true`,
   * `safeFetch` acepta `method: 'POST'` con `body`. La cadena SSRF NO
   * se altera. Defecto: `false`.
   */
  readonly permitirPost?: boolean;
  /**
   * ADR-042: cuerpo de la petición POST. Sólo válido cuando
   * `permitirPost: true` y `method: 'POST'`. Si se pasa con cualquier
   * otra combinación, se ignora silenciosamente para evitar errores
   * difíciles de depurar.
   */
  readonly body?: string | Uint8Array;
}

export interface RespuestaSegura {
  /** URL inicial solicitada por el caller. */
  readonly url: string;
  /** URL final tras los redirects validados. */
  readonly urlFinal: string;
  readonly status: number;
  /** Cabecera Content-Type tal como llega (charset incluido si presente). */
  readonly contentType: string;
  /** Resto de cabeceras útiles para el parser (lowercase keys). */
  readonly headers: Readonly<Record<string, string>>;
  /** Cuerpo descargado <= maxBytes. */
  readonly cuerpo: Uint8Array;
  /** Número de redirects que se siguieron. */
  readonly redirectsSeguidos: number;
}

/** Motivo categórico para `URL_FETCH_BLOCKED` (alineado con events/topics). */
export type MotivoBloqueo =
  | 'esquema'
  | 'http_no_permitido'
  | 'ssrf'
  | 'dns_fallido'
  | 'credenciales'
  | 'redirects'
  | 'timeout'
  | 'demasiado_grande'
  | 'content_type'
  | 'content_encoding'
  | 'charset';

// ---------------------------------------------------------------------------
// Predicado puro: esIpPrivada
// ---------------------------------------------------------------------------

/**
 * `true` si `direccion` cae en algún bloque privado, loopback,
 * link-local, ULA, CGNAT, broadcast o metadata cloud.
 *
 * Política fail-closed: una entrada que no es IP válida se trata como
 * "privada" para que un fallo del normalizador no abra el paso.
 */
export function esIpPrivada(direccion: string): boolean {
  const tipo = isIP(direccion);
  if (tipo === 4) return esIpPrivadaV4(direccion);
  if (tipo === 6) return esIpPrivadaV6(direccion);
  return true;
}

function esIpPrivadaV4(direccion: string): boolean {
  const partes = direccion.split('.').map((p) => Number.parseInt(p, 10));
  if (partes.length !== 4 || partes.some((n) => !Number.isFinite(n) || n < 0 || n > 255)) {
    return true;
  }
  const [a, b, c, d] = partes as [number, number, number, number];
  // 0.0.0.0/8: software local, "this network".
  if (a === 0) return true;
  // 10.0.0.0/8 RFC1918.
  if (a === 10) return true;
  // 100.64.0.0/10 CGNAT.
  if (a === 100 && b >= 64 && b <= 127) return true;
  // 127.0.0.0/8 loopback.
  if (a === 127) return true;
  // 169.254.0.0/16 link-local (incluye AWS/GCP metadata 169.254.169.254).
  if (a === 169 && b === 254) return true;
  // 172.16.0.0/12 RFC1918.
  if (a === 172 && b >= 16 && b <= 31) return true;
  // 192.0.0.0/24 (incluye Oracle metadata 192.0.0.192).
  if (a === 192 && b === 0 && c === 0) return true;
  // 192.168.0.0/16 RFC1918.
  if (a === 192 && b === 168) return true;
  // 198.18.0.0/15 benchmarking.
  if (a === 198 && (b === 18 || b === 19)) return true;
  // 224.0.0.0/4 multicast.
  if (a >= 224 && a <= 239) return true;
  // 240.0.0.0/4 reservado + 255.255.255.255 broadcast.
  if (a >= 240) return true;
  // 100.100.100.200 Alibaba metadata (caso puntual fuera de un /N útil).
  if (a === 100 && b === 100 && c === 100 && d === 200) return true;
  return false;
}

function esIpPrivadaV6(direccion: string): boolean {
  const baja = direccion.toLowerCase();
  // ::1 loopback.
  if (baja === '::1' || baja === '0:0:0:0:0:0:0:1') return true;
  // ::ffff:X.X.X.X (IPv4-mapped).
  if (baja.startsWith('::ffff:')) {
    const resto = baja.slice('::ffff:'.length);
    if (isIP(resto) === 4) return esIpPrivadaV4(resto);
    // Forma hex ::ffff:ab12:34cd: convertir a IPv4 dotted.
    const v4 = ipv6HexLowerAIpv4(`::ffff:${resto}`);
    if (v4 !== undefined) return esIpPrivadaV4(v4);
    return true;
  }
  // 64:ff9b::/96 NAT64 RFC6052.
  if (baja.startsWith('64:ff9b:') || baja.startsWith('64:ff9b::')) return true;
  // fc00::/7 ULA.
  if (baja.startsWith('fc') || baja.startsWith('fd')) return true;
  // fe80::/10 link-local.
  if (
    baja.startsWith('fe8') ||
    baja.startsWith('fe9') ||
    baja.startsWith('fea') ||
    baja.startsWith('feb')
  ) {
    return true;
  }
  // ff00::/8 multicast.
  if (baja.startsWith('ff')) return true;
  // 2002::/16 6to4: si la IPv4 embebida es privada, bloqueamos.
  if (baja.startsWith('2002:')) {
    const v4 = decodificar6to4(baja);
    if (v4 !== undefined && esIpPrivadaV4(v4)) return true;
  }
  // 2001:0:.../32 Teredo: si la IPv4 cliente embebida es privada, bloqueamos.
  if (baja.startsWith('2001:0:') || baja.startsWith('2001::')) {
    return true;
  }
  // ::/128 indefinida.
  if (baja === '::' || baja === '0:0:0:0:0:0:0:0') return true;
  return false;
}

function decodificar6to4(direccion: string): string | undefined {
  // 2002:abcd:1234:: → IPv4 0xab.0xcd.0x12.0x34.
  const partes = direccion.split(':');
  if (partes.length < 3) return undefined;
  const hex1 = partes[1] ?? '';
  const hex2 = partes[2] ?? '';
  if (!/^[0-9a-f]{1,4}$/i.test(hex1) || !/^[0-9a-f]{1,4}$/i.test(hex2)) return undefined;
  const n1 = Number.parseInt(hex1.padStart(4, '0'), 16);
  const n2 = Number.parseInt(hex2.padStart(4, '0'), 16);
  if (!Number.isFinite(n1) || !Number.isFinite(n2)) return undefined;
  const a = (n1 >> 8) & 0xff;
  const b = n1 & 0xff;
  const c = (n2 >> 8) & 0xff;
  const d = n2 & 0xff;
  return `${a}.${b}.${c}.${d}`;
}

function ipv6HexLowerAIpv4(direccion: string): string | undefined {
  // ::ffff:7f00:1 → 127.0.0.1.
  const idx = direccion.lastIndexOf(':');
  if (idx === -1) return undefined;
  // Tomamos los últimos dos grupos hex.
  const partes = direccion.split(':').filter((p) => p.length > 0);
  if (partes.length < 2) return undefined;
  const hexUlt = partes[partes.length - 1] ?? '';
  const hexPenult = partes[partes.length - 2] ?? '';
  if (!/^[0-9a-f]{1,4}$/i.test(hexUlt) || !/^[0-9a-f]{1,4}$/i.test(hexPenult)) {
    return undefined;
  }
  const n1 = Number.parseInt(hexPenult.padStart(4, '0'), 16);
  const n2 = Number.parseInt(hexUlt.padStart(4, '0'), 16);
  if (!Number.isFinite(n1) || !Number.isFinite(n2)) return undefined;
  const a = (n1 >> 8) & 0xff;
  const b = n1 & 0xff;
  const c = (n2 >> 8) & 0xff;
  const d = n2 & 0xff;
  return `${a}.${b}.${c}.${d}`;
}

// ---------------------------------------------------------------------------
// normalizarHostnameCanonico (TM3-01)
// ---------------------------------------------------------------------------

/**
 * Convierte un hostname (potencialmente IP literal en notación
 * patológica) a su forma canónica:
 *   - Decimal entero (`2130706433`) → `127.0.0.1`.
 *   - Hexadecimal (`0x7f000001`) → `127.0.0.1`.
 *   - Octal mixto (`0177.0.0.1`) → `127.0.0.1`.
 *   - Dotted-decimal incompleto (`127.1`) → `127.0.0.1`.
 *
 * Hostnames no-IP se devuelven tal cual (lowercase). El predicado
 * `esIpPrivada` operará sobre el resultado.
 */
export function normalizarHostnameCanonico(hostname: string): string {
  const original = hostname.trim().toLowerCase();
  // Si ya es IP válida estándar, devolverla tal cual.
  if (isIP(original) !== 0) return original;
  // Probar formas patológicas de IPv4.
  const v4 = intentarNormalizarIpv4Patologica(original);
  if (v4 !== undefined) return v4;
  return original;
}

function intentarNormalizarIpv4Patologica(host: string): string | undefined {
  // Decimal entero único: "2130706433".
  if (/^[0-9]+$/.test(host)) {
    const n = Number.parseInt(host, 10);
    if (Number.isFinite(n) && n >= 0 && n <= 0xffffffff) {
      return numeroAIpv4Dotted(n);
    }
    return undefined;
  }
  // Hex único: "0x7f000001".
  if (/^0x[0-9a-f]+$/i.test(host)) {
    const n = Number.parseInt(host.slice(2), 16);
    if (Number.isFinite(n) && n >= 0 && n <= 0xffffffff) {
      return numeroAIpv4Dotted(n);
    }
    return undefined;
  }
  // Forma dotted con bases mixtas: "0177.0.0.1", "127.1", "0x7f.1".
  const partes = host.split('.');
  if (partes.length >= 2 && partes.length <= 4) {
    const numeros: number[] = [];
    for (const parte of partes) {
      const n = parseEnteroFlex(parte);
      if (n === undefined) return undefined;
      numeros.push(n);
    }
    // Forma A.B.C.D (todos < 256).
    if (numeros.length === 4 && numeros.every((n) => n <= 0xff)) {
      return numeros.join('.');
    }
    // Forma A.B (B usa los 24 bits inferiores).
    if (numeros.length === 2) {
      const [a, b] = numeros as [number, number];
      if (a <= 0xff && b <= 0xffffff) {
        return `${a}.${(b >> 16) & 0xff}.${(b >> 8) & 0xff}.${b & 0xff}`;
      }
    }
    // Forma A.B.C (C usa los 16 bits inferiores).
    if (numeros.length === 3) {
      const [a, b, c] = numeros as [number, number, number];
      if (a <= 0xff && b <= 0xff && c <= 0xffff) {
        return `${a}.${b}.${(c >> 8) & 0xff}.${c & 0xff}`;
      }
    }
  }
  return undefined;
}

function parseEnteroFlex(parte: string): number | undefined {
  if (parte.length === 0) return undefined;
  if (/^0x[0-9a-f]+$/i.test(parte)) {
    const n = Number.parseInt(parte.slice(2), 16);
    return Number.isFinite(n) ? n : undefined;
  }
  if (/^0[0-7]+$/.test(parte)) {
    const n = Number.parseInt(parte.slice(1), 8);
    return Number.isFinite(n) ? n : undefined;
  }
  if (/^[0-9]+$/.test(parte)) {
    const n = Number.parseInt(parte, 10);
    return Number.isFinite(n) ? n : undefined;
  }
  return undefined;
}

function numeroAIpv4Dotted(n: number): string {
  return `${(n >>> 24) & 0xff}.${(n >>> 16) & 0xff}.${(n >>> 8) & 0xff}.${n & 0xff}`;
}

// ---------------------------------------------------------------------------
// Helpers internos
// ---------------------------------------------------------------------------

function logHostnameSeguro(url: URL): string {
  // TM3-10: nunca query string ni path completo en logs. Hostname basta.
  return url.hostname;
}

async function emitirBloqueo(
  bus: BusSafeFetch | undefined,
  hostname: string,
  motivo: MotivoBloqueo,
  asignaturaId: string | undefined,
): Promise<void> {
  if (bus === undefined) return;
  try {
    const payload: Record<string, unknown> = { urlHostname: hostname, motivo };
    if (asignaturaId !== undefined) payload['asignaturaId'] = asignaturaId;
    await bus.emit('URL_FETCH_BLOCKED', payload);
  } catch {
    // No propagar fallos del bus: la observabilidad nunca debe romper
    // la cadena de error principal.
  }
}

function validarHeadersOptIn(
  headers: ReadonlyArray<readonly [string, string]> | undefined,
  permitirHeadersAuth: boolean,
): Array<[string, string]> {
  if (headers === undefined) return [];
  const out: Array<[string, string]> = [];
  if (permitirHeadersAuth) {
    // ADR-041: modo descubrimiento de modelos LLM. Whitelist cerrada
    // estricta: SOLO las cabeceras de `HEADERS_AUTH_WHITELIST` se
    // propagan al fetch. Cualquier otra cabecera del caller se filtra
    // silenciosamente, incluidas las que en modo normal pasarían.
    for (const [k, v] of headers) {
      const baja = k.toLowerCase();
      if (HEADERS_AUTH_WHITELIST.has(baja)) {
        out.push([k, v]);
      }
    }
    return out;
  }
  // Modo por defecto (retrocompatible): lista negra sobre cabeceras
  // sensibles; el resto pasa tal cual.
  for (const [k, v] of headers) {
    const baja = k.toLowerCase();
    if (HEADERS_PROHIBIDAS.has(baja)) continue;
    if (baja === 'host') continue; // se gestiona internamente.
    out.push([k, v]);
  }
  return out;
}

interface DireccionFijada {
  readonly address: string;
  readonly family: 4 | 6;
}

interface ContextoFetch {
  readonly fetchImpl: typeof globalThis.fetch;
  /** `true` si el caller inyectó un `fetch` propio (sin pin de IP). */
  readonly fetchInyectado: boolean;
  readonly lookup: LookupSeguro;
  readonly bus: BusSafeFetch | undefined;
  readonly asignaturaId: string | undefined;
  readonly timeoutMs: number;
  readonly maxBytes: number;
  readonly maxRedirects: number;
  readonly allowHttp: boolean;
  readonly hostAllowlist: ReadonlySet<string>;
  readonly headers: ReadonlyArray<readonly [string, string]>;
  readonly method: 'GET' | 'HEAD' | 'POST';
  readonly body: string | Uint8Array | undefined;
}

// ---------------------------------------------------------------------------
// Entrypoint público: safeFetch
// ---------------------------------------------------------------------------

export async function safeFetch(
  url: string,
  opciones?: OpcionesSafeFetch,
): Promise<RespuestaSegura> {
  const ctx = construirContexto(opciones);
  return ejecutarConRedirects(url, ctx, 0);
}

function construirContexto(opciones: OpcionesSafeFetch | undefined): ContextoFetch {
  const o = opciones ?? {};
  const method = o.method ?? 'GET';
  const postPermitido = o.permitirPost === true && method === 'POST';
  if (!METODOS_PERMITIDOS.has(method) && !postPermitido) {
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.KB_URL_ESQUEMA_PROHIBIDO,
      mensaje: `Método ${method} no permitido (solo GET/HEAD; POST exige permitirPost=true)`,
      metadatos: { method },
    });
  }
  const lookupReal: LookupSeguro =
    o.lookup ??
    (async (hostname, _opts) => {
      const direcciones = await dnsPromises.lookup(hostname, { all: true });
      return direcciones.map((d) => ({
        address: d.address,
        family: d.family === 6 ? 6 : 4,
      }));
    });
  return {
    fetchImpl: o.fetch ?? globalThis.fetch,
    fetchInyectado: o.fetch !== undefined,
    lookup: lookupReal,
    bus: o.bus,
    asignaturaId: o.asignaturaId,
    timeoutMs: o.timeoutMs ?? TIMEOUT_MS_DEFECTO,
    maxBytes: o.maxBytes ?? MAX_BYTES_DEFECTO,
    maxRedirects: o.maxRedirects ?? MAX_REDIRECTS_DEFECTO,
    allowHttp: o.allowHttp ?? false,
    hostAllowlist: new Set((o.hostAllowlist ?? []).map((h) => h.toLowerCase())),
    headers: validarHeadersOptIn(o.headers, o.permitirHeadersAuth === true),
    method,
    // El body sólo se propaga si el opt-in está activo y el método es POST.
    // En cualquier otra combinación se ignora para evitar errores difíciles
    // de depurar.
    body: postPermitido ? o.body : undefined,
  };
}

/**
 * Realiza la petición HTTP(S) con `lookup` fijado a la IP ya validada.
 * Evita el TOCTOU de DNS rebinding entre la resolución de `safeFetch` y
 * el socket real de `fetch`. Conserva hostname en SNI y cabecera Host
 * para certificados TLS correctos. Usa solo APIs de `node:http`/`https`
 * (ADR-013: sin undici como dependencia).
 */
function fetchConIpFijada(url: URL, init: RequestInit, pin: DireccionFijada): Promise<Response> {
  const transport = url.protocol === 'https:' ? https : http;
  const port = url.port.length > 0 ? Number(url.port) : url.protocol === 'https:' ? 443 : 80;
  const headers = new Headers(init.headers);
  if (!headers.has('host')) {
    headers.set('Host', url.host);
  }
  const headerRecord: Record<string, string> = {};
  headers.forEach((value, key) => {
    headerRecord[key] = value;
  });

  return new Promise((resolve, reject) => {
    const req = transport.request(
      {
        protocol: url.protocol,
        hostname: url.hostname,
        servername: url.hostname,
        port,
        path: `${url.pathname}${url.search}`,
        method: init.method ?? 'GET',
        headers: headerRecord,
        lookup: (_hostname, _options, callback) => {
          callback(null, pin.address, pin.family);
        },
        signal: init.signal ?? undefined,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => {
          chunks.push(chunk);
        });
        res.on('end', () => {
          const body = Buffer.concat(chunks);
          const outHeaders = new Headers();
          for (const [k, v] of Object.entries(res.headers)) {
            if (v === undefined) continue;
            if (Array.isArray(v)) {
              for (const item of v) outHeaders.append(k, item);
            } else {
              outHeaders.set(k, v);
            }
          }
          resolve(
            new Response(body, {
              status: res.statusCode ?? 0,
              statusText: res.statusMessage ?? '',
              headers: outHeaders,
            }),
          );
        });
        res.on('error', reject);
      },
    );
    req.on('error', reject);
    if (init.body !== undefined && init.body !== null) {
      if (typeof init.body === 'string' || init.body instanceof Uint8Array) {
        req.write(init.body);
      } else {
        reject(new TypeError('safeFetch solo soporta body string o Uint8Array con pin de IP'));
        return;
      }
    }
    req.end();
  });
}

async function ejecutarConRedirects(
  urlEntrada: string,
  ctx: ContextoFetch,
  redirectsHechos: number,
): Promise<RespuestaSegura> {
  // 1. Parsear URL.
  let url: URL;
  try {
    url = new URL(urlEntrada);
  } catch {
    await emitirBloqueo(ctx.bus, '', 'esquema', ctx.asignaturaId);
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.KB_URL_ESQUEMA_PROHIBIDO,
      mensaje: 'URL malformada o sin esquema',
      metadatos: { motivo: 'parse' },
    });
  }

  // 2. Validar esquema EXACTO (TM3-07).
  if (!ESQUEMAS_PERMITIDOS.has(url.protocol)) {
    await emitirBloqueo(ctx.bus, url.hostname, 'esquema', ctx.asignaturaId);
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.KB_URL_ESQUEMA_PROHIBIDO,
      mensaje: `Esquema no permitido: ${url.protocol}`,
      metadatos: { protocol: url.protocol, urlHostname: logHostnameSeguro(url) },
    });
  }

  // 3. http:// requiere allowHttp explícito.
  if (url.protocol === 'http:' && !ctx.allowHttp) {
    await emitirBloqueo(ctx.bus, url.hostname, 'http_no_permitido', ctx.asignaturaId);
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.KB_URL_HTTP_NO_PERMITIDO,
      mensaje: 'http:// requiere allowHttp=true (ADR-020 §regla 2)',
      metadatos: { urlHostname: logHostnameSeguro(url) },
    });
  }

  // 4. Rechazar user:pass@ en URL.
  if (url.username.length > 0 || url.password.length > 0) {
    await emitirBloqueo(ctx.bus, url.hostname, 'credenciales', ctx.asignaturaId);
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.KB_URL_CREDENCIALES_EN_URL,
      mensaje: 'Credenciales en URL no permitidas (ADR-020 §regla 8)',
      metadatos: { urlHostname: logHostnameSeguro(url) },
    });
  }

  // 5. Normalizar hostname canónico (TM3-01).
  const hostnameOriginal = url.hostname.toLowerCase();
  const hostnameNormalizado = normalizarHostnameCanonico(hostnameOriginal);

  // 6. Allowlist negativa de hostnames especiales (TM3-03).
  if (HOSTNAMES_PROHIBIDOS.has(hostnameNormalizado) || HOSTNAMES_PROHIBIDOS.has(hostnameOriginal)) {
    await emitirBloqueo(ctx.bus, hostnameOriginal, 'ssrf', ctx.asignaturaId);
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.KB_URL_SSRF_BLOQUEADA,
      mensaje: `Hostname especial bloqueado: ${hostnameOriginal}`,
      metadatos: { urlHostname: hostnameOriginal, motivo: 'hostname-especial' },
    });
  }

  // 7. Si el hostname normalizado es IP literal, validarlo directamente.
  // 8–9. En hostnames: allowlist o DNS + validación IP a IP + pin.
  let ipFijada: DireccionFijada | undefined;
  const tipoIpNorm = isIP(hostnameNormalizado);
  if (tipoIpNorm !== 0) {
    if (esIpPrivada(hostnameNormalizado)) {
      await emitirBloqueo(ctx.bus, hostnameOriginal, 'ssrf', ctx.asignaturaId);
      throw new ErrorTipado({
        codigo: CODIGOS_ERROR.KB_URL_SSRF_BLOQUEADA,
        mensaje: `IP literal en bloque privado: ${hostnameNormalizado}`,
        metadatos: { urlHostname: hostnameOriginal, ipResuelta: hostnameNormalizado },
      });
    }
    ipFijada = {
      address: hostnameNormalizado,
      family: tipoIpNorm === 6 ? 6 : 4,
    };
  } else if (ctx.hostAllowlist.has(hostnameOriginal)) {
    // Hostname en allowlist opt-in: saltamos validación DNS por IP.
    // (Caso explícito del profesor que confía en un host interno.)
  } else {
    // Resolver DNS y validar IP a IP; la primera pública se fija en el socket.
    let direcciones: ReadonlyArray<{ address: string; family: 4 | 6 }>;
    try {
      direcciones = await ctx.lookup(hostnameOriginal, { all: true });
    } catch (err) {
      await emitirBloqueo(ctx.bus, hostnameOriginal, 'dns_fallido', ctx.asignaturaId);
      throw new ErrorTipado({
        codigo: CODIGOS_ERROR.KB_URL_DNS_FALLIDO,
        mensaje: `Resolución DNS fallida para ${hostnameOriginal}`,
        metadatos: {
          urlHostname: hostnameOriginal,
          causa: err instanceof Error ? err.message : 'desconocida',
        },
      });
    }
    if (direcciones.length === 0) {
      await emitirBloqueo(ctx.bus, hostnameOriginal, 'dns_fallido', ctx.asignaturaId);
      throw new ErrorTipado({
        codigo: CODIGOS_ERROR.KB_URL_DNS_FALLIDO,
        mensaje: `DNS sin direcciones para ${hostnameOriginal}`,
        metadatos: { urlHostname: hostnameOriginal },
      });
    }
    for (const d of direcciones) {
      if (esIpPrivada(d.address)) {
        await emitirBloqueo(ctx.bus, hostnameOriginal, 'ssrf', ctx.asignaturaId);
        throw new ErrorTipado({
          codigo: CODIGOS_ERROR.KB_URL_SSRF_BLOQUEADA,
          mensaje: `DNS resolvió a IP privada/loopback: ${d.address}`,
          metadatos: { urlHostname: hostnameOriginal, ipResuelta: d.address },
        });
      }
    }
    const primera = direcciones[0];
    if (primera !== undefined) {
      ipFijada = { address: primera.address, family: primera.family };
    }
  }

  // 10. fetch con redirect manual + AbortSignal.timeout (+ pin de IP si aplica).
  let respuesta: Response;
  try {
    const headers = ctx.headers.map(([k, v]): [string, string] => [k, v]);
    const init: RequestInit = {
      method: ctx.method,
      redirect: 'manual',
      signal: AbortSignal.timeout(ctx.timeoutMs),
      headers,
    };
    if (ctx.body !== undefined) {
      init.body = ctx.body;
    }
    if (!ctx.fetchInyectado && ipFijada !== undefined) {
      respuesta = await fetchConIpFijada(url, init, ipFijada);
    } else {
      respuesta = await ctx.fetchImpl(url.toString(), init);
    }
  } catch (err) {
    const esAbort =
      err instanceof Error &&
      (err.name === 'AbortError' || err.name === 'TimeoutError' || /aborted/i.test(err.message));
    if (esAbort) {
      await emitirBloqueo(ctx.bus, hostnameOriginal, 'timeout', ctx.asignaturaId);
      throw new ErrorTipado({
        codigo: CODIGOS_ERROR.KB_URL_TIMEOUT,
        mensaje: `Timeout tras ${ctx.timeoutMs} ms`,
        metadatos: { urlHostname: hostnameOriginal, timeoutMs: ctx.timeoutMs },
      });
    }
    throw err;
  }

  // 11. Redirects.
  if (respuesta.status >= 300 && respuesta.status < 400 && respuesta.status !== 304) {
    const location = respuesta.headers.get('location');
    if (location !== null && location.length > 0) {
      if (redirectsHechos >= ctx.maxRedirects) {
        await emitirBloqueo(ctx.bus, hostnameOriginal, 'redirects', ctx.asignaturaId);
        throw new ErrorTipado({
          codigo: CODIGOS_ERROR.KB_URL_DEMASIADOS_REDIRECTS,
          mensaje: `Excedido maxRedirects=${ctx.maxRedirects}`,
          metadatos: { urlHostname: hostnameOriginal, maxRedirects: ctx.maxRedirects },
        });
      }
      // TM3-06: resolver Location relativo con baseUrl.
      let urlSiguiente: string;
      try {
        urlSiguiente = new URL(location, url).toString();
      } catch {
        await emitirBloqueo(ctx.bus, hostnameOriginal, 'esquema', ctx.asignaturaId);
        throw new ErrorTipado({
          codigo: CODIGOS_ERROR.KB_URL_ESQUEMA_PROHIBIDO,
          mensaje: 'Location de redirect malformado',
          metadatos: { urlHostname: hostnameOriginal },
        });
      }
      const resultadoSiguiente = await ejecutarConRedirects(urlSiguiente, ctx, redirectsHechos + 1);
      // Devolver con contador acumulado (la cuenta del último resultado
      // refleja todos los hops, ya que cada hop suma 1 al entrar).
      return resultadoSiguiente;
    }
  }

  // 12. Content-Encoding (TM3-05) — aceptar encodings que fetch ya descodifica.
  const contentEncoding = (respuesta.headers.get('content-encoding') ?? '').toLowerCase().trim();
  const encodings = contentEncoding
    .split(',')
    .map((e) => e.trim())
    .filter((e) => e.length > 0);
  const encodingsNoSoportados = encodings.filter(
    (e) => e !== 'gzip' && e !== 'deflate' && e !== 'br' && e !== 'identity',
  );
  if (encodingsNoSoportados.length > 0) {
    await emitirBloqueo(ctx.bus, hostnameOriginal, 'content_encoding', ctx.asignaturaId);
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.KB_URL_CONTENT_ENCODING_NO_SOPORTADO,
      mensaje: `Content-Encoding no soportado: ${encodingsNoSoportados.join(', ')}`,
      metadatos: { urlHostname: hostnameOriginal, encoding: contentEncoding },
    });
  }

  // 13. Content-Length preventivo.
  const contentLength = respuesta.headers.get('content-length');
  if (contentLength !== null) {
    const n = Number.parseInt(contentLength, 10);
    if (Number.isFinite(n) && n > ctx.maxBytes) {
      await emitirBloqueo(ctx.bus, hostnameOriginal, 'demasiado_grande', ctx.asignaturaId);
      throw new ErrorTipado({
        codigo: CODIGOS_ERROR.KB_URL_RESPUESTA_DEMASIADO_GRANDE,
        mensaje: `Content-Length declarado ${n} > maxBytes ${ctx.maxBytes}`,
        metadatos: { urlHostname: hostnameOriginal, contentLength: n, maxBytes: ctx.maxBytes },
      });
    }
  }

  // 14. Leer cuerpo con contador (stream).
  const cuerpo = await leerCuerpoLimitado(respuesta, ctx, hostnameOriginal);

  // 15. Resultado.
  const headersOut: Record<string, string> = {};
  respuesta.headers.forEach((v, k) => {
    headersOut[k.toLowerCase()] = v;
  });
  return {
    url: urlEntrada,
    urlFinal: url.toString(),
    status: respuesta.status,
    contentType: respuesta.headers.get('content-type') ?? '',
    headers: headersOut,
    cuerpo,
    redirectsSeguidos: redirectsHechos,
  };
}

async function leerCuerpoLimitado(
  respuesta: Response,
  ctx: ContextoFetch,
  hostname: string,
): Promise<Uint8Array> {
  // En HEAD el cuerpo está vacío; igual lo procesamos para uniformidad.
  if (ctx.method === 'HEAD') {
    return new Uint8Array(0);
  }
  const stream = respuesta.body;
  if (stream === null) {
    return new Uint8Array(0);
  }
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let acumulado = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!(value instanceof Uint8Array)) continue;
      acumulado += value.byteLength;
      if (acumulado > ctx.maxBytes) {
        await emitirBloqueo(ctx.bus, hostname, 'demasiado_grande', ctx.asignaturaId);
        try {
          await reader.cancel();
        } catch {
          // ignorar
        }
        throw new ErrorTipado({
          codigo: CODIGOS_ERROR.KB_URL_RESPUESTA_DEMASIADO_GRANDE,
          mensaje: `Cuerpo excede maxBytes=${ctx.maxBytes}`,
          metadatos: { urlHostname: hostname, leidos: acumulado, maxBytes: ctx.maxBytes },
        });
      }
      chunks.push(value);
    }
  } finally {
    try {
      reader.releaseLock();
    } catch {
      // ignorar
    }
  }
  const total = new Uint8Array(acumulado);
  let offset = 0;
  for (const c of chunks) {
    total.set(c, offset);
    offset += c.byteLength;
  }
  return total;
}
