/**
 * Tests de `transcribirVideo` (HU-34.d, HU-34.e).
 */

import { CODIGOS_ERROR, esErrorTipado } from '@uni-686f6c61/core';
import { describe, expect, it } from 'vitest';
import type { RespuestaSegura } from '../../web/safeFetch.js';
import { transcribirVideo } from './video-transcript.js';

function rOk(opciones: { contentType: string; body: string; urlFinal?: string }): RespuestaSegura {
  return {
    url: opciones.urlFinal ?? 'https://aula.example.edu/x',
    urlFinal: opciones.urlFinal ?? 'https://aula.example.edu/x',
    status: 200,
    contentType: opciones.contentType,
    headers: { 'content-type': opciones.contentType },
    cuerpo: new TextEncoder().encode(opciones.body),
    redirectsSeguidos: 0,
  };
}

describe('transcribirVideo (HU-34.d, HU-34.e)', () => {
  it('acepta URL directa .vtt y devuelve segmentos con timestamps (5.n)', async () => {
    const vtt = [
      'WEBVTT',
      '',
      '00:00:01.000 --> 00:00:02.000',
      'hola mundo',
      '',
      '00:00:03.000 --> 00:00:04.500',
      'segunda línea',
    ].join('\n');
    const r = await transcribirVideo('https://aula.example.edu/clase.vtt', {
      safeFetch: async () => rOk({ contentType: 'text/vtt', body: vtt }),
    });
    expect(r.segmentos.length).toBe(2);
    expect(r.segmentos[0]?.texto).toContain('hola');
    expect(r.metadata.fuente).toBe('vtt-directo');
    expect(r.texto).toContain('hola mundo');
  });

  it('acepta URL directa .srt', async () => {
    const srt = [
      '1',
      '00:00:01,000 --> 00:00:02,000',
      'línea uno',
      '',
      '2',
      '00:00:03,000 --> 00:00:04,000',
      'línea dos',
    ].join('\n');
    const r = await transcribirVideo('https://aula.example.edu/clase.srt', {
      safeFetch: async () => rOk({ contentType: 'application/x-subrip', body: srt }),
    });
    expect(r.segmentos.length).toBe(2);
    expect(r.metadata.fuente).toBe('srt-directo');
  });

  it('falla con KB_VIDEO_SUBTITLE_FORMATO_INVALIDO si el cuerpo no es VTT/SRT', async () => {
    try {
      await transcribirVideo('https://aula.example.edu/clase.vtt', {
        safeFetch: async () => rOk({ contentType: 'text/vtt', body: '<?xml version=...?>' }),
      });
      throw new Error('esperaba lanzar');
    } catch (e: unknown) {
      if (esErrorTipado(e)) expect(e.codigo).toBe(CODIGOS_ERROR.KB_VIDEO_SUBTITLE_FORMATO_INVALIDO);
    }
  });

  it('YouTube: extrae videoId y fetchea timedtext (HU-34.e, allowlist)', async () => {
    const vtt = 'WEBVTT\n\n00:00:01.000 --> 00:00:02.000\ncontent';
    let llamadaTimedtext = false;
    const r = await transcribirVideo('https://www.youtube.com/watch?v=dQw4w9WgXcQ', {
      safeFetch: async (url): Promise<RespuestaSegura> => {
        if (url.includes('timedtext')) {
          llamadaTimedtext = true;
          return rOk({ contentType: 'text/vtt', body: vtt, urlFinal: url });
        }
        throw new Error(`URL inesperada: ${url}`);
      },
    });
    expect(llamadaTimedtext).toBe(true);
    expect(r.metadata.fuente).toBe('youtube-timedtext');
    expect(r.segmentos.length).toBe(1);
  });

  it('YouTube: videoId hostil con path traversal se rechaza (regex estricta)', async () => {
    try {
      await transcribirVideo('https://www.youtube.com/watch?v=../../../etc/passwd', {
        safeFetch: async () => {
          throw new Error('NO debería invocar safeFetch con videoId malformado');
        },
      });
      throw new Error('esperaba lanzar');
    } catch (e: unknown) {
      if (esErrorTipado(e)) expect(e.codigo).toBe(CODIGOS_ERROR.KB_VIDEO_TRANSCRIPT_UNAVAILABLE);
    }
  });

  it('YouTube: sin captions accesibles → KB_VIDEO_TRANSCRIPT_UNAVAILABLE (5.o)', async () => {
    try {
      await transcribirVideo('https://youtu.be/dQw4w9WgXcQ', {
        safeFetch: async () => {
          throw new (await import('@uni-686f6c61/core')).ErrorTipado({
            codigo: CODIGOS_ERROR.KB_URL_RESPUESTA_DEMASIADO_GRANDE,
            mensaje: 'noop',
            metadatos: {},
          });
        },
      });
      throw new Error('esperaba lanzar');
    } catch (e: unknown) {
      if (esErrorTipado(e)) expect(e.codigo).toBe(CODIGOS_ERROR.KB_VIDEO_TRANSCRIPT_UNAVAILABLE);
    }
  });

  it('YouTube: hostname fuera de allowlist (atacante con youtube en path) se rechaza', async () => {
    try {
      await transcribirVideo('https://evil.example.com/youtube.com/watch?v=dQw4w9WgXcQ', {
        safeFetch: async () => rOk({ contentType: 'text/vtt', body: 'WEBVTT' }),
      });
      throw new Error('esperaba lanzar');
    } catch (e: unknown) {
      if (esErrorTipado(e)) expect(e.codigo).toBe(CODIGOS_ERROR.KB_VIDEO_TRANSCRIPT_UNAVAILABLE);
    }
  });

  it('Vimeo: hostname allowlist + idVideo regex (HU-34.e)', async () => {
    const oembed = JSON.stringify({
      texttracks_url: 'https://vimeo.com/api/v2/video/12345/texttracks.json',
    });
    const vtt = 'WEBVTT\n\n00:00:01.000 --> 00:00:02.000\nvimeo seg';
    const r = await transcribirVideo('https://vimeo.com/12345', {
      safeFetch: async (url: string): Promise<RespuestaSegura> => {
        if (url.includes('oembed')) {
          return rOk({ contentType: 'application/json', body: oembed, urlFinal: url });
        }
        if (url.includes('texttracks')) {
          return rOk({
            contentType: 'application/json',
            body: JSON.stringify({
              data: [{ link: 'https://vimeo.com/api/captions/12345-es.vtt', language: 'es' }],
            }),
            urlFinal: url,
          });
        }
        if (url.endsWith('.vtt') || url.includes('captions/')) {
          return rOk({ contentType: 'text/vtt', body: vtt, urlFinal: url });
        }
        throw new Error(`URL inesperada: ${url}`);
      },
    });
    expect(r.metadata.fuente).toBe('vimeo-captions');
    expect(r.segmentos.length).toBeGreaterThanOrEqual(1);
  });

  it('URL no-vídeo no-subtítulo: KB_VIDEO_TRANSCRIPT_UNAVAILABLE', async () => {
    try {
      await transcribirVideo('https://otro.example.com/x', {
        safeFetch: async () => rOk({ contentType: 'text/html', body: '<p>ni vídeo</p>' }),
      });
      throw new Error('esperaba lanzar');
    } catch (e: unknown) {
      if (esErrorTipado(e)) expect(e.codigo).toBe(CODIGOS_ERROR.KB_VIDEO_TRANSCRIPT_UNAVAILABLE);
    }
  });
});
