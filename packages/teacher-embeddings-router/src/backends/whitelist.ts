/**
 * @module @uni-686f6c61/teacher-embeddings-router/backends/whitelist
 *
 * Whitelist de model ids permitidos para `transformers-local`.
 * Cierre TM1-07 (ADR-012 v1.1).
 *
 * Solo estos tres modelos pueden descargarse y ejecutarse desde el Hub
 * de Hugging Face en runtime; cualquier otro id se rechaza con
 * `ErrorTipado(EMB_MODELO_NO_PERMITIDO)`.
 *
 * Añadir un id nuevo a esta lista exige modificar este fichero **y**
 * el ADR-012 en el mismo PR.
 *
 */

export const MODELOS_TRANSFORMERS_LOCAL_PERMITIDOS: ReadonlySet<string> = new Set([
  'Xenova/paraphrase-multilingual-MiniLM-L12-v2',
  'Xenova/bge-m3',
  'Xenova/jina-embeddings-v2-base-code',
  // Fase 10 (bloque A5): CLIP local para embeddings multimodales en
  // un espacio compartido texto/imagen. Verificado online el
  // 2026-05-12 como referente ONNX oficial de Transformers.js
  // (116527 descargas en HuggingFace, mantenedor Xenova).
  // Ver ADR-012 v1.2.
  'Xenova/clip-vit-base-patch32',
]);
