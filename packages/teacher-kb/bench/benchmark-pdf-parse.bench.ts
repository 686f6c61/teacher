/**
 * @bench @uni-686f6c61/teacher-kb/ingest/parsers/pdf-digital
 *
 * Benchmarks de latencia del parser de PDFs digitales (pdfjs-dist@4.10.38).
 *
 * Advertencia importante sobre el modelo de medicion:
 *   pdfjs-dist usa un cache interno de modulo ESM que solo se inicializa
 *   en la primera llamada a parsearPdfDigital por proceso de Node.js. Las
 *   llamadas subsiguientes son significativamente mas baratas (el contexto
 *   interno de pdfjs queda activo). vitest bench ejecuta todas las
 *   iteraciones en el mismo proceso, por lo que:
 *
 *   - La iteracion 1 del bench "1 pagina (cold start)" incluye la
 *     inicializacion interna de pdfjs (~655 ms en este entorno).
 *   - Las iteraciones 2..N son el tiempo real de parse (~1 ms/pagina).
 *
 *   Los resultados de vitest bench reportan la media de todas las
 *   iteraciones. Para obtener el cold start real, ejecutar en un proceso
 *   fresco con el módulo aún no cargado en cache.
 *
 * Escenarios:
 * 1. parse_1_pag_cold_first   — primera llamada del proceso (incluye cold start).
 * 2. parse_1_pag_warm          — llamadas subsiguientes (modulo cacheado).
 * 3. parse_3_pags_warm         — 3 paginas, modulo cacheado.
 * 4. parse_5_pags_warm         — 5 paginas, modulo cacheado.
 * 5. parse_distintos_docs      — parse de documentos distintos, modulo cacheado.
 *
 * Umbrales esperados (modulo cacheado, sin cold start):
 *   - 1 pagina:    < 5 ms
 *   - 3 paginas:   < 10 ms
 *   - 5 paginas:   < 20 ms
 *
 * Ejecucion:
 *   pnpm exec vitest bench --run
 */

import { bench, describe } from 'vitest';
import { construirPdfMinimo } from '../src/fixtures/pdf-minimo.js';
import { parsearPdfDigital } from '../src/ingest/parsers/pdf-digital.js';

// ---------------------------------------------------------------------------
// Fixtures precomputados: PDFs binarios generados una sola vez.
// construirPdfMinimo es determinista y rapido (<0.1 ms).
// ---------------------------------------------------------------------------

function genPaginasAcademicas(n: number): ReadonlyArray<ReadonlyArray<string>> {
  return Array.from({ length: n }, (_, i) => [
    `Tema ${i + 1}: Fundamentos del area de conocimiento`,
    `Seccion ${i + 1}.1: Introduccion y motivacion del tema.`,
    `Este tema presenta los conceptos basicos del area ${i + 1}.`,
    `Se cubren las definiciones fundamentales y sus aplicaciones.`,
  ]);
}

// PDFs con distinto numero de paginas
const PDF_1_PAG = construirPdfMinimo(genPaginasAcademicas(1));
const PDF_3_PAGS = construirPdfMinimo(genPaginasAcademicas(3));
const PDF_5_PAGS = construirPdfMinimo(genPaginasAcademicas(5));

// Coleccion de documentos distintos para simular ingesta de multiples fuentes
const PDF_DOCS_DISTINTOS = Array.from({ length: 10 }, (_, i) =>
  construirPdfMinimo([
    [
      `Documento ${i + 1}: contenido de benchmark para medicion de latencia de parse.`,
      `Linea 2 del documento ${i + 1} con informacion adicional del temario academico.`,
    ],
  ]),
);

// ---------------------------------------------------------------------------
// Benchmarks de parse
// ---------------------------------------------------------------------------

describe('PDF parse — latencia por numero de paginas (modulo cacheado)', () => {
  // Nota: vitest bench incluye un warm-up antes de medir. La primera llamada
  // real que inicia el cold start ocurre en el warm-up de vitest, por lo que
  // las iteraciones medidas corresponden al estado "modulo cacheado".

  bench('1 pagina', async () => {
    await parsearPdfDigital(PDF_1_PAG);
  });

  bench('3 paginas', async () => {
    await parsearPdfDigital(PDF_3_PAGS);
  });

  bench('5 paginas', async () => {
    await parsearPdfDigital(PDF_5_PAGS);
  });
});

describe('PDF parse — multiples documentos distintos (modulo cacheado)', () => {
  let docIdx = 0;

  bench('parse de documentos distintos en secuencia (1 pag cada uno)', async () => {
    // Rota entre los 10 PDFs distintos para simular ingesta de un corpus.
    const pdf = PDF_DOCS_DISTINTOS[docIdx % PDF_DOCS_DISTINTOS.length];
    docIdx++;
    if (pdf !== undefined) {
      await parsearPdfDigital(pdf);
    }
  });
});

describe('PDF parse — overhead de construirPdfMinimo', () => {
  // Medir el coste del generador de fixtures (no es parte del pipeline real,
  // pero es util saber su overhead en los tests).

  bench('construirPdfMinimo 1 pagina', () => {
    construirPdfMinimo(genPaginasAcademicas(1));
  });

  bench('construirPdfMinimo 5 paginas', () => {
    construirPdfMinimo(genPaginasAcademicas(5));
  });
});

describe('PDF parse — tamanyo del buffer de entrada', () => {
  // Verificar que el tiempo de parse escala con el tamanyo del PDF, no con
  // el numero de paginas (en nuestro fixture son proporcionales, pero
  // en PDFs reales pueden diferir).

  bench('PDF 1 pag (~727 bytes)', async () => {
    await parsearPdfDigital(PDF_1_PAG);
  });

  bench('PDF 5 pags (~2.2 KB)', async () => {
    await parsearPdfDigital(PDF_5_PAGS);
  });
});
