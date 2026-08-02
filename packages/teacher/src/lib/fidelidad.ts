/**
 * @module @uni-686f6c61/teacher/lib/fidelidad
 *
 * Verificador de fidelidad al linaje (plan de calidad 2026-06): el
 * material generado debe sostenerse en los fragmentos del temario que
 * alimentaron su prompt. El juez (temperatura 0) lee el material junto
 * a los textos de origen y emite OK/KO por observación — la pieza que
 * justifica ante cualquiera que lo generado es correcto respecto a la
 * fuente de la estrategia de embeddings.
 */

import type { ChatArgs, DriverLLM } from '@uni-686f6c61/teacher-llm-router';
import type { LinajeChunk } from './materiales-docentes.js';

export interface ObservacionFidelidad {
  readonly afirmacion: string;
  readonly veredicto: 'OK' | 'KO';
  readonly motivo: string;
}

export interface ResultadoFidelidad {
  readonly fiel: boolean;
  readonly observaciones: ReadonlyArray<ObservacionFidelidad>;
  readonly evaluadoEn: string;
}

export interface OpcionesFidelidad {
  readonly markdown: string;
  readonly linaje: ReadonlyArray<LinajeChunk>;
  /** Texto de cada chunk del linaje, por id. */
  readonly textosFuente: ReadonlyMap<string, string>;
  readonly driver: DriverLLM;
  readonly modelo: string;
  readonly timeoutMs: number;
}

function construirPromptFidelidad(opciones: OpcionesFidelidad): ChatArgs['mensajes'] {
  const fuentes = opciones.linaje
    .map((l) => {
      const texto = opciones.textosFuente.get(l.chunk);
      if (texto === undefined) return undefined;
      return `[${l.tema}, p. ${String(l.pagina ?? '?')}, párr. ${String(l.parrafo ?? '?')}]\n${texto}`;
    })
    .filter((f): f is string => f !== undefined);
  return [
    {
      rol: 'system',
      contenido:
        'Eres un verificador de fidelidad documental estricto. Compruebas si un material docente se sostiene en sus fuentes. Respondes SOLO con JSON válido.',
    },
    {
      rol: 'user',
      contenido: [
        'Comprueba si las afirmaciones del material sobre el contenido del temario se sostienen en las FUENTES siguientes (los fragmentos exactos que alimentaron su generación).',
        'Marca KO solo las afirmaciones atribuidas al temario que las fuentes no respaldan o contradicen. El contexto inventado razonable (nombres de empresas ficticias de un caso, ejemplos didácticos) NO es infidelidad.',
        '',
        'Formato EXACTO de respuesta:',
        '{"fiel": true|false, "observaciones": [{"afirmacion": "...", "veredicto": "OK"|"KO", "motivo": "..."}]}',
        'Incluye en observaciones solo lo dudoso o KO (lista vacía si todo se sostiene).',
        '',
        'FUENTES:',
        ...fuentes,
        '',
        'MATERIAL:',
        '---',
        opciones.markdown,
        '---',
      ].join('\n'),
    },
  ];
}

/** Verifica la fidelidad del material a sus fragmentos de origen. */
export async function verificarFidelidad(opciones: OpcionesFidelidad): Promise<ResultadoFidelidad> {
  const respuesta = await opciones.driver.chat({
    modelo: opciones.modelo,
    temperatura: 0,
    maxTokens: 4096,
    mensajes: construirPromptFidelidad(opciones),
  });
  const inicio = respuesta.texto.indexOf('{');
  const fin = respuesta.texto.lastIndexOf('}');
  let fiel = false;
  let observaciones: ObservacionFidelidad[] = [];
  if (inicio !== -1 && fin > inicio) {
    try {
      const datos = JSON.parse(respuesta.texto.slice(inicio, fin + 1)) as {
        fiel?: boolean;
        observaciones?: ObservacionFidelidad[];
      };
      fiel = datos.fiel === true;
      observaciones = Array.isArray(datos.observaciones) ? datos.observaciones : [];
    } catch {
      observaciones = [
        {
          afirmacion: '(respuesta del juez no parseable)',
          veredicto: 'KO',
          motivo: 'revisar manualmente',
        },
      ];
    }
  }
  return { fiel, observaciones, evaluadoEn: new Date().toISOString() };
}
