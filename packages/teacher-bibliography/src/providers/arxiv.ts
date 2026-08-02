/**
 * @module @uni-686f6c61/teacher-bibliography/providers/arxiv
 *
 * Cliente arXiv: consulta `https://export.arxiv.org/api/query?id_list=<id>`
 * y delega el parseo Atom a `xml/atomParse.ts` (ADR-038, TM-BIB-02).
 *
 * Notas defensivas:
 *   - `maxBytes` se baja a **1 MiB** explícitamente (condición 1 del
 *     threat model): un Atom legítimo son <50 KB; cualquier cosa mayor
 *     es sospechosa.
 *   - El parser rechaza DOCTYPE explícitamente antes de procesar.
 */

import { safeFetch } from '@uni-686f6c61/teacher-kb';
import type { MetadataReferencia } from '../tipos.js';
import { DOMINIOS_PROVEEDORES_PERMITIDOS } from '../tipos.js';
import { MAX_BYTES_ARXIV, parsearAtomArxiv } from '../xml/atomParse.js';
import {
  errorProveedor,
  errorRateLimited,
  interpretarRetryAfter,
  type OpcionesProveedor,
  userAgent,
} from './_comun.js';

const HOST = 'export.arxiv.org';

export async function consultarArxiv(
  arxivId: string,
  opciones: OpcionesProveedor,
): Promise<MetadataReferencia | null> {
  if (!DOMINIOS_PROVEEDORES_PERMITIDOS.includes(HOST)) {
    throw errorProveedor('arxiv', `host fuera de allowlist: ${HOST}`);
  }
  const url = `https://${HOST}/api/query?id_list=${encodeURIComponent(arxivId)}`;
  let respuesta: Awaited<ReturnType<typeof safeFetch>>;
  try {
    const fetchOpts: Parameters<typeof safeFetch>[1] = {
      headers: [
        ['User-Agent', userAgent(opciones.contactEmail)],
        ['Accept', 'application/atom+xml'],
        ['Accept-Encoding', 'identity'],
      ],
      maxBytes: opciones.maxBytes ?? MAX_BYTES_ARXIV,
      ...(opciones.fetch !== undefined ? { fetch: opciones.fetch } : {}),
      ...(opciones.lookup !== undefined ? { lookup: opciones.lookup } : {}),
      ...(opciones.timeoutMs !== undefined ? { timeoutMs: opciones.timeoutMs } : {}),
    };
    respuesta = await safeFetch(url, fetchOpts);
  } catch (err) {
    throw errorProveedor('arxiv', 'red', err);
  }
  if (respuesta.status === 429) {
    throw errorRateLimited(
      'arxiv',
      interpretarRetryAfter(respuesta.headers['retry-after'] ?? null, new Date()),
    );
  }
  if (respuesta.status >= 500 && respuesta.status < 600) {
    throw errorProveedor('arxiv', `HTTP ${respuesta.status}`);
  }
  if (respuesta.status !== 200) return null;
  const xml = new TextDecoder('utf-8').decode(respuesta.cuerpo);
  return parsearAtomArxiv(xml, arxivId);
}
