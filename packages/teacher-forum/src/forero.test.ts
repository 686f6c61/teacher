/**
 * Tests del forero principal `responderPregunta` (fase 13 F13-F1).
 *
 * Cubre:
 *   - Happy path: 1 párrafo con 2 referencias verificadas → confianza alta.
 *   - Pregunta vacía → FORUM_PREGUNTA_VACIA.
 *   - Chunks vacíos → FORUM_CHUNKS_VACIOS.
 *   - Anti-alucinación: cita inventada → reintento → si vuelve a
 *     fallar, referencia omitida; si todas las referencias caen, el
 *     párrafo se marca con confianza `sin_evidencia` y el código
 *     `FORUM_CITA_NO_VERIFICABLE` aparece en `advertencias`.
 *   - Reloj inyectable: fecha determinista.
 *   - Driver LLM lanza → propaga error tipado.
 *   - Confianza: 2/2 → alta, 1/2 → media, 0/2 → sin_evidencia.
 *   - JSON inválido en ambos intentos → respuesta extractiva degradada con advertencia.
 *   - Mezcla de párrafos buenos y vacíos → confianza global media.
 */

import { CODIGOS_ERROR, esErrorTipado } from '@uni-686f6c61/core';
import type {
  ArgsEmbeddearRouter,
  EmbeddingsRouter,
} from '@uni-686f6c61/teacher-embeddings-router';
import type { ChatArgs, DriverLLM, RespuestaLLM } from '@uni-686f6c61/teacher-llm-router';
import { describe, expect, it } from 'vitest';
import { responderPregunta } from './forero.js';
import type { ChunkContexto } from './types.js';

// ---------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------

const CHUNK_A: ChunkContexto = {
  id: 'c-001',
  texto:
    'El concepto alfa es fundamental. Alfa permite resolver problemas alfa adicionales y se relaciona con beta.',
  pagina: 1,
};
const CHUNK_B: ChunkContexto = {
  id: 'c-002',
  texto:
    'Beta amplía el concepto alfa. Beta interactúa con beta de forma rica y dispara cierres ortogonales.',
  pagina: 2,
};
const CHUNK_C: ChunkContexto = {
  id: 'c-003',
  texto: 'Gamma es ortogonal. Gamma no se solapa con los otros conceptos.',
  pagina: 3,
};
const CHUNK_ENTRENAMIENTO: ChunkContexto = {
  id: 'c-eval',
  texto:
    'Entrenamiento 1 Planteamiento del ejercicio. Clasifica alfa alfa alfa como opción A, B, C o D.',
  pagina: 4,
};
const CHUNK_FIGURA: ChunkContexto = {
  id: 'c-fig',
  texto:
    'Figura detectada en PDF/Tema: tema-demo.pdf, p. 5. Descripción visual: alfa alfa alfa en un diagrama decorativo.',
  pagina: 5,
};

const RELOJ_FIJO = () => new Date('2026-05-13T10:00:00.000Z').getTime();

// ---------------------------------------------------------------------
// Embedder mock: similitud por conteo de marcadores
// ---------------------------------------------------------------------

function embedderMock(): EmbeddingsRouter {
  function vectorPara(texto: string): ReadonlyArray<number> {
    const t = texto.toLowerCase();
    const c1 = (t.match(/alfa/g) ?? []).length;
    const c2 = (t.match(/beta/g) ?? []).length;
    const c3 = (t.match(/gamma/g) ?? []).length;
    const c4 = (t.match(/delta/g) ?? []).length;
    const raw = [c1, c2, c3, c4];
    const norma = Math.sqrt(raw.reduce((s, v) => s + v * v, 0));
    if (norma === 0) return [0, 0, 0, 0];
    return raw.map((v) => v / norma);
  }
  return {
    async embeddear(args: ArgsEmbeddearRouter) {
      return {
        vectores: args.textos.map((t) => vectorPara(t)),
        modelo: 'mock-marcadores',
        dim: 4,
        generadoEn: '2026-05-13T10:00:00.000Z',
        familia: 'text' as const,
        proveedor: 'paraphrase-multilingual-MiniLM-L12-v2' as const,
      };
    },
    cambiarBackend: async () => ({
      anterior: 'paraphrase-multilingual-MiniLM-L12-v2' as const,
      nuevo: 'paraphrase-multilingual-MiniLM-L12-v2' as const,
      manifiesto: undefined,
    }),
    backendActual: () => 'paraphrase-multilingual-MiniLM-L12-v2' as const,
  } as EmbeddingsRouter;
}

// ---------------------------------------------------------------------
// Driver LLM mock: respuestas precanonadas en cascada por llamada
// ---------------------------------------------------------------------

interface DriverConContador extends DriverLLM {
  readonly invocaciones: ReadonlyArray<ChatArgs>;
}

function driverConRespuestas(respuestas: ReadonlyArray<string>): DriverConContador {
  const invocaciones: ChatArgs[] = [];
  let idx = 0;
  return {
    proveedor: 'anthropic',
    async chat(args: ChatArgs): Promise<RespuestaLLM> {
      invocaciones.push(args);
      const texto = respuestas[idx] ?? respuestas[respuestas.length - 1] ?? '{}';
      idx++;
      return {
        texto,
        tokensEntrada: 100,
        tokensSalida: 200,
        modeloUsado: args.modelo,
        proveedor: 'anthropic',
      };
    },
    get invocaciones() {
      return invocaciones;
    },
  };
}

function driverLanzando(): DriverLLM {
  return {
    proveedor: 'anthropic',
    async chat(): Promise<RespuestaLLM> {
      const { ErrorTipado } = await import('@uni-686f6c61/core');
      throw new ErrorTipado({
        codigo: CODIGOS_ERROR.LLM_PROVEEDOR_FALLO,
        mensaje: 'mock fail',
      });
    },
  };
}

function jsonRespuestaForo(
  parrafos: ReadonlyArray<{
    readonly texto: string;
    readonly referencias: ReadonlyArray<{
      readonly chunkId: string;
      readonly fragmentoLiteral: string;
      readonly fuente?: string;
    }>;
  }>,
): string {
  return JSON.stringify({ parrafos });
}

// ---------------------------------------------------------------------
// Happy path
// ---------------------------------------------------------------------

describe('responderPregunta — happy path', () => {
  it('1 párrafo con 2 referencias verificadas → confianza alta', async () => {
    const drv = driverConRespuestas([
      jsonRespuestaForo([
        {
          texto: 'Alfa es un concepto fundamental que se relaciona con beta.',
          referencias: [
            {
              chunkId: 'c-001',
              fragmentoLiteral: 'El concepto alfa es fundamental.',
              fuente: 'p. 1',
            },
            { chunkId: 'c-002', fragmentoLiteral: 'Beta amplía el concepto alfa.', fuente: 'p. 2' },
          ],
        },
      ]),
    ]);
    const r = await responderPregunta({
      pregunta: { texto: '¿Cuál es la relación entre alfa y beta?', asignaturaId: 'curso-001' },
      chunks: [CHUNK_A, CHUNK_B, CHUNK_C],
      driverLlm: drv,
      modelo: 'claude-opus-4-7',
      embeddingsRouter: embedderMock(),
      reloj: RELOJ_FIJO,
    });
    expect(r.parrafos).toHaveLength(1);
    expect(r.parrafos[0]?.referencias).toHaveLength(2);
    expect(r.parrafos[0]?.confianza).toBe('alta');
    expect(r.confianza).toBe('alta');
    expect(r.advertencias).toEqual([]);
    expect(r.modelo).toBe('claude-opus-4-7');
    expect(r.fecha).toBe('2026-05-13T10:00:00.000Z');
    expect(r.chunksConsultados.length).toBeGreaterThan(0);
    expect(r.preguntaId.length).toBeGreaterThan(0);
  });

  it('chunksConsultados refleja los top-K seleccionados por similitud', async () => {
    const drv = driverConRespuestas([
      jsonRespuestaForo([
        {
          texto: 'Alfa.',
          referencias: [{ chunkId: 'c-001', fragmentoLiteral: 'El concepto alfa es fundamental.' }],
        },
      ]),
    ]);
    const r = await responderPregunta({
      pregunta: { texto: 'Háblame de alfa', asignaturaId: 'curso-001' },
      chunks: [CHUNK_A, CHUNK_B, CHUNK_C],
      driverLlm: drv,
      modelo: 'claude-opus-4-7',
      embeddingsRouter: embedderMock(),
      reloj: RELOJ_FIJO,
      k: 2,
    });
    expect(r.chunksConsultados).toHaveLength(2);
    expect(r.chunksConsultados[0]).toBe('c-001'); // mejor match
  });

  it('prioriza texto sobre figuras cuando la pregunta no pide contenido visual', async () => {
    const drv = driverConRespuestas([
      jsonRespuestaForo([
        {
          texto: 'Alfa se responde desde el texto del temario.',
          referencias: [{ chunkId: 'c-001', fragmentoLiteral: 'El concepto alfa es fundamental.' }],
        },
      ]),
    ]);
    const r = await responderPregunta({
      pregunta: { texto: '¿Qué es alfa?', asignaturaId: 'curso-001' },
      chunks: [CHUNK_FIGURA, CHUNK_A],
      driverLlm: drv,
      modelo: 'claude-opus-4-7',
      embeddingsRouter: embedderMock(),
      reloj: RELOJ_FIJO,
    });

    expect(r.chunksConsultados).toContain('c-001');
    expect(r.chunksConsultados).not.toContain('c-fig');
    const prompt = drv.invocaciones[0]?.mensajes[1]?.contenido;
    expect(typeof prompt === 'string' ? prompt : '').not.toContain('Figura detectada');
  });

  it('añade anclaje léxico cuando un concepto importante queda fuera del top semántico', async () => {
    const chunkAlpha1: ChunkContexto = {
      id: 'c-alpha-1',
      texto: 'Alfa alfa alfa aparece como concepto dominante del tema.',
      pagina: 1,
    };
    const chunkAlpha2: ChunkContexto = {
      id: 'c-alpha-2',
      texto: 'Alfa alfa se repite en otro bloque semánticamente cercano.',
      pagina: 2,
    };
    const chunkConocimiento: ChunkContexto = {
      id: 'c-ic',
      texto:
        'La Ingeniería del Conocimiento captura conocimiento experto para construir sistemas verificables.',
      pagina: 3,
    };
    const drv = driverConRespuestas([
      jsonRespuestaForo([
        {
          texto: 'La respuesta necesita conservar el bloque de conocimiento experto.',
          referencias: [
            {
              chunkId: 'c-ic',
              fragmentoLiteral:
                'La Ingeniería del Conocimiento captura conocimiento experto para construir sistemas verificables.',
            },
          ],
        },
      ]),
    ]);
    const r = await responderPregunta({
      pregunta: {
        texto: 'Diferencia alfa e Ingeniería del Conocimiento',
        asignaturaId: 'curso-001',
      },
      chunks: [chunkAlpha1, chunkAlpha2, chunkConocimiento],
      driverLlm: drv,
      modelo: 'claude-opus-4-7',
      embeddingsRouter: embedderMock(),
      reloj: RELOJ_FIJO,
      k: 2,
    });
    expect(r.chunksConsultados).toContain('c-ic');
    expect(r.parrafos[0]?.referencias[0]?.chunkId).toBe('c-ic');
    expect(r.confianza).toBe('alta');
  });

  it('evita chunks evaluativos si la pregunta no pide ejercicios o soluciones', async () => {
    const r = await responderPregunta({
      pregunta: { texto: '¿Qué es alfa?', asignaturaId: 'curso-001' },
      chunks: [CHUNK_ENTRENAMIENTO, CHUNK_A, CHUNK_B],
      driverLlm: driverConRespuestas([
        jsonRespuestaForo([
          {
            texto: 'Alfa se explica desde el bloque docente.',
            referencias: [
              {
                chunkId: CHUNK_A.id,
                fragmentoLiteral: 'El concepto alfa es fundamental.',
              },
            ],
          },
        ]),
      ]),
      modelo: 'claude-opus-4-7',
      embeddingsRouter: embedderMock(),
      reloj: RELOJ_FIJO,
      k: 3,
    });
    expect(r.chunksConsultados).not.toContain(CHUNK_ENTRENAMIENTO.id);
  });

  it('recupera 16 chunks por defecto y permite subir tokens de salida', async () => {
    const chunks: ChunkContexto[] = Array.from({ length: 20 }, (_, i) => ({
      id: `c-extra-${String(i + 1).padStart(2, '0')}`,
      texto: `Alfa aparece en el bloque ${String(i + 1)}. Beta acompaña a alfa.`,
      pagina: i + 1,
    }));
    const primero = chunks[0];
    if (primero === undefined) throw new Error('fixture inválida');
    const drv = driverConRespuestas([
      jsonRespuestaForo([
        {
          texto: 'Alfa aparece en el material recuperado.',
          referencias: [
            {
              chunkId: primero.id,
              fragmentoLiteral: 'Alfa aparece en el bloque 1.',
            },
          ],
        },
      ]),
    ]);
    const r = await responderPregunta({
      pregunta: { texto: 'Resume alfa', asignaturaId: 'curso-001' },
      chunks,
      driverLlm: drv,
      modelo: 'claude-opus-4-7',
      embeddingsRouter: embedderMock(),
      reloj: RELOJ_FIJO,
      maxTokensSalida: 8192,
    });
    expect(r.chunksConsultados).toHaveLength(16);
    expect(drv.invocaciones[0]?.maxTokens).toBe(8192);
  });
});

// ---------------------------------------------------------------------
// Argumentos inválidos
// ---------------------------------------------------------------------

describe('responderPregunta — argumentos inválidos', () => {
  it('pregunta vacía → FORUM_PREGUNTA_VACIA', async () => {
    try {
      await responderPregunta({
        pregunta: { texto: '   ', asignaturaId: 'curso-001' },
        chunks: [CHUNK_A],
        driverLlm: driverConRespuestas(['{}']),
        modelo: 'claude-opus-4-7',
        embeddingsRouter: embedderMock(),
        reloj: RELOJ_FIJO,
      });
      throw new Error('debió fallar');
    } catch (e: unknown) {
      if (!esErrorTipado(e)) throw e;
      expect(e.codigo).toBe(CODIGOS_ERROR.FORUM_PREGUNTA_VACIA);
    }
  });

  it('chunks vacíos → FORUM_CHUNKS_VACIOS', async () => {
    try {
      await responderPregunta({
        pregunta: { texto: '¿alfa?', asignaturaId: 'curso-001' },
        chunks: [],
        driverLlm: driverConRespuestas(['{}']),
        modelo: 'claude-opus-4-7',
        embeddingsRouter: embedderMock(),
        reloj: RELOJ_FIJO,
      });
      throw new Error('debió fallar');
    } catch (e: unknown) {
      if (!esErrorTipado(e)) throw e;
      expect(e.codigo).toBe(CODIGOS_ERROR.FORUM_CHUNKS_VACIOS);
    }
  });
});

// ---------------------------------------------------------------------
// Defensa anti-alucinación: FORUM_CITA_NO_VERIFICABLE
// ---------------------------------------------------------------------

describe('responderPregunta — defensa anti-alucinación', () => {
  it('cita inventada en ambos intentos → referencia omitida + advertencia en `advertencias`', async () => {
    const inventado = 'Alfa fue introducido por Knuth en 1968.';
    const drv = driverConRespuestas([
      jsonRespuestaForo([
        {
          texto: 'Alfa es muy antiguo.',
          referencias: [{ chunkId: 'c-001', fragmentoLiteral: inventado }],
        },
      ]),
      jsonRespuestaForo([
        {
          texto: 'Alfa es muy antiguo.',
          referencias: [{ chunkId: 'c-001', fragmentoLiteral: inventado }],
        },
      ]),
    ]);
    const r = await responderPregunta({
      pregunta: { texto: '¿Quién creó alfa?', asignaturaId: 'curso-001' },
      chunks: [CHUNK_A, CHUNK_B],
      driverLlm: drv,
      modelo: 'claude-opus-4-7',
      embeddingsRouter: embedderMock(),
      reloj: RELOJ_FIJO,
    });
    // Todas las referencias del modelo caen, pero el forero repara con
    // citas deterministas exactas y mantiene advertencias de revisión.
    expect(r.parrafos[0]?.confianza).toBe('media');
    expect(r.parrafos[0]?.referencias[0]?.fragmentoLiteral).toContain('El concepto alfa');
    expect(r.confianza).toBe('media');
    expect(r.advertencias.some((a) => a.includes(CODIGOS_ERROR.FORUM_CITA_NO_VERIFICABLE))).toBe(
      true,
    );
    expect(r.advertencias.some((a) => a.includes('FORUM_CITA_REPARADA'))).toBe(true);
  });

  it('cita inventada al primer intento, válida al segundo → referencia recuperada sin advertencia', async () => {
    const inventado = 'Alfa fue inventado en 1968.';
    const valido = 'El concepto alfa es fundamental.';
    const drv = driverConRespuestas([
      jsonRespuestaForo([
        {
          texto: 'Alfa es fundamental.',
          referencias: [{ chunkId: 'c-001', fragmentoLiteral: inventado }],
        },
      ]),
      jsonRespuestaForo([
        {
          texto: 'Alfa es fundamental.',
          referencias: [{ chunkId: 'c-001', fragmentoLiteral: valido }],
        },
      ]),
    ]);
    const r = await responderPregunta({
      pregunta: { texto: '¿Qué es alfa?', asignaturaId: 'curso-001' },
      chunks: [CHUNK_A],
      driverLlm: drv,
      modelo: 'claude-opus-4-7',
      embeddingsRouter: embedderMock(),
      reloj: RELOJ_FIJO,
    });
    expect(r.parrafos[0]?.referencias).toHaveLength(1);
    expect(r.parrafos[0]?.referencias[0]?.fragmentoLiteral).toBe(valido);
    expect(r.parrafos[0]?.confianza).toBe('alta');
    expect(r.advertencias).toEqual([]);
  });

  it('cita literal pero recortada al inicio del chunk → reintenta y exige recorte legible', async () => {
    const chunkPartido: ChunkContexto = {
      id: 'c-partido',
      texto: 'lfa es fundamental. Otra frase completa de alfa sirve como evidencia.',
      pagina: 4,
    };
    const recorteFeo = 'lfa es fundamental.';
    const valido = 'Otra frase completa de alfa sirve como evidencia.';
    const drv = driverConRespuestas([
      jsonRespuestaForo([
        {
          texto: 'Alfa es fundamental.',
          referencias: [{ chunkId: 'c-partido', fragmentoLiteral: recorteFeo }],
        },
      ]),
      jsonRespuestaForo([
        {
          texto: 'Alfa es fundamental.',
          referencias: [{ chunkId: 'c-partido', fragmentoLiteral: valido }],
        },
      ]),
    ]);
    const r = await responderPregunta({
      pregunta: { texto: '¿Qué es alfa?', asignaturaId: 'curso-001' },
      chunks: [chunkPartido],
      driverLlm: drv,
      modelo: 'claude-opus-4-7',
      embeddingsRouter: embedderMock(),
      reloj: RELOJ_FIJO,
    });

    expect(r.parrafos[0]?.referencias[0]?.fragmentoLiteral).toBe(valido);
    expect(r.parrafos[0]?.confianza).toBe('alta');
    expect(r.advertencias).toEqual([]);
    expect(drv.invocaciones).toHaveLength(2);
  });

  it('chunkId desconocido → referencia omitida con advertencia', async () => {
    const drv = driverConRespuestas([
      jsonRespuestaForo([
        {
          texto: 'Algo.',
          referencias: [{ chunkId: 'c-999', fragmentoLiteral: 'El concepto alfa es fundamental.' }],
        },
      ]),
      jsonRespuestaForo([
        {
          texto: 'Algo.',
          referencias: [{ chunkId: 'c-999', fragmentoLiteral: 'El concepto alfa es fundamental.' }],
        },
      ]),
    ]);
    const r = await responderPregunta({
      pregunta: { texto: '¿alfa?', asignaturaId: 'curso-001' },
      chunks: [CHUNK_A],
      driverLlm: drv,
      modelo: 'claude-opus-4-7',
      embeddingsRouter: embedderMock(),
      reloj: RELOJ_FIJO,
    });
    expect(r.parrafos[0]?.referencias[0]?.chunkId).toBe('c-001');
    expect(r.parrafos[0]?.confianza).toBe('media');
    expect(r.advertencias.some((a) => a.includes('FORUM_CITA_REPARADA'))).toBe(true);
  });
});

// ---------------------------------------------------------------------
// Confianza global
// ---------------------------------------------------------------------

describe('responderPregunta — confianza global', () => {
  it('2 párrafos: uno con confianza alta + uno sin evidencia → confianza global media', async () => {
    const drv = driverConRespuestas([
      jsonRespuestaForo([
        {
          texto: 'Alfa es fundamental.',
          referencias: [{ chunkId: 'c-001', fragmentoLiteral: 'El concepto alfa es fundamental.' }],
        },
        {
          texto: 'Alfa fue creado en 1968 por Knuth.',
          referencias: [{ chunkId: 'c-001', fragmentoLiteral: 'INVENTADO Y FUERA DEL CHUNK' }],
        },
      ]),
      // Reintento del LLM (no se invocará si el primer párrafo OK ya cubre).
      jsonRespuestaForo([
        {
          texto: 'Alfa es fundamental.',
          referencias: [{ chunkId: 'c-001', fragmentoLiteral: 'El concepto alfa es fundamental.' }],
        },
        {
          texto: 'Alfa fue creado en 1968 por Knuth.',
          referencias: [{ chunkId: 'c-001', fragmentoLiteral: 'INVENTADO Y FUERA DEL CHUNK' }],
        },
      ]),
    ]);
    const r = await responderPregunta({
      pregunta: { texto: 'Háblame de alfa', asignaturaId: 'curso-001' },
      chunks: [CHUNK_A, CHUNK_B],
      driverLlm: drv,
      modelo: 'claude-opus-4-7',
      embeddingsRouter: embedderMock(),
      reloj: RELOJ_FIJO,
    });
    expect(r.parrafos).toHaveLength(2);
    expect(r.parrafos[0]?.confianza).toBe('alta');
    expect(r.parrafos[1]?.confianza).toBe('media');
    // Global: 1 de 2 referencias del JSON original verificadas → 50 %
    // → confianza media. Si el cálculo da 50 % exacto, el corte ≥ 50
    // implica "media".
    expect(r.confianza).toBe('media');
  });

  it('1 párrafo, 3 referencias: 1 verificable + 2 omitidas → confianza baja en el párrafo', async () => {
    const drv = driverConRespuestas([
      jsonRespuestaForo([
        {
          texto: 'Sobre alfa.',
          referencias: [
            { chunkId: 'c-001', fragmentoLiteral: 'El concepto alfa es fundamental.' },
            { chunkId: 'c-001', fragmentoLiteral: 'inventado uno' },
            { chunkId: 'c-001', fragmentoLiteral: 'inventado dos' },
          ],
        },
      ]),
      jsonRespuestaForo([
        {
          texto: 'Sobre alfa.',
          referencias: [
            { chunkId: 'c-001', fragmentoLiteral: 'El concepto alfa es fundamental.' },
            { chunkId: 'c-001', fragmentoLiteral: 'inventado uno' },
            { chunkId: 'c-001', fragmentoLiteral: 'inventado dos' },
          ],
        },
      ]),
    ]);
    const r = await responderPregunta({
      pregunta: { texto: 'alfa', asignaturaId: 'curso-001' },
      chunks: [CHUNK_A],
      driverLlm: drv,
      modelo: 'claude-opus-4-7',
      embeddingsRouter: embedderMock(),
      reloj: RELOJ_FIJO,
    });
    expect(r.parrafos[0]?.referencias).toHaveLength(1);
    // 1 de 3 = 33 % → confianza baja del párrafo.
    expect(r.parrafos[0]?.confianza).toBe('baja');
  });
});

// ---------------------------------------------------------------------
// JSON inválido / driver lanza
// ---------------------------------------------------------------------

describe('responderPregunta — robustez', () => {
  it('JSON inválido en ambos intentos → respuesta extractiva degradada con advertencia', async () => {
    const drv = driverConRespuestas(['no es JSON', 'tampoco JSON']);
    const r = await responderPregunta({
      pregunta: { texto: '¿alfa?', asignaturaId: 'curso-001' },
      chunks: [CHUNK_A],
      driverLlm: drv,
      modelo: 'claude-opus-4-7',
      embeddingsRouter: embedderMock(),
      reloj: RELOJ_FIJO,
    });
    expect(r.parrafos).toHaveLength(1);
    expect(r.parrafos[0]?.referencias[0]?.fragmentoLiteral).toBe(CHUNK_A.texto);
    expect(r.advertencias.some((a) => a.includes(CODIGOS_ERROR.FORUM_LLM_JSON_INVALIDO))).toBe(
      true,
    );
  });

  it('driver LLM lanza → respuesta extractiva degradada con causaTipo', async () => {
    const r = await responderPregunta({
      pregunta: { texto: '¿alfa?', asignaturaId: 'curso-001' },
      chunks: [CHUNK_A],
      driverLlm: driverLanzando(),
      modelo: 'claude-opus-4-7',
      embeddingsRouter: embedderMock(),
      reloj: RELOJ_FIJO,
    });
    expect(r.parrafos).toHaveLength(1);
    expect(r.advertencias.join('\n')).toContain('causaTipo=Error');
  });

  it('LLM devuelve parrafos: [] → respuesta con confianza sin_evidencia (no lanza)', async () => {
    const drv = driverConRespuestas([jsonRespuestaForo([])]);
    const r = await responderPregunta({
      pregunta: { texto: '¿alfa?', asignaturaId: 'curso-001' },
      chunks: [CHUNK_A],
      driverLlm: drv,
      modelo: 'claude-opus-4-7',
      embeddingsRouter: embedderMock(),
      reloj: RELOJ_FIJO,
    });
    expect(r.parrafos).toEqual([]);
    expect(r.confianza).toBe('sin_evidencia');
    expect(r.advertencias.some((a) => a.includes(CODIGOS_ERROR.FORUM_SIN_EVIDENCIA))).toBe(true);
  });
});
