/**
 * @module @uni-686f6c61/teacher-export/_fixtures-test
 *
 * Fixtures compartidas por los tests del exportador (MD y LaTeX).
 *
 * Cada fixture construye un `ArtefactoExportable` válido y mínimo
 * para uno de los 7 tipos soportados. Los datos NO contienen
 * ejemplos de asignatura concreta (regla F12 de agnosticidad).
 *
 * El sufijo `-test` evita que vitest los incluya como tests.
 */

import type { ArtefactoExportable } from './types.js';

export function artefactoEjercicio(): ArtefactoExportable {
  return {
    tipo: 'ejercicio',
    dato: {
      id: 'ej-001',
      tipo: 'test_opcion_multiple',
      enunciado: '¿Cuál es la fórmula que combina g y h en el algoritmo descrito?',
      cita: {
        chunkId: 'c-001',
        fragmentoLiteral: 'el coste real (g) y la heurística (h)',
        fuente: 'Tema 1, p. 1',
      },
      dificultad: 2,
      opciones: [
        { id: 'A', texto: 'f = g + h', correcta: true },
        { id: 'B', texto: 'f = g - h', correcta: false },
        { id: 'C', texto: 'f = g · h', correcta: false },
        { id: 'D', texto: 'f = h - g', correcta: false },
      ],
    },
  };
}

export function artefactoLote(titulo?: string): ArtefactoExportable {
  const base = artefactoEjercicio();
  const ej1 = base.tipo === 'ejercicio' ? base.dato : undefined;
  if (ej1 === undefined) {
    throw new Error('fixture artefactoEjercicio no devolvió un ejercicio');
  }
  const ej2 = {
    id: 'ej-002',
    tipo: 'pregunta_abierta' as const,
    enunciado: 'Explica con tus palabras el papel de la heurística admisible.',
    cita: {
      chunkId: 'c-002',
      fragmentoLiteral: 'la heurística debe ser admisible y consistente',
      fuente: 'Tema 1, p. 2',
    },
    dificultad: 3 as 1 | 2 | 3 | 4 | 5,
    respuestaModelo: 'Define admisibilidad; combina g+h.',
    puntosClave: ['Define admisibilidad.', 'Define consistencia.', 'Combina g+h.'],
  };
  return {
    tipo: 'lote_ejercicios',
    dato: [ej1, ej2],
    ...(titulo !== undefined ? { titulo } : {}),
  };
}

export function artefactoRubrica(): ArtefactoExportable {
  return {
    tipo: 'rubrica',
    dato: {
      id: 'rubrica-test',
      nombre: 'Rúbrica de prueba',
      asignaturaId: 'curso-001',
      version: 1,
      notaMaxima: 10,
      artefactoEvaluado: {
        tipo: 'laboratorio',
        id: 'lab-01',
        titulo: 'Laboratorio de búsqueda',
        entregablesEsperados: ['Informe técnico en PDF', 'Código fuente ejecutable'],
      },
      criterios: [
        {
          id: 'comprension',
          nombre: 'Comprensión',
          descripcion: 'Demuestra entender los conceptos clave.',
          categoria: 'tecnico',
          entregableAsociado: 'Informe técnico en PDF',
          evidencias: [
            'Define los conceptos usando terminología del tema.',
            'Relaciona cada concepto con una decisión del laboratorio.',
          ],
          condicionesCumplimiento: [
            'Incluye definición operativa.',
            'Incluye ejemplo aplicado al caso resuelto.',
          ],
          penalizacionesCriticas: ['Confunde dos conceptos centrales del tema.'],
          metodoEvaluacion:
            'Asignar el nivel por número de condiciones cumplidas y errores críticos detectados.',
          peso: 0.6,
          descriptores: [
            {
              nivel: 1,
              etiqueta: 'Insuficiente',
              descripcion: 'No describe los conceptos.',
              puntuacion: 0,
            },
            {
              nivel: 2,
              etiqueta: 'Aprobado',
              descripcion: 'Describe parcialmente.',
              puntuacion: 0.5,
            },
            {
              nivel: 3,
              etiqueta: 'Notable',
              descripcion: 'Describe correctamente.',
              puntuacion: 0.75,
            },
            {
              nivel: 4,
              etiqueta: 'Excelente',
              descripcion: 'Describe y discute matices.',
              puntuacion: 1,
            },
          ],
        },
        {
          id: 'aplicacion',
          nombre: 'Aplicación',
          descripcion: 'Aplica los conceptos a un caso.',
          categoria: 'realizacion_entrega',
          entregableAsociado: 'Código fuente ejecutable',
          evidencias: ['La solución ejecuta el caso pedido.', 'El informe reproduce el resultado.'],
          condicionesCumplimiento: [
            'Entrega todos los archivos pedidos.',
            'Documenta cómo ejecutar.',
          ],
          penalizacionesCriticas: ['No entrega el código fuente.'],
          metodoEvaluacion:
            'Comprobar entregables, ejecución y correspondencia entre resultado e informe.',
          peso: 0.4,
          descriptores: [
            { nivel: 1, etiqueta: 'Insuficiente', descripcion: 'No aplica.', puntuacion: 0 },
            { nivel: 2, etiqueta: 'Aprobado', descripcion: 'Aplica con errores.', puntuacion: 0.5 },
            {
              nivel: 3,
              etiqueta: 'Notable',
              descripcion: 'Aplica correctamente.',
              puntuacion: 0.75,
            },
            { nivel: 4, etiqueta: 'Excelente', descripcion: 'Aplica y generaliza.', puntuacion: 1 },
          ],
        },
      ],
    },
  };
}

export function artefactoCorreccion(): ArtefactoExportable {
  return {
    tipo: 'correccion',
    dato: {
      entregaId: 'entrega-001',
      rubricId: 'rubrica-test',
      alumnoId: 'alu-01',
      ejercicioId: 'ej-001',
      fecha: '2026-05-13T10:00:00.000Z',
      notaFinal: 8,
      notaPonderada: 8,
      resumenGlobal: 'Trabajo sólido con margen de mejora.',
      modelo: 'modelo-mock',
      tiempoMs: 1234,
      puntuaciones: [
        {
          criterioId: 'comprension',
          nivel: 4,
          puntuacion: 1,
          justificacion: 'Describe correctamente los conceptos.',
          cita: {
            fragmentoLiteral: 'el coste real (g) y la heurística (h)',
            posicionAprox: 'párrafo 1',
          },
          feedbackFormativo: 'Buen trabajo.',
        },
        {
          criterioId: 'aplicacion',
          nivel: 2,
          puntuacion: 0.5,
          justificacion: 'Aplica el concepto pero con un error.',
          cita: {
            fragmentoLiteral: 'aplicación del concepto en un caso',
          },
          feedbackFormativo: 'Revisa los pasos intermedios.',
        },
      ],
    },
  };
}

export function artefactoBibliografia(): ArtefactoExportable {
  return {
    tipo: 'bibliografia',
    dato: [
      {
        tipo: 'book',
        titulo: 'The Art of Computer Programming, Volume 1',
        autores: [{ apellido: 'Knuth', iniciales: 'D. E.' }],
        anio: 1997,
        editorial: 'Addison-Wesley',
        isbn: '978-0-201-89683-1',
      },
      {
        tipo: 'article',
        titulo: 'A Formal Basis for the Heuristic Determination of Minimum Cost Paths',
        autores: [
          { apellido: 'Hart', iniciales: 'P. E.' },
          { apellido: 'Nilsson', iniciales: 'N. J.' },
          { apellido: 'Raphael', iniciales: 'B.' },
        ],
        anio: 2020,
        revista: 'Journal of Algorithms (reprint)',
        volumen: '4',
        numero: '2',
        paginas: '100-107',
        doi: '10.0000/example',
      },
    ],
  };
}

export function artefactoGrafo(): ArtefactoExportable {
  return {
    tipo: 'grafo',
    dato: {
      nodos: [
        {
          id: 'concepto-a',
          label: 'Concepto A',
          definicion: 'Definición del concepto A.',
          chunkIds: ['c-001'],
          topicId: 'tema-01',
        },
        {
          id: 'concepto-b',
          label: 'Concepto B',
          definicion: 'Definición del concepto B.',
          chunkIds: ['c-002'],
          topicId: 'tema-01',
        },
        {
          id: 'concepto-c',
          label: 'Concepto C',
          definicion: 'Definición del concepto C.',
          chunkIds: ['c-003'],
          topicId: 'tema-02',
        },
      ],
      aristas: [
        { source: 'concepto-a', target: 'concepto-b', kind: 'prerequisito', score: 0.9 },
        { source: 'concepto-b', target: 'concepto-c', kind: 'aplicacion_de', score: 0.7 },
      ],
    },
  };
}

export function artefactoCalendario(): ArtefactoExportable {
  return {
    tipo: 'calendar',
    dato: {
      sesiones: [
        {
          fecha: '2026-09-15',
          kind: 'teoria',
          tema_ids: ['tema-01'],
          summary: 'Introducción al curso.',
          duracion_min: 90,
        },
        {
          fecha: '2026-09-17',
          kind: 'laboratorio',
          tema_ids: ['tema-01', 'tema-02'],
          summary: 'Práctica guiada.',
          duracion_min: 120,
        },
      ],
    },
  };
}
