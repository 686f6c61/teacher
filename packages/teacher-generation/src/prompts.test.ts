import { describe, expect, it } from 'vitest';
import {
  promptCodigo,
  promptOpcionMultiple,
  promptPreguntaAbierta,
  promptProblemaCalculo,
} from './prompts.js';
import type { ChunkEntrada } from './types.js';

describe('prompts de generación', () => {
  it('test_opcion_multiple exige localizador en la explicación de la respuesta correcta', () => {
    const chunk: ChunkEntrada = {
      id: 'chunk-test-001',
      texto: 'A* expande el nodo con menor f = g + h.',
      temaSugerido: 'Tema 2. Busqueda',
      pagina: 12,
      parrafoInicio: 4,
      parrafoFin: 4,
    };

    const prompt = promptOpcionMultiple({
      chunk,
      dificultad: 2,
      ejercicioId: 'ej-test-001',
    });

    expect(prompt).toContain('La opción correcta DEBE incluir "explicacion"');
    expect(prompt).toContain('test de opción única');
    expect(prompt).toContain('4 opciones y 1 sola correcta');
    expect(prompt).toContain('"tipo": "test_opcion_multiple"');
    expect(prompt).toContain('"opciones"');
    expect(prompt).toContain('PDF/tema, página y párrafo/bloque');
    expect(prompt).toContain('localizador humano del campo "cita.fuente"');
    expect(prompt).toContain('Prohibido hacer preguntas sobre cómo citar');
    expect(prompt).toContain('teoría, conceptos, procedimientos o casos prácticos del tema');
    expect(prompt).toContain('Fácil universitario');
    expect(prompt).toContain('no respuestas infantiles');
    expect(prompt).toContain('día a día o de calle');
  });

  it('pregunta_abierta incluye un esqueleto JSON con todos los campos obligatorios', () => {
    const chunk: ChunkEntrada = {
      id: 'chunk-001',
      texto: 'La búsqueda A* combina coste real y heurística.',
      temaSugerido: 'tema-02',
      pagina: 7,
    };

    const prompt = promptPreguntaAbierta({
      chunk,
      dificultad: 3,
      ejercicioId: 'ej-abie-001',
    });

    expect(prompt).toContain('"id": "ej-abie-001"');
    expect(prompt).toContain('"tipo": "pregunta_abierta"');
    expect(prompt).toContain('"enunciado": "<pregunta para el alumno>"');
    expect(prompt).toContain('"cita"');
    expect(prompt).toContain('"chunkId": "chunk-001"');
    expect(prompt).toContain(
      '"fragmentoLiteral": "<substring literal, legible y exacto del fragmento>"',
    );
    expect(prompt).toContain('no recompongas palabras partidas por guion');
    expect(prompt).toContain('"respuestaModelo": "<respuesta de referencia>"');
    expect(prompt).toContain('"puntosClave": ["<punto 1>", "<punto 2>", "<punto 3>"]');
    expect(prompt).toContain('Medio universitario');
  });

  it('problema_calculo exige anclaje concreto y evita fingir datos del temario', () => {
    const chunk: ChunkEntrada = {
      id: 'chunk-002',
      texto: 'A* evalúa nodos combinando coste acumulado y estimación heurística.',
      temaSugerido: 'Tema 2. Busqueda',
      pagina: 12,
    };

    const prompt = promptProblemaCalculo({
      chunk,
      dificultad: 3,
      ejercicioId: 'ej-prob-001',
    });

    expect(prompt).toContain('concepto, algoritmo o caso concreto del fragmento');
    expect(prompt).toContain('No inventes que un dato aparece en el temario');
    expect(prompt).toContain('No uses "año actual"');
    expect(prompt).toContain('"tipo": "problema_calculo"');
    expect(prompt).toContain('"solucion": "<resultado final como texto, no número JSON>"');
    expect(prompt).toContain('"pasos": ["<paso 1>", "<paso 2 con el resultado final literal>"]');
    expect(prompt).toContain('Medio universitario');
  });

  it('ejercicio_codigo incluye un esqueleto JSON con casosPrueba', () => {
    const chunk: ChunkEntrada = {
      id: 'chunk-003',
      texto: 'El aprendizaje automático infiere conocimiento a partir de datos.',
      temaSugerido: 'Tema 6. Aprendizaje supervisado',
      pagina: 9,
    };

    const prompt = promptCodigo({
      chunk,
      dificultad: 3,
      ejercicioId: 'ej-code-001',
    });

    expect(prompt).toContain('"tipo": "ejercicio_codigo"');
    expect(prompt).toContain('"lenguaje": "python"');
    expect(prompt).toContain('"casosPrueba"');
    expect(prompt).toContain('"entrada"');
    expect(prompt).toContain('"salida"');
    expect(prompt).toContain('NO pidas implementarlo ni simularlo');
    expect(prompt).toContain('No introduzcas algoritmos');
    expect(prompt).toContain('No uses lambdas');
    expect(prompt).toContain('produce EXACTAMENTE la salida esperada');
    expect(prompt).toContain('contienen literalmente la palabra');
    expect(prompt).toContain('Medio universitario');
  });
});
