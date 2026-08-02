/**
 * @module @uni-686f6c61/teacher-kb/ingest/parsers/pdf-ocr
 *
 * Parser de PDFs escaneados (HU-30). Orquesta:
 *
 *   render-paginas → asegurar-modelos → tesseract-worker → quality/score
 *
 * Devuelve un `ResultadoOcr` con texto por página, idioma detectado,
 * calidad combinada y un flag `necesitaRevision` cuando al menos una
 * página queda por debajo del umbral.
 *
 * Toda la red, disco e integración con `tesseract.js` se concentran en
 * los submódulos: este orquestador es testeable con inyección pura.
 *
 */

import { CODIGOS_ERROR, ErrorTipado } from '@uni-686f6c61/core';
import { asegurarModelos, type IdiomaTesseract } from './asegurar-modelos.js';
import { resolverCacheDir } from './cache-path.js';
import { MANIFEST_LANGDATA_DEFECTO } from './langdata-manifest.js';
import { puntuarPagina, UMBRAL_CALIDAD_DEFECTO } from './quality/score.js';
import { renderPaginasPdf } from './render-paginas.js';
import { workerFactoryOficial } from './tesseract-worker.js';
import type {
  EstadoCalidadPagina,
  IdiomaOcr,
  OpcionesOcr,
  PaginaOcr,
  ResultadoOcr,
  WorkerTesseract,
} from './tipos.js';

const MAPA_IDIOMA_TESSERACT: ReadonlyMap<'es' | 'en' | 'ca', IdiomaTesseract> = new Map([
  ['es', 'spa'],
  ['en', 'eng'],
  ['ca', 'cat'],
]);

function idiomaDominante(paginas: ReadonlyArray<PaginaOcr>): IdiomaOcr {
  const conteo = new Map<IdiomaOcr, number>();
  for (const p of paginas) {
    conteo.set(p.idioma, (conteo.get(p.idioma) ?? 0) + 1);
  }
  let ganador: IdiomaOcr = 'unknown';
  let max = -1;
  for (const [id, n] of conteo) {
    if (n > max) {
      max = n;
      ganador = id;
    }
  }
  return ganador;
}

/**
 * Ejecuta el pipeline OCR sobre un PDF escaneado.
 *
 * @throws ErrorTipado OCR_LANGDATA_CHECKSUM_MISMATCH si un modelo no
 *   coincide con su SHA-256 sellado.
 * @throws ErrorTipado OCR_LANGDATA_UNAVAILABLE si no se puede descargar
 *   el modelo o falta el backend de canvas en producción.
 * @throws ErrorTipado OCR_NO_TEXT_EXTRACTED si tesseract no devuelve
 *   texto para ninguna página.
 */
export async function parsearPdfOcr(
  datos: Uint8Array,
  opciones: OpcionesOcr,
): Promise<ResultadoOcr> {
  if (opciones.idiomas.length === 0) {
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.OCR_LANGDATA_UNAVAILABLE,
      mensaje: 'OpcionesOcr.idiomas no puede estar vacío',
      metadatos: {},
    });
  }
  const cacheDir = resolverCacheDir(opciones.cacheDir);
  const manifest = opciones.manifest ?? MANIFEST_LANGDATA_DEFECTO;
  const idiomasTesseract = opciones.idiomas
    .map((i) => MAPA_IDIOMA_TESSERACT.get(i))
    .filter((v): v is IdiomaTesseract => v !== undefined);
  if (idiomasTesseract.length === 0) {
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.OCR_LANGDATA_UNAVAILABLE,
      mensaje: 'Ningún idioma de OpcionesOcr.idiomas es reconocido por el manifest',
      metadatos: { idiomas: [...opciones.idiomas] },
    });
  }

  await asegurarModelos({
    cacheDir,
    idiomas: idiomasTesseract,
    manifest,
    ...(opciones.fetch !== undefined ? { fetch: opciones.fetch } : {}),
  });

  const imagenes = await renderPaginasPdf(datos, opciones.renderPaginas);

  const factory = opciones.workerFactory ?? workerFactoryOficial;
  const worker: WorkerTesseract = await factory({
    idiomas: opciones.idiomas,
    cacheDir,
  });

  const umbral = opciones.umbralCalidad ?? UMBRAL_CALIDAD_DEFECTO;
  const paginas: PaginaOcr[] = [];
  let totalConTexto = 0;
  try {
    for (const img of imagenes) {
      const salida = await worker.recognize(img.bytes);
      const texto = salida.texto.trim();
      if (texto.length > 0) totalConTexto++;
      const puntuacion = await puntuarPagina({
        texto,
        umbral,
      });
      const estado: EstadoCalidadPagina = texto === '' ? 'needs_review' : puntuacion.estado;
      paginas.push({
        numero: img.numero,
        texto,
        idioma: puntuacion.idioma,
        calidad: puntuacion.calidad,
        estado,
        confianza: salida.confianza,
      });
    }
  } finally {
    await worker.terminate().catch(() => undefined);
  }

  if (totalConTexto === 0) {
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.OCR_NO_TEXT_EXTRACTED,
      mensaje: 'Tesseract no devolvió texto para ninguna página del PDF escaneado',
      metadatos: { paginas: paginas.length },
    });
  }

  const dominante = idiomaDominante(paginas);
  const textoUnificado = paginas.map((p) => p.texto).join('\n\n');
  const necesitaRevision = paginas.some((p) => p.estado === 'needs_review');
  return {
    paginas,
    texto: textoUnificado,
    totalPaginas: paginas.length,
    idiomaDominante: dominante,
    necesitaRevision,
  };
}

export { resolverCacheDir } from './cache-path.js';
export { MANIFEST_LANGDATA_DEFECTO } from './langdata-manifest.js';
export { UMBRAL_CALIDAD_DEFECTO } from './quality/score.js';
export type {
  EstadoCalidadPagina,
  IdiomaOcr,
  OpcionesOcr,
  PaginaOcr,
  ResultadoOcr,
  WorkerFactory,
  WorkerTesseract,
} from './tipos.js';
