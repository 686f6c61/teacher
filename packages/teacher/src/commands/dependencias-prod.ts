/**
 * @module @uni-686f6c61/teacher/commands/dependencias-prod
 *
 * Ensamblado de las dependencias productivas del CLI directo. Tras el
 * troceo C6 (docs/plan-troceo-monolitos.md), cada handler vive en su
 * dominio: materiales, grafos, exportaciones y curación. Este fichero
 * solo construye el objeto Dependencias.
 */
import type { Dependencias } from './dependencias.js';
import {
  bibliografiaDocenteReal,
  detectarHuecosReal,
  exportarCalendarioReal,
  generarLaboratorioReal,
  generarPracticaReal,
  ingestaReal,
  proponerTopicsReal,
  reindexarReal,
  revisarTopicsReal,
  verificarFuentesReal,
  verificarRefsReal,
  vincularCalendarioReal,
} from './dominio-curacion.js';
import {
  exportDocxReal,
  exportHtmlReal,
  exportIcsReal,
  exportLatexReal,
  exportMdReal,
  exportMoodleReal,
  exportPdfReal,
  reporteCosteReal,
  visorRagReal,
} from './dominio-export.js';
import { grafoConceptualReal, grafoCursoReal } from './dominio-grafos.js';
import {
  generarBancoAnalogiasReal,
  generarCasoReal,
  generarDiapositivasReal,
  generarEjemplosContraejemplosReal,
  generarErroresFrecuentesReal,
  generarFichaActividadReal,
  generarIntroductorTemaReal,
  generarMatrizCompetenciasReal,
  generarPreguntasDinamizarReal,
  generarSimuladorReal,
  generarTicketSalidaReal,
  generarVocabularioReal,
  prepararTemaReal,
} from './dominio-materiales.js';

export function dependenciasProd(): Dependencias {
  return {
    kbIngerir: ingestaReal,
    kbReindexar: reindexarReal,
    kbProponerTopics: proponerTopicsReal,
    kbRevisarTopics: revisarTopicsReal,
    kbDetectarHuecos: detectarHuecosReal,
    kbVerificarFuentes: verificarFuentesReal,
    calendarVincular: vincularCalendarioReal,
    calendarExportar: exportarCalendarioReal,
    generationPrepararTema: prepararTemaReal,
    generationGenerarVocab: generarVocabularioReal,
    generationGenerarCaso: generarCasoReal,
    generationGenerarIntroductorTema: generarIntroductorTemaReal,
    generationGenerarDiapositivas: generarDiapositivasReal,
    generationGenerarFichaActividad: generarFichaActividadReal,
    generationGenerarPreguntasDinamizar: generarPreguntasDinamizarReal,
    generationGenerarSimulador: generarSimuladorReal,
    generationGenerarErroresFrecuentes: generarErroresFrecuentesReal,
    generationGenerarEjemplosContraejemplos: generarEjemplosContraejemplosReal,
    generationGenerarTicketSalida: generarTicketSalidaReal,
    generationGenerarBancoAnalogias: generarBancoAnalogiasReal,
    generationGenerarMatrizCompetencias: generarMatrizCompetenciasReal,
    generationGenerarPractica: generarPracticaReal,
    labGenerarLab: generarLaboratorioReal,
    bibliografia: bibliografiaDocenteReal,
    verificarRefs: verificarRefsReal,
    graphConceptual: grafoConceptualReal,
    graphCurso: grafoCursoReal,
    exportMd: exportMdReal,
    exportLatex: exportLatexReal,
    exportPdf: exportPdfReal,
    exportDocx: exportDocxReal,
    exportHtml: exportHtmlReal,
    visorRag: visorRagReal,
    exportMoodle: exportMoodleReal,
    exportIcs: exportIcsReal,
    reporteCoste: reporteCosteReal,
  };
}
