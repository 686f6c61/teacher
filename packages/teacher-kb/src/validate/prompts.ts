/**
 * @module @uni-686f6c61/teacher-kb/validate/prompts
 *
 * Orquestador de prompts: itera tema por tema mostrando un resumen y
 * recoge la decisión del profesor (tagged union). Usa el `UiPort`
 * inyectado, así los tests pueden pasar un mock determinista.
 *
 * Soporta las 6 acciones de cluster (HU-40, PRD §5.2):
 *
 *   - `aceptar`: directo.
 *   - `renombrar`: pide el nuevo título con `input`.
 *   - `fusionar_con`: pide el `topicIdDestino` con `select` entre los
 *     otros temas disponibles.
 *   - `dividir_en`: pide el número de divisiones y, por cada una, el
 *     título (`input`) y los chunkIds (`input` separado por comas;
 *     el saneamiento de pertenencia se hace en `apply.ts`).
 *   - `descartar`: directo.
 *   - `reasignar_chunks`: pide `checkbox` de chunks y `select` del
 *     `topicIdDestino`.
 *
 * Las acciones compuestas se construyen con prompts secundarios que
 * encadenan llamadas al `UiPort`. El mock `crearUiMock` desencola las
 * respuestas en orden FIFO.
 *
 */

import type { DecisionTaxonomia } from './actions.js';
import type { UiPort } from './ui.js';

export interface TemaParaPrompt {
  readonly id: string;
  readonly titulo: string;
  readonly descripcion: string;
  readonly chunksRepresentativos: ReadonlyArray<string>;
  readonly prerequisitos: ReadonlyArray<string>;
}

export interface OpcionesRecogerDecisiones {
  readonly ui: UiPort;
  readonly temas: ReadonlyArray<TemaParaPrompt>;
}

type AccionPosible =
  | 'aceptar'
  | 'renombrar'
  | 'fusionar_con'
  | 'dividir_en'
  | 'descartar'
  | 'reasignar_chunks';

/**
 * Trocea una cadena separada por comas en `chunkIds` limpios. Strings
 * vacíos se eliminan; cada token se `trim()`. Mantiene el orden.
 *
 * @param entrada - Cadena con chunkIds separados por comas.
 * @returns Array de chunkIds limpios.
 */
function parsearChunkIds(entrada: string): ReadonlyArray<string> {
  return entrada
    .split(',')
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}

/**
 * Resuelve la decisión `fusionar_con` pidiendo el topic destino.
 *
 * @param ui - UiPort inyectado.
 * @param tema - Tema actual (origen).
 * @param otrosTemas - Resto de temas (candidatos a destino).
 * @returns Decisión `fusionar_con` tipada.
 */
async function pedirFusionarCon(
  ui: UiPort,
  tema: TemaParaPrompt,
  otrosTemas: ReadonlyArray<TemaParaPrompt>,
): Promise<DecisionTaxonomia> {
  const topicIdDestino = await ui.select<string>({
    mensaje: `Fusionar "${tema.titulo}" con cuál tema?`,
    elecciones: otrosTemas.map((t) => ({
      nombre: `${t.id} — ${t.titulo}`,
      valor: t.id,
    })),
  });
  return {
    kind: 'fusionar_con',
    topicIdOrigen: tema.id,
    topicIdDestino,
  };
}

/**
 * Resuelve la decisión `dividir_en` pidiendo N divisiones (título + chunkIds).
 *
 * @param ui - UiPort inyectado.
 * @param tema - Tema actual (origen de la división).
 * @returns Decisión `dividir_en` tipada.
 */
async function pedirDividirEn(ui: UiPort, tema: TemaParaPrompt): Promise<DecisionTaxonomia> {
  // Usamos `input` con validación numérica para mantener el contrato simple
  // del UiPort. El número mínimo de divisiones es 2 (constraint del schema).
  const nStr = await ui.input({
    mensaje: 'Número de divisiones (mínimo 2):',
    defecto: '2',
    validar: (v: string) => {
      const n = Number(v);
      return Number.isInteger(n) && n >= 2 ? true : 'Debe ser un entero >= 2';
    },
  });
  const n = Number(nStr);
  const divisiones: Array<{ titulo: string; chunkIds: string[] }> = [];
  for (let i = 0; i < n; i++) {
    const titulo = await ui.input({
      mensaje: `División ${i + 1}/${n}: título`,
    });
    const chunkIdsRaw = await ui.input({
      mensaje: `División ${i + 1}/${n}: chunkIds (separados por coma)`,
    });
    divisiones.push({ titulo, chunkIds: [...parsearChunkIds(chunkIdsRaw)] });
  }
  return {
    kind: 'dividir_en',
    topicId: tema.id,
    divisiones,
  };
}

/**
 * Resuelve la decisión `reasignar_chunks`: multiselect de chunks +
 * select del topic destino.
 *
 * @param ui - UiPort inyectado.
 * @param tema - Tema actual (origen).
 * @param otrosTemas - Resto de temas (candidatos a destino).
 * @returns Decisión `reasignar_chunks` tipada.
 */
async function pedirReasignarChunks(
  ui: UiPort,
  tema: TemaParaPrompt,
  otrosTemas: ReadonlyArray<TemaParaPrompt>,
): Promise<DecisionTaxonomia> {
  const chunkIds = await ui.checkbox<string>({
    mensaje: `Selecciona los chunks de "${tema.titulo}" que quieres mover:`,
    elecciones: tema.chunksRepresentativos.map((cid) => ({
      nombre: cid,
      valor: cid,
    })),
  });
  const topicIdDestino = await ui.select<string>({
    mensaje: 'Tema destino:',
    elecciones: otrosTemas.map((t) => ({
      nombre: `${t.id} — ${t.titulo}`,
      valor: t.id,
    })),
  });
  return {
    kind: 'reasignar_chunks',
    topicIdOrigen: tema.id,
    topicIdDestino,
    chunkIds: [...chunkIds],
  };
}

/**
 * Recoge interactivamente las decisiones del profesor para cada tema.
 * Soporta las 6 acciones de cluster definidas en `actions.ts`.
 *
 * @param opciones - `ui` (puerto) y lista de temas a revisar.
 * @returns Lista de decisiones tipadas en orden de tema.
 */
export async function recogerDecisionesInteractivas(
  opciones: OpcionesRecogerDecisiones,
): Promise<ReadonlyArray<DecisionTaxonomia>> {
  const decisiones: DecisionTaxonomia[] = [];
  for (const tema of opciones.temas) {
    const otrosTemas = opciones.temas.filter((t) => t.id !== tema.id);
    const accion = await opciones.ui.select<AccionPosible>({
      mensaje: `Tema ${tema.id} — "${tema.titulo}". ¿Qué hacemos?`,
      elecciones: [
        { nombre: 'Aceptar', valor: 'aceptar' },
        { nombre: 'Renombrar', valor: 'renombrar' },
        { nombre: 'Fusionar con otro tema', valor: 'fusionar_con' },
        { nombre: 'Dividir en N subtemas', valor: 'dividir_en' },
        { nombre: 'Descartar', valor: 'descartar' },
        { nombre: 'Reasignar chunks a otro tema', valor: 'reasignar_chunks' },
      ],
    });
    switch (accion) {
      case 'aceptar':
        decisiones.push({ kind: 'aceptar', topicId: tema.id });
        break;
      case 'renombrar': {
        const nuevoTitulo = await opciones.ui.input({
          mensaje: 'Nuevo título:',
          defecto: tema.titulo,
        });
        decisiones.push({ kind: 'renombrar', topicId: tema.id, nuevoTitulo });
        break;
      }
      case 'fusionar_con': {
        decisiones.push(await pedirFusionarCon(opciones.ui, tema, otrosTemas));
        break;
      }
      case 'dividir_en': {
        decisiones.push(await pedirDividirEn(opciones.ui, tema));
        break;
      }
      case 'descartar':
        decisiones.push({ kind: 'descartar', topicId: tema.id });
        break;
      case 'reasignar_chunks': {
        decisiones.push(await pedirReasignarChunks(opciones.ui, tema, otrosTemas));
        break;
      }
      default: {
        const _exhaustive: never = accion;
        throw new Error(`Acción inesperada: ${String(_exhaustive)}`);
      }
    }
  }
  return decisiones;
}

// Retro-compatibilidad con el stub anterior (mantenido para no romper
// imports históricos). El tipo público `AccionCluster` ahora vive en
// `validate/actions.ts` como discriminated union zod.
export type AccionClusterLegacy =
  | { readonly tipo: 'aceptar' }
  | { readonly tipo: 'renombrar'; readonly nuevoTitulo: string }
  | { readonly tipo: 'fusionar'; readonly conClusterId: number }
  | { readonly tipo: 'dividir'; readonly subClusters: ReadonlyArray<ReadonlyArray<string>> }
  | { readonly tipo: 'descartar' };

/**
 * Stub mantenido por compatibilidad histórica. Devuelve un resumen
 * legible del cluster como string.
 *
 * @param cluster - Datos del cluster.
 * @returns String con título y muestras truncadas.
 */
export function construirPromptCluster(cluster: {
  readonly clusterId: number;
  readonly titulo: string;
  readonly muestras: ReadonlyArray<string>;
}): string {
  const titulo = `Cluster ${cluster.clusterId}: ${cluster.titulo}`;
  const cuerpo = cluster.muestras
    .map((m, i) => `  [${i + 1}] ${m.slice(0, 80)}${m.length > 80 ? '...' : ''}`)
    .join('\n');
  return `${titulo}\n${cuerpo}`;
}
