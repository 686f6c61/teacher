/**
 * @module @uni-686f6c61/teacher-kb/ingest/parsers/pdf-ocr/langdata-manifest
 *
 * Tabla de checksums SHA-256 esperados para los modelos `.traineddata`
 * que el pipeline OCR descarga de
 * `https://github.com/tesseract-ocr/tessdata_fast`.
 *
 * Los valores están sellados contra la fuente canónica. Si un fichero
 * descargado o cacheado no coincide, `asegurar-modelos.ts` lo rechaza y
 * lanza `OCR_LANGDATA_CHECKSUM_MISMATCH`.
 *
 */

import type { ManifestLangdata } from './tipos.js';

/**
 * Base canónica de tessdata_fast. NO sustituir por mirror: la política
 * exige HTTPS + dominio confiable (GitHub). Cualquier cambio requiere
 * actualizar ADR-022 y volver a sellar los hashes.
 */
const BASE = 'https://github.com/tesseract-ocr/tessdata_fast/raw/main';

export const MANIFEST_LANGDATA_DEFECTO: ManifestLangdata = {
  spa: {
    url: `${BASE}/spa.traineddata`,
    sha256: '6f2e04d02774a18f01bed44b1111f2cd7f3ba7ac9dc4373cd3f898a40ea6b464',
  },
  eng: {
    url: `${BASE}/eng.traineddata`,
    sha256: '7d4322bd2a7749724879683fc3912cb542f19906c83bcc1a52132556427170b2',
  },
  cat: {
    url: `${BASE}/cat.traineddata`,
    sha256: '250db73cd5b380d2798581295dc12f20d0828cdb335a65d833d12dfdbf57117d',
  },
} as const;
