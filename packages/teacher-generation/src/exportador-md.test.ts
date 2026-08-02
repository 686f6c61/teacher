/**
 * Tests del exportador a Markdown imprimible (fase 11 F11-G1).
 */

import { describe, expect, it } from 'vitest';
import { exportarEjerciciosMd } from './exportador-md.js';
import type {
  EjercicioCodigo,
  EjercicioOpcionMultiple,
  EjercicioPreguntaAbierta,
  EjercicioProblemaCalculo,
} from './types.js';

const CITA = {
  chunkId: 'c-tema-01-0-abc',
  fragmentoLiteral: 'El algoritmo A* combina coste real (g) y heurística (h).',
  fuente: 'PDF/Tema: Tema 1. Busqueda, p. 1, párr. 3',
} as const;

const EJ_OPCION: EjercicioOpcionMultiple = {
  id: 'ej-001',
  tipo: 'test_opcion_multiple',
  enunciado: '¿Qué evalúa A* en cada paso?',
  cita: CITA,
  dificultad: 2,
  opciones: [
    { id: 'A', texto: 'g + h', correcta: true, explicacion: 'Definición.' },
    { id: 'B', texto: 'g - h', correcta: false },
    { id: 'C', texto: 'g · h', correcta: false },
    { id: 'D', texto: 'g / h', correcta: false },
  ],
};

const EJ_ABIERTA: EjercicioPreguntaAbierta = {
  id: 'ej-002',
  tipo: 'pregunta_abierta',
  enunciado: 'Explica con tus palabras qué es la heurística admisible.',
  cita: CITA,
  dificultad: 3,
  respuestaModelo: 'Una heurística admisible nunca sobreestima el coste real al objetivo.',
  puntosClave: ['Define admisible.', 'Da un ejemplo.', 'Compara con consistente.'],
};

const EJ_CALCULO: EjercicioProblemaCalculo = {
  id: 'ej-003',
  tipo: 'problema_calculo',
  enunciado: 'Calcula f(n) con g=70 y h=260.',
  cita: CITA,
  dificultad: 1,
  enunciadoFormal: 'f(n) = g(n) + h(n)',
  solucion: '330',
  pasos: ['Sustituimos.', 'Sumamos 70+260=330.'],
};

const EJ_CALCULO_LATEX: EjercicioProblemaCalculo = {
  ...EJ_CALCULO,
  enunciadoFormal: 'P = \\frac{8!}{3!\\,2!\\,3!} \\cdot (0.35)^3',
  solucion: '0.0960',
  pasos: ['Aplicamos \\frac{8!}{3!\\,2!\\,3!} \\cdot 0.0001715 = 0.0960.'],
};

const EJ_CODIGO: EjercicioCodigo = {
  id: 'ej-004',
  tipo: 'ejercicio_codigo',
  enunciado: 'Implementa sumar(a,b).',
  cita: CITA,
  dificultad: 1,
  lenguaje: 'python',
  solucion: 'def sumar(a, b):\n    return a + b',
  casosPrueba: [
    { entrada: 'sumar(1,2)', salida: '3' },
    { entrada: 'sumar(0,0)', salida: '0' },
  ],
};

describe('exportarEjerciciosMd', () => {
  it('cabecera incluye título y conteo', () => {
    const md = exportarEjerciciosMd([EJ_OPCION], { tituloAsignatura: 'IA-101' });
    expect(md).toContain('# Ejercicios — IA-101');
    expect(md).toContain('1 ejercicio');
  });

  it('plural: "N ejercicios" cuando N>1', () => {
    const md = exportarEjerciciosMd([EJ_OPCION, EJ_ABIERTA], { tituloAsignatura: 'IA-101' });
    expect(md).toContain('2 ejercicios');
  });

  it('opción única: muestra las 4 opciones con etiqueta A/B/C/D', () => {
    const md = exportarEjerciciosMd([EJ_OPCION]);
    expect(md).toContain('A) g + h');
    expect(md).toContain('B) g - h');
    expect(md).toContain('C) g · h');
    expect(md).toContain('D) g / h');
  });

  it('opción única: incluye la solución oculta al pie (HTML <details>)', () => {
    const md = exportarEjerciciosMd([EJ_OPCION]);
    expect(md).toContain('<details>');
    expect(md).toContain('Respuesta correcta');
    expect(md).toContain('A');
    expect(md).toContain('Localización en el temario');
    expect(md).toContain('PDF/Tema: Tema 1. Busqueda, p. 1, párr. 3');
  });

  it('pregunta abierta: lista los puntos clave', () => {
    const md = exportarEjerciciosMd([EJ_ABIERTA]);
    expect(md).toContain('Puntos clave para la corrección');
    expect(md).toContain('**Puntos clave para la corrección:**\n\n- Define admisible.');
    expect(md).toContain('Define admisible.');
    expect(md).toContain('Da un ejemplo.');
  });

  it('problema de cálculo: muestra enunciado formal y pasos', () => {
    const md = exportarEjerciciosMd([EJ_CALCULO]);
    expect(md).toContain('f(n) = g(n) + h(n)');
    expect(md).toContain('**Pasos:**\n\n1. Sustituimos.');
    expect(md).toContain('Sumamos 70+260=330.');
  });

  it('problema de cálculo: no convierte fórmulas docentes en bloques de código crudos', () => {
    const md = exportarEjerciciosMd([EJ_CALCULO_LATEX]);
    expect(md).not.toContain('```');
    expect(md).not.toContain('\\frac');
    expect(md).not.toContain('\\cdot');
    expect(md).toContain('(8!)/(3! 2! 3!) · (0.35)^3');
  });

  it('código: muestra lenguaje + casos de prueba como tabla o lista', () => {
    const md = exportarEjerciciosMd([EJ_CODIGO]);
    expect(md).toContain('python');
    expect(md).toContain('sumar(1,2)');
    expect(md).toContain('3');
  });

  it('cita verificable al pie de cada ejercicio con referencia docente', () => {
    const md = exportarEjerciciosMd([EJ_OPCION, EJ_ABIERTA]);
    // Cada ejercicio referencia su fuente.
    const matches = md.match(/Referencia del temario:/g) ?? [];
    expect(matches.length).toBe(2);
    expect(md).toContain('PDF/Tema: Tema 1. Busqueda, p. 1, párr. 3');
    expect(md).not.toContain(CITA.chunkId);
  });

  it('lista vacía: produce MD con cabecera y mensaje', () => {
    const md = exportarEjerciciosMd([]);
    expect(md).toContain('Ejercicios');
    expect(md).toContain('0 ejercicios');
  });

  it('cada ejercicio tiene su título numerado (Ejercicio N)', () => {
    const md = exportarEjerciciosMd([EJ_OPCION, EJ_ABIERTA, EJ_CALCULO, EJ_CODIGO]);
    expect(md).toContain('## Ejercicio 1');
    expect(md).toContain('## Ejercicio 2');
    expect(md).toContain('## Ejercicio 3');
    expect(md).toContain('## Ejercicio 4');
  });

  it('indica el tipo de ejercicio (test opción única, etc.)', () => {
    const md = exportarEjerciciosMd([EJ_OPCION]);
    expect(md).toContain('opción única');
  });

  it('dificultad mostrada como estrellas o número', () => {
    const md = exportarEjerciciosMd([EJ_OPCION]);
    expect(md).toMatch(/Dificultad.*2/);
  });
});
