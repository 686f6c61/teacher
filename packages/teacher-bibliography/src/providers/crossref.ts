/**
 * @module @uni-686f6c61/teacher-bibliography/providers/crossref
 *
 * Cliente Crossref: consulta `https://api.crossref.org/works/{DOI}` y
 * mapea la respuesta a `MetadataReferencia`. Usa `safeFetch` (HU-34).
 *
 * Mitigaciones aplicadas:
 *   - **Condición 6** del threat model: dominio en allowlist
 *     (`api.crossref.org`). `safeFetch` ya valida hostnames/IP; aquí
 *     comprobamos antes para fallar barato.
 *   - **Condición 4** (TM-BIB-05): User-Agent polite opt-in con email
 *     validado anti-CRLF.
 *   - **Condición 5** (TM-BIB-06): 429 → `KB_BIB_RATE_LIMITED` con
 *     sugerencia acotada a `[1, 300]` s. Sin reintento automático.
 *   - Cuerpo de respuesta NO se incluye en mensajes de error (TM3-10).
 */

import { safeFetch } from '@uni-686f6c61/teacher-kb';
import type { Autor, MetadataReferencia } from '../tipos.js';
import { DOMINIOS_PROVEEDORES_PERMITIDOS } from '../tipos.js';
import {
  errorProveedor,
  errorRateLimited,
  interpretarRetryAfter,
  type OpcionesProveedor,
  userAgent,
} from './_comun.js';

const HOST = 'api.crossref.org';

interface AutorCrossrefRaw {
  readonly family?: string;
  readonly given?: string;
  readonly name?: string;
}

interface RespuestaCrossrefRaw {
  readonly status?: string;
  readonly message?: {
    readonly DOI?: string;
    readonly type?: string;
    readonly title?: ReadonlyArray<string>;
    readonly author?: ReadonlyArray<AutorCrossrefRaw>;
    readonly 'container-title'?: ReadonlyArray<string>;
    readonly volume?: string;
    readonly issue?: string;
    readonly page?: string;
    readonly publisher?: string;
    readonly issued?: { readonly 'date-parts'?: ReadonlyArray<ReadonlyArray<number>> };
    readonly ISBN?: ReadonlyArray<string>;
    readonly event?: { readonly name?: string };
  };
}

function mapearTipo(crossrefType: string | undefined): MetadataReferencia['tipo'] {
  switch (crossrefType) {
    case 'journal-article':
      return 'article';
    case 'book':
    case 'monograph':
      return 'book';
    case 'book-chapter':
      return 'chapter';
    case 'proceedings-article':
      return 'conference';
    default:
      return 'article';
  }
}

function inicialesDe(given: string | undefined): string {
  if (given === undefined || given.length === 0) return '';
  return given
    .split(/\s+/)
    .map((p) => `${p.charAt(0).toUpperCase()}.`)
    .join(' ');
}

function autoresDe(autores: ReadonlyArray<AutorCrossrefRaw> | undefined): Autor[] {
  if (autores === undefined) return [];
  const out: Autor[] = [];
  for (const a of autores) {
    const apellido = (a.family ?? a.name ?? '').trim();
    if (apellido.length === 0) continue;
    out.push({
      apellido,
      iniciales: inicialesDe(a.given),
      ...(a.given !== undefined ? { nombreCompleto: `${a.given} ${apellido}` } : {}),
    });
  }
  return out;
}

function anioDe(issued: RespuestaCrossrefRaw['message']): number {
  const partes = issued?.issued?.['date-parts'];
  if (Array.isArray(partes) && partes.length > 0 && Array.isArray(partes[0])) {
    const a = partes[0][0];
    if (typeof a === 'number' && Number.isFinite(a)) return a;
  }
  return 1970;
}

function verificarHostPermitido(host: string): void {
  if (!DOMINIOS_PROVEEDORES_PERMITIDOS.includes(host)) {
    throw errorProveedor('crossref', `host fuera de allowlist: ${host}`);
  }
}

/**
 * Consulta Crossref por DOI. Devuelve `MetadataReferencia` o `null` si el
 * DOI no existe (404). Lanza:
 *   - `KB_BIB_RATE_LIMITED` en 429 con sugerencia acotada.
 *   - `KB_BIB_PROVIDER_UNAVAILABLE` en 5xx, JSON malformado, timeout o
 *     redirect inesperado.
 */
export async function consultarCrossref(
  doi: string,
  opciones: OpcionesProveedor,
): Promise<MetadataReferencia | null> {
  verificarHostPermitido(HOST);
  const url = `https://${HOST}/works/${encodeURIComponent(doi)}`;
  const ua = userAgent(opciones.contactEmail);
  let respuesta: Awaited<ReturnType<typeof safeFetch>>;
  try {
    const fetchOpts: Parameters<typeof safeFetch>[1] = {
      headers: [
        ['User-Agent', ua],
        ['Accept', 'application/json'],
        ['Accept-Encoding', 'identity'],
      ],
      ...(opciones.fetch !== undefined ? { fetch: opciones.fetch } : {}),
      ...(opciones.lookup !== undefined ? { lookup: opciones.lookup } : {}),
      ...(opciones.maxBytes !== undefined ? { maxBytes: opciones.maxBytes } : {}),
      ...(opciones.timeoutMs !== undefined ? { timeoutMs: opciones.timeoutMs } : {}),
    };
    respuesta = await safeFetch(url, fetchOpts);
  } catch (err) {
    throw errorProveedor('crossref', 'red', err);
  }
  if (respuesta.status === 404) return null;
  if (respuesta.status === 429) {
    const retry = interpretarRetryAfter(respuesta.headers['retry-after'] ?? null, new Date());
    throw errorRateLimited('crossref', retry);
  }
  if (respuesta.status >= 500 && respuesta.status < 600) {
    throw errorProveedor('crossref', `HTTP ${respuesta.status}`);
  }
  if (respuesta.status !== 200) {
    throw errorProveedor('crossref', `HTTP inesperado ${respuesta.status}`);
  }
  let json: RespuestaCrossrefRaw;
  try {
    const texto = new TextDecoder('utf-8').decode(respuesta.cuerpo);
    json = JSON.parse(texto) as RespuestaCrossrefRaw;
  } catch {
    // No incluimos el cuerpo en el mensaje (TM3-10).
    throw errorProveedor('crossref', 'JSON no parseable');
  }
  const msg = json.message;
  if (msg === undefined || msg === null) return null;
  const titulo = (msg.title ?? [])[0]?.trim() ?? '';
  if (titulo.length === 0) return null;
  const tipo = mapearTipo(msg.type);
  const meta: MetadataReferencia = {
    tipo,
    titulo,
    autores: autoresDe(msg.author),
    anio: anioDe(msg),
    ...(msg.DOI !== undefined ? { doi: msg.DOI } : {}),
    ...((msg['container-title']?.[0] ?? '').length > 0
      ? { revista: msg['container-title']?.[0] ?? '' }
      : {}),
    ...(msg.volume !== undefined ? { volumen: msg.volume } : {}),
    ...(msg.issue !== undefined ? { numero: msg.issue } : {}),
    ...(msg.page !== undefined ? { paginas: msg.page } : {}),
    ...(msg.publisher !== undefined ? { editorial: msg.publisher } : {}),
    ...(msg.event?.name !== undefined ? { conferencia: msg.event.name } : {}),
    ...(msg.ISBN !== undefined && msg.ISBN.length > 0 ? { isbn: msg.ISBN[0] } : {}),
  };
  return meta;
}
