/**
 * @module @uni-686f6c61/teacher-kb/ingest/parsers/pptx
 *
 * Parser de presentaciones PowerPoint (HU-32). Orquesta:
 *
 *   detectarLibreOffice → convertirPptxAPdf → parsearPdfDigital → cleanup
 *
 * La conversión se ejecuta en un sandbox temporal con LibreOffice
 * headless y mitigaciones TM2-18 (entorno saneado, timeout, `unshare`
 * cuando está disponible). El cleanup del sandbox está garantizado
 * incluso si el parser PDF lanza una excepción.
 *
 */

import { readFileSync } from 'node:fs';
import { parsearPdfDigital, type ResultadoParserPdf } from '../pdf-digital.js';
import { convertirPptxAPdf } from './convert.js';
import { detectarLibreOffice } from './detect-libreoffice.js';
import type { DependenciasDetectar, OpcionesConvertirPptx } from './tipos.js';

/**
 * Opciones del parser PPTX. Los campos son todos opcionales y permiten
 * inyectar las dependencias del módulo en tests sin tocar binarios reales.
 */
export interface OpcionesPptx
  extends Pick<
    OpcionesConvertirPptx,
    | 'deteccion'
    | 'timeoutMs'
    | 'plataforma'
    | 'spawn'
    | 'tieneUnshareNet'
    | 'logger'
    | 'graciaSigkillMs'
  > {
  /** Candidatos custom de binarios cuando no se inyecta `deteccion`. */
  readonly candidatosLibreOffice?: ReadonlyArray<string>;
}

/**
 * Parsea un buffer PPTX y devuelve el resultado uniforme de PDF digital.
 *
 * @throws ErrorTipado KB_CONVERSION_PPTX_FALLO si la detección, la
 *   conversión o el parser PDF subyacente fallan.
 */
export async function parsearPptx(
  datos: Uint8Array,
  opciones: OpcionesPptx = {},
): Promise<ResultadoParserPdf> {
  const deteccion =
    opciones.deteccion ?? (await detectarLibreOffice(construirDependenciasDeteccion(opciones)));

  const conversion = await convertirPptxAPdf({
    datos,
    deteccion,
    ...(opciones.timeoutMs !== undefined ? { timeoutMs: opciones.timeoutMs } : {}),
    ...(opciones.plataforma !== undefined ? { plataforma: opciones.plataforma } : {}),
    ...(opciones.spawn !== undefined ? { spawn: opciones.spawn } : {}),
    ...(opciones.tieneUnshareNet !== undefined
      ? { tieneUnshareNet: opciones.tieneUnshareNet }
      : {}),
    ...(opciones.logger !== undefined ? { logger: opciones.logger } : {}),
    ...(opciones.graciaSigkillMs !== undefined
      ? { graciaSigkillMs: opciones.graciaSigkillMs }
      : {}),
  });

  try {
    const pdfBytes = new Uint8Array(readFileSync(conversion.rutaPdf));
    const resultado = await parsearPdfDigital(pdfBytes);
    return resultado;
  } finally {
    await conversion.cleanup();
  }
}

function construirDependenciasDeteccion(opciones: OpcionesPptx): DependenciasDetectar {
  const deps: { -readonly [K in keyof DependenciasDetectar]: DependenciasDetectar[K] } = {};
  if (opciones.spawn !== undefined) deps.spawn = opciones.spawn;
  if (opciones.plataforma !== undefined) deps.plataforma = opciones.plataforma;
  if (opciones.candidatosLibreOffice !== undefined) {
    deps.candidatos = opciones.candidatosLibreOffice;
  }
  return deps;
}

export { convertirPptxAPdf } from './convert.js';
export { detectarLibreOffice, parsearVersionLibreOffice } from './detect-libreoffice.js';
export { hintInstalacionLibreOffice } from './hints-instalacion.js';
export type {
  DependenciasDetectar,
  DeteccionLibreOffice,
  OpcionesConvertirPptx,
  PlataformaSO,
  ResultadoConversionPptx,
  VersionLibreOffice,
} from './tipos.js';
export {
  GRACIA_SIGKILL_MS,
  LIBREOFFICE_VERSION_MINIMA,
  TIMEOUT_CONVERSION_MS,
} from './tipos.js';
