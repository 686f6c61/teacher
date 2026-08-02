/**
 * @module @uni-686f6c61/teacher-kb/ingest/parsers/url
 *
 * Parser de URLs (HU-34.a, HU-34.f). Cadena:
 *   `safeFetch` → whitelist Content-Type → detectarCharset →
 *   `TextDecoder` → `htmlToTextSeguro` → saneamiento de chars de
 *   control → `extraerTitulo` → `detectarInyeccion` → `ResultadoUrl`.
 *
 * No ejecuta JavaScript. No baja imágenes. No persiste nada.
 */

import { CODIGOS_ERROR, ErrorTipado } from '@uni-686f6c61/core';
import { htmlToTextSeguro } from '../../web/htmlToTextSeguro.js';
import { detectarInyeccion } from '../../web/inyeccionPromptDetect.js';
import { type RespuestaSegura, safeFetch as safeFetchReal } from '../../web/safeFetch.js';

const CONTENT_TYPES_HTML = new Set(['text/html', 'application/xhtml+xml']);
const CONTENT_TYPES_TEXTO = new Set(['text/plain']);
const CONTENT_TYPES_SUBTITULOS = new Set(['text/vtt', 'application/x-subrip', 'application/srt']);

const CONTENT_TYPES_ACEPTADOS = new Set<string>([
  ...CONTENT_TYPES_HTML,
  ...CONTENT_TYPES_TEXTO,
  ...CONTENT_TYPES_SUBTITULOS,
]);

const CHARSETS_SOPORTADOS = new Set([
  'utf-8',
  'utf8',
  'utf-16',
  'utf-16le',
  'utf-16be',
  'iso-8859-1',
  'iso-8859-2',
  'iso-8859-3',
  'iso-8859-4',
  'iso-8859-5',
  'iso-8859-6',
  'iso-8859-7',
  'iso-8859-8',
  'iso-8859-9',
  'iso-8859-10',
  'iso-8859-13',
  'iso-8859-14',
  'iso-8859-15',
  'iso-8859-16',
  'windows-1250',
  'windows-1251',
  'windows-1252',
  'windows-1253',
  'windows-1254',
  'windows-1255',
  'windows-1256',
  'windows-1257',
  'windows-1258',
  'gbk',
  'gb18030',
  'shift_jis',
  'euc-kr',
  'big5',
  'latin1',
  'ascii',
]);

export interface OpcionesUrl {
  /** Inyección de safeFetch para tests. */
  readonly safeFetch?: typeof safeFetchReal;
  /** Longitud máxima del texto. Defecto 1 000 000 chars. */
  readonly maxLengthTexto?: number;
  /** Patrones extra de prompt-injection. */
  readonly patronesInyeccionExtra?: ReadonlyArray<RegExp>;
  /** Allowlist opcional propagada a safeFetch. */
  readonly hostAllowlist?: ReadonlyArray<string>;
  /** AllowHttp propagado a safeFetch. */
  readonly allowHttp?: boolean;
}

export interface ResultadoUrl {
  readonly url: string;
  readonly urlFinal: string;
  readonly markdown: string;
  readonly titulo?: string;
  readonly inyeccionPromptSospechada: boolean;
  readonly metadata: {
    readonly charsetOrigen: string;
    readonly fetchedAt: string;
    readonly redirectsSeguidos: number;
    readonly status: number;
    readonly contentType: string;
  };
}

export async function parsearUrl(url: string, opciones?: OpcionesUrl): Promise<ResultadoUrl> {
  const sf = opciones?.safeFetch ?? safeFetchReal;
  const opcionesSf: Record<string, unknown> = { method: 'GET' };
  if (opciones?.hostAllowlist !== undefined) opcionesSf['hostAllowlist'] = opciones.hostAllowlist;
  if (opciones?.allowHttp !== undefined) opcionesSf['allowHttp'] = opciones.allowHttp;
  const respuesta = await sf(url, opcionesSf as Parameters<typeof safeFetchReal>[1]);
  return parsearRespuesta(respuesta, opciones);
}

export async function parsearRespuesta(
  respuesta: RespuestaSegura,
  opciones?: OpcionesUrl,
): Promise<ResultadoUrl> {
  const { tipo, charset } = analizarContentType(respuesta.contentType);
  if (!CONTENT_TYPES_ACEPTADOS.has(tipo)) {
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.KB_URL_CONTENT_TYPE_NO_SOPORTADO,
      mensaje: `Content-Type no soportado: ${tipo}`,
      metadatos: { contentType: tipo, urlFinal: respuesta.urlFinal },
    });
  }

  // Detectar charset definitivo: header > <meta> > BOM > utf-8.
  const charsetFinal = detectarCharsetCompleto(charset, respuesta.cuerpo);
  if (!CHARSETS_SOPORTADOS.has(charsetFinal)) {
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.KB_URL_CHARSET_NO_SOPORTADO,
      mensaje: `Charset no soportado: ${charsetFinal}`,
      metadatos: { charset: charsetFinal, urlFinal: respuesta.urlFinal },
    });
  }

  let textoCrudo: string;
  try {
    const decoder = new TextDecoder(charsetFinal, { fatal: false, ignoreBOM: true });
    textoCrudo = decoder.decode(respuesta.cuerpo);
  } catch {
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.KB_URL_CHARSET_NO_SOPORTADO,
      mensaje: `Charset rechazado por TextDecoder: ${charsetFinal}`,
      metadatos: { charset: charsetFinal },
    });
  }

  const maxLengthTexto = opciones?.maxLengthTexto ?? 1_000_000;
  let markdown: string;
  if (CONTENT_TYPES_HTML.has(tipo)) {
    markdown = htmlToTextSeguro(textoCrudo, { limiteCaracteres: maxLengthTexto });
  } else {
    markdown =
      textoCrudo.length > maxLengthTexto ? `${textoCrudo.slice(0, maxLengthTexto)}…` : textoCrudo;
  }

  // Saneamiento: eliminar caracteres de control que no sean salto/tabulador.
  markdown = quitarControlesUnicode(markdown);

  const titulo = CONTENT_TYPES_HTML.has(tipo) ? extraerTitulo(textoCrudo) : undefined;

  const inyeccion = detectarInyeccion(markdown, opciones?.patronesInyeccionExtra);

  return {
    url: respuesta.url,
    urlFinal: respuesta.urlFinal,
    markdown,
    ...(titulo !== undefined ? { titulo } : {}),
    inyeccionPromptSospechada: inyeccion.sospechada,
    metadata: {
      charsetOrigen: charsetFinal,
      fetchedAt: new Date().toISOString(),
      redirectsSeguidos: respuesta.redirectsSeguidos,
      status: respuesta.status,
      contentType: tipo,
    },
  };
}

// Construido con new RegExp y string para que los codepoints \uXXXX
// no se compilen como chars de control literales (noControlCharactersInRegex).
// biome-ignore lint/complexity/useRegexLiterals: explicacion en linea anterior
const PATRON_CONTROL_UNICODE = new RegExp(
  '[\\u0000-\\u0008\\u000B\\u000C\\u000E-\\u001F\\u007F]',
  'g',
);

function quitarControlesUnicode(texto: string): string {
  // Mantiene \n, \r, \t. Elimina el resto de la categoría Cc.
  return texto.replace(PATRON_CONTROL_UNICODE, '');
}

interface CtParsed {
  readonly tipo: string;
  readonly charset?: string;
}

function analizarContentType(ct: string): CtParsed {
  const baja = ct.toLowerCase().trim();
  const partes = baja.split(';').map((p) => p.trim());
  const tipo = partes[0] ?? '';
  let charset: string | undefined;
  for (let i = 1; i < partes.length; i++) {
    const p = partes[i] ?? '';
    if (p.startsWith('charset=')) {
      charset = p.slice('charset='.length).replace(/^["']|["']$/g, '');
    }
  }
  return charset !== undefined ? { tipo, charset } : { tipo };
}

function detectarCharsetCompleto(charsetHeader: string | undefined, cuerpo: Uint8Array): string {
  if (charsetHeader !== undefined && charsetHeader.length > 0) {
    return charsetHeader.toLowerCase();
  }
  if (cuerpo.length >= 3 && cuerpo[0] === 0xef && cuerpo[1] === 0xbb && cuerpo[2] === 0xbf) {
    return 'utf-8';
  }
  if (cuerpo.length >= 2 && cuerpo[0] === 0xff && cuerpo[1] === 0xfe) return 'utf-16le';
  if (cuerpo.length >= 2 && cuerpo[0] === 0xfe && cuerpo[1] === 0xff) return 'utf-16be';
  const inicio = cuerpo.subarray(0, Math.min(1024, cuerpo.length));
  let texto: string;
  try {
    texto = new TextDecoder('ascii', { fatal: false }).decode(inicio);
  } catch {
    texto = '';
  }
  const re1 = /<meta[^>]+charset\s*=\s*["']?([a-z0-9_-]+)/i;
  const m1 = re1.exec(texto);
  if (m1 !== null && m1[1] !== undefined) {
    return m1[1].toLowerCase();
  }
  const re2 =
    /<meta[^>]+http-equiv\s*=\s*["']content-type["'][^>]*charset\s*=\s*["']?([a-z0-9_-]+)/i;
  const m2 = re2.exec(texto);
  if (m2 !== null && m2[1] !== undefined) {
    return m2[1].toLowerCase();
  }
  return 'utf-8';
}

function extraerTitulo(html: string): string | undefined {
  const m1 = /<h1[^>]*>([\s\S]*?)<\/h1>/i.exec(html);
  if (m1 !== null && m1[1] !== undefined) {
    return limpiarTextoTitulo(m1[1]);
  }
  const m2 = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html);
  if (m2 !== null && m2[1] !== undefined) {
    return limpiarTextoTitulo(m2[1]);
  }
  return undefined;
}

function limpiarTextoTitulo(crudo: string): string {
  return crudo
    .replace(/<[^>]+>/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 300);
}
