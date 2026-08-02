/**
 * @module @uni-686f6c61/teacher-kb/ingest/parsers/video-transcript
 *
 * Transcripción de vídeo (HU-34.d, HU-34.e) — subset acotado:
 *   - URL directa a `.vtt` o `.srt`: descarga vía `safeFetch` y parsea
 *     con `vttSrtParser` (subset propio, sin deps externas).
 *   - YouTube/Vimeo con captions REST públicos: best-effort. Si no hay
 *     captions accesibles, devuelve `KB_VIDEO_TRANSCRIPT_UNAVAILABLE`.
 *
 * Fuera de alcance (PRD §8): `yt-dlp`, ASR local, autenticación.
 *
 * TM3-18: hostname allowlist cerrada para YouTube/Vimeo. videoId
 * sanitizado con regex `^[a-zA-Z0-9_-]{11}$` (YT) o `^\d+$` (Vimeo).
 * Todas las peticiones HTTP pasan por `safeFetch`.
 */

import { CODIGOS_ERROR, ErrorTipado, esErrorTipado } from '@uni-686f6c61/core';
import { safeFetch as safeFetchReal } from '../../web/safeFetch.js';
import { parsearVttSrt, type SegmentoTranscript } from '../../web/vttSrtParser.js';

const HOSTS_YOUTUBE = new Set(['www.youtube.com', 'youtube.com', 'm.youtube.com', 'youtu.be']);
const HOSTS_VIMEO = new Set(['vimeo.com', 'www.vimeo.com', 'player.vimeo.com']);

const REGEX_VIDEOID_YT = /^[a-zA-Z0-9_-]{11}$/;
const REGEX_VIDEOID_VIMEO = /^[0-9]{4,12}$/;

export interface OpcionesVideoTranscript {
  readonly safeFetch?: typeof safeFetchReal;
  readonly idiomasPreferidos?: ReadonlyArray<string>;
  readonly hostAllowlist?: ReadonlyArray<string>;
  readonly allowHttp?: boolean;
}

export interface ResultadoTranscript {
  readonly texto: string;
  readonly idioma: string;
  readonly segmentos: ReadonlyArray<SegmentoTranscript>;
  readonly metadata: {
    readonly fuente: 'vtt-directo' | 'srt-directo' | 'youtube-timedtext' | 'vimeo-captions';
    readonly urlOrigen: string;
    readonly fetchedAt: string;
  };
}

export async function transcribirVideo(
  url: string,
  opciones?: OpcionesVideoTranscript,
): Promise<ResultadoTranscript> {
  let urlObj: URL;
  try {
    urlObj = new URL(url);
  } catch {
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.KB_VIDEO_TRANSCRIPT_UNAVAILABLE,
      mensaje: 'URL malformada para transcripción',
      metadatos: {},
    });
  }
  const host = urlObj.hostname.toLowerCase();

  // Rama 1: URL directa por extensión.
  if (urlObj.pathname.endsWith('.vtt') || urlObj.pathname.endsWith('.srt')) {
    return transcribirVttSrtDirecto(url, opciones);
  }

  // Rama 2: YouTube.
  if (HOSTS_YOUTUBE.has(host)) {
    return transcribirYoutube(urlObj, opciones);
  }

  // Rama 3: Vimeo.
  if (HOSTS_VIMEO.has(host)) {
    return transcribirVimeo(urlObj, opciones);
  }

  throw new ErrorTipado({
    codigo: CODIGOS_ERROR.KB_VIDEO_TRANSCRIPT_UNAVAILABLE,
    mensaje: `Host fuera de la allowlist de transcripción: ${host}. Subir manualmente .vtt o .srt.`,
    metadatos: { host },
  });
}

async function transcribirVttSrtDirecto(
  url: string,
  opciones: OpcionesVideoTranscript | undefined,
): Promise<ResultadoTranscript> {
  const sf = opciones?.safeFetch ?? safeFetchReal;
  const opcionesSf: Record<string, unknown> = { method: 'GET' };
  if (opciones?.hostAllowlist !== undefined) opcionesSf['hostAllowlist'] = opciones.hostAllowlist;
  if (opciones?.allowHttp !== undefined) opcionesSf['allowHttp'] = opciones.allowHttp;
  const resp = await sf(url, opcionesSf as Parameters<typeof safeFetchReal>[1]);
  const texto = new TextDecoder('utf-8', { fatal: false, ignoreBOM: true }).decode(resp.cuerpo);
  const parsed = parsearVttSrt(texto);
  return {
    texto: parsed.segmentos.map((s) => s.texto).join('\n'),
    idioma: 'desconocido',
    segmentos: parsed.segmentos,
    metadata: {
      fuente: parsed.formato === 'vtt' ? 'vtt-directo' : 'srt-directo',
      urlOrigen: resp.urlFinal,
      fetchedAt: new Date().toISOString(),
    },
  };
}

async function transcribirYoutube(
  urlObj: URL,
  opciones: OpcionesVideoTranscript | undefined,
): Promise<ResultadoTranscript> {
  const idiomas = opciones?.idiomasPreferidos ?? ['es', 'en'];
  const videoId = extraerVideoIdYoutube(urlObj);
  if (videoId === undefined || !REGEX_VIDEOID_YT.test(videoId)) {
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.KB_VIDEO_TRANSCRIPT_UNAVAILABLE,
      mensaje: 'videoId de YouTube inválido o no extraíble',
      metadatos: { host: urlObj.hostname },
    });
  }
  const sf = opciones?.safeFetch ?? safeFetchReal;
  let ultimoFallo: string | undefined;
  for (const idioma of idiomas) {
    const endpoint = `https://www.youtube.com/api/timedtext?v=${encodeURIComponent(
      videoId,
    )}&lang=${encodeURIComponent(idioma)}&fmt=vtt`;
    try {
      const resp = await sf(endpoint, { method: 'GET' });
      if (resp.status !== 200 || resp.cuerpo.byteLength === 0) {
        ultimoFallo = `status=${resp.status}`;
        continue;
      }
      const texto = new TextDecoder('utf-8', { fatal: false, ignoreBOM: true }).decode(resp.cuerpo);
      const parsed = parsearVttSrt(texto);
      return {
        texto: parsed.segmentos.map((s) => s.texto).join('\n'),
        idioma,
        segmentos: parsed.segmentos,
        metadata: {
          fuente: 'youtube-timedtext',
          urlOrigen: resp.urlFinal,
          fetchedAt: new Date().toISOString(),
        },
      };
    } catch (e: unknown) {
      if (esErrorTipado(e)) {
        ultimoFallo = e.codigo;
        continue;
      }
      throw e;
    }
  }
  throw new ErrorTipado({
    codigo: CODIGOS_ERROR.KB_VIDEO_TRANSCRIPT_UNAVAILABLE,
    mensaje: `Sin captions públicos para YouTube videoId=${videoId}. Subir manualmente .vtt o .srt.`,
    metadatos: { videoId, ultimoFallo: ultimoFallo ?? 'desconocido' },
  });
}

async function transcribirVimeo(
  urlObj: URL,
  opciones: OpcionesVideoTranscript | undefined,
): Promise<ResultadoTranscript> {
  const idiomas = opciones?.idiomasPreferidos ?? ['es', 'en'];
  const videoId = extraerVideoIdVimeo(urlObj);
  if (videoId === undefined || !REGEX_VIDEOID_VIMEO.test(videoId)) {
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.KB_VIDEO_TRANSCRIPT_UNAVAILABLE,
      mensaje: 'videoId de Vimeo inválido o no extraíble',
      metadatos: { host: urlObj.hostname },
    });
  }
  const sf = opciones?.safeFetch ?? safeFetchReal;
  try {
    const oembedUrl = `https://vimeo.com/api/oembed.json?url=${encodeURIComponent(
      `https://vimeo.com/${videoId}`,
    )}`;
    const oembedResp = await sf(oembedUrl, { method: 'GET' });
    const oembedTexto = new TextDecoder('utf-8').decode(oembedResp.cuerpo);
    const oembedJson = parseJsonSeguro(oembedTexto);
    const texttracksUrl =
      typeof oembedJson?.['texttracks_url'] === 'string'
        ? (oembedJson['texttracks_url'] as string)
        : `https://vimeo.com/api/v2/video/${videoId}/texttracks.json`;
    const texttracksResp = await sf(texttracksUrl, { method: 'GET' });
    const texttracksTexto = new TextDecoder('utf-8').decode(texttracksResp.cuerpo);
    const texttracksJson = parseJsonSeguro(texttracksTexto);
    const datos = Array.isArray(texttracksJson?.['data']) ? texttracksJson['data'] : [];
    for (const idioma of idiomas) {
      const track = (datos as Array<Record<string, unknown>>).find(
        (t) => typeof t['language'] === 'string' && (t['language'] as string).startsWith(idioma),
      );
      const link = track?.['link'];
      if (typeof link === 'string' && link.length > 0) {
        const vttResp = await sf(link, { method: 'GET' });
        const vttTexto = new TextDecoder('utf-8').decode(vttResp.cuerpo);
        const parsed = parsearVttSrt(vttTexto);
        return {
          texto: parsed.segmentos.map((s) => s.texto).join('\n'),
          idioma,
          segmentos: parsed.segmentos,
          metadata: {
            fuente: 'vimeo-captions',
            urlOrigen: vttResp.urlFinal,
            fetchedAt: new Date().toISOString(),
          },
        };
      }
    }
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.KB_VIDEO_TRANSCRIPT_UNAVAILABLE,
      mensaje: 'Vimeo sin captions accesibles en los idiomas solicitados',
      metadatos: { videoId },
    });
  } catch (e: unknown) {
    if (esErrorTipado(e) && e.codigo === CODIGOS_ERROR.KB_VIDEO_TRANSCRIPT_UNAVAILABLE) throw e;
    if (esErrorTipado(e) && e.codigo === CODIGOS_ERROR.KB_VIDEO_SUBTITLE_FORMATO_INVALIDO) throw e;
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.KB_VIDEO_TRANSCRIPT_UNAVAILABLE,
      mensaje: 'Vimeo API no accesible',
      metadatos: { causa: e instanceof Error ? e.message : 'desconocida' },
    });
  }
}

function extraerVideoIdYoutube(urlObj: URL): string | undefined {
  if (urlObj.hostname === 'youtu.be') {
    const id = urlObj.pathname.replace(/^\/+/, '').split('/')[0];
    return id;
  }
  const v = urlObj.searchParams.get('v');
  if (v !== null) return v;
  // youtube.com/embed/<id>
  const partes = urlObj.pathname.split('/').filter((p) => p.length > 0);
  const idxEmbed = partes.indexOf('embed');
  if (idxEmbed >= 0 && idxEmbed + 1 < partes.length) {
    return partes[idxEmbed + 1];
  }
  return undefined;
}

function extraerVideoIdVimeo(urlObj: URL): string | undefined {
  const partes = urlObj.pathname.split('/').filter((p) => p.length > 0);
  return partes[partes.length - 1];
}

function parseJsonSeguro(texto: string): Record<string, unknown> {
  try {
    const out = JSON.parse(texto);
    return typeof out === 'object' && out !== null ? (out as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}
