/**
 * Tests de los 2 handlers F13-CLI:
 *   - `foroPuro` → `teacher-forum`
 *   - `exportarPuro` → `teacher-export`
 *
 * Cada handler se prueba no-interactivamente con `DriverLLM` mock,
 * `EmbeddingsRouter` mock y reloj fijo. Cubre happy paths, args
 * inválidos, propagación de errores del paquete hijo, y el dispatch
 * MD vs JSON / MD vs LaTeX.
 */

import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CODIGOS_ERROR } from '@uni-686f6c61/core';
import type {
  ArgsEmbeddearRouter,
  EmbeddingsRouter,
} from '@uni-686f6c61/teacher-embeddings-router';
import type { ChatArgs, DriverLLM, RespuestaLLM } from '@uni-686f6c61/teacher-llm-router';
import { describe, expect, it } from 'vitest';
import { exportarPuro, foroPuro } from './handlers-f13.js';

// ---------------------------------------------------------------------
// Fixtures comunes
// ---------------------------------------------------------------------

function nuevoDirBase(): string {
  return mkdtempSync(join(tmpdir(), 'teacher-f13-'));
}

const CHUNK_A = {
  id: 'c-001',
  texto: 'El concepto alfa es fundamental. Alfa permite resolver problemas alfa adicionales.',
  pagina: 1,
};

const CHUNK_B = {
  id: 'c-002',
  texto: 'Beta amplía el concepto alfa. Beta interactúa con beta de forma rica.',
  pagina: 2,
};

const RELOJ_FIJO = () => new Date('2026-05-13T10:00:00.000Z').getTime();

// ---------------------------------------------------------------------
// Mocks: driver LLM y embeddings router
// ---------------------------------------------------------------------

function embedderMock(): EmbeddingsRouter {
  function vectorPara(texto: string): ReadonlyArray<number> {
    const t = texto.toLowerCase();
    const c1 = (t.match(/alfa/g) ?? []).length;
    const c2 = (t.match(/beta/g) ?? []).length;
    const raw = [c1, c2];
    const norma = Math.sqrt(raw.reduce((s, v) => s + v * v, 0));
    if (norma === 0) return [0, 0];
    return raw.map((v) => v / norma);
  }
  return {
    async embeddear(args: ArgsEmbeddearRouter) {
      return {
        vectores: args.textos.map((t) => vectorPara(t)),
        modelo: 'mock-marcadores',
        dim: 2,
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

function driverForoMock(): DriverLLM {
  return {
    proveedor: 'anthropic',
    async chat(args: ChatArgs): Promise<RespuestaLLM> {
      const prompt = args.mensajes.map((m) => m.contenido).join('\n');
      // El prompt usa el formato `--- Chunk "<id>"<extras> ---\n<texto>\n--- Fin del chunk ---`.
      // Los `<extras>` (tema y/o página) son opcionales. La regex captura
      // el id (sin comillas) y el texto del primer chunk presente.
      const matchId = prompt.match(
        /--- Chunk "([^"]+)"[^\n]*---\n(?:Referencia humana:[^\n]*\n)?([\s\S]*?)\n--- Fin del chunk ---/,
      );
      const chunkId = matchId !== null && matchId[1] !== undefined ? matchId[1] : 'c-001';
      const texto = matchId !== null && matchId[2] !== undefined ? matchId[2] : '';
      const primeraFrase = texto.split('.')[0]?.trim();
      const fragmento =
        primeraFrase !== undefined && primeraFrase.length > 0 ? `${primeraFrase}.` : texto;
      const json = {
        parrafos: [
          {
            texto: 'Respuesta basada en el material del curso.',
            referencias: [{ chunkId, fragmentoLiteral: fragmento, fuente: 'Tema 1' }],
          },
        ],
      };
      return {
        texto: JSON.stringify(json),
        tokensEntrada: 80,
        tokensSalida: 200,
        modeloUsado: args.modelo,
        proveedor: 'anthropic',
      };
    },
  };
}

function driverForoConCitaInvalida(): DriverLLM {
  return {
    proveedor: 'anthropic',
    async chat(args: ChatArgs): Promise<RespuestaLLM> {
      const prompt = args.mensajes.map((m) => m.contenido).join('\n');
      const matchId = prompt.match(/--- Chunk "([^"]+)"/);
      const chunkId = matchId?.[1] ?? 'c-001';
      return {
        texto: JSON.stringify({
          parrafos: [
            {
              texto: 'Respuesta basada en el material del curso.',
              referencias: [{ chunkId, fragmentoLiteral: 'fragmento inventado', fuente: 'Tema 1' }],
            },
          ],
        }),
        tokensEntrada: 80,
        tokensSalida: 200,
        modeloUsado: args.modelo,
        proveedor: 'anthropic',
      };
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
// foroPuro
// ---------------------------------------------------------------------

describe('foroPuro — happy path', () => {
  it('devuelve respuesta MD por defecto con confianza alta', async () => {
    const baseDir = nuevoDirBase();
    const r = await foroPuro(
      {
        asignaturaId: 'curso-001',
        pregunta: '¿Qué es alfa?',
        baseDir,
      },
      {
        driver: driverForoMock(),
        modelo: 'claude-opus-4-7',
        embeddingsRouter: embedderMock(),
        cargadorChunks: async () => [CHUNK_A, CHUNK_B],
        reloj: RELOJ_FIJO,
      },
    );
    expect(r.ok).toBe(true);
    const md = String(r.datos);
    expect(md).toContain('# Respuesta del foro');
    expect(md).toContain('Respuesta basada en el material');
    expect(md).toContain('LISTO para revisión docente');
    expect(md).toContain('Confianza');
    expect(md).toContain('Evidencia del temario');
    expect(md).toContain('Tema 1');
    expect(md).not.toContain(CHUNK_A.id);
    expect(md).not.toContain('chunk');
  });

  it('muestra estado listo cuando el sistema autocorrige citas exactas verificadas', async () => {
    const baseDir = nuevoDirBase();
    const r = await foroPuro(
      {
        asignaturaId: 'curso-001',
        pregunta: '¿Qué es alfa?',
        baseDir,
      },
      {
        driver: driverForoConCitaInvalida(),
        modelo: 'claude-opus-4-7',
        embeddingsRouter: embedderMock(),
        cargadorChunks: async () => [CHUNK_A, CHUNK_B],
        reloj: RELOJ_FIJO,
      },
    );
    expect(r.ok).toBe(true);
    const md = String(r.datos);
    expect(md).toContain('LISTO para revisión docente');
    expect(md).toContain('El sistema completó alguna referencia exacta');
    expect(md).not.toContain('REVISAR antes de entregar');
  });

  it('formato JSON: devuelve JSON estable con `parrafos` y `confianza`', async () => {
    const baseDir = nuevoDirBase();
    const r = await foroPuro(
      {
        asignaturaId: 'curso-001',
        pregunta: '¿Qué es alfa?',
        formato: 'json',
        baseDir,
      },
      {
        driver: driverForoMock(),
        modelo: 'claude-opus-4-7',
        embeddingsRouter: embedderMock(),
        cargadorChunks: async () => [CHUNK_A, CHUNK_B],
        reloj: RELOJ_FIJO,
      },
    );
    expect(r.ok).toBe(true);
    const json = JSON.parse(String(r.datos)) as {
      parrafos: ReadonlyArray<unknown>;
      confianza: string;
    };
    expect(json.parrafos).toHaveLength(1);
    expect(json.confianza).toBe('alta');
  });

  it('outputPath escribe el fichero y devuelve rutaEscrita', async () => {
    const baseDir = nuevoDirBase();
    const outputPath = join(baseDir, 'respuesta.md');
    const r = await foroPuro(
      {
        asignaturaId: 'curso-001',
        pregunta: '¿Qué es alfa?',
        outputPath,
        baseDir,
      },
      {
        driver: driverForoMock(),
        modelo: 'claude-opus-4-7',
        embeddingsRouter: embedderMock(),
        cargadorChunks: async () => [CHUNK_A, CHUNK_B],
        reloj: RELOJ_FIJO,
      },
    );
    expect(r.ok).toBe(true);
    const md = readFileSync(outputPath, 'utf8');
    expect(md).toContain('# Respuesta del foro');
  });

  it('propaga maxChunksContexto y maxTokensSalida hasta recuperación/driver', async () => {
    const baseDir = nuevoDirBase();
    const driver = conInvocaciones(driverForoMock());
    const chunks = Array.from({ length: 6 }, (_, i) => ({
      id: `c-${String(i + 1).padStart(3, '0')}`,
      texto: `El concepto alfa es fundamental en el bloque ${String(i + 1)}.`,
      pagina: i + 1,
    }));
    const r = await foroPuro(
      {
        asignaturaId: 'curso-001',
        pregunta: '¿Qué es alfa?',
        formato: 'json',
        maxChunksContexto: 4,
        maxTokensSalida: 8192,
        baseDir,
      },
      {
        driver,
        modelo: 'claude-opus-4-7',
        embeddingsRouter: embedderMock(),
        cargadorChunks: async () => chunks,
        reloj: RELOJ_FIJO,
      },
    );
    expect(r.ok).toBe(true);
    const json = JSON.parse(String(r.datos)) as { chunksConsultados: ReadonlyArray<string> };
    expect(json.chunksConsultados).toHaveLength(4);
    expect(driver.invocaciones[0]?.maxTokens).toBe(8192);
  });
});

describe('foroPuro — validación', () => {
  it('pregunta vacía → CLI_FORO_PREGUNTA_VACIA', async () => {
    const baseDir = nuevoDirBase();
    const r = await foroPuro(
      {
        asignaturaId: 'curso-001',
        pregunta: '   ',
        baseDir,
      },
      {
        driver: driverForoMock(),
        modelo: 'claude-opus-4-7',
        embeddingsRouter: embedderMock(),
        cargadorChunks: async () => [CHUNK_A],
        reloj: RELOJ_FIJO,
      },
    );
    expect(r.ok).toBe(false);
    expect(r.error?.codigo).toBe(CODIGOS_ERROR.CLI_FORO_PREGUNTA_VACIA);
  });

  it('asignaturaId inválido → SLASH_ARG_INVALIDO', async () => {
    const baseDir = nuevoDirBase();
    const r = await foroPuro(
      {
        asignaturaId: 'INVÁLIDA con espacios',
        pregunta: '¿alfa?',
        baseDir,
      },
      {
        driver: driverForoMock(),
        modelo: 'claude-opus-4-7',
        embeddingsRouter: embedderMock(),
        cargadorChunks: async () => [CHUNK_A],
        reloj: RELOJ_FIJO,
      },
    );
    expect(r.ok).toBe(false);
    expect(r.error?.codigo).toBe('SLASH_ARG_INVALIDO');
  });

  it('asignatura sin chunks → propaga FORUM_CHUNKS_VACIOS', async () => {
    const baseDir = nuevoDirBase();
    const r = await foroPuro(
      {
        asignaturaId: 'curso-001',
        pregunta: '¿alfa?',
        baseDir,
      },
      {
        driver: driverForoMock(),
        modelo: 'claude-opus-4-7',
        embeddingsRouter: embedderMock(),
        cargadorChunks: async () => [],
        reloj: RELOJ_FIJO,
      },
    );
    expect(r.ok).toBe(false);
    expect(r.error?.codigo).toBe(CODIGOS_ERROR.FORUM_CHUNKS_VACIOS);
  });
});

// ---------------------------------------------------------------------
// exportarPuro
// ---------------------------------------------------------------------

function artefactoEjercicioJson(): string {
  return JSON.stringify({
    tipo: 'ejercicio',
    dato: {
      id: 'ej-001',
      tipo: 'test_opcion_multiple',
      enunciado: '¿Cuál es la fórmula?',
      cita: { chunkId: 'c-001', fragmentoLiteral: 'fragmento', fuente: 'Tema 1' },
      dificultad: 2,
      opciones: [
        { id: 'A', texto: 'opción A', correcta: true },
        { id: 'B', texto: 'opción B', correcta: false },
        { id: 'C', texto: 'opción C', correcta: false },
        { id: 'D', texto: 'opción D', correcta: false },
      ],
    },
  });
}

function artefactoRubricaJson(): string {
  return JSON.stringify({
    tipo: 'rubrica',
    dato: {
      id: 'rubrica-001',
      nombre: 'Rúbrica de prueba',
      asignaturaId: 'curso-001',
      version: 1,
      notaMaxima: 10,
      criterios: [
        {
          id: 'comprension',
          nombre: 'Comprensión',
          descripcion: 'Entiende los conceptos.',
          peso: 1.0,
          descriptores: [
            { nivel: 1, etiqueta: 'I', descripcion: 'bajo', puntuacion: 0 },
            { nivel: 2, etiqueta: 'A', descripcion: 'medio', puntuacion: 0.5 },
            { nivel: 3, etiqueta: 'N', descripcion: 'alto', puntuacion: 0.75 },
            { nivel: 4, etiqueta: 'E', descripcion: 'top', puntuacion: 1 },
          ],
        },
      ],
    },
  });
}

function artefactoLaboratorioJsonNuevo(): string {
  return JSON.stringify({
    laboratorio: {
      id: 'lab-001',
      tema: 'Tema 1',
      titulo: 'Laboratorio de prueba',
      duracionMin: 90,
      enunciado:
        'Clasifica los sistemas propuestos y justifica cada decisión con una referencia del temario.',
      objetivos: ['Distinguir sistemas de IA y agentes.'],
      requisitos: ['Lectura previa del tema.'],
      materiales: ['Casos inline A, B y C.'],
      preparacionDocente: ['Preparar una fila de ejemplo.'],
      actividades: [
        {
          titulo: 'Clasificación',
          duracionMin: 45,
          instrucciones: 'Completa la tabla de casos.',
          entregable: 'Tabla justificada.',
        },
      ],
      evaluacion: { criterios: ['100% justificación verificable.'] },
      solucionOrientativa: 'Una solución válida localiza la referencia y explica el criterio.',
      cita: {
        chunkId: 'c-001',
        fragmentoLiteral: 'La IA es un área de investigación.',
        fuente: 'PDF/Tema: Tema 1, p. 9, párr. 1',
      },
    },
  });
}

function escribirArtefacto(baseDir: string, nombre: string, contenido: string): string {
  const dir = join(baseDir, 'artefactos');
  mkdirSync(dir, { recursive: true });
  const ruta = join(dir, nombre);
  writeFileSync(ruta, contenido, 'utf8');
  return ruta;
}

describe('exportarPuro — happy path', () => {
  it('exporta un ejercicio a MD y devuelve el string en stdout', async () => {
    const baseDir = nuevoDirBase();
    const ruta = escribirArtefacto(baseDir, 'ej.json', artefactoEjercicioJson());
    const r = await exportarPuro({
      artefactoPath: ruta,
      formato: 'md',
      baseDir,
    });
    expect(r.ok).toBe(true);
    const md = String(r.datos);
    expect(md).toContain('# Ejercicio');
    expect(md).toContain('## Enunciado');
  });

  it('exporta una rúbrica a LaTeX y devuelve documento standalone', async () => {
    const baseDir = nuevoDirBase();
    const ruta = escribirArtefacto(baseDir, 'rubrica.json', artefactoRubricaJson());
    const r = await exportarPuro({
      artefactoPath: ruta,
      formato: 'latex',
      baseDir,
    });
    expect(r.ok).toBe(true);
    const tex = String(r.datos);
    expect(tex).toContain('\\documentclass');
    expect(tex).toContain('\\end{document}');
    expect(tex).toContain('Rúbrica de prueba');
  });

  it('outputPath escribe el fichero', async () => {
    const baseDir = nuevoDirBase();
    const ruta = escribirArtefacto(baseDir, 'ej.json', artefactoEjercicioJson());
    const outputPath = join(baseDir, 'salida.md');
    const r = await exportarPuro({
      artefactoPath: ruta,
      formato: 'md',
      outputPath,
      baseDir,
    });
    expect(r.ok).toBe(true);
    const contenido = readFileSync(outputPath, 'utf8');
    expect(contenido).toContain('# Ejercicio');
  });

  it('exporta JSON nuevo de laboratorio sin obligar a envolverlo en tipo/dato', async () => {
    const baseDir = nuevoDirBase();
    const ruta = escribirArtefacto(baseDir, 'lab.json', artefactoLaboratorioJsonNuevo());
    const r = await exportarPuro({
      artefactoPath: ruta,
      formato: 'md',
      baseDir,
    });
    expect(r.ok).toBe(true);
    const md = String(r.datos);
    expect(md).toContain('# Laboratorio de prueba');
    expect(md).toContain('## Enunciado');
  });
});

describe('exportarPuro — errores', () => {
  it('artefactoPath inexistente → CLI_EXPORTAR_PATH_INVALIDO', async () => {
    const baseDir = nuevoDirBase();
    const r = await exportarPuro({
      artefactoPath: join(baseDir, 'no-existe.json'),
      formato: 'md',
      baseDir,
    });
    expect(r.ok).toBe(false);
    expect(r.error?.codigo).toBe(CODIGOS_ERROR.CLI_EXPORTAR_PATH_INVALIDO);
  });

  it('JSON malformado → CLI_EXPORTAR_ARTEFACTO_INVALIDO', async () => {
    const baseDir = nuevoDirBase();
    const ruta = escribirArtefacto(baseDir, 'malformado.json', 'no es JSON');
    const r = await exportarPuro({
      artefactoPath: ruta,
      formato: 'md',
      baseDir,
    });
    expect(r.ok).toBe(false);
    expect(r.error?.codigo).toBe(CODIGOS_ERROR.CLI_EXPORTAR_ARTEFACTO_INVALIDO);
  });

  it('JSON sin `tipo` → CLI_EXPORTAR_ARTEFACTO_INVALIDO', async () => {
    const baseDir = nuevoDirBase();
    const ruta = escribirArtefacto(baseDir, 'sin-tipo.json', JSON.stringify({ dato: {} }));
    const r = await exportarPuro({
      artefactoPath: ruta,
      formato: 'md',
      baseDir,
    });
    expect(r.ok).toBe(false);
    expect(r.error?.codigo).toBe(CODIGOS_ERROR.CLI_EXPORTAR_ARTEFACTO_INVALIDO);
  });

  it('tipo fuera de la lista cerrada → CLI_EXPORTAR_ARTEFACTO_INVALIDO', async () => {
    const baseDir = nuevoDirBase();
    const ruta = escribirArtefacto(
      baseDir,
      'tipo-malo.json',
      JSON.stringify({ tipo: 'tipo_inventado', dato: {} }),
    );
    const r = await exportarPuro({
      artefactoPath: ruta,
      formato: 'md',
      baseDir,
    });
    expect(r.ok).toBe(false);
    expect(r.error?.codigo).toBe(CODIGOS_ERROR.CLI_EXPORTAR_ARTEFACTO_INVALIDO);
  });

  it('formato no admitido → SLASH_ARG_INVALIDO', async () => {
    const baseDir = nuevoDirBase();
    const ruta = escribirArtefacto(baseDir, 'ej.json', artefactoEjercicioJson());
    const r = await exportarPuro({
      artefactoPath: ruta,
      formato: 'docx' as 'md',
      baseDir,
    });
    expect(r.ok).toBe(false);
    expect(r.error?.codigo).toBe('SLASH_ARG_INVALIDO');
  });
});
