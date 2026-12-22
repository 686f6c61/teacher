/**
 * Tests del parser PDF digital (HU-29).
 *
 * Usa un PDF minimo generado con utilidades de pdfjs-dist (no probamos
 * pdfjs-dist en si misma, probamos NUESTRO wrapper: estructura de
 * salida, manejo de paginas, lectura de texto).
 *
 * El fixture se genera en runtime para evitar comprometer un binario
 * en el repo: usamos la API de bajo nivel de pdfjs-dist.
 */

import { describe, expect, it } from 'vitest';
import { construirPdfMinimo } from '../../fixtures/pdf-minimo.js';
import {
  DENSIDAD_MIN_DEFECTO,
  esPdfEscaneado,
  type LiteParseModule,
  parsearPdfDigital,
  RATIO_ESCANEADAS_DEFECTO,
  type ResultadoParserPdf,
} from './pdf-digital.js';

describe('parsearPdfDigital', () => {
  it('extrae texto de un PDF mono-pagina mediante el backend pdfjs real', async () => {
    const pdf = construirPdfMinimo([['Hola mundo desde un PDF de prueba.']]);
    const resultado = await parsearPdfDigital(pdf, { backend: 'pdfjs' });
    expect(resultado.parser).toBe('pdfjs');
    expect(resultado.paginas).toHaveLength(1);
    expect(resultado.paginas[0]?.texto).toContain('Hola mundo');
    expect(resultado.paginas[0]?.numero).toBe(1);
  });

  it('extrae texto de cada pagina por separado', async () => {
    const pdf = construirPdfMinimo([
      ['Pagina uno: introduccion al algebra.'],
      ['Pagina dos: definicion de espacio vectorial.'],
      ['Pagina tres: ejemplos basicos.'],
    ]);
    const resultado = await parsearPdfDigital(pdf);
    expect(resultado.paginas).toHaveLength(3);
    expect(resultado.paginas[0]?.texto).toContain('introduccion');
    expect(resultado.paginas[1]?.texto).toContain('espacio vectorial');
    expect(resultado.paginas[2]?.texto).toContain('ejemplos');
  });

  it('asocia el numero de pagina (1-indexed)', async () => {
    const pdf = construirPdfMinimo([['A'], ['B'], ['C']]);
    const resultado = await parsearPdfDigital(pdf);
    expect(resultado.paginas.map((p) => p.numero)).toEqual([1, 2, 3]);
  });

  it('produce un texto unificado concatenando paginas con doble salto', async () => {
    const pdf = construirPdfMinimo([['Linea A'], ['Linea B']]);
    const resultado = await parsearPdfDigital(pdf);
    expect(resultado.texto).toContain('Linea A');
    expect(resultado.texto).toContain('Linea B');
  });

  it('lanza error tipado si el buffer no es un PDF valido', async () => {
    const basura = new Uint8Array([1, 2, 3, 4, 5]);
    await expect(parsearPdfDigital(basura)).rejects.toThrow();
  });

  it('usa LiteParse cuando se inyecta como backend preferente', async () => {
    const fakeLiteParse: LiteParseModule = {
      LiteParse: class {
        async parse(): Promise<{
          readonly pages: readonly [
            {
              readonly pageNum: 1;
              readonly width: 612;
              readonly height: 792;
              readonly text: 'Texto con coordenadas';
              readonly textItems: readonly [
                {
                  readonly text: 'Texto';
                  readonly x: 10;
                  readonly y: 20;
                  readonly width: 30;
                  readonly height: 10;
                },
              ];
            },
          ];
          readonly text: 'Texto con coordenadas';
        }> {
          return {
            pages: [
              {
                pageNum: 1,
                width: 612,
                height: 792,
                text: 'Texto con coordenadas',
                textItems: [{ text: 'Texto', x: 10, y: 20, width: 30, height: 10 }],
              },
            ],
            text: 'Texto con coordenadas',
          };
        }
      },
    };
    const resultado = await parsearPdfDigital(new Uint8Array([1, 2, 3]), {
      backend: 'liteparse',
      liteParseModule: fakeLiteParse,
    });
    expect(resultado.parser).toBe('liteparse');
    expect(resultado.paginas[0]?.anchura).toBe(612);
    expect(resultado.paginas[0]?.cajasTexto?.[0]?.x).toBe(10);
  });

  it('en modo auto cae a pdfjs si LiteParse falla', async () => {
    const pdf = construirPdfMinimo([['Hola mundo con fallback de parser.']]);
    const fakeLiteParse: LiteParseModule = {
      LiteParse: class {
        async parse(): Promise<never> {
          throw new Error('liteparse no disponible');
        }
      },
    };
    const resultado = await parsearPdfDigital(pdf, {
      backend: 'auto',
      liteParseModule: fakeLiteParse,
    });
    expect(resultado.parser).toBe('pdfjs');
    expect(resultado.avisos?.[0]).toContain('LiteParse');
    expect(resultado.texto).toContain('Hola mundo');
  });
});

describe('esPdfEscaneado (heurística HU-30)', () => {
  function pdfFake(textos: ReadonlyArray<string>): ResultadoParserPdf {
    const paginas = textos.map((t, i) => ({ numero: i + 1, texto: t }));
    return {
      paginas,
      texto: textos.join('\n\n'),
      totalPaginas: paginas.length,
      parser: 'pdfjs',
    };
  }

  it('PDF digital con texto extraído NO se considera escaneado', () => {
    const pdf = pdfFake([
      'Pagina con muchas palabras para superar la densidad minima de cincuenta caracteres por pagina.',
      'Otra pagina con bastante texto que sobrepasa el umbral establecido por la heuristica.',
    ]);
    expect(esPdfEscaneado(pdf)).toBe(false);
  });

  it('PDF sin texto extraíble (todas las páginas vacías) SE considera escaneado', () => {
    const pdf = pdfFake(['', '', '', '']);
    expect(esPdfEscaneado(pdf)).toBe(true);
  });

  it('PDF con una página corta y tres llenas NO se considera escaneado', () => {
    const llena = 'a'.repeat(200);
    const pdf = pdfFake(['', llena, llena, llena]);
    expect(esPdfEscaneado(pdf)).toBe(false);
  });

  it('aplica las constantes por defecto declaradas', () => {
    expect(DENSIDAD_MIN_DEFECTO).toBe(50);
    expect(RATIO_ESCANEADAS_DEFECTO).toBe(0.8);
  });

  it('respeta override de densidadMin y ratioMinEscaneadas', () => {
    const pdf = pdfFake(['corto', 'corto', 'corto largo largo larguísimo']);
    expect(esPdfEscaneado(pdf, { densidadMin: 5, ratioMinEscaneadas: 0.99 })).toBe(false);
    // Si bajamos el ratio mínimo a 0.5, dos cortas sobre tres páginas → 66% → true
    expect(esPdfEscaneado(pdf, { densidadMin: 8, ratioMinEscaneadas: 0.5 })).toBe(true);
  });

  it('PDF sin páginas devuelve false', () => {
    const pdf = pdfFake([]);
    expect(esPdfEscaneado(pdf)).toBe(false);
  });
});
