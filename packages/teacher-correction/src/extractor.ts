/**
 * @module @uni-686f6c61/teacher-correction/extractor
 *
 * Extracción de texto plano desde una `Entrega` para alimentar al
 * corrector LLM.
 *
 * Formatos soportados (lista cerrada):
 *   - `texto`: contenido en `string`. Se normaliza CRLF → LF.
 *   - `markdown`: contenido en `string`. Se devuelve tal cual: el
 *     LLM puede beneficiarse de la estructura.
 *   - `pdf`: contenido en `Uint8Array`. Se invoca `parsearPdfDigital`
 *     de `@uni-686f6c61/teacher-kb`. El parámetro `parsearPdf` es
 *     inyectable para tests deterministas sin cargar `pdfjs-dist`.
 *
 * Justificación del acoplamiento runtime con `teacher-kb`
 * (excepción consciente al patrón anti-acoplamiento consolidado en
 * F11-R1/F11-G1):
 *
 *   1. El parser PDF (`pdfjs-dist@4.10.38`) es maquinaria compleja:
 *      pesa varios MB, declara `engines.node` específicos, gestiona
 *      cache de fuentes y de la propia biblioteca pdfjs. Inyectar el
 *      parser como callback en cada llamada al CLI obligaría a
 *      duplicar esa configuración en cada handler y traería
 *      regresiones silenciosas al desactualizar copias.
 *   2. `teacher-kb` ya consume `@uni-686f6c61/core` (no genera ciclo
 *      con la suite `teacher-correction → teacher-kb → core`).
 *   3. El parser se importa estáticamente desde `teacher-kb` pero la
 *      carga de `pdfjs-dist` es perezosa: solo se materializa cuando
 *      llega un PDF real. Los tests inyectan `parsearPdf` y NO
 *      tocan `pdfjs-dist`.
 *   4. El extractor convierte `ResultadoParserPdf` a `string` puro:
 *      el caller (`corrector`) no ve nada de la API interna de
 *      `teacher-kb`.
 *
 * Si esta justificación deja de aplicarse (p. ej. si se extrae el
 * parser a su propio paquete `@uni-686f6c61/teacher-pdf`), revisitar
 * la dependencia.
 */

import { CODIGOS_ERROR, ErrorTipado } from '@uni-686f6c61/core';
import { parsearPdfDigital } from '@uni-686f6c61/teacher-kb';
import type { Entrega } from './types.js';

const MIN_CARACTERES = 50;
const FORMATOS_VALIDOS = new Set(['texto', 'markdown', 'pdf']);

/** Resultado de parsear un PDF (subset usado aquí). */
interface ResultadoParserPdf {
  readonly texto: string;
}

/** Parser PDF inyectable (para tests). */
export type ParserPdf = (buf: Uint8Array) => Promise<ResultadoParserPdf>;

export interface OpcionesExtraerTexto {
  readonly parsearPdf?: ParserPdf;
}

/**
 * Extrae texto plano de la entrega. Lanza `ErrorTipado` con:
 *   - `CORRECTION_FORMATO_NO_SOPORTADO` si el formato no figura en
 *     la lista cerrada o el tipo del `contenido` no encaja con el
 *     formato declarado.
 *   - `CORRECTION_ENTREGA_VACIA` si el texto extraído tiene menos
 *     de 50 caracteres tras normalizar.
 *   - El `ErrorTipado` del parser PDF (`INGEST_PDF_INVALIDO`) si la
 *     extracción del PDF falla; se propaga sin envolver para
 *     preservar la causa.
 */
export async function extraerTextoEntrega(
  entrega: Entrega,
  opciones: OpcionesExtraerTexto = {},
): Promise<string> {
  if (!FORMATOS_VALIDOS.has(entrega.formato)) {
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.CORRECTION_FORMATO_NO_SOPORTADO,
      mensaje: `Formato no soportado: "${entrega.formato}".`,
      metadatos: { entregaId: entrega.id, formatoRecibido: entrega.formato },
    });
  }

  let texto: string;
  if (entrega.formato === 'texto' || entrega.formato === 'markdown') {
    if (typeof entrega.contenido !== 'string') {
      throw new ErrorTipado({
        codigo: CODIGOS_ERROR.CORRECTION_FORMATO_NO_SOPORTADO,
        mensaje: `El formato "${entrega.formato}" exige contenido string, recibido binario.`,
        metadatos: { entregaId: entrega.id, formatoRecibido: entrega.formato },
      });
    }
    texto = normalizarTexto(entrega.contenido);
  } else {
    // formato === 'pdf'
    if (!(entrega.contenido instanceof Uint8Array)) {
      throw new ErrorTipado({
        codigo: CODIGOS_ERROR.CORRECTION_FORMATO_NO_SOPORTADO,
        mensaje: 'El formato "pdf" exige contenido Uint8Array.',
        metadatos: { entregaId: entrega.id, formatoRecibido: 'pdf' },
      });
    }
    const parser = opciones.parsearPdf ?? parsearPdfDigital;
    const resultado = await parser(entrega.contenido);
    texto = normalizarTexto(resultado.texto);
  }

  if (texto.length < MIN_CARACTERES) {
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.CORRECTION_ENTREGA_VACIA,
      mensaje: `La entrega tiene menos de ${String(MIN_CARACTERES)} caracteres tras la extracción.`,
      metadatos: {
        entregaId: entrega.id,
        formato: entrega.formato,
        longitudExtraida: texto.length,
      },
    });
  }

  return texto;
}

function normalizarTexto(s: string): string {
  // CRLF → LF, recorte trailing whitespace por línea preservando estructura.
  return s.replace(/\r\n/g, '\n').replace(/[ \t]+$/gm, '');
}
