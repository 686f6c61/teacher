/**
 * @module @uni-686f6c61/teacher/commands/handlers-genericos
 *
 * Handlers delgados que siguen el mismo patrón: validan
 * argumentos con zod, delegan al paquete hijo correspondiente vía
 * `Dependencias`, traducen errores tipados y devuelven un código
 * de salida. La lógica de dominio vive en los hijos.
 *
 * Los handlers más sensibles (`ingest`, `status`, `config`, `onboard`)
 * viven en su propio fichero.
 */

import { ErrorTipado } from '@uni-686f6c61/core';
import { TemaSchema, validarArg } from '../lib/args.js';
import { resolverPathLectura } from '../lib/paths.js';
import { ejecutarConTraduccion, type ResultadoHandler } from './comun.js';
import type { Dependencias } from './dependencias.js';

export interface ArgsRuta {
  readonly ruta: string;
  readonly baseDir: string;
}
export interface ArgsTema {
  readonly tema: string;
}
export interface ArgsTemas {
  readonly temas: readonly string[];
}
export interface ArgsId {
  readonly id: string;
}
export interface ArgsArtefacto {
  readonly artefacto: string;
  readonly artefactoPath: string;
  readonly ruta: string;
  readonly origen: string;
}
export type ArgsVoid = Readonly<Record<string, never>>;

function makeHandlerRuta(
  llamar: (deps: Dependencias) => (args: { ruta: string }) => Promise<unknown>,
) {
  return async (args: ArgsRuta, deps: Dependencias): Promise<ResultadoHandler> => {
    return ejecutarConTraduccion(async () => {
      // Rutas de lectura (calendario a vincular, fichero a verificar):
      // pueden vivir fuera del directorio del curso.
      const ruta = resolverPathLectura(args.ruta, args.baseDir);
      const fn = llamar(deps);
      return fn({ ...(args as unknown as Record<string, unknown>), ruta });
    });
  };
}

function makeHandlerTema(
  llamar: (deps: Dependencias) => (args: { tema: string }) => Promise<unknown>,
) {
  return async (args: ArgsTema, deps: Dependencias): Promise<ResultadoHandler> => {
    return ejecutarConTraduccion(async () => {
      const tema = validarArg(TemaSchema, args.tema);
      const fn = llamar(deps);
      return fn({ ...(args as unknown as Record<string, unknown>), tema });
    });
  };
}

function makeHandlerVoid(
  llamar: (deps: Dependencias) => (args: Record<string, unknown>) => Promise<unknown>,
) {
  return async (args: ArgsVoid, deps: Dependencias): Promise<ResultadoHandler> => {
    return ejecutarConTraduccion(async () => {
      const fn = llamar(deps);
      return fn(args as Record<string, unknown>);
    });
  };
}

function makeHandlerReferenciaArtefacto(
  llamar: (deps: Dependencias) => (args: { id: string; artefacto?: string }) => Promise<unknown>,
) {
  return async (
    args: ArgsId & Partial<ArgsArtefacto>,
    deps: Dependencias,
  ): Promise<ResultadoHandler> => {
    return ejecutarConTraduccion(async () => {
      const candidato =
        typeof args.artefactoPath === 'string' && args.artefactoPath.trim().length > 0
          ? args.artefactoPath.trim()
          : typeof args.ruta === 'string' && args.ruta.trim().length > 0
            ? args.ruta.trim()
            : typeof args.origen === 'string' && args.origen.trim().length > 0
              ? args.origen.trim()
              : typeof args.artefacto === 'string' && args.artefacto.trim().length > 0
                ? args.artefacto.trim()
                : typeof args.id === 'string'
                  ? args.id.trim()
                  : '';
      if (
        candidato.length === 0 ||
        candidato.length > 4096 ||
        tieneCaracterNoPermitido(candidato)
      ) {
        throw new ErrorTipado({
          codigo: 'SLASH_ARG_INVALIDO',
          mensaje: 'La referencia del artefacto está vacía o contiene caracteres no permitidos.',
          metadatos: { argumento: 'artefacto' },
        });
      }
      const fn = llamar(deps);
      return fn({
        ...(args as unknown as Record<string, unknown>),
        id: candidato,
        artefacto: candidato,
      });
    });
  };
}

function tieneCaracterNoPermitido(texto: string): boolean {
  for (let i = 0; i < texto.length; i++) {
    const codigo = texto.charCodeAt(i);
    if ((codigo >= 0 && codigo <= 31) || codigo === 127) return true;
  }
  return false;
}

// ---------- Handlers concretos ----------

export const reindexPuro = makeHandlerVoid((d) => d.kbReindexar);
export const proposeTopicsPuro = makeHandlerVoid((d) => d.kbProponerTopics);
export const reviewTopicsPuro = makeHandlerVoid((d) => d.kbRevisarTopics);
export const bindCalendarPuro = makeHandlerRuta((d) => d.calendarVincular);
export const exportCalendarPuro = makeHandlerVoid((d) => d.calendarExportar);
export const gapsPuro = makeHandlerVoid((d) => d.kbDetectarHuecos);
export const verifySourcesPuro = makeHandlerVoid((d) => d.kbVerificarFuentes);

export const prepararTemaPuro = makeHandlerTema((d) => d.generationPrepararTema);
export const generarVocabularioPuro = makeHandlerTema((d) => d.generationGenerarVocab);
export const generarCasoPuro = makeHandlerTema((d) => d.generationGenerarCaso);
export const generarIntroductorTemaPuro = makeHandlerTema(
  (d) => d.generationGenerarIntroductorTema,
);
export const generarDiapositivasPuro = makeHandlerTema((d) => d.generationGenerarDiapositivas);
export const generarFichaActividadPuro = makeHandlerTema((d) => d.generationGenerarFichaActividad);
export const generarPreguntasDinamizarPuro = makeHandlerTema(
  (d) => d.generationGenerarPreguntasDinamizar,
);
export const generarSimuladorPuro = makeHandlerTema((d) => d.generationGenerarSimulador);
export const generarErroresFrecuentesPuro = makeHandlerTema(
  (d) => d.generationGenerarErroresFrecuentes,
);
export const generarEjemplosContraejemplosPuro = makeHandlerTema(
  (d) => d.generationGenerarEjemplosContraejemplos,
);
export const generarTicketSalidaPuro = makeHandlerTema((d) => d.generationGenerarTicketSalida);
export const generarBancoAnalogiasPuro = makeHandlerTema((d) => d.generationGenerarBancoAnalogias);
export const generarMatrizCompetenciasPuro = makeHandlerTema(
  (d) => d.generationGenerarMatrizCompetencias,
);

export async function generarPracticaPuro(
  args: ArgsTemas,
  deps: Dependencias,
): Promise<ResultadoHandler> {
  return ejecutarConTraduccion(async () => {
    const temasOk = args.temas.map((t) => validarArg(TemaSchema, t));
    return deps.generationGenerarPractica({ temas: temasOk });
  });
}

export const generarLaboratorioPuro = makeHandlerTema((d) => d.labGenerarLab);
export const bibliografiaPuro = makeHandlerTema((d) => d.bibliografia);
export const verificarRefsPuro = makeHandlerRuta((d) => d.verificarRefs);
export const grafoConceptualPuro = makeHandlerTema((d) => d.graphConceptual);
export const grafoCursoPuro = makeHandlerVoid((d) => d.graphCurso);

export const exportMdPuro = makeHandlerReferenciaArtefacto((d) => d.exportMd);
export const exportLatexPuro = makeHandlerReferenciaArtefacto((d) => d.exportLatex);
export const exportPdfPuro = makeHandlerReferenciaArtefacto((d) => d.exportPdf);
export const exportDocxPuro = makeHandlerReferenciaArtefacto((d) => d.exportDocx);
export const exportHtmlPuro = makeHandlerReferenciaArtefacto((d) => d.exportHtml);
export const visorRagPuro = makeHandlerVoid((d) => d.visorRag);
export const exportMoodlePuro = makeHandlerTema((d) => d.exportMoodle);
export const exportIcsPuro = makeHandlerReferenciaArtefacto((d) => d.exportIcs);

export const costPuro = makeHandlerVoid((d) => d.reporteCoste);
