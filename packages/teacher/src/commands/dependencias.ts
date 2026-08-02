/**
 * @module @uni-686f6c61/teacher/commands/dependencias
 *
 * Contrato de dependencias inyectables para los handlers del CLI. Cada
 * handler delega su lógica al paquete hijo correspondiente; al
 * exponer un único objeto `Dependencias`, los tests pueden inyectar
 * stubs sin tocar disco ni red.
 *
 * En producción, este objeto se construye con las funciones reales
 * de los paquetes hijos (ver `dependencias-prod.ts`).
 */

export interface ResumenEjecucion {
  readonly ok: boolean;
  readonly detalle: string;
}

/**
 * Firma minimalista compartida por todas las APIs hijas. Cada handler
 * recibe los argumentos ya validados y devuelve un `ResumenEjecucion`.
 * Si necesita más, se añade un campo específico al `Dependencias`.
 */
export type ApiHija = (args: Readonly<Record<string, unknown>>) => Promise<ResumenEjecucion>;

export interface Dependencias {
  readonly kbIngerir: ApiHija;
  readonly kbReindexar: ApiHija;
  readonly kbProponerTopics: ApiHija;
  readonly kbRevisarTopics: ApiHija;
  readonly kbDetectarHuecos: ApiHija;
  readonly kbVerificarFuentes: ApiHija;
  readonly calendarVincular: ApiHija;
  readonly calendarExportar: ApiHija;
  readonly generationPrepararTema: ApiHija;
  readonly generationGenerarVocab: ApiHija;
  readonly generationGenerarCaso: ApiHija;
  readonly generationGenerarIntroductorTema: ApiHija;
  readonly generationGenerarDiapositivas: ApiHija;
  readonly generationGenerarFichaActividad: ApiHija;
  readonly generationGenerarPreguntasDinamizar: ApiHija;
  readonly generationGenerarSimulador: ApiHija;
  readonly generationGenerarErroresFrecuentes: ApiHija;
  readonly generationGenerarEjemplosContraejemplos: ApiHija;
  readonly generationGenerarTicketSalida: ApiHija;
  readonly generationGenerarBancoAnalogias: ApiHija;
  readonly generationGenerarMatrizCompetencias: ApiHija;
  readonly generationGenerarPractica: ApiHija;
  readonly labGenerarLab: ApiHija;
  readonly bibliografia: ApiHija;
  readonly verificarRefs: ApiHija;
  readonly graphConceptual: ApiHija;
  readonly graphCurso: ApiHija;
  readonly exportMd: ApiHija;
  readonly exportLatex: ApiHija;
  readonly exportPdf: ApiHija;
  readonly exportDocx: ApiHija;
  readonly exportHtml: ApiHija;
  readonly visorRag: ApiHija;
  readonly exportMoodle: ApiHija;
  readonly exportIcs: ApiHija;
  readonly reporteCoste: ApiHija;
}

/** Implementación stub útil para smoke y tests. */
export function dependenciasStub(): Dependencias {
  const ok: ApiHija = async () => Promise.resolve({ ok: true, detalle: 'operación simulada' });
  return {
    kbIngerir: ok,
    kbReindexar: ok,
    kbProponerTopics: ok,
    kbRevisarTopics: ok,
    kbDetectarHuecos: ok,
    kbVerificarFuentes: ok,
    calendarVincular: ok,
    calendarExportar: ok,
    generationPrepararTema: ok,
    generationGenerarVocab: ok,
    generationGenerarCaso: ok,
    generationGenerarIntroductorTema: ok,
    generationGenerarDiapositivas: ok,
    generationGenerarFichaActividad: ok,
    generationGenerarPreguntasDinamizar: ok,
    generationGenerarSimulador: ok,
    generationGenerarErroresFrecuentes: ok,
    generationGenerarEjemplosContraejemplos: ok,
    generationGenerarTicketSalida: ok,
    generationGenerarBancoAnalogias: ok,
    generationGenerarMatrizCompetencias: ok,
    generationGenerarPractica: ok,
    labGenerarLab: ok,
    bibliografia: ok,
    verificarRefs: ok,
    graphConceptual: ok,
    graphCurso: ok,
    exportMd: ok,
    exportLatex: ok,
    exportPdf: ok,
    exportDocx: ok,
    exportHtml: ok,
    visorRag: ok,
    exportMoodle: ok,
    exportIcs: ok,
    reporteCoste: ok,
  };
}
