/**
 * @module @uni-686f6c61/teacher-kb/web/vttSrtParser
 *
 * Parser propio subset de WebVTT y SubRip (.srt). Sin dependencias
 * externas (ADR-019).
 */

import { CODIGOS_ERROR, ErrorTipado } from '@uni-686f6c61/core';

export interface SegmentoTranscript {
  readonly inicioSeg: number;
  readonly finSeg: number;
  readonly texto: string;
}

export interface ResultadoParseSubtitulo {
  readonly formato: 'vtt' | 'srt';
  readonly segmentos: ReadonlyArray<SegmentoTranscript>;
}

export function parsearVttSrt(texto: string): ResultadoParseSubtitulo {
  if (typeof texto !== 'string' || texto.length === 0) {
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.KB_VIDEO_SUBTITLE_FORMATO_INVALIDO,
      mensaje: 'Contenido vacío para subtítulos',
      metadatos: {},
    });
  }
  let trabajo = texto.charCodeAt(0) === 0xfeff ? texto.slice(1) : texto;
  trabajo = trabajo.replace(/\r\n/g, '\n').replace(/\r/g, '\n');

  if (/^WEBVTT/.test(trabajo)) {
    return { formato: 'vtt', segmentos: parsearVtt(trabajo) };
  }
  if (/^\s*\d+\s*\n\d\d:\d\d:\d\d,\d{3}/.test(trabajo)) {
    return { formato: 'srt', segmentos: parsearSrt(trabajo) };
  }
  if (/-->/m.test(trabajo)) {
    return { formato: 'vtt', segmentos: parsearVtt(`WEBVTT\n\n${trabajo}`) };
  }
  throw new ErrorTipado({
    codigo: CODIGOS_ERROR.KB_VIDEO_SUBTITLE_FORMATO_INVALIDO,
    mensaje: 'No es WebVTT ni SubRip reconocible',
    metadatos: {},
  });
}

function parsearVtt(texto: string): ReadonlyArray<SegmentoTranscript> {
  const segmentos: SegmentoTranscript[] = [];
  const bloques = texto.split(/\n\n+/);
  for (const bloque of bloques) {
    const lineas = bloque.split('\n').filter((l) => l.length > 0);
    if (lineas.length === 0) continue;
    if (lineas[0]?.startsWith('WEBVTT')) continue;
    if (lineas[0] === 'NOTE' || lineas[0]?.startsWith('NOTE ')) continue;
    let idxTiempo = -1;
    for (let i = 0; i < lineas.length; i++) {
      if ((lineas[i] ?? '').includes('-->')) {
        idxTiempo = i;
        break;
      }
    }
    if (idxTiempo === -1) continue;
    const t = extraerTimestamps(lineas[idxTiempo] ?? '');
    if (t === undefined) continue;
    const textoSegmento = lineas
      .slice(idxTiempo + 1)
      .join(' ')
      .replace(/<[^>]+>/g, '')
      .trim();
    segmentos.push({ inicioSeg: t.inicio, finSeg: t.fin, texto: textoSegmento });
  }
  if (segmentos.length === 0) {
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.KB_VIDEO_SUBTITLE_FORMATO_INVALIDO,
      mensaje: 'WebVTT sin segmentos válidos',
      metadatos: {},
    });
  }
  return segmentos;
}

function parsearSrt(texto: string): ReadonlyArray<SegmentoTranscript> {
  const segmentos: SegmentoTranscript[] = [];
  const bloques = texto.split(/\n\n+/);
  for (const bloque of bloques) {
    const lineas = bloque.split('\n').filter((l) => l.length > 0);
    if (lineas.length < 2) continue;
    let idxTiempo = -1;
    for (let i = 0; i < lineas.length; i++) {
      if ((lineas[i] ?? '').includes('-->')) {
        idxTiempo = i;
        break;
      }
    }
    if (idxTiempo === -1) continue;
    const t = extraerTimestamps(lineas[idxTiempo] ?? '');
    if (t === undefined) continue;
    const textoSegmento = lineas
      .slice(idxTiempo + 1)
      .join(' ')
      .replace(/<[^>]+>/g, '')
      .trim();
    segmentos.push({ inicioSeg: t.inicio, finSeg: t.fin, texto: textoSegmento });
  }
  if (segmentos.length === 0) {
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.KB_VIDEO_SUBTITLE_FORMATO_INVALIDO,
      mensaje: 'SubRip sin segmentos válidos',
      metadatos: {},
    });
  }
  return segmentos;
}

function extraerTimestamps(linea: string): { inicio: number; fin: number } | undefined {
  const patron =
    /(\d{1,2}):(\d{2}):(\d{2})[.,](\d{1,3})\s*-->\s*(\d{1,2}):(\d{2}):(\d{2})[.,](\d{1,3})/;
  const m = patron.exec(linea);
  if (m === null) return undefined;
  const inicio = aSegundos(m[1], m[2], m[3], m[4]);
  const fin = aSegundos(m[5], m[6], m[7], m[8]);
  if (inicio === undefined || fin === undefined) return undefined;
  return { inicio, fin };
}

function aSegundos(
  hh: string | undefined,
  mm: string | undefined,
  ss: string | undefined,
  ms: string | undefined,
): number | undefined {
  const h = Number.parseInt(hh ?? '0', 10);
  const m = Number.parseInt(mm ?? '0', 10);
  const s = Number.parseInt(ss ?? '0', 10);
  const milis = Number.parseInt((ms ?? '0').padEnd(3, '0').slice(0, 3), 10);
  if ([h, m, s, milis].some((n) => !Number.isFinite(n))) return undefined;
  return h * 3600 + m * 60 + s + milis / 1000;
}
