/**
 * @module @uni-686f6c61/teacher-bibliography/providers/openalex
 *
 * Cliente OpenAlex: búsqueda por título + autor. Aplica la regla D-5
 * (Levenshtein ≤ 3 + apellido común) sobre los resultados antes de
 * devolver. Si no coincide, devuelve `null` (el caller lo convierte en
 * `needs_review` con motivo "confianza insuficiente").
 */

import { safeFetch } from '@uni-686f6c61/teacher-kb';
import { coincide } from '../matching/similarity.js';
import type { Autor, MetadataReferencia } from '../tipos.js';
import { DOMINIOS_PROVEEDORES_PERMITIDOS } from '../tipos.js';
import {
  errorProveedor,
  errorRateLimited,
  interpretarRetryAfter,
  type OpcionesProveedor,
  userAgent,
} from './_comun.js';

const HOST = 'api.openalex.org';

interface AutorshipRaw {
  readonly author?: { readonly display_name?: string };
}

interface WorkRaw {
  readonly title?: string;
  readonly publication_year?: number;
  readonly authorships?: ReadonlyArray<AutorshipRaw>;
  readonly doi?: string;
  readonly host_venue?: { readonly display_name?: string; readonly publisher?: string };
  readonly type?: string;
}

interface BusquedaOpenAlexRaw {
  readonly results?: ReadonlyArray<WorkRaw>;
}

function nombreAAutor(nombre: string): Autor {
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

function autoresDe(raw: ReadonlyArray<AutorshipRaw> | undefined): Autor[] {
  if (raw === undefined) return [];
  const out: Autor[] = [];
  for (const a of raw) {
    const nombre = a.author?.display_name?.trim() ?? '';
    if (nombre.length > 0) out.push(nombreAAutor(nombre));
  }
  return out;
}

function mapearTipo(t: string | undefined): MetadataReferencia['tipo'] {
  switch (t) {
    case 'book':
      return 'book';
    case 'book-chapter':
      return 'chapter';
    case 'proceedings-article':
      return 'conference';
    default:
      return 'article';
  }
}

export async function consultarOpenAlex(
  busqueda: { readonly titulo: string; readonly autores: ReadonlyArray<string> },
  opciones: OpcionesProveedor,
): Promise<MetadataReferencia | null> {
  if (!DOMINIOS_PROVEEDORES_PERMITIDOS.includes(HOST)) {
    throw errorProveedor('openalex', `host fuera de allowlist: ${HOST}`);
  }
  const filtroAutor = busqueda.autores[0];
  const url = `https://${HOST}/works?search=${encodeURIComponent(busqueda.titulo)}${
    filtroAutor !== undefined && filtroAutor.length > 0
      ? `&filter=${encodeURIComponent(`author.display_name.search:${filtroAutor}`)}`
      : ''
  }`;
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
    throw errorProveedor('openalex', 'red', err);
  }
  if (respuesta.status === 429) {
    throw errorRateLimited(
      'openalex',
      interpretarRetryAfter(respuesta.headers['retry-after'] ?? null, new Date()),
    );
  }
  if (respuesta.status >= 500 && respuesta.status < 600) {
    throw errorProveedor('openalex', `HTTP ${respuesta.status}`);
  }
  if (respuesta.status !== 200) return null;
  let json: BusquedaOpenAlexRaw;
  try {
    json = JSON.parse(new TextDecoder('utf-8').decode(respuesta.cuerpo)) as BusquedaOpenAlexRaw;
  } catch {
    throw errorProveedor('openalex', 'JSON no parseable');
  }
  const results = json.results ?? [];
  if (results.length === 0) return null;
  for (const work of results) {
    const tituloCand = (work.title ?? '').trim();
    if (tituloCand.length === 0) continue;
    const autores = autoresDe(work.authorships);
    if (coincide(busqueda, { titulo: tituloCand, autores })) {
      const doiUrl = work.doi ?? '';
      const doi = doiUrl.startsWith('https://doi.org/')
        ? doiUrl.slice('https://doi.org/'.length)
        : doiUrl.length > 0
          ? doiUrl
          : undefined;
      const meta: MetadataReferencia = {
        tipo: mapearTipo(work.type),
        titulo: tituloCand,
        autores,
        anio: work.publication_year ?? 1970,
        ...(doi !== undefined ? { doi } : {}),
        ...(work.host_venue?.display_name !== undefined
          ? { revista: work.host_venue.display_name }
          : {}),
        ...(work.host_venue?.publisher !== undefined
          ? { editorial: work.host_venue.publisher }
          : {}),
      };
      return meta;
    }
  }
  return null;
}
