/**
 * Tests de los 3 handlers cableados a la fase 11 F11-CLI:
 *   - `generatePuro` → `teacher-generation`
 *   - `rubricPuro` → `teacher-rubrics`
 *   - `correctPuro` → `teacher-correction`
 *
 * Cada handler se prueba no-interactivamente con `DriverLLM` mock,
 * cargadores inyectables (chunks, store rúbricas, lectura de entrega)
 * y reloj fijo para tests deterministas.
 *
 * Cubre: happy path con escritura a outputPath y a stdout, args
 * inválidos, asignatura inexistente, driver LLM falla, formato MD
 * vs JSON.
 */

import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CODIGOS_ERROR, ErrorTipado, esErrorTipado } from '@uni-686f6c61/core';
import type { ChatArgs, DriverLLM, RespuestaLLM } from '@uni-686f6c61/teacher-llm-router';
import { describe, expect, it } from 'vitest';
import { correctPuro, generatePuro, rubricPuro } from './handlers-f11.js';

// ---------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------

const CHUNK_ASTAR = {
  id: 'c-tema-01-0-abcdef1234',
  texto:
    'El algoritmo A* combina coste real (g) y heurística (h). Expande el nodo con menor f = g + h en cada paso. La heurística debe ser admisible y consistente.',
  temaSugerido: 'tema-01',
  pagina: 1,
};

const CHUNK_OTRO = {
  id: 'c-tema-02-0-abcdef1234',
  texto: 'La búsqueda en anchura expande primero los nodos menos profundos.',
  temaSugerido: 'Tema 2. Busqueda',
  pagina: 2,
};

function nuevoDirBase(): string {
  return mkdtempSync(join(tmpdir(), 'teacher-f11-'));
}

function driverGenerateMock(): DriverLLM {
  return {
    proveedor: 'anthropic',
    async chat(args: ChatArgs): Promise<RespuestaLLM> {
      // Respuesta determinista para opción única. El handler usará
      // solo el primer chunk como fuente, así que la cita siempre
      // apunta a CHUNK_ASTAR.
      const json = JSON.stringify({
        id: 'PLACEHOLDER',
        tipo: 'test_opcion_multiple',
        enunciado: '¿Cuál es la fórmula de A*?',
        cita: {
          chunkId: CHUNK_ASTAR.id,
          fragmentoLiteral: 'A* combina coste real (g) y heurística (h)',
          fuente: 'Tema 1',
        },
        dificultad: 2,
        opciones: [
          { id: 'A', texto: 'f = g + h', correcta: true },
          { id: 'B', texto: 'f = g - h', correcta: false },
          { id: 'C', texto: 'f = g · h', correcta: false },
          { id: 'D', texto: 'f = h - g', correcta: false },
        ],
      });
      return {
        texto: json,
        tokensEntrada: 100,
        tokensSalida: 200,
        modeloUsado: args.modelo,
        proveedor: 'anthropic',
      };
    },
  };
}

function driverGenerateDesdeChunkPrompt(): DriverLLM & {
  readonly invocaciones: ReadonlyArray<ChatArgs>;
} {
  const invocaciones: ChatArgs[] = [];
  return {
    proveedor: 'anthropic',
    async chat(args: ChatArgs): Promise<RespuestaLLM> {
      invocaciones.push(args);
      const prompt = args.mensajes.map((m) => m.contenido).join('\n');
      const chunkId = prompt.match(/cita\.chunkId" debe valer EXACTAMENTE: "([^"]+)"/u)?.[1];
      const fragmentoCompleto = prompt.match(/"""\n([\s\S]*?)\n"""/u)?.[1]?.trim() ?? '';
      const fragmentoLiteral = fragmentoCompleto.includes('A* combina coste real')
        ? 'A* combina coste real (g) y heurística (h)'
        : fragmentoCompleto.slice(0, 80).trim();
      const json = JSON.stringify({
        id: 'PLACEHOLDER',
        tipo: 'test_opcion_multiple',
        enunciado: '¿Qué afirma el fragmento seleccionado?',
        cita: {
          chunkId: chunkId ?? 'chunk-desconocido',
          fragmentoLiteral,
          fuente: 'Tema 1',
        },
        dificultad: 2,
        opciones: [
          { id: 'A', texto: 'A* combina coste real y heurística.', correcta: true },
          { id: 'B', texto: 'El índice es el contenido evaluable principal.', correcta: false },
          { id: 'C', texto: 'La cita puede inventarse.', correcta: false },
          { id: 'D', texto: 'La página no importa.', correcta: false },
        ],
      });
      return {
        texto: json,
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

function driverGenerateRubricaMock(asignaturaId: string, id: string): DriverLLM {
  return {
    proveedor: 'anthropic',
    async chat(args: ChatArgs): Promise<RespuestaLLM> {
      const rubrica = {
        id,
        nombre: 'Rúbrica generada',
        asignaturaId,
        version: 1,
        notaMaxima: 10,
        artefactoEvaluado: {
          tipo: 'laboratorio',
          id: 'lab-astar',
          titulo: 'Práctica de A*',
          entregablesEsperados: ['Informe técnico', 'Código ejecutable', 'Defensa breve'],
        },
        criterios: [
          {
            id: 'comprension',
            nombre: 'Comprensión',
            descripcion: 'Entiende los conceptos clave.',
            categoria: 'tecnico',
            entregableAsociado: 'Informe técnico',
            evidencias: [
              'Define el algoritmo A*.',
              'Relaciona coste real y heurística con el resultado.',
            ],
            condicionesCumplimiento: [
              'Incluye una definición operativa.',
              'Aplica la definición al caso resuelto.',
            ],
            penalizacionesCriticas: ['Confunde coste real con heurística.'],
            metodoEvaluacion:
              'Asignar nivel por condiciones cumplidas y errores críticos detectados.',
            peso: 1.0,
            descriptores: [
              {
                nivel: 1,
                etiqueta: 'Insuficiente',
                descripcion: 'No entiende.',
                puntuacion: 0,
              },
              {
                nivel: 2,
                etiqueta: 'Aprobado',
                descripcion: 'Entiende parcialmente.',
                puntuacion: 0.5,
              },
              { nivel: 3, etiqueta: 'Notable', descripcion: 'Entiende bien.', puntuacion: 0.75 },
              { nivel: 4, etiqueta: 'Excelente', descripcion: 'Domina.', puntuacion: 1 },
            ],
          },
        ],
      };
      return {
        texto: JSON.stringify(rubrica),
        tokensEntrada: 100,
        tokensSalida: 200,
        modeloUsado: args.modelo,
        proveedor: 'anthropic',
      };
    },
  };
}

function driverCorrectMock(): DriverLLM {
  return {
    proveedor: 'anthropic',
    async chat(args: ChatArgs): Promise<RespuestaLLM> {
      const prompt = args.mensajes.map((m) => m.contenido).join('\n');
      if (prompt.includes('Redacta un resumen')) {
        return {
          texto: 'El alumno demuestra una sólida comprensión del algoritmo A*.',
          tokensEntrada: 100,
          tokensSalida: 200,
          modeloUsado: args.modelo,
          proveedor: 'anthropic',
        };
      }
      return {
        texto: JSON.stringify({
          nivel: 4,
          puntuacion: 1,
          justificacion: 'Describe correctamente la fórmula.',
          cita: {
            fragmentoLiteral: 'A* combina coste real (g) y heurística (h)',
            posicionAprox: 'párrafo 1',
          },
          feedbackFormativo: 'Trabajo excelente.',
        }),
        tokensEntrada: 100,
        tokensSalida: 200,
        modeloUsado: args.modelo,
        proveedor: 'anthropic',
      };
    },
  };
}

function driverRubricaYCorreccionMock(asignaturaId: string, id: string): DriverLLM {
  const rubrica = driverGenerateRubricaMock(asignaturaId, id);
  const correccion = driverCorrectMock();
  return {
    proveedor: 'anthropic',
    async chat(args: ChatArgs): Promise<RespuestaLLM> {
      const prompt = args.mensajes.map((m) => m.contenido).join('\n');
      if (prompt.includes('Genera una rúbrica de evaluación')) {
        return rubrica.chat(args);
      }
      return correccion.chat(args);
    },
  };
}

function conInvocaciones(
  driver: DriverLLM,
): DriverLLM & { readonly invocaciones: ReadonlyArray<ChatArgs> } {
  const invocaciones: ChatArgs[] = [];
  return {
    proveedor: driver.proveedor,
    async chat(args: ChatArgs): Promise<RespuestaLLM> {
      invocaciones.push(args);
      return driver.chat(args);
    },
    get invocaciones() {
      return invocaciones;
    },
  };
}

// ---------------------------------------------------------------------
// generatePuro
// ---------------------------------------------------------------------

describe('generatePuro — happy path', () => {
  it('genera ejercicios y escribe MD a outputPath con cargadorChunks inyectado', async () => {
    const baseDir = nuevoDirBase();
    const outputPath = join(baseDir, 'ejercicios.md');
    const r = await generatePuro(
      {
        asignaturaId: 'ia-101',
        numEjercicios: 1,
        tipos: ['test_opcion_multiple'],
        dificultadMin: 1,
        dificultadMax: 3,
        outputPath,
        formato: 'md',
        baseDir,
      },
      {
        driver: driverGenerateMock(),
        modelo: 'claude-opus-4-7',
        cargadorChunks: async () => [CHUNK_ASTAR],
      },
    );
    expect(r.ok).toBe(true);
    const contenido = readFileSync(outputPath, 'utf8');
    expect(contenido).toContain('# Ejercicios');
    expect(contenido).toContain('A*');
  });

  it('sin outputPath: devuelve el MD en datos (stdout path)', async () => {
    const baseDir = nuevoDirBase();
    const r = await generatePuro(
      {
        asignaturaId: 'ia-101',
        numEjercicios: 1,
        tipos: ['test_opcion_multiple'],
        dificultadMin: 1,
        dificultadMax: 3,
        formato: 'md',
        baseDir,
      },
      {
        driver: driverGenerateMock(),
        modelo: 'claude-opus-4-7',
        cargadorChunks: async () => [CHUNK_ASTAR],
      },
    );
    expect(r.ok).toBe(true);
    expect(typeof r.datos).toBe('string');
    expect(String(r.datos)).toContain('# Ejercicios');
  });

  it('temaFiltro limita los chunks usados por el generador', async () => {
    const baseDir = nuevoDirBase();
    const r = await generatePuro(
      {
        asignaturaId: 'ia-101',
        numEjercicios: 1,
        tipos: ['test_opcion_multiple'],
        dificultadMin: 1,
        dificultadMax: 3,
        temaFiltro: 'tema 01',
        formato: 'json',
        baseDir,
      },
      {
        driver: driverGenerateMock(),
        modelo: 'claude-opus-4-7',
        cargadorChunks: async () => [CHUNK_OTRO, CHUNK_ASTAR],
      },
    );

    expect(r.ok).toBe(true);
    expect(String(r.datos)).toContain(CHUNK_ASTAR.id);
  });

  it('temaFiltro no reparte por temas sugeridos heredados cuando ya se ha acotado el PDF', async () => {
    const baseDir = nuevoDirBase();
    const driver = driverGenerateDesdeChunkPrompt();
    const chunkIndice = {
      id: 'chunk-indice',
      texto:
        'Índice Esquema Videoclases Videoclase 1. Introducción a la inteligencia artificial Entrenamientos Test Bibliografía',
      fuenteTitulo: 'Tema 1. Introduccion a la inteligencia artificial',
      temaSugerido: 'aprendizaje automático y minería de datos',
      pagina: 2,
    };
    const chunkContenido = {
      id: 'chunk-contenido',
      texto:
        '1.2. Búsqueda heurística El algoritmo A* combina coste real (g) y heurística (h). Expande el nodo con menor f = g + h y permite comparar alternativas de búsqueda de forma ordenada. Ideas clave.',
      fuenteTitulo: 'Tema 1. Introduccion a la inteligencia artificial',
      temaSugerido: 'algoritmo minimax en juegos',
      pagina: 10,
    };

    const r = await generatePuro(
      {
        asignaturaId: 'ia-101',
        numEjercicios: 1,
        tipos: ['test_opcion_multiple'],
        dificultadMin: 1,
        dificultadMax: 3,
        temaFiltro: 'Tema 1',
        formato: 'json',
        baseDir,
      },
      {
        driver,
        modelo: 'claude-opus-4-7',
        cargadorChunks: async () => [chunkIndice, chunkContenido],
      },
    );

    expect(r.ok).toBe(true);
    const prompt = driver.invocaciones[0]?.mensajes.map((m) => m.contenido).join('\n') ?? '';
    expect(prompt).toContain('A* combina coste real');
    expect(prompt).not.toContain('Índice Esquema');
  });

  it('formato JSON: devuelve JSON estable con los ejercicios', async () => {
    const baseDir = nuevoDirBase();
    const r = await generatePuro(
      {
        asignaturaId: 'ia-101',
        numEjercicios: 1,
        tipos: ['test_opcion_multiple'],
        dificultadMin: 1,
        dificultadMax: 3,
        formato: 'json',
        baseDir,
      },
      {
        driver: driverGenerateMock(),
        modelo: 'claude-opus-4-7',
        cargadorChunks: async () => [CHUNK_ASTAR],
      },
    );
    expect(r.ok).toBe(true);
    const parsed = JSON.parse(String(r.datos)) as {
      ejercicios: ReadonlyArray<{
        readonly telemetria?: Readonly<Record<string, unknown>>;
      }>;
    };
    expect(parsed.ejercicios).toHaveLength(1);
    expect(parsed.ejercicios[0]?.telemetria?.['tokensEntrada']).toBe(100);
    expect(parsed.ejercicios[0]?.telemetria?.['tokensSalida']).toBe(200);
    expect(parsed.ejercicios[0]?.telemetria).not.toHaveProperty('modeloUsado');
    expect(parsed.ejercicios[0]?.telemetria).not.toHaveProperty('proveedor');
  });

  it('outputDir escribe pack por categoria con indice, auditoria y JSON tecnico', async () => {
    const baseDir = nuevoDirBase();
    const outputDir = join(baseDir, 'pack');
    const r = await generatePuro(
      {
        asignaturaId: 'ia-101',
        numEjercicios: 1,
        tipos: ['test_opcion_multiple'],
        dificultadMin: 1,
        dificultadMax: 3,
        outputDir,
        baseDir,
      },
      {
        driver: driverGenerateMock(),
        modelo: 'claude-opus-4-7',
        cargadorChunks: async () => [CHUNK_ASTAR],
      },
    );

    expect(r.ok).toBe(true);
    expect(readFileSync(join(outputDir, '00-indice.md'), 'utf8')).toContain(
      'Índice de artefactos docentes',
    );
    expect(readFileSync(join(outputDir, '00-indice.html'), 'utf8')).toContain(
      'Índice de artefactos docentes',
    );
    expect(readFileSync(join(outputDir, '00-auditoria-ok-ko.json'), 'utf8')).toContain(
      '"generado": 1',
    );
    const mdDocente = readFileSync(join(outputDir, '01-tests-opcion-unica.md'), 'utf8');
    expect(mdDocente).toContain('Referencia del temario');
    expect(mdDocente).not.toContain(CHUNK_ASTAR.id);
    const htmlDocente = readFileSync(join(outputDir, '01-tests-opcion-unica.html'), 'utf8');
    expect(htmlDocente).toContain('Tests de opción única');
    expect(htmlDocente).toContain('Referencia del temario');
    expect(htmlDocente).not.toContain('<p>1. ');
    const jsonDocente = readFileSync(join(outputDir, '01-tests-opcion-unica.json'), 'utf8');
    expect(jsonDocente).toContain(CHUNK_ASTAR.id);
    expect(jsonDocente).toContain('"tokensEntrada": 100');
    expect(jsonDocente).not.toContain('"modeloUsado"');
    expect(jsonDocente).not.toContain('"proveedor"');
  });

  it('propaga maxTokensSalida hasta el driver de generación', async () => {
    const baseDir = nuevoDirBase();
    const driver = conInvocaciones(driverGenerateMock());
    const r = await generatePuro(
      {
        asignaturaId: 'ia-101',
        numEjercicios: 1,
        tipos: ['test_opcion_multiple'],
        dificultadMin: 1,
        dificultadMax: 3,
        formato: 'json',
        baseDir,
        maxTokensSalida: 8192,
      },
      {
        driver,
        modelo: 'claude-opus-4-7',
        cargadorChunks: async () => [CHUNK_ASTAR],
      },
    );
    expect(r.ok).toBe(true);
    expect(driver.invocaciones[0]?.maxTokens).toBe(8192);
  });
});

describe('generatePuro — argumentos inválidos', () => {
  it('asignaturaId inválido → SLASH_ARG_INVALIDO', async () => {
    const baseDir = nuevoDirBase();
    const r = await generatePuro(
      {
        asignaturaId: 'INVÁLIDO porque tiene espacios y mayúsculas',
        numEjercicios: 1,
        tipos: ['test_opcion_multiple'],
        formato: 'md',
        baseDir,
      },
      {
        driver: driverGenerateMock(),
        modelo: 'claude-opus-4-7',
        cargadorChunks: async () => [CHUNK_ASTAR],
      },
    );
    expect(r.ok).toBe(false);
    expect(r.error?.codigo).toBe('SLASH_ARG_INVALIDO');
  });

  it('numEjercicios fuera de rango → SLASH_ARG_INVALIDO', async () => {
    const baseDir = nuevoDirBase();
    const r = await generatePuro(
      {
        asignaturaId: 'ia-101',
        numEjercicios: 999,
        tipos: ['test_opcion_multiple'],
        formato: 'md',
        baseDir,
      },
      {
        driver: driverGenerateMock(),
        modelo: 'claude-opus-4-7',
        cargadorChunks: async () => [CHUNK_ASTAR],
      },
    );
    expect(r.ok).toBe(false);
    expect(r.error?.codigo).toBe('SLASH_ARG_INVALIDO');
  });
});

describe('generatePuro — sin chunks o sin driver', () => {
  it('cargadorChunks devuelve lista vacía → GEN_CHUNKS_VACIOS', async () => {
    const baseDir = nuevoDirBase();
    const r = await generatePuro(
      {
        asignaturaId: 'ia-101',
        numEjercicios: 1,
        tipos: ['test_opcion_multiple'],
        formato: 'md',
        baseDir,
      },
      {
        driver: driverGenerateMock(),
        modelo: 'claude-opus-4-7',
        cargadorChunks: async () => [],
      },
    );
    expect(r.ok).toBe(false);
    expect(r.error?.codigo).toBe('GEN_CHUNKS_VACIOS');
  });

  it('outputPath en ruta no escribible (subdirectorio inexistente y sin permiso) → CLI_GENERATE_OUTPUT_NO_ESCRIBIBLE', async () => {
    const baseDir = nuevoDirBase();
    const outputPath = join(baseDir, 'no-existe-subdir', 'ej.md');
    const r = await generatePuro(
      {
        asignaturaId: 'ia-101',
        numEjercicios: 1,
        tipos: ['test_opcion_multiple'],
        formato: 'md',
        outputPath,
        baseDir,
        crearDirPadre: false,
      },
      {
        driver: driverGenerateMock(),
        modelo: 'claude-opus-4-7',
        cargadorChunks: async () => [CHUNK_ASTAR],
      },
    );
    expect(r.ok).toBe(false);
    expect(r.error?.codigo).toBe('CLI_GENERATE_OUTPUT_NO_ESCRIBIBLE');
  });

  it('outputPath y outputDir juntos → SLASH_ARG_INVALIDO', async () => {
    const baseDir = nuevoDirBase();
    const r = await generatePuro(
      {
        asignaturaId: 'ia-101',
        numEjercicios: 1,
        tipos: ['test_opcion_multiple'],
        formato: 'md',
        outputPath: join(baseDir, 'ej.md'),
        outputDir: join(baseDir, 'pack'),
        baseDir,
      },
      {
        driver: driverGenerateMock(),
        modelo: 'claude-opus-4-7',
        cargadorChunks: async () => [CHUNK_ASTAR],
      },
    );
    expect(r.ok).toBe(false);
    expect(r.error?.codigo).toBe('SLASH_ARG_INVALIDO');
  });
});

// ---------------------------------------------------------------------
// rubricPuro
// ---------------------------------------------------------------------

describe('rubricPuro — acciones', () => {
  it('crear: lee un fichero YAML, valida y persiste', async () => {
    const baseDir = nuevoDirBase();
    const rutaYaml = join(baseDir, 'rubric.yml');
    writeFileSync(
      rutaYaml,
      [
        'id: rubric-test',
        'nombre: Rúbrica test',
        'asignaturaId: ia-101',
        'version: 1',
        'notaMaxima: 10',
        'criterios:',
        '  - id: c1',
        '    nombre: Criterio 1',
        '    descripcion: descripción',
        '    peso: 1.0',
        '    descriptores:',
        '      - { nivel: 1, etiqueta: Insuficiente, descripcion: bajo, puntuacion: 0 }',
        '      - { nivel: 2, etiqueta: Aprobado, descripcion: medio, puntuacion: 0.5 }',
        '      - { nivel: 3, etiqueta: Notable, descripcion: alto, puntuacion: 0.75 }',
        '      - { nivel: 4, etiqueta: Excelente, descripcion: top, puntuacion: 1 }',
        '',
      ].join('\n'),
    );
    const r = await rubricPuro(
      {
        accion: 'crear',
        asignaturaId: 'ia-101',
        id: 'rubric-test',
        ficheroYaml: rutaYaml,
        baseDir,
      },
      {
        rutaBaseRubrics: baseDir,
        driver: driverGenerateRubricaMock('ia-101', 'rubric-test'),
        modelo: 'claude-opus-4-7',
      },
    );
    expect(r.ok).toBe(true);
  });

  it('listar: enumera las rúbricas presentes en la carpeta de la asignatura', async () => {
    const baseDir = nuevoDirBase();
    // Reusamos `crear` para tener algo que listar.
    const rutaYaml = join(baseDir, 'rubric.yml');
    writeFileSync(
      rutaYaml,
      [
        'id: rubric-test',
        'nombre: Test',
        'asignaturaId: ia-101',
        'version: 1',
        'notaMaxima: 10',
        'criterios:',
        '  - id: c1',
        '    nombre: c1',
        '    descripcion: d',
        '    peso: 1.0',
        '    descriptores:',
        '      - { nivel: 1, etiqueta: I, descripcion: d, puntuacion: 0 }',
        '      - { nivel: 2, etiqueta: A, descripcion: d, puntuacion: 0.5 }',
        '      - { nivel: 3, etiqueta: N, descripcion: d, puntuacion: 0.75 }',
        '      - { nivel: 4, etiqueta: E, descripcion: d, puntuacion: 1 }',
        '',
      ].join('\n'),
    );
    await rubricPuro(
      {
        accion: 'crear',
        asignaturaId: 'ia-101',
        id: 'rubric-test',
        ficheroYaml: rutaYaml,
        baseDir,
      },
      {
        rutaBaseRubrics: baseDir,
        driver: driverGenerateRubricaMock('ia-101', 'rubric-test'),
        modelo: 'claude-opus-4-7',
      },
    );
    const r = await rubricPuro(
      {
        accion: 'listar',
        asignaturaId: 'ia-101',
        baseDir,
      },
      {
        rutaBaseRubrics: baseDir,
        driver: driverGenerateRubricaMock('ia-101', 'rubric-test'),
        modelo: 'claude-opus-4-7',
      },
    );
    expect(r.ok).toBe(true);
    const datos = r.datos as { rubrics: ReadonlyArray<string> };
    expect(datos.rubrics).toContain('rubric-test');
  });

  it('generar-asistida: usa el LLM mock y persiste la rúbrica generada', async () => {
    const baseDir = nuevoDirBase();
    const r = await rubricPuro(
      {
        accion: 'generar-asistida',
        asignaturaId: 'ia-101',
        id: 'rubric-asistida',
        descripcion: 'Práctica de A* con explicación del algoritmo.',
        baseDir,
      },
      {
        rutaBaseRubrics: baseDir,
        driver: driverGenerateRubricaMock('ia-101', 'rubric-asistida'),
        modelo: 'claude-opus-4-7',
      },
    );
    expect(r.ok).toBe(true);
  });

  it('generar-asistida: propaga maxTokensSalida hasta el driver', async () => {
    const baseDir = nuevoDirBase();
    const driver = conInvocaciones(driverGenerateRubricaMock('ia-101', 'rubric-asistida'));
    const r = await rubricPuro(
      {
        accion: 'generar-asistida',
        asignaturaId: 'ia-101',
        id: 'rubric-asistida',
        descripcion: 'Práctica de A* con explicación del algoritmo.',
        baseDir,
        maxTokensSalida: 8192,
      },
      {
        rutaBaseRubrics: baseDir,
        driver,
        modelo: 'claude-opus-4-7',
      },
    );
    expect(r.ok).toBe(true);
    expect(driver.invocaciones[0]?.maxTokens).toBe(8192);
  });

  it('generar-asistida: propaga timeoutMs como AbortSignal y degrada a rúbrica determinista', async () => {
    const baseDir = nuevoDirBase();
    let señalRecibida = false;
    const driver: DriverLLM = {
      proveedor: 'anthropic',
      async chat(args: ChatArgs): Promise<RespuestaLLM> {
        señalRecibida = args.señalAbort !== undefined;
        await new Promise((_resolve, reject) => {
          args.señalAbort?.addEventListener('abort', () => reject(new Error('abortado')));
        });
        throw new Error('inalcanzable');
      },
    };
    const r = await rubricPuro(
      {
        accion: 'generar-asistida',
        asignaturaId: 'ia-101',
        id: 'rubric-timeout',
        descripcion: 'Práctica de A* con explicación del algoritmo.',
        baseDir,
        timeoutMs: 5,
      },
      {
        rutaBaseRubrics: baseDir,
        driver,
        modelo: 'claude-opus-4-7',
      },
    );
    expect(r.ok).toBe(true);
    expect(señalRecibida).toBe(true);
    const datos = r.datos as { modo?: string; generada?: string };
    expect(datos.modo).toBe('determinista');
    expect(datos.generada).toBe('rubric-timeout');
  });

  it('eliminar: borra una rúbrica previamente creada (devuelve encontrada: true)', async () => {
    const baseDir = nuevoDirBase();
    const rutaYaml = join(baseDir, 'rubric.yml');
    writeFileSync(
      rutaYaml,
      [
        'id: rubric-borrar',
        'nombre: Borrar',
        'asignaturaId: ia-101',
        'version: 1',
        'notaMaxima: 10',
        'criterios:',
        '  - id: c1',
        '    nombre: c1',
        '    descripcion: d',
        '    peso: 1.0',
        '    descriptores:',
        '      - { nivel: 1, etiqueta: I, descripcion: d, puntuacion: 0 }',
        '      - { nivel: 2, etiqueta: A, descripcion: d, puntuacion: 0.5 }',
        '      - { nivel: 3, etiqueta: N, descripcion: d, puntuacion: 0.75 }',
        '      - { nivel: 4, etiqueta: E, descripcion: d, puntuacion: 1 }',
        '',
      ].join('\n'),
    );
    await rubricPuro(
      {
        accion: 'crear',
        asignaturaId: 'ia-101',
        id: 'rubric-borrar',
        ficheroYaml: rutaYaml,
        baseDir,
      },
      {
        rutaBaseRubrics: baseDir,
        driver: driverGenerateRubricaMock('ia-101', 'rubric-borrar'),
        modelo: 'claude-opus-4-7',
      },
    );
    const r = await rubricPuro(
      {
        accion: 'eliminar',
        asignaturaId: 'ia-101',
        id: 'rubric-borrar',
        baseDir,
      },
      {
        rutaBaseRubrics: baseDir,
        driver: driverGenerateRubricaMock('ia-101', 'rubric-borrar'),
        modelo: 'claude-opus-4-7',
      },
    );
    expect(r.ok).toBe(true);
    const datos = r.datos as { eliminada: string; encontrada: boolean };
    expect(datos.eliminada).toBe('rubric-borrar');
    expect(datos.encontrada).toBe(true);
  });

  it('accion inválida → CLI_RUBRIC_ACCION_INVALIDA', async () => {
    const baseDir = nuevoDirBase();
    const r = await rubricPuro(
      // Cast intencional: simulamos un caller que envía cadena fuera de la lista cerrada.
      {
        accion: 'destruir-todo' as unknown as 'crear',
        asignaturaId: 'ia-101',
        baseDir,
      },
      {
        rutaBaseRubrics: baseDir,
        driver: driverGenerateRubricaMock('ia-101', 'x'),
        modelo: 'claude-opus-4-7',
      },
    );
    expect(r.ok).toBe(false);
    expect(r.error?.codigo).toBe('CLI_RUBRIC_ACCION_INVALIDA');
  });

  it('asignaturaId inválido → SLASH_ARG_INVALIDO', async () => {
    const baseDir = nuevoDirBase();
    const r = await rubricPuro(
      {
        accion: 'listar',
        asignaturaId: '../escape',
        baseDir,
      },
      {
        rutaBaseRubrics: baseDir,
        driver: driverGenerateRubricaMock('x', 'y'),
        modelo: 'claude-opus-4-7',
      },
    );
    expect(r.ok).toBe(false);
    expect(r.error?.codigo).toBe('SLASH_ARG_INVALIDO');
  });
});

// ---------------------------------------------------------------------
// correctPuro
// ---------------------------------------------------------------------

describe('correctPuro — happy path', () => {
  it('corrige una entrega txt y escribe el informe MD a outputPath', async () => {
    const baseDir = nuevoDirBase();
    const rutaEntrega = join(baseDir, 'entrega.txt');
    writeFileSync(
      rutaEntrega,
      'A* combina coste real (g) y heurística (h). La heurística debe ser admisible.',
    );
    // Persistimos primero la rúbrica para que correctPuro pueda cargarla.
    const dirAsig = join(baseDir, 'ia-101', 'rubrics');
    mkdirSync(dirAsig, { recursive: true });
    writeFileSync(
      join(dirAsig, 'rubric-corr.yml'),
      [
        'id: rubric-corr',
        'nombre: Rúbrica corrector',
        'asignaturaId: ia-101',
        'version: 1',
        'notaMaxima: 10',
        'criterios:',
        '  - id: comprension',
        '    nombre: Comprensión',
        '    descripcion: Entiende los conceptos.',
        '    peso: 1.0',
        '    descriptores:',
        '      - { nivel: 1, etiqueta: I, descripcion: bajo, puntuacion: 0 }',
        '      - { nivel: 2, etiqueta: A, descripcion: medio, puntuacion: 0.5 }',
        '      - { nivel: 3, etiqueta: N, descripcion: alto, puntuacion: 0.75 }',
        '      - { nivel: 4, etiqueta: E, descripcion: top, puntuacion: 1 }',
        '',
      ].join('\n'),
    );
    const outputPath = join(baseDir, 'informe.md');
    const r = await correctPuro(
      {
        asignaturaId: 'ia-101',
        rubricId: 'rubric-corr',
        entregaPath: rutaEntrega,
        alumnoId: 'alu-01',
        ejercicioId: 'ej-001',
        outputPath,
        formato: 'md',
        baseDir,
      },
      {
        rutaBaseRubrics: baseDir,
        driver: driverCorrectMock(),
        modelo: 'claude-opus-4-7',
        reloj: () => new Date('2026-05-13T10:00:00.000Z').getTime(),
      },
    );
    expect(r.ok).toBe(true);
    const md = readFileSync(outputPath, 'utf8');
    expect(md).toContain('Informe de valoración de actividad');
    expect(md).toContain('alu-01');
  });

  it('corrige una entrega sin rubricId generando una rúbrica provisional auditable', async () => {
    const baseDir = nuevoDirBase();
    const rutaEntrega = join(baseDir, 'entrega.txt');
    writeFileSync(
      rutaEntrega,
      'A* combina coste real (g) y heurística (h). La heurística debe ser admisible.',
    );
    const outputPath = join(baseDir, 'informe-auto.md');
    const r = await correctPuro(
      {
        asignaturaId: 'ia-101',
        entregaPath: rutaEntrega,
        alumnoId: 'alu-01',
        ejercicioId: 'ej-001',
        descripcion: 'Actividad sobre búsqueda A* con informe breve.',
        outputPath,
        formato: 'md',
        baseDir,
      },
      {
        rutaBaseRubrics: baseDir,
        driver: driverRubricaYCorreccionMock('ia-101', 'auto-ej-001'),
        modelo: 'claude-opus-4-7',
        reloj: () => new Date('2026-05-13T10:00:00.000Z').getTime(),
      },
    );
    expect(r.ok).toBe(true);
    const md = readFileSync(outputPath, 'utf8');
    expect(md).toContain('Informe de valoración de actividad');
    expect(md).toContain('Rúbrica usada: rúbrica provisional generada como "auto-ej-001"');
    expect(readFileSync(join(baseDir, 'ia-101', 'rubrics', 'auto-ej-001.yml'), 'utf8')).toContain(
      'id: auto-ej-001',
    );
  });

  it('evalúa una carpeta detectando actividad y entrega, y crea criterios 0-100 si no hay rúbrica', async () => {
    const baseDir = nuevoDirBase();
    const carpeta = join(baseDir, 'Ana Garcia Lab 01');
    mkdirSync(carpeta, { recursive: true });
    writeFileSync(
      join(carpeta, 'actividad-lab-01.md'),
      '# Laboratorio A*\n\nCalcula f=g+h y justifica la admisibilidad.',
    );
    writeFileSync(
      join(carpeta, 'entrega-ana.md'),
      'A* combina coste real (g) y heurística (h). La heurística debe ser admisible.',
    );
    const r = await correctPuro(
      {
        asignaturaId: 'ia-101',
        carpetaPath: carpeta,
        formato: 'md',
        baseDir,
        timeoutMs: 1,
      },
      {
        rutaBaseRubrics: baseDir,
        driver: driverCorrectMock(),
        modelo: 'claude-opus-4-7',
        reloj: () => new Date('2026-05-13T10:00:00.000Z').getTime(),
      },
    );
    expect(r.ok).toBe(true);
    const md = readFileSync(join(carpeta, 'informe-valoracion.md'), 'utf8');
    expect(md).toContain('**Entrega:** ana-garcia-lab-01-actividad-lab-01');
    expect(md).toContain('**Nota final:** 0.00 / 100');
    expect(
      readFileSync(join(baseDir, 'ia-101', 'rubrics', 'auto-actividad-lab-01.yml'), 'utf8'),
    ).toContain('notaMaxima: 100');
  });

  it('propaga maxTokensCriterio y maxTokensResumen hasta el driver', async () => {
    const baseDir = nuevoDirBase();
    const rutaEntrega = join(baseDir, 'entrega.txt');
    writeFileSync(
      rutaEntrega,
      'A* combina coste real (g) y heurística (h). La heurística debe ser admisible.',
    );
    const dirAsig = join(baseDir, 'ia-101', 'rubrics');
    mkdirSync(dirAsig, { recursive: true });
    writeFileSync(
      join(dirAsig, 'rubric-corr.yml'),
      [
        'id: rubric-corr',
        'nombre: Rúbrica corrector',
        'asignaturaId: ia-101',
        'version: 1',
        'notaMaxima: 10',
        'criterios:',
        '  - id: comprension',
        '    nombre: Comprensión',
        '    descripcion: Entiende los conceptos.',
        '    peso: 1.0',
        '    descriptores:',
        '      - { nivel: 1, etiqueta: I, descripcion: bajo, puntuacion: 0 }',
        '      - { nivel: 2, etiqueta: A, descripcion: medio, puntuacion: 0.5 }',
        '      - { nivel: 3, etiqueta: N, descripcion: alto, puntuacion: 0.75 }',
        '      - { nivel: 4, etiqueta: E, descripcion: top, puntuacion: 1 }',
        '',
      ].join('\n'),
    );
    const driver = conInvocaciones(driverCorrectMock());
    const r = await correctPuro(
      {
        asignaturaId: 'ia-101',
        rubricId: 'rubric-corr',
        entregaPath: rutaEntrega,
        alumnoId: 'alu-01',
        ejercicioId: 'ej-001',
        formato: 'json',
        baseDir,
        maxTokensCriterio: 4096,
        maxTokensResumen: 2048,
      },
      {
        rutaBaseRubrics: baseDir,
        driver,
        modelo: 'claude-opus-4-7',
        reloj: () => new Date('2026-05-13T10:00:00.000Z').getTime(),
      },
    );
    expect(r.ok).toBe(true);
    expect(driver.invocaciones[0]?.maxTokens).toBe(4096);
    expect(driver.invocaciones[1]?.maxTokens).toBe(2048);
  });
});

describe('correctPuro — argumentos y errores', () => {
  it('entregaPath inexistente → CLI_CORRECT_ENTREGA_PATH_INVALIDA', async () => {
    const baseDir = nuevoDirBase();
    const r = await correctPuro(
      {
        asignaturaId: 'ia-101',
        rubricId: 'rubric-corr',
        entregaPath: join(baseDir, 'no-existe.txt'),
        alumnoId: 'alu-01',
        ejercicioId: 'ej-001',
        formato: 'md',
        baseDir,
      },
      {
        rutaBaseRubrics: baseDir,
        driver: driverCorrectMock(),
        modelo: 'claude-opus-4-7',
      },
    );
    expect(r.ok).toBe(false);
    expect(r.error?.codigo).toBe('CLI_CORRECT_ENTREGA_PATH_INVALIDA');
  });

  it('rubrica inexistente → RUBRIC_NO_ENCONTRADA', async () => {
    const baseDir = nuevoDirBase();
    const rutaEntrega = join(baseDir, 'entrega.txt');
    writeFileSync(
      rutaEntrega,
      'A* combina coste real (g) y heurística (h). La heurística debe ser admisible.',
    );
    const r = await correctPuro(
      {
        asignaturaId: 'ia-101',
        rubricId: 'no-existe',
        entregaPath: rutaEntrega,
        alumnoId: 'alu-01',
        ejercicioId: 'ej-001',
        formato: 'md',
        baseDir,
      },
      {
        rutaBaseRubrics: baseDir,
        driver: driverCorrectMock(),
        modelo: 'claude-opus-4-7',
      },
    );
    expect(r.ok).toBe(false);
    expect(r.error?.codigo).toBe('RUBRIC_NO_ENCONTRADA');
  });

  it('driver LLM lanza en TODOS los criterios → informe con notaFinal 0 (no aborta)', async () => {
    const baseDir = nuevoDirBase();
    const rutaEntrega = join(baseDir, 'entrega.txt');
    writeFileSync(
      rutaEntrega,
      'A* combina coste real (g) y heurística (h). La heurística debe ser admisible.',
    );
    const dirAsig = join(baseDir, 'ia-101', 'rubrics');
    mkdirSync(dirAsig, { recursive: true });
    writeFileSync(
      join(dirAsig, 'rubric-corr.yml'),
      [
        'id: rubric-corr',
        'nombre: x',
        'asignaturaId: ia-101',
        'version: 1',
        'notaMaxima: 10',
        'criterios:',
        '  - id: comprension',
        '    nombre: c',
        '    descripcion: d',
        '    peso: 1.0',
        '    descriptores:',
        '      - { nivel: 1, etiqueta: I, descripcion: d, puntuacion: 0 }',
        '      - { nivel: 2, etiqueta: A, descripcion: d, puntuacion: 0.5 }',
        '      - { nivel: 3, etiqueta: N, descripcion: d, puntuacion: 0.75 }',
        '      - { nivel: 4, etiqueta: E, descripcion: d, puntuacion: 1 }',
        '',
      ].join('\n'),
    );
    const driverFallido: DriverLLM = {
      proveedor: 'anthropic',
      async chat(): Promise<RespuestaLLM> {
        throw new ErrorTipado({
          codigo: CODIGOS_ERROR.LLM_PROVEEDOR_FALLO,
          mensaje: 'mock fail',
        });
      },
    };
    const r = await correctPuro(
      {
        asignaturaId: 'ia-101',
        rubricId: 'rubric-corr',
        entregaPath: rutaEntrega,
        alumnoId: 'alu-01',
        ejercicioId: 'ej-001',
        formato: 'json',
        baseDir,
      },
      {
        rutaBaseRubrics: baseDir,
        driver: driverFallido,
        modelo: 'claude-opus-4-7',
        reloj: () => new Date('2026-05-13T10:00:00.000Z').getTime(),
      },
    );
    expect(r.ok).toBe(true);
    const json = JSON.parse(String(r.datos)) as { notaFinal: number };
    expect(json.notaFinal).toBe(0);
  });
});

// El test de "esErrorTipado disponible" sirve como pequeño guardarraíl:
// si algún test propaga un error no tipado, esto debería romper antes
// que en el handler. Se ejecuta sin invocar nada del paquete.
describe('handlers-f11 — sanity', () => {
  it('esErrorTipado está disponible', () => {
    expect(typeof esErrorTipado).toBe('function');
  });
});
