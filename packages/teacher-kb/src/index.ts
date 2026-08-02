/**
 * @module @uni-686f6c61/teacher-kb
 *
 * Base de conocimiento del profesor (HU-29..HU-48): ingesta, chunking
 * semantico, embeddings, indexado vectorial + FTS5 hibrido y
 * trazabilidad bidireccional entre artefactos y fragmentos del temario.
 *
 * Este barrel re-exporta solo los simbolos publicos del slice vertical
 * de fase 2. Los modulos diferidos exponen sus tipos pero lanzan
 * `PARSER_NOT_IMPLEMENTED` hasta que se entreguen en mini-iteraciones.
 *
 */

// Identidad del paquete
export const PACKAGE_NAME = '@uni-686f6c61/teacher-kb' as const;
export const PACKAGE_VERSION = '0.6.0' as const;

// API pública HU-39 + HU-40 · HU-38 + HU-44 · HU-41 + HU-42 · HU-43
export type {
  FormatoCalendarioOpcion,
  KindArtefactoVerificable,
  OpcionesAplicarBindingCalendario,
  OpcionesBuscarConocimiento,
  OpcionesConsultarArtefacto,
  OpcionesDetectarHuecosCurso,
  OpcionesExportarCalendario,
  OpcionesImportarCalendario,
  OpcionesProponerTaxonomia,
  OpcionesRegistrarArtefacto,
  OpcionesRevisarTaxonomia,
  OpcionesVerificarArtefacto,
  ResultadoImportarCalendario,
  ResultadoProponerTaxonomia,
  ResultadoVerificarArtefacto,
} from './api.js';
export {
  aplicarBindingCalendario,
  buscarConocimiento,
  consultarArtefacto,
  detectarHuecosCurso,
  exportarCalendario,
  importarCalendario,
  kbTaxonomiaValidada,
  proponerTaxonomia,
  registrarArtefacto,
  revisarTaxonomia,
  verificarArtefacto,
} from './api.js';
export { aplicarBinding } from './calendar/binding.js';
export {
  detectarHuecos,
  resolverUmbrales,
} from './calendar/gaps.js';
export {
  exportarIcal,
  importarIcal,
  inferirKindDesdeSummary,
  MAX_VEVENT_PROCESADOS,
  TZID_DEFECTO,
} from './calendar/ical.js';
export { validarRutaCalendario } from './calendar/ruta.js';
export type {
  FormatoCalendario,
  KindSesion,
  ResultadoHuecos,
  SesionCalendario,
  UmbralesHuecos,
} from './calendar/tipos.js';
export {
  KIND_SESION_VALIDOS,
  UMBRALES_HUECOS_DEFECTO,
} from './calendar/tipos.js';
// Calendario (HU-41 + HU-42)
export {
  emitirCalendarioYaml,
  parsearCalendarioYaml,
} from './calendar/yaml.js';
export type { RespuestaNombrado } from './categorize/cluster-names.js';
export {
  nombrarCluster,
  nombrarClusters,
  RespuestaNombradoSchema,
} from './categorize/cluster-names.js';
// Categorización
export type {
  ParametrosHdbscan,
  SalidaHdbscan,
  VectorEntrada,
} from './categorize/hdbscan-lite/algorithm.js';
export { DEFAULTS_HDBSCAN, hdbscanLite } from './categorize/hdbscan-lite/algorithm.js';
export type { PrerequisitoDetectado } from './categorize/prerequisites.js';
export { detectarPrerequisitos } from './categorize/prerequisites.js';
export type { TaxonomiaPropuesta, TaxonomiaValidada } from './categorize/proposal.js';
export {
  generarPropuesta,
  PrerequisitoSchema,
  serializarPropuestaYaml,
  TaxonomiaPropuestaSchema,
  TemaPropuestoSchema,
} from './categorize/proposal.js';
export type {
  ChunkConPath,
  ClusterReordenable,
  OpcionesReordenado,
} from './categorize/reordenado-estructural.js';
export { reordenadoEstructural } from './categorize/reordenado-estructural.js';
// Chunking
export { type Chunk, chunkearTexto, type OpcionesChunking } from './chunk/semantic.js';
// Embeddings
export { indexarLote, type ResultadoIndexarLote } from './embed/batch.js';
// Eventos extendidos (EventMapFase2)
export {
  comoFase2,
  EVENTS_FASE2,
  type EventBusFase2,
  type EventMapFase2,
  type EventNameFase2,
  type HandlerFase2,
} from './events/topics.js';
export {
  type BboxImagen as BboxImagenExtraida,
  extraerImagenesPdf,
  type ImagenExtraida,
} from './extraction/imagenes.js';
export {
  type BackendEmbeddingMultimodal,
  type ErrorPipeline,
  OPCIONES_EXTRACCION_FIGURAS_DOCENTES,
  type OpcionesPipelineMultimodal,
  type PaginaTextoIngesta,
  procesarImagenesDePdf,
  type ResultadoPipeline,
} from './extraction/pipeline-multimodal.js';
// Ingesta
export { fingerprintBinario, fingerprintTextoNormalizado } from './ingest/fingerprint.js';
export { yaIngerida } from './ingest/idempotencia.js';
export {
  type ArgsDispatch,
  dispatchIngesta,
  type PaginaIngesta,
  type ResultadoIngesta,
} from './ingest/orchestrator.js';
export {
  type ArgsParsearCodigo,
  type ChunkCodigo,
  type LenguajeSoportado,
  LIMITE_BLANDO_FICHERO_BYTES,
  LIMITE_DURO_FICHERO_BYTES,
  parsearCodigo,
  type ResultadoCodigo,
  TIMEOUT_PARSEO_MS,
  type TipoChunkCodigo,
} from './ingest/parsers/code.js';
export {
  type BackendPdfDigital,
  type CajaTextoPdf,
  DENSIDAD_MIN_DEFECTO,
  esPdfEscaneado,
  type LiteParseModule,
  type OpcionesDeteccionEscaneado,
  type OpcionesParserPdfDigital,
  type PaginaPdf,
  parsearPdfDigital,
  RATIO_ESCANEADAS_DEFECTO,
  type ResultadoParserPdf,
} from './ingest/parsers/pdf-digital.js';
export {
  MANIFEST_LANGDATA_DEFECTO,
  type OpcionesOcr,
  type PaginaOcr,
  parsearPdfOcr,
  type ResultadoOcr,
  resolverCacheDir,
  UMBRAL_CALIDAD_DEFECTO,
} from './ingest/parsers/pdf-ocr/index.js';
export {
  convertirPptxAPdf,
  type DependenciasDetectar,
  type DeteccionLibreOffice,
  detectarLibreOffice,
  GRACIA_SIGKILL_MS,
  hintInstalacionLibreOffice,
  LIBREOFFICE_VERSION_MINIMA,
  type OpcionesConvertirPptx,
  type OpcionesPptx,
  type PlataformaSO,
  parsearPptx,
  parsearVersionLibreOffice,
  type ResultadoConversionPptx,
  TIMEOUT_CONVERSION_MS,
  type VersionLibreOffice,
} from './ingest/parsers/pptx/index.js';
// HU-43 — skin-in-the-game (modulos individuales para uso directo)
export type {
  CitaAmbigua,
  CitaDetectada,
  ResultadoCitas,
  StoreCitas,
  TipoCita,
} from './skin-in-the-game/citation-verify.js';
export { verificarCitas } from './skin-in-the-game/citation-verify.js';
export type {
  ArgsVerificarCodigo,
  LenguajeCodigo,
  ResultadoCodigo as ResultadoVerificarCodigo,
} from './skin-in-the-game/code-verify.js';
export { verificarCodigo } from './skin-in-the-game/code-verify.js';
export type { ResultadoFormula } from './skin-in-the-game/math-verify.js';
export { MAX_EXPRESION_CHARS, verificarFormula } from './skin-in-the-game/math-verify.js';
export type {
  ArgsSandbox,
  MecanismoRed,
  MecanismoRlimit,
  ModoRed,
  NivelAislamiento,
  ResultadoSandbox,
  RuntimeDetectado,
  RutasBinarios,
} from './skin-in-the-game/sandbox.js';
export {
  aseverarAislamientoSuficiente,
  detectarRuntime,
  ejecutarEnSandbox,
} from './skin-in-the-game/sandbox.js';
export type {
  ErrorFilaTabla,
  ReglaColumna,
  ResultadoTabla,
} from './skin-in-the-game/table-verify.js';
export { verificarTabla } from './skin-in-the-game/table-verify.js';
// Fase 10 bloque A8 — verificador anti-alucinación de descripciones de imagen
export type {
  ArgsVerificarImagen,
  CalculadorSimilitudTextual,
  ResultadoVerificacion as ResultadoVerificacionImagen,
} from './skin-in-the-game/verificarImagen.js';
export { verificarImagen } from './skin-in-the-game/verificarImagen.js';
export {
  borrarBindingsDeSesiones,
  insertarBinding as insertarCalendarBinding,
  listarBindings,
  listarSesiones,
  type RegistroCalendarBinding,
  type RegistroCalendarSession,
  upsertSesion,
} from './store/calendar.js';
export {
  actualizarEmbeddingMetadatos,
  buscarChunkPorId,
  buscarChunksPorFingerprint,
  buscarChunksPorSimilitud,
  buscarHibrido,
  type ChunkContentType,
  contarChunks,
  type DecisionesBusquedaHibrida,
  type FiltrosBuscarHibrido,
  type ItemBusquedaHibrida,
  insertarChunk,
  insertarEmbedding,
  type MetadatosEmbedding,
  type OpcionesBuscarHibrido,
  type RegistroChunk,
  type ResultadoBusquedaHibrida,
  type ResultadoBusquedaVectorial,
  type ResultadoSanitizacionFts,
  sanitizarQueryFts,
} from './store/chunks.js';
// Store
export {
  abrirStore,
  type Conexion,
  type OpcionesAbrirStore,
  type Store,
} from './store/db.js';
export {
  type BboxImagen,
  buscarImagenesPorSource,
  buscarImagenPorHash,
  insertarImagen,
  type RegistroImagen,
  type ResultadoUpsert,
  upsertImagen,
} from './store/imagenes.js';
// Listado de chunks por asignatura (F11-K parte 1)
export {
  type ChunkParaGeneracion,
  listarChunksAsignatura,
  type OpcionesListarChunks,
} from './store/listar-chunks-asignatura.js';
// Manifiestos bidireccionales (HU-44)
export {
  buscarPorArtefacto,
  buscarPorChunk,
  buscarPorTema,
  type ChunkDeManifest,
  type EntradaChunkManifest,
  KIND_ARTEFACTO_VALIDOS,
  type KindArtefacto,
  listarArtefactosStale,
  type ManifestPorChunk,
  manifestosHuerfanos,
  marcarStaleSiChunkCambia,
  type OpcionesRegistrarManifiesto,
  type RegistroArtefacto,
  type RegistroArtefactoConChunks,
  type RelojInyectable,
  type ReporteHuerfanos,
  type ResultadoMarcadoStale,
  registrarManifiesto,
  SOURCE_MODULE_VALIDOS,
  type SourceModule,
} from './store/manifests.js';
export {
  actualizarStatusSource,
  buscarSourcePorFingerprint,
  buscarSourcePorId,
  insertarSource,
  type RegistroSource,
  type StatusSource,
  type TipoSource,
} from './store/sources.js';
export {
  existenTopics,
  insertarTopic,
  listarTopicsIds,
  type RegistroTopic,
} from './store/topics.js';
export type {
  RegistroVerificacion,
  VerifKind,
  VerifStatus,
  VerifTargetKind,
} from './store/verifications.js';
export {
  insertarVerificacion,
  leerVerificacion,
  listarFallidas,
  listarPorArtefacto,
  marcarObsoleta,
} from './store/verifications.js';
// Saneamiento (TM2-13)
export { MAX_LENGTH_DEFECTO, sanearTextoLibre } from './util/saneamiento.js';
// Validación humana
export type {
  AccionCluster,
  AccionPrerequisito,
  DecisionTaxonomia,
} from './validate/actions.js';
export {
  AccionClusterSchema,
  AccionPrerequisitoSchema,
  DecisionTaxonomiaSchema,
} from './validate/actions.js';
export type {
  OpcionesAplicarAcciones,
  ResultadoAplicarAcciones,
} from './validate/apply.js';
export { aplicarAcciones } from './validate/apply.js';
export type {
  OpcionesReanudar,
  ResultadoReanudar,
  TemaPendiente,
} from './validate/reanudacion.js';
export { reanudar, temasPendientes } from './validate/reanudacion.js';
export type { UiPort } from './validate/ui.js';
export { crearUiInquirer, crearUiMock } from './validate/ui.js';
export { htmlToTextSeguro, type OpcionesHtmlToText } from './web/htmlToTextSeguro.js';
// safeFetch (HU-34, ADR-020 v2): reutilizado por teacher-bibliography (fase 3).
export type {
  BusSafeFetch,
  LookupSeguro,
  MotivoBloqueo,
  OpcionesSafeFetch,
  RespuestaSegura,
} from './web/safeFetch.js';
export {
  esIpPrivada,
  MAX_BYTES_DEFECTO,
  MAX_REDIRECTS_DEFECTO,
  normalizarHostnameCanonico,
  safeFetch,
  TIMEOUT_MS_DEFECTO,
} from './web/safeFetch.js';
