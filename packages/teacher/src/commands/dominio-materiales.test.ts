/**
 * Tests del dominio de materiales — reintento correctivo en caso y
 * artefactos por tema (backlog de la auditoría de packs 2026-06).
 */
import type { ChunkParaGeneracion } from '@uni-686f6c61/teacher-kb';
import type { ChatArgs, DriverLLM, RespuestaLLM } from '@uni-686f6c61/teacher-llm-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { generarCasoDocenteConLlm } from './dominio-materiales.js';

const CHUNKS: ReadonlyArray<ChunkParaGeneracion> = [
  {
    id: 'c-t7-1',
    texto:
      '7.2. Fundamentos de las pruebas software. Las pruebas son un elemento crítico para garantizar la calidad.',
    contentType: 'text',
    pagina: 9,
    fuenteTitulo: 'Tema 7. Verificacion y validacion de software',
    parrafoInicio: 1,
    parrafoFin: 1,
  },
];

function casoConPreguntas(n: number): string {
  const preguntas = Array.from(
    { length: n },
    (_, i) => `${String(i + 1)}. ¿Pregunta abierta número ${String(i + 1)} sobre el dilema?`,
  ).join('\n');
  return [
    '# Caso docente: Tema 7',
    '## Ficha del caso',
    'Caso de actualidad sobre verificación.',
    '## Situación',
    'Una empresa libera software sin pruebas de regresión.',
    '## Evidencias para discutir',
    'Los fallos llegan a producción.',
    '## Dilema',
    'Velocidad frente a calidad.',
    '## Preguntas abiertas',
    preguntas,
    '## Notas para el profesor',
    'Moderar el debate.',
  ].join('\n');
}

describe('generarCasoDocenteConLlm con reintento correctivo', () => {
  beforeEach(() => {
    // Aislar el reintento: sin evaluación de calidad (tiene sus tests).
    vi.stubEnv('TEACHER_SIN_CALIDAD', '1');
  });
  afterEach(() => {
    vi.unstubAllEnvs();
  });
  it('reintenta una vez con el motivo cuando el modelo se excede de preguntas', async () => {
    const prompts: string[] = [];
    let llamadas = 0;
    const driver: DriverLLM = {
      proveedor: 'openai',
      async chat(args: ChatArgs): Promise<RespuestaLLM> {
        llamadas++;
        prompts.push(args.mensajes.map((m) => m.contenido).join('\n'));
        return {
          texto: llamadas === 1 ? casoConPreguntas(11) : casoConPreguntas(5),
          tokensEntrada: 10,
          tokensSalida: 20,
          modeloUsado: args.modelo,
          proveedor: 'openai',
        };
      },
    };

    const md = await generarCasoDocenteConLlm({
      tema: 'Tema 7',
      asignaturaId: 'isw-101',
      chunks: CHUNKS,
      referencias: [],
      driver,
      modelo: 'modelo-test',
      idiomaSalida: 'es',
      maxTokensSalida: 4096,
      timeoutMs: 30_000,
    });

    expect(llamadas).toBe(2);
    expect(prompts[1]).toContain('CORRECCIÓN OBLIGATORIA');
    expect(prompts[1]).toContain('4-6 preguntas');
    expect(md).toContain('# Caso docente: Tema 7');
  });

  it('si el reintento también se excede, propaga el motivo', async () => {
    const driver: DriverLLM = {
      proveedor: 'openai',
      async chat(args: ChatArgs): Promise<RespuestaLLM> {
        return {
          texto: casoConPreguntas(11),
          tokensEntrada: 10,
          tokensSalida: 20,
          modeloUsado: args.modelo,
          proveedor: 'openai',
        };
      },
    };

    await expect(
      generarCasoDocenteConLlm({
        tema: 'Tema 7',
        asignaturaId: 'isw-101',
        chunks: CHUNKS,
        referencias: [],
        driver,
        modelo: 'modelo-test',
        idiomaSalida: 'es',
        maxTokensSalida: 4096,
        timeoutMs: 30_000,
      }),
    ).rejects.toThrow(/4-6 preguntas/u);
  });
});

describe('contarPreguntasSimulador con formatos de distintos modelos', () => {
  it('cuenta preguntas en negrita estilo Claude (**1.** ...)', async () => {
    const { contarPreguntasSimulador } = await import('./dominio-materiales.js');
    const md = [
      '# Simulador: Tema 7',
      '## 10 preguntas que deberías saber contestar',
      ...Array.from(
        { length: 10 },
        (_, i) => `**${String(i + 1)}.** ¿Pregunta número ${String(i + 1)}?`,
      ),
      '## Guía de respuesta esperada',
    ].join('\n');
    expect(contarPreguntasSimulador(md)).toBe(10);
  });

  it('cuenta preguntas multilínea (número en una línea, interrogación en la siguiente)', async () => {
    const { contarPreguntasSimulador } = await import('./dominio-materiales.js');
    const preguntas = Array.from(
      { length: 10 },
      (_, i) =>
        `${String(i + 1)}. **Aplicación práctica:**\n   ¿Cómo aplicarías el concepto ${String(i + 1)}?`,
    ).join('\n');
    const md = `# Simulador\n## 10 preguntas que deberías saber contestar\n${preguntas}\n## Guía`;
    expect(contarPreguntasSimulador(md)).toBe(10);
  });
});

describe('contarPreguntasSimulador con formato P-numerado de Claude', () => {
  it('cuenta preguntas estilo **P1 (Definición).** capturado de claude-opus-4-7', async () => {
    const { contarPreguntasSimulador } = await import('./dominio-materiales.js');
    const categorias = [
      'Definición',
      'Comparación',
      'Aplicación',
      'Razonamiento',
      'Detección de errores',
      'Definición',
      'Aplicación',
      'Comparación',
      'Razonamiento',
      'Aplicación',
    ];
    const preguntas = categorias
      .map(
        (cat, i) =>
          `**P${String(i + 1)} (${cat}).** ¿Pregunta de ${cat.toLowerCase()} número ${String(i + 1)}?`,
      )
      .join('\n\n');
    const md = `# Simulador: Tema 7\n## 10 preguntas que deberías saber contestar\n\n${preguntas}\n\n## Guía de respuesta esperada`;
    expect(contarPreguntasSimulador(md)).toBe(10);
  });
});

describe('validarArtefactoTemaLlm con tablas inconsistentes', () => {
  it('rechaza con motivo cuando una tabla mezcla número de columnas', async () => {
    const { validarArtefactoTemaLlm, ESPEC_MATRIZ_COMPETENCIAS } = await import(
      './dominio-materiales.js'
    );
    const md = [
      '# Matriz de competencias: Tema 7',
      '## Matriz',
      '| RA | Actividad | Evidencia | Criterio | Peso | Nivel | Extra |',
      '|---|---|---|---|---|---|---|',
      '| RA1 | Lab | Informe | C1 | 20% | Medio |',
      '| RA2 | Test | Examen | C2 | 30% | Alto |',
    ].join('\n');
    expect(() => validarArtefactoTemaLlm(ESPEC_MATRIZ_COMPETENCIAS, md, 5, [], [])).toThrow(
      /columnas/u,
    );
  });

  it('acepta tablas con columnas consistentes', async () => {
    const { validarArtefactoTemaLlm, ESPEC_MATRIZ_COMPETENCIAS } = await import(
      './dominio-materiales.js'
    );
    const md = [
      '# Matriz de competencias: Tema 7',
      '## Matriz',
      '| RA | Actividad | Evidencia |',
      '|---|---|---|',
      '| RA1 | Lab | Informe |',
      '| RA2 | Test | Examen |',
    ].join('\n');
    expect(() => validarArtefactoTemaLlm(ESPEC_MATRIZ_COMPETENCIAS, md, 5, [], [])).not.toThrow();
  });
});

describe('contarPreguntasAbiertasCaso con preguntas compuestas', () => {
  it('una pregunta numerada con dos interrogaciones cuenta como UNA pregunta', async () => {
    const { contarPreguntasAbiertasCaso } = await import('./dominio-materiales.js');
    const md = [
      '## Preguntas abiertas',
      '1. ¿Qué decisión tomarías? ¿Con qué criterio la defenderías?',
      '2. ¿Qué riesgos ves?',
      '3. ¿Cómo lo medirías? ¿Qué umbral usarías?',
      '4. ¿Quién debe decidir?',
      '5. ¿Qué harías distinto?',
      '## Notas',
    ].join('\n');
    expect(contarPreguntasAbiertasCaso(md)).toBe(5);
  });
});
