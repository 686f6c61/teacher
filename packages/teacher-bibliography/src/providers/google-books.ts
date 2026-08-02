/**
 * @module @uni-686f6c61/teacher-bibliography/providers/google-books
 *
 * Proveedor de RESPALDO de la escalera de verificación (plan calidad
 * 2026-06): muchos manuales docentes no tienen DOI ni ficha en Open
 * Library pero sí existen en el catálogo de Google Books. Solo se
 * consulta cuando los proveedores académicos no encuentran la
 * referencia; una referencia que tampoco aparece aquí queda "para
 * revisar por el docente", nunca se disfraza de APA verificada.
 *
 * API pública sin clave: `GET /books/v1/volumes?q=...`.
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

const HOST = 'www.googleapis.com';

interface VolumenRaw {
  readonly volumeInfo?: {
    readonly title?: string;
    readonly subtitle?: string;
    readonly authors?: ReadonlyArray<string>;
    readonly publishedDate?: string;
    readonly publisher?: string;
    readonly industryIdentifiers?: ReadonlyArray<{
      readonly type?: string;
      readonly identifier?: string;
    }>;
  };
}

interface RespuestaRaw {
  readonly totalItems?: number;
  readonly items?: ReadonlyArray<VolumenRaw>;
}

function nombreAAutor(nombre: string): Autor {
  const partes = nombre.trim().split(/\s+/u);
  const apellido = partes.at(-1) ?? nombre.trim();
  const iniciales = partes
    .slice(0, -1)
    .map((p) => `${p.charAt(0).toLocaleUpperCase('es')}.`)
    .join(' ');
  return { apellido, iniciales };
}

export interface ConsultaGoogleBooks {
  readonly isbn?: string;
  readonly titulo?: string;
}

/** Consulta Google Books por ISBN o título. Devuelve null si no hay match. */
export async function consultarGoogleBooks(
  consulta: ConsultaGoogleBooks,
  opciones: OpcionesProveedor,
): Promise<MetadataReferencia | null> {
  if (!DOMINIOS_PROVEEDORES_PERMITIDOS.includes(HOST)) {
    throw errorProveedor('google-books', `host fuera de allowlist: ${HOST}`);
  }
  const q =
    consulta.isbn !== undefined
      ? `isbn:${consulta.isbn}`
      : `intitle:${JSON.stringify(consulta.titulo ?? '')}`;
  const url = `https://${HOST}/books/v1/volumes?q=${encodeURIComponent(q)}&maxResults=1`;
  let respuesta: Awaited<ReturnType<typeof safeFetch>>;
  try {
    const fetchOpts: Parameters<typeof safeFetch>[1] = {
      headers: [
        ['User-Agent', userAgent(opciones.contactEmail)],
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
    throw errorProveedor('google-books', 'red', err);
  }
  if (respuesta.status === 429) {
    throw errorRateLimited(
      'google-books',
      interpretarRetryAfter(respuesta.headers['retry-after'] ?? null, new Date()),
    );
  }
  if (respuesta.status >= 500 && respuesta.status < 600) {
    throw errorProveedor('google-books', `HTTP ${respuesta.status}`);
  }
  if (respuesta.status !== 200) return null;
  let json: RespuestaRaw;
  try {
    json = JSON.parse(new TextDecoder('utf-8').decode(respuesta.cuerpo)) as RespuestaRaw;
  } catch {
    throw errorProveedor('google-books', 'JSON no parseable');
  }
  const info = json.items?.[0]?.volumeInfo;
  if (json.totalItems === 0 || info === undefined) return null;
  const tituloBase = (info.title ?? '').trim();
  if (tituloBase.length === 0) return null;
  const subtitulo = (info.subtitle ?? '').trim();
  const anio = Number.parseInt((info.publishedDate ?? '').slice(0, 4), 10);
  const isbn13 = info.industryIdentifiers?.find((i) => i.type === 'ISBN_13')?.identifier;
  return {
    tipo: 'book',
    titulo: subtitulo.length > 0 ? `${tituloBase}: ${subtitulo}` : tituloBase,
    autores: (info.authors ?? []).map(nombreAAutor),
    anio: Number.isFinite(anio) ? anio : 0,
    ...(isbn13 !== undefined
      ? { isbn: isbn13 }
      : consulta.isbn !== undefined
        ? { isbn: consulta.isbn }
        : {}),
    ...(info.publisher !== undefined ? { editorial: info.publisher } : {}),
  };
}
