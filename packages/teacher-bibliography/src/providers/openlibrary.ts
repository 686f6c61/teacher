/**
 * @module @uni-686f6c61/teacher-bibliography/providers/openlibrary
 *
 * Cliente Open Library: consulta por ISBN. Respuesta `{}` → null. JSON
 * malformado → KB_BIB_PROVIDER_UNAVAILABLE sin volcar el cuerpo en el
 * mensaje (TM3-10).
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

const HOST = 'openlibrary.org';

interface AutorOLRaw {
  readonly name?: string;
}

interface DatosLibroRaw {
  readonly title?: string;
  readonly subtitle?: string;
  readonly authors?: ReadonlyArray<AutorOLRaw>;
  readonly publish_date?: string;
  readonly publishers?: ReadonlyArray<{ readonly name?: string }>;
}

type RespuestaOLRaw = Record<string, DatosLibroRaw>;

function nombreAAutor(nombre: string): Autor {
  if (nombre.includes(',')) {
    const [apellidoCrudo, restoCrudo] = nombre.split(',', 2);
    const apellido = (apellidoCrudo ?? '').trim();
    const resto = (restoCrudo ?? '').trim();
    const iniciales = resto
      .split(/\s+/u)
      .filter((p) => p.length > 0)
      .map((p) => (p.endsWith('.') ? p : `${p.charAt(0).toUpperCase()}.`))
      .join(' ');
    return {
      apellido,
      iniciales,
      ...(resto.length > 0 ? { nombreCompleto: `${resto} ${apellido}` } : {}),
    };
  }
  const partes = nombre.trim().split(/\s+/);
  const apellido = partes[partes.length - 1] ?? '';
  const iniciales = partes
    .slice(0, -1)
    .map((p) => `${p.charAt(0).toUpperCase()}.`)
    .join(' ');
  return {
    apellido: apellido.charAt(0).toUpperCase() + apellido.slice(1),
    iniciales,
    nombreCompleto: nombre,
  };
}

function autoresDe(raw: ReadonlyArray<AutorOLRaw> | undefined): Autor[] {
  if (raw === undefined) return [];
  const out: Autor[] = [];
  const vistos = new Set<string>();
  for (const a of raw) {
    const nombre = a.name?.trim() ?? '';
    if (nombre.length === 0) continue;
    const autor = nombreAAutor(nombre);
    const clave = `${autor.apellido}|${autor.iniciales}`.toLocaleLowerCase('es');
    if (vistos.has(clave)) continue;
    vistos.add(clave);
    out.push(autor);
  }
  return out;
}

function anioDe(publish_date: string | undefined): number {
  if (publish_date === undefined) return 1970;
  const match = publish_date.match(/\b(\d{4})\b/);
  if (match === null) return 1970;
  return Number.parseInt(match[1] ?? '1970', 10);
}

export async function consultarOpenLibrary(
  isbn: string,
  opciones: OpcionesProveedor,
): Promise<MetadataReferencia | null> {
  if (!DOMINIOS_PROVEEDORES_PERMITIDOS.includes(HOST)) {
    throw errorProveedor('openlibrary', `host fuera de allowlist: ${HOST}`);
  }
  const url = `https://${HOST}/api/books?bibkeys=ISBN:${encodeURIComponent(isbn)}&format=json&jscmd=data`;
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
    throw errorProveedor('openlibrary', 'red', err);
  }
  if (respuesta.status === 429) {
    throw errorRateLimited(
      'openlibrary',
      interpretarRetryAfter(respuesta.headers['retry-after'] ?? null, new Date()),
    );
  }
  if (respuesta.status >= 500 && respuesta.status < 600) {
    throw errorProveedor('openlibrary', `HTTP ${respuesta.status}`);
  }
  if (respuesta.status !== 200) return null;
  let json: RespuestaOLRaw;
  try {
    json = JSON.parse(new TextDecoder('utf-8').decode(respuesta.cuerpo)) as RespuestaOLRaw;
  } catch {
    throw errorProveedor('openlibrary', 'JSON no parseable');
  }
  // El objeto suele tener una sola clave: `ISBN:<isbn>`.
  const claves = Object.keys(json);
  if (claves.length === 0) return null;
  const datos = json[claves[0] ?? ''];
  if (datos === undefined) return null;
  const tituloBase = (datos.title ?? '').trim();
  const subtitulo = (datos.subtitle ?? '').trim();
  const titulo = subtitulo.length > 0 ? `${tituloBase}: ${subtitulo}` : tituloBase;
  if (titulo.length === 0) return null;
  const meta: MetadataReferencia = {
    tipo: 'book',
    titulo,
    autores: autoresDe(datos.authors),
    anio: anioDe(datos.publish_date),
    isbn,
    ...(datos.publishers !== undefined && datos.publishers.length > 0
      ? { editorial: datos.publishers[0]?.name ?? '' }
      : {}),
  };
  return meta;
}
