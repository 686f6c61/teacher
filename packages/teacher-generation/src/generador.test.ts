/**
 * Tests del generador principal `generarEjercicios` (fase 11 F11-G1).
 *
 * Driver LLM inyectado con respuestas precanonadas por tipo.
 * Verifica: distribución, anti-alucinación (GEN_CITA_NO_VERIFICABLE),
 * reintento, omisión tras fallos repetidos, GEN_INSUFICIENTES_EJERCICIOS,
 * inyección defensiva de id/chunkId.
 */

import { CODIGOS_ERROR, ErrorTipado, esErrorTipado } from '@uni-686f6c61/core';
import type { ChatArgs, DriverLLM, RespuestaLLM } from '@uni-686f6c61/teacher-llm-router';
import { describe, expect, it } from 'vitest';
import { distribuirNumeroPorTipos, seleccionarChunksPorTema } from './distribucion.js';
import { generarEjercicios, generarEjerciciosDeterministas } from './generador.js';
import type { ChunkEntrada, TipoEjercicio } from './types.js';

const CHUNK_ASTAR: ChunkEntrada = {
  id: 'c-tema-01-0-abcdef1234',
  texto:
    'El algoritmo A* combina coste real (g) y heurística (h). Expande el nodo con menor f = g + h en cada paso.',
  temaSugerido: 'tema-01',
  pagina: 1,
};

const CHUNK_SUPERVISADO: ChunkEntrada = {
  id: 'c-tema-02-0-fedcba9876',
  texto:
    'El aprendizaje supervisado ajusta una función f(x) a partir de pares (x, y). El error se mide con una función de pérdida.',
  temaSugerido: 'tema-02',
  pagina: 2,
};

const CHUNK_ASTAR_LOCALIZADO: ChunkEntrada = {
  ...CHUNK_ASTAR,
  fuenteTitulo: 'Tema 2. Busqueda',
  temaVinculado: 'Tema 2. Busqueda',
  pagina: 12,
  parrafoInicio: 4,
  parrafoFin: 4,
};

const CHUNK_IA_INTRO: ChunkEntrada = {
  id: 'c-tema-01-intro',
  texto:
    '1.1. Introducción y objetivos En este tema se presentará una introducción a la Inteligencia Artificial (IA) y la Ingeniería del Conocimiento (IC), ya que son las bases del temario de toda la asignatura.',
  fuenteTitulo:
    'Tema 1. Introduccion a la inteligencia artificial y a la ingenieria del conocimiento',
  temaSugerido: 'Tema 1',
  pagina: 8,
  parrafoInicio: 1,
  parrafoFin: 1,
};

const CHUNK_CLASIFICACION: ChunkEntrada = {
  id: 'c-tema-06-clasificacion',
  texto:
    'Clasificación En aprendizaje supervisado, cuando la salida esperada es una etiqueta discreta, el problema se denomina clasificación.',
  fuenteTitulo: 'Tema 6. Aprendizaje supervisado',
  temaSugerido: 'Tema 6',
  pagina: 11,
  parrafoInicio: 1,
  parrafoFin: 1,
};

// ---------------------------------------------------------------------
// Driver LLM mock: respuestas precanonadas por (tipo, chunkId).
// ---------------------------------------------------------------------

function driverMock(
  respuestasPorTipo: Readonly<Record<string, ReadonlyArray<string>>>,
): DriverLLM & { invocaciones: ReadonlyArray<ChatArgs> } {
  const invocaciones: ChatArgs[] = [];
  // Contador por TIPO (para soportar reintentos).
  const contador: Record<string, number> = {};
  return {
    proveedor: 'anthropic',
    async chat(args: ChatArgs): Promise<RespuestaLLM> {
      invocaciones.push(args);
      // Heurística simple para tests: extraer el "tipo" del prompt.
      const promptTexto = args.mensajes.map((m) => m.contenido).join('\n');
      const tipo = detectarTipoEnPrompt(promptTexto);
      const lista = respuestasPorTipo[tipo] ?? [];
      const idx = contador[tipo] ?? 0;
      contador[tipo] = idx + 1;
      const contenido = lista[idx] ?? lista[lista.length - 1] ?? '{}';
      return {
        texto: contenido,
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

function detectarTipoEnPrompt(prompt: string): TipoEjercicio {
  if (prompt.includes('"test_opcion_multiple"')) return 'test_opcion_multiple';
  if (prompt.includes('"pregunta_abierta"')) return 'pregunta_abierta';
  if (prompt.includes('"problema_calculo"')) return 'problema_calculo';
  return 'ejercicio_codigo';
}

function jsonOpcionMultipleValido(chunkId: string, fragmento: string): string {
  return JSON.stringify({
    id: 'PLACEHOLDER',
    tipo: 'test_opcion_multiple',
    enunciado: '¿Cuál es la fórmula de A*?',
    cita: {
      chunkId,
      fragmentoLiteral: fragmento,
      fuente: 'Tema 1, p. 1',
    },
    dificultad: 2,
    opciones: [
      { id: 'A', texto: 'f = g + h', correcta: true },
      { id: 'B', texto: 'f = g - h', correcta: false },
      { id: 'C', texto: 'f = g · h', correcta: false },
      { id: 'D', texto: 'f = h - g', correcta: false },
    ],
  });
}

function jsonPreguntaAbiertaValido(chunkId: string, fragmento: string): string {
  return JSON.stringify({
    id: 'PLACEHOLDER',
    tipo: 'pregunta_abierta',
    enunciado: 'Explica la fórmula de A*.',
    cita: { chunkId, fragmentoLiteral: fragmento, fuente: 'Tema 1, p. 1' },
    dificultad: 3,
    respuestaModelo: 'A* combina g + h.',
    puntosClave: ['Define g.', 'Define h.', 'Combinación.'],
  });
}

function jsonProblemaCalculoValido(chunkId: string, fragmento: string): string {
  return JSON.stringify({
    id: 'PLACEHOLDER',
    tipo: 'problema_calculo',
    enunciado: 'Calcula f con g=70, h=260.',
    cita: { chunkId, fragmentoLiteral: fragmento, fuente: 'Tema 1, p. 1' },
    dificultad: 1,
    enunciadoFormal: 'f(n) = g(n) + h(n)',
    solucion: '330',
    pasos: ['Sumamos 70 + 260 = 330.'],
  });
}

function jsonProblemaCalculoConSolucionNumerica(chunkId: string, fragmento: string): string {
  return JSON.stringify({
    id: 'PLACEHOLDER',
    tipo: 'problema_calculo',
    enunciado: 'Calcula f con g=70, h=260.',
    cita: { chunkId, fragmentoLiteral: fragmento, fuente: 'Tema 1, p. 1' },
    dificultad: 1,
    enunciadoFormal: 'f(n) = g(n) + h(n)',
    solucion: 330,
    pasos: ['Sumamos 70 + 260 = 330.'],
  });
}

function jsonProblemaCalculoIncoherente(chunkId: string, fragmento: string): string {
  return JSON.stringify({
    id: 'PLACEHOLDER',
    tipo: 'problema_calculo',
    enunciado: 'Calcula f con g=70, h=260.',
    cita: { chunkId, fragmentoLiteral: fragmento, fuente: 'Tema 1, p. 1' },
    dificultad: 1,
    enunciadoFormal: 'f(n) = g(n) + h(n)',
    solucion: '329',
    pasos: ['Sustituimos 70 + 260.', 'Corregimos el cálculo: el resultado final es 330.'],
  });
}

function jsonCodigoValido(chunkId: string, fragmento: string): string {
  return JSON.stringify({
    id: 'PLACEHOLDER',
    tipo: 'ejercicio_codigo',
    enunciado: 'Implementa f(g, h).',
    cita: { chunkId, fragmentoLiteral: fragmento, fuente: 'Tema 1, p. 1' },
    dificultad: 2,
    lenguaje: 'python',
    solucion: 'def f(g, h):\n    return g + h',
    casosPrueba: [{ entrada: 'f(70, 260)', salida: '330' }],
  });
}

function jsonCodigoConAlgoritmoAjeno(chunkId: string, fragmento: string): string {
  return JSON.stringify({
    id: 'PLACEHOLDER',
    tipo: 'ejercicio_codigo',
    enunciado:
      'Implementa una búsqueda en anchura (BFS) para resolver el problema aunque el fragmento no explique ese algoritmo.',
    cita: { chunkId, fragmentoLiteral: fragmento, fuente: 'Tema 1, p. 1' },
    dificultad: 2,
    lenguaje: 'python',
    solucion:
      'from collections import deque\n\ndef bfs(grafo, inicio):\n    return list(grafo.get(inicio, []))',
    casosPrueba: [{ entrada: 'bfs({"A":["B"]}, "A")', salida: '["B"]' }],
  });
}

function jsonCodigoConceptualValido(chunkId: string, fragmento: string): string {
  return JSON.stringify({
    id: 'PLACEHOLDER',
    tipo: 'ejercicio_codigo',
    enunciado:
      'Implementa una función que detecte si una frase menciona coste real y heurística como elementos de A*.',
    cita: { chunkId, fragmentoLiteral: fragmento, fuente: 'Tema 1, p. 1' },
    dificultad: 2,
    lenguaje: 'python',
    solucion:
      'def menciona_coste_y_heuristica(texto):\n    t = texto.lower()\n    return "coste real" in t and "heurística" in t',
    casosPrueba: [
      {
        entrada: 'menciona_coste_y_heuristica("A* combina coste real y heurística")',
        salida: 'True',
      },
      { entrada: 'menciona_coste_y_heuristica("solo coste")', salida: 'False' },
    ],
  });
}

function jsonCodigoClasificadorBusquedaInconsistente(chunkId: string, fragmento: string): string {
  return JSON.stringify({
    id: 'PLACEHOLDER',
    tipo: 'ejercicio_codigo',
    enunciado: 'Clasifica frases como Búsqueda y optimización si contienen la palabra búsqueda.',
    cita: { chunkId, fragmentoLiteral: fragmento, fuente: 'Tema 1, p. 1' },
    dificultad: 2,
    lenguaje: 'python',
    solucion:
      "def clasificar(frases):\n    return ['Búsqueda y optimización' if 'búsqueda' in frase else 'Otro' for frase in frases]",
    casosPrueba: [
      {
        entrada: '["buscar de forma inteligente entre soluciones"]',
        salida: '["Búsqueda y optimización"]',
      },
    ],
  });
}

function jsonCodigoClasificadorBusquedaConsistente(chunkId: string, fragmento: string): string {
  return JSON.stringify({
    id: 'PLACEHOLDER',
    tipo: 'ejercicio_codigo',
    enunciado: 'Clasifica frases como Búsqueda y optimización si contienen la palabra búsqueda.',
    cita: { chunkId, fragmentoLiteral: fragmento, fuente: 'Tema 1, p. 1' },
    dificultad: 2,
    lenguaje: 'python',
    solucion:
      "def clasificar(frases):\n    return ['Búsqueda y optimización' if 'búsqueda' in frase.lower() else 'Otro' for frase in frases]",
    casosPrueba: [
      {
        entrada: '["problema de búsqueda entre soluciones"]',
        salida: '["Búsqueda y optimización"]',
      },
    ],
  });
}

function jsonCodigoClasificadorKeywordsInconsistente(chunkId: string, fragmento: string): string {
  return JSON.stringify({
    id: 'PLACEHOLDER',
    tipo: 'ejercicio_codigo',
    enunciado: 'Clasifica tareas de IA por creatividad o búsqueda.',
    cita: { chunkId, fragmentoLiteral: fragmento, fuente: 'Tema 1, p. 1' },
    dificultad: 2,
    lenguaje: 'python',
    solucion: [
      'def clasificar_tareas_IA(descripciones):',
      "    palabras_clave_creatividad = ['creatividad', 'imagen', 'composición', 'narrativa']",
      "    palabras_clave_busqueda = ['búsqueda', 'optimización']",
      "    resultados = {'creatividad': [], 'busqueda': []}",
      '    for desc in descripciones:',
      '        desc_lower = desc.lower()',
      '        if any(pal in desc_lower for pal in palabras_clave_creatividad):',
      "            resultados['creatividad'].append(desc)",
      '        elif any(pal in desc_lower for pal in palabras_clave_busqueda):',
      "            resultados['busqueda'].append(desc)",
      '    return resultados',
    ].join('\n'),
    casosPrueba: [
      {
        entrada: '["La creación de imágenes es creativa", "Búsqueda de soluciones"]',
        salida:
          '{"creatividad": ["La creación de imágenes es creativa"], "busqueda": ["Búsqueda de soluciones"]}',
      },
    ],
  });
}

function jsonCodigoClasificadorKeywordsConsistente(chunkId: string, fragmento: string): string {
  return JSON.stringify({
    id: 'PLACEHOLDER',
    tipo: 'ejercicio_codigo',
    enunciado: 'Clasifica tareas de IA por creatividad o búsqueda.',
    cita: { chunkId, fragmentoLiteral: fragmento, fuente: 'Tema 1, p. 1' },
    dificultad: 2,
    lenguaje: 'python',
    solucion: [
      'def clasificar_tareas_IA(descripciones):',
      "    palabras_clave_creatividad = ['creatividad', 'composición', 'narrativa']",
      "    palabras_clave_busqueda = ['búsqueda', 'optimización']",
      "    resultados = {'creatividad': [], 'busqueda': []}",
      '    for desc in descripciones:',
      '        desc_lower = desc.lower()',
      '        if any(pal in desc_lower for pal in palabras_clave_creatividad):',
      "            resultados['creatividad'].append(desc)",
      '        elif any(pal in desc_lower for pal in palabras_clave_busqueda):',
      "            resultados['busqueda'].append(desc)",
      '    return resultados',
    ].join('\n'),
    casosPrueba: [
      {
        entrada: '["Creatividad computacional", "Búsqueda de soluciones"]',
        salida:
          '{"creatividad": ["Creatividad computacional"], "busqueda": ["Búsqueda de soluciones"]}',
      },
    ],
  });
}

// ---------------------------------------------------------------------
// distribución
// ---------------------------------------------------------------------

describe('distribuirNumeroPorTipos', () => {
  it('10 entre 4 tipos = [3, 3, 2, 2]', () => {
    const d = distribuirNumeroPorTipos(10, [
      'test_opcion_multiple',
      'pregunta_abierta',
      'problema_calculo',
      'ejercicio_codigo',
    ]);
    const total = Object.values(d).reduce((a, b) => a + b, 0);
    expect(total).toBe(10);
    // Cada tipo entre 2 y 3.
    for (const n of Object.values(d)) {
      expect(n).toBeGreaterThanOrEqual(2);
      expect(n).toBeLessThanOrEqual(3);
    }
  });

  it('8 entre 4 tipos = 2 por tipo', () => {
    const d = distribuirNumeroPorTipos(8, [
      'test_opcion_multiple',
      'pregunta_abierta',
      'problema_calculo',
      'ejercicio_codigo',
    ]);
    expect(d['test_opcion_multiple']).toBe(2);
    expect(d['pregunta_abierta']).toBe(2);
    expect(d['problema_calculo']).toBe(2);
    expect(d['ejercicio_codigo']).toBe(2);
  });

  it('1 entre 4 tipos = 1 al primero', () => {
    const d = distribuirNumeroPorTipos(1, [
      'test_opcion_multiple',
      'pregunta_abierta',
      'problema_calculo',
      'ejercicio_codigo',
    ]);
    const total = Object.values(d).reduce((a, b) => a + b, 0);
    expect(total).toBe(1);
    expect(d['test_opcion_multiple']).toBe(1);
  });
});

describe('dificultad universitaria por tipo', () => {
  it('10 ejercicios de un tipo se piden como 3 fáciles, 3 medios y 4 difíciles', async () => {
    const driver = driverMock({
      test_opcion_multiple: [jsonOpcionMultipleValido(CHUNK_ASTAR.id, 'algoritmo A*')],
    });

    await generarEjercicios({
      chunks: [CHUNK_ASTAR],
      parametros: {
        asignaturaId: 'ia-101',
        numEjercicios: 10,
        tipos: ['test_opcion_multiple'],
        dificultadMin: 1,
        dificultadMax: 5,
      },
      driverLlm: driver,
      modelo: 'modelo-test',
    });

    const dificultades = driver.invocaciones.map((invocacion) => {
      const prompt = invocacion.mensajes.map((m) => m.contenido).join('\n');
      const match = /dificultad=(\d)/u.exec(prompt);
      return match?.[1];
    });
    expect(dificultades).toEqual(['2', '2', '2', '3', '3', '3', '5', '5', '5', '5']);
  });
});

describe('seleccionarChunksPorTema', () => {
  it('sin distribución: selecciona uniformemente', () => {
    const chunks = [CHUNK_ASTAR, CHUNK_SUPERVISADO];
    const sel = seleccionarChunksPorTema(chunks, undefined, 10);
    expect(sel).toHaveLength(10);
    // Aproximadamente la mitad de cada tema.
    const tema01 = sel.filter((c) => c.temaSugerido === 'tema-01').length;
    expect(tema01).toBeGreaterThanOrEqual(4);
    expect(tema01).toBeLessThanOrEqual(6);
  });

  it('con distribución {tema-01: 60, tema-02: 40}: ~60% del tema-01', () => {
    const chunks = [CHUNK_ASTAR, CHUNK_SUPERVISADO];
    const sel = seleccionarChunksPorTema(chunks, { 'tema-01': 60, 'tema-02': 40 }, 10);
    expect(sel).toHaveLength(10);
    const tema01 = sel.filter((c) => c.temaSugerido === 'tema-01').length;
    expect(tema01).toBe(6);
  });

  it('prioriza contenido docente frente a índices, entrenamientos y tests ya existentes', () => {
    const tema = 'Tema 1';
    const indice: ChunkEntrada = {
      id: 'indice',
      texto:
        'Índice Esquema Videoclases Videoclase 1. Introducción Videoclase 2. Áreas Ideas clave Entrenamientos Entrenamiento 1 A fondo Test Bibliografía',
      temaSugerido: tema,
      pagina: 2,
    };
    const entrenamiento: ChunkEntrada = {
      id: 'entrenamiento',
      texto:
        'Entrenamiento 5 Planteamiento del ejercicio Supongamos que una universidad desea desarrollar un sistema experto. Desarrollo paso a paso Solución del ejercicio.',
      temaSugerido: tema,
      pagina: 34,
    };
    const testExistente: ChunkEntrada = {
      id: 'test-existente',
      texto:
        '11. ¿Qué describe mejor la ingeniería del conocimiento? A. Una opción. B. Otra opción. C. Otra opción. D. Otra opción. Test Inteligencia artificial e ingeniería del conocimiento.',
      temaSugerido: tema,
      pagina: 45,
    };
    const contenido1: ChunkEntrada = {
      id: 'contenido-1',
      texto:
        '1.1. Introducción y objetivos En este tema se presentará una introducción a la Inteligencia Artificial y a la Ingeniería del Conocimiento. El capítulo sitúa ambas áreas dentro de la informática y prepara el vocabulario que se usará durante la asignatura. Ideas clave.',
      temaSugerido: tema,
      pagina: 8,
    };
    const contenido2: ChunkEntrada = {
      id: 'contenido-2',
      texto:
        '1.4. Ingeniería del Conocimiento Aunque el desarrollo de algoritmos de Inteligencia Artificial es esencial, también es necesario modelar los problemas adecuadamente, capturar conocimiento experto y transformarlo en estructuras utilizables por una máquina. Ideas clave.',
      temaSugerido: tema,
      pagina: 23,
    };

    const sel = seleccionarChunksPorTema(
      [indice, entrenamiento, testExistente, contenido1, contenido2],
      undefined,
      2,
    );

    expect(new Set(sel.map((chunk) => chunk.id))).toEqual(new Set(['contenido-1', 'contenido-2']));
  });

  it('no selecciona captions de figuras como fuente principal si hay texto docente suficiente', () => {
    const tema = 'Tema 10';
    const figura: ChunkEntrada = {
      id: 'figura-esquema',
      contentType: 'figure_caption',
      texto:
        'Figura detectada en PDF/Tema: tema10.pdf, p. 4. Zona visual: x=1, y=2, w=3, h=4. ' +
        'Descripción visual: esquema de sistemas expertos y DSS con limitaciones docentes. '.repeat(
          18,
        ),
      temaSugerido: tema,
      pagina: 4,
    };
    const se: ChunkEntrada = {
      id: 'sistemas-expertos',
      contentType: 'text',
      texto:
        '10.2. Sistemas expertos Los sistemas expertos tratan de imitar el comportamiento de un experto en un dominio determinado y basan su conocimiento en reglas tipo if-then.',
      temaSugerido: tema,
      pagina: 9,
    };
    const inferencia: ChunkEntrada = {
      id: 'inferencia',
      contentType: 'text',
      texto:
        '10.2. Motor de inferencia El encadenamiento hacia adelante parte de hechos conocidos y aplica reglas para inferir conclusiones nuevas.',
      temaSugerido: tema,
      pagina: 13,
    };
    const dss: ChunkEntrada = {
      id: 'dss',
      contentType: 'text',
      texto:
        '10.3. Sistemas de soporte a la decisión Un DSS ayuda a tomar decisiones cuando los datos cambian, pero la decisión final recae en una persona.',
      temaSugerido: tema,
      pagina: 20,
    };

    const sel = seleccionarChunksPorTema([figura, se, inferencia, dss], undefined, 6);

    expect(sel.map((chunk) => chunk.id)).not.toContain('figura-esquema');
    expect(new Set(sel.map((chunk) => chunk.id))).toEqual(
      new Set(['sistemas-expertos', 'inferencia', 'dss']),
    );
  });

  it('descarta guías de lectura y bibliografía cuando hay contenido conceptual del tema', () => {
    const tema = 'Tema 9';
    const lectura: ChunkEntrada = {
      id: 'lectura',
      texto:
        '9.1. Introducción y objetivos Para estudiar este tema debes completarlo con las páginas 56-58, disponibles en el aula virtual bajo licencia CEDRO, del libro Web semántica. Referencias bibliográficas e ISBN.',
      temaSugerido: tema,
      pagina: 8,
    };
    const indice: ChunkEntrada = {
      id: 'indice',
      texto:
        'Esquema Videoclases Videoclase 1. Web semántica Videoclase 2. RDF Ideas clave 9.1. Introducción y objetivos 9.2. Representación del conocimiento Bibliografía.',
      temaSugerido: tema,
      pagina: 3,
    };
    const rdf: ChunkEntrada = {
      id: 'rdf',
      texto:
        '9.3. RDF El modelo RDF representa conocimiento mediante triples sujeto-predicado-objeto. Esta estructura permite describir recursos y relaciones de forma explícita para que puedan consultarse y reutilizarse.',
      temaSugerido: tema,
      pagina: 20,
    };

    const sel = seleccionarChunksPorTema([lectura, indice, rdf], undefined, 4);

    expect(sel.map((chunk) => chunk.id)).toEqual(['rdf', 'rdf', 'rdf', 'rdf']);
  });

  it('descarta respuestas de ejercicios existentes cuando hay teoría del tema', () => {
    const tema = 'Tema 6';
    const respuestaExistente: ChunkEntrada = {
      id: 'respuesta-existente',
      texto:
        'Respuesta a la pregunta 4: la tasa de verdaderos positivos se refiere a la proporción de instancias de una clase correctamente clasificadas. Pregunta 4 Test de aprendizaje supervisado.',
      temaSugerido: tema,
      pagina: 34,
    };
    const teoria: ChunkEntrada = {
      id: 'teoria',
      texto:
        '6.3. Clasificación En aprendizaje supervisado, cuando la salida esperada es una clase discreta, el modelo debe aprender una frontera de decisión a partir de ejemplos etiquetados y después evaluarse con datos no usados en el entrenamiento.',
      temaSugerido: tema,
      pagina: 17,
    };

    const sel = seleccionarChunksPorTema([respuestaExistente, teoria], undefined, 3);

    expect(sel.map((chunk) => chunk.id)).toEqual(['teoria', 'teoria', 'teoria']);
  });

  it('descarta recursos A fondo y URLs cuando hay teoría suficiente del tema', () => {
    const tema = 'Tema 6';
    const recurso: ChunkEntrada = {
      id: 'recurso-a-fondo',
      texto:
        'Aprendizaje Automático en Coursera Andrew Ng. (s. f.). Supervised Machine Learning: Regression and Classification. https://www.coursera.org/learn/machine-learning Coursera ofrece un curso autocontenido. A fondo Inteligencia artificial e ingeniería del conocimiento Tema 6. A fondo.',
      temaSugerido: tema,
      pagina: 55,
    };
    const teoria: ChunkEntrada = {
      id: 'clasificacion-teoria',
      texto:
        'Clasificación En aprendizaje supervisado, cuando la salida esperada es una etiqueta discreta, el problema se denomina clasificación y debe evaluarse con ejemplos no usados durante el entrenamiento.',
      temaSugerido: tema,
      pagina: 16,
    };

    const sel = seleccionarChunksPorTema([recurso, teoria], undefined, 4);

    expect(sel.map((chunk) => chunk.id)).toEqual([
      'clasificacion-teoria',
      'clasificacion-teoria',
      'clasificacion-teoria',
      'clasificacion-teoria',
    ]);
  });

  it('el fallback determinista no cita respuestas de ejercicios existentes si el chunk contiene teoría útil', () => {
    const chunk: ChunkEntrada = {
      id: 'supervisado',
      texto:
        'Respuesta a la pregunta 4: la tasa de verdaderos positivos se refiere a la proporción de instancias de una clase correctamente clasificadas. 6.3. Clasificación En aprendizaje supervisado, cuando la salida esperada es una clase discreta, el modelo aprende a asignar entradas a categorías.',
      temaSugerido: 'Tema 6',
      fuenteTitulo: 'Tema 6. Aprendizaje supervisado',
      pagina: 17,
      parrafoInicio: 1,
    };

    const [ejercicio] = generarEjerciciosDeterministas({
      chunks: [chunk],
      parametros: {
        asignaturaId: 'ia-101',
        numEjercicios: 1,
        tipos: ['pregunta_abierta'],
        dificultadMin: 1,
        dificultadMax: 5,
      },
      modelo: 'qwen3.6',
    });

    expect(ejercicio?.cita.fragmentoLiteral).not.toContain('Respuesta a la pregunta');
    expect(ejercicio?.cita.fragmentoLiteral).toContain('Clasificación');
  });

  it('en fallback determinista evita enunciados genéricos y fragmentos administrativos', () => {
    const chunk: ChunkEntrada = {
      id: 'web-semantica',
      texto:
        '9.1. Introducción y objetivos Para estudiar este tema debes completarlo con las páginas 56-58, disponibles en el aula virtual bajo licencia CEDRO. 9.3. RDF El modelo RDF representa conocimiento mediante triples sujeto-predicado-objeto. Esta estructura permite describir recursos y relaciones de forma explícita.',
      temaSugerido: 'Tema 9',
      fuenteTitulo: 'Tema 9. Representación de conocimiento. Web Semántica',
      pagina: 20,
      parrafoInicio: 2,
    };

    const [ejercicio] = generarEjerciciosDeterministas({
      chunks: [chunk],
      parametros: {
        asignaturaId: 'ia-101',
        numEjercicios: 1,
        tipos: ['test_opcion_multiple'],
        dificultadMin: 1,
        dificultadMax: 5,
      },
      modelo: 'qwen3.6',
    });

    expect(ejercicio?.tipo).toBe('test_opcion_multiple');
    expect(ejercicio?.enunciado).not.toContain('concepto trabajado en el fragmento');
    expect(ejercicio?.cita.fragmentoLiteral).not.toContain('Para estudiar este tema');
    expect(ejercicio?.cita.fragmentoLiteral).toContain('RDF');
  });
});

// ---------------------------------------------------------------------
// Generador: happy path
// ---------------------------------------------------------------------

describe('generarEjercicios — happy path', () => {
  it('genera 4 ejercicios (1 por tipo) con citas verificables', async () => {
    const drv = driverMock({
      test_opcion_multiple: [
        jsonOpcionMultipleValido(
          CHUNK_ASTAR.id,
          'El algoritmo A* combina coste real (g) y heurística (h).',
        ),
      ],
      pregunta_abierta: [
        jsonPreguntaAbiertaValido(CHUNK_ASTAR.id, 'A* combina coste real (g) y heurística (h)'),
      ],
      problema_calculo: [jsonProblemaCalculoValido(CHUNK_ASTAR.id, 'f = g + h')],
      ejercicio_codigo: [jsonCodigoValido(CHUNK_ASTAR.id, 'menor f = g + h')],
    });
    const r = await generarEjercicios({
      chunks: [CHUNK_ASTAR],
      parametros: {
        asignaturaId: 'ia-101',
        numEjercicios: 4,
        tipos: ['test_opcion_multiple', 'pregunta_abierta', 'problema_calculo', 'ejercicio_codigo'],
        dificultadMin: 1,
        dificultadMax: 3,
      },
      driverLlm: drv,
      modelo: 'claude-opus-4-7',
    });
    expect(r).toHaveLength(4);
    // Cada uno conserva el id técnico en JSON, pero la fuente visible es docente.
    for (const e of r) {
      expect(e.cita.chunkId).toBe(CHUNK_ASTAR.id);
      expect(CHUNK_ASTAR.texto.includes(e.cita.fragmentoLiteral)).toBe(true);
      expect(e.cita.fuente).toContain('tema-01');
      expect(e.cita.fuente).toContain('p. 1');
      expect(e.cita.fuente).not.toContain(CHUNK_ASTAR.id);
    }
  });

  it('usa 131072 tokens de salida por defecto y permite ajustar el presupuesto', async () => {
    const drvDefecto = driverMock({
      test_opcion_multiple: [jsonOpcionMultipleValido(CHUNK_ASTAR.id, 'algoritmo A*')],
    });
    await generarEjercicios({
      chunks: [CHUNK_ASTAR],
      parametros: {
        asignaturaId: 'ia-101',
        numEjercicios: 1,
        tipos: ['test_opcion_multiple'],
        dificultadMin: 1,
        dificultadMax: 3,
      },
      driverLlm: drvDefecto,
      modelo: 'claude-opus-4-7',
    });
    expect(drvDefecto.invocaciones[0]?.maxTokens).toBe(131072);

    const drvExtendido = driverMock({
      test_opcion_multiple: [jsonOpcionMultipleValido(CHUNK_ASTAR.id, 'algoritmo A*')],
    });
    await generarEjercicios({
      chunks: [CHUNK_ASTAR],
      parametros: {
        asignaturaId: 'ia-101',
        numEjercicios: 1,
        tipos: ['test_opcion_multiple'],
        dificultadMin: 1,
        dificultadMax: 3,
      },
      driverLlm: drvExtendido,
      modelo: 'claude-opus-4-7',
      maxTokensSalida: 8192,
    });
    expect(drvExtendido.invocaciones[0]?.maxTokens).toBe(8192);
  });

  it('añade el localizador exacto a la explicación de la opción correcta', async () => {
    const drv = driverMock({
      test_opcion_multiple: [
        jsonOpcionMultipleValido(
          CHUNK_ASTAR_LOCALIZADO.id,
          'El algoritmo A* combina coste real (g) y heurística (h).',
        ),
      ],
    });

    const r = await generarEjercicios({
      chunks: [CHUNK_ASTAR_LOCALIZADO],
      parametros: {
        asignaturaId: 'ia-101',
        numEjercicios: 1,
        tipos: ['test_opcion_multiple'],
        dificultadMin: 1,
        dificultadMax: 3,
      },
      driverLlm: drv,
      modelo: 'claude-opus-4-7',
    });

    const ejercicio = r[0];
    expect(ejercicio?.tipo).toBe('test_opcion_multiple');
    if (ejercicio?.tipo !== 'test_opcion_multiple') return;
    const correcta = ejercicio.opciones.find((opcion) => opcion.correcta);
    expect(correcta?.explicacion).toContain('PDF/Tema: Tema 2. Busqueda, p. 12, párr. 4');
  });

  it('también añade el localizador exacto en tests deterministas', () => {
    const r = generarEjerciciosDeterministas({
      chunks: [CHUNK_ASTAR_LOCALIZADO],
      parametros: {
        asignaturaId: 'ia-101',
        numEjercicios: 1,
        tipos: ['test_opcion_multiple'],
        dificultadMin: 1,
        dificultadMax: 3,
      },
      modelo: 'kimi-k2.6:cloud',
      motivoDegradado: 'timeout de prueba',
    });

    const ejercicio = r[0];
    expect(ejercicio?.tipo).toBe('test_opcion_multiple');
    if (ejercicio?.tipo !== 'test_opcion_multiple') return;
    const correcta = ejercicio.opciones.find((opcion) => opcion.correcta);
    expect(correcta?.explicacion).toContain('PDF/Tema: Tema 2. Busqueda, p. 12, párr. 4');
    expect(ejercicio.enunciado).toContain('algoritmo A*');
    expect(ejercicio.enunciado).not.toContain('PDF');
    expect(ejercicio.opciones.map((opcion) => opcion.texto).join('\n')).not.toContain(
      'localizar PDF',
    );
  });

  it('el fallback determinista pregunta contenido del tema, no normas de citación', () => {
    const r = generarEjerciciosDeterministas({
      chunks: [CHUNK_IA_INTRO],
      parametros: {
        asignaturaId: 'ia-101',
        numEjercicios: 1,
        tipos: ['test_opcion_multiple'],
        dificultadMin: 1,
        dificultadMax: 3,
      },
      modelo: 'kimi-k2.6:cloud',
      motivoDegradado: 'timeout de prueba',
    });

    const ejercicio = r[0];
    expect(ejercicio?.tipo).toBe('test_opcion_multiple');
    if (ejercicio?.tipo !== 'test_opcion_multiple') return;
    expect(ejercicio.enunciado).toContain('qué dos áreas');
    expect(ejercicio.opciones[0]?.texto).toContain('Inteligencia Artificial');
    expect(ejercicio.opciones[0]?.texto).toContain('Ingeniería del Conocimiento');
    const textoCompleto = [
      ejercicio.enunciado,
      ...ejercicio.opciones.map((opcion) => opcion.texto),
    ].join('\n');
    expect(textoCompleto).not.toContain('localizar PDF');
    expect(textoCompleto).not.toContain('cita literal');
    expect(textoCompleto).not.toContain('definición genérica de internet');
  });

  it('el fallback determinista genera tests de contenido sobre clasificación', () => {
    const r = generarEjerciciosDeterministas({
      chunks: [CHUNK_CLASIFICACION],
      parametros: {
        asignaturaId: 'ia-101',
        numEjercicios: 1,
        tipos: ['test_opcion_multiple'],
        dificultadMin: 1,
        dificultadMax: 3,
      },
      modelo: 'qwen3.6',
      motivoDegradado: 'salida LLM descartada por cita débil',
    });

    const ejercicio = r[0];
    expect(ejercicio?.tipo).toBe('test_opcion_multiple');
    if (ejercicio?.tipo !== 'test_opcion_multiple') return;
    expect(ejercicio.enunciado).toContain('clasificación');
    expect(ejercicio.opciones.find((opcion) => opcion.correcta)?.texto).toContain(
      'etiqueta discreta',
    );
    expect(ejercicio.opciones.map((opcion) => opcion.texto).join('\n')).not.toContain(
      'localizar PDF',
    );
  });

  it('el fallback determinista de problema_calculo propone una tarea aplicada, no una matriz de verificación', () => {
    const r = generarEjerciciosDeterministas({
      chunks: [CHUNK_CLASIFICACION],
      parametros: {
        asignaturaId: 'ia-101',
        numEjercicios: 1,
        tipos: ['problema_calculo'],
        dificultadMin: 1,
        dificultadMax: 3,
      },
      modelo: 'qwen3.6',
      motivoDegradado: 'salida LLM descartada por cita débil',
    });

    const ejercicio = r[0];
    expect(ejercicio?.tipo).toBe('problema_calculo');
    if (ejercicio?.tipo !== 'problema_calculo') return;
    expect(ejercicio.enunciado).toContain('clasificador binario');
    expect(ejercicio.enunciado).not.toContain('matriz de verificación');
    expect(ejercicio.solucion).toContain('87.5%');
    expect(ejercicio.cita.fuente).toContain('PDF/Tema: Tema 6. Aprendizaje supervisado');
  });

  it('el fallback determinista de código propone una función práctica del tema, no un verificador de citas', () => {
    const r = generarEjerciciosDeterministas({
      chunks: [CHUNK_CLASIFICACION],
      parametros: {
        asignaturaId: 'ia-101',
        numEjercicios: 1,
        tipos: ['ejercicio_codigo'],
        dificultadMin: 1,
        dificultadMax: 3,
      },
      modelo: 'qwen3.6',
      motivoDegradado: 'salida LLM descartada por cita débil',
    });

    const ejercicio = r[0];
    expect(ejercicio?.tipo).toBe('ejercicio_codigo');
    if (ejercicio?.tipo !== 'ejercicio_codigo') return;
    expect(ejercicio.enunciado).toContain('clasificador binario');
    expect(ejercicio.solucion).toContain('clasificar_score');
    expect(ejercicio.enunciado).not.toContain('referencia localizable');
    expect(ejercicio.enunciado).not.toContain('cita');
  });

  it('el fallback determinista de preguntas abiertas usa el concepto del fragmento y varía por nivel', () => {
    const r = generarEjerciciosDeterministas({
      chunks: [CHUNK_CLASIFICACION],
      parametros: {
        asignaturaId: 'ia-101',
        numEjercicios: 10,
        tipos: ['pregunta_abierta'],
        dificultadMin: 1,
        dificultadMax: 5,
      },
      modelo: 'qwen3.6',
      motivoDegradado: 'salida LLM descartada por timeout',
    });

    const preguntas = r.filter((ejercicio) => ejercicio.tipo === 'pregunta_abierta');
    expect(preguntas).toHaveLength(10);
    expect(preguntas.map((p) => p.dificultad)).toEqual([2, 2, 2, 3, 3, 3, 5, 5, 5, 5]);
    expect(new Set(preguntas.map((p) => p.enunciado)).size).toBeGreaterThanOrEqual(8);
    expect(preguntas[0]?.enunciado).toContain('clasificación');
    expect(preguntas.map((p) => p.enunciado).join('\n')).not.toContain('pregunta de comprobación');
  });

  it('el fallback determinista no convierte frases de transición en conceptos de preguntas abiertas', () => {
    const chunks: ChunkEntrada[] = [
      {
        id: 'ganancia',
        texto:
          'Con base en estos resultados, el atributo que mayor ganancia de información aporta es Pronóstico y se situaría en el nodo raíz del árbol que ID3 generaría.',
        fuenteTitulo: 'Tema 6. Aprendizaje supervisado',
        temaSugerido: 'Tema 6',
        pagina: 40,
        parrafoInicio: 1,
      },
      {
        id: 'pasos-arbol',
        texto:
          'Figura 4. Pasos para construir árboles de decisión. Fuente: elaboración propia. La forma de maximizar la separación resultante de discriminar usando un atributo en ID3 es minimizando la entropía del conjunto de datos después de la discriminación.',
        fuenteTitulo: 'Tema 6. Aprendizaje supervisado',
        temaSugerido: 'Tema 6',
        pagina: 19,
        parrafoInicio: 1,
      },
    ];

    const r = generarEjerciciosDeterministas({
      chunks,
      parametros: {
        asignaturaId: 'ia-101',
        numEjercicios: 2,
        tipos: ['pregunta_abierta'],
        dificultadMin: 1,
        dificultadMax: 5,
      },
      modelo: 'qwen3.6',
    });

    const texto = r.map((ejercicio) => ejercicio.enunciado).join('\n');
    expect(texto).toContain('entropía y ganancia de información');
    expect(texto).not.toContain('Con base en estos resultados');
    expect(texto).not.toContain('Pasos para construir');
    expect(r[1]?.cita.fragmentoLiteral).not.toContain('Pasos para construir');
  });

  it('el fallback determinista no usa transiciones editoriales como conceptos evaluables', () => {
    const chunks: ChunkEntrada[] = [
      {
        id: 'emergente',
        texto:
          'Otro aspecto relacionado es la inteligencia emergente, en la que un comportamiento inteligente surge como producto de un conjunto de agentes no inteligentes o de inteligencia limitada.',
        fuenteTitulo:
          'Tema 1. Introduccion a la inteligencia artificial y a la ingenieria del conocimiento',
        temaSugerido: 'Tema 1',
        pagina: 19,
        parrafoInicio: 1,
      },
      {
        id: 'hitos',
        texto:
          'Estos hitos dan muestra del avance realizado en el área, aunque también reflejan que la Inteligencia Artificial necesitó décadas para obtener resultados robustos en tareas complejas.',
        fuenteTitulo:
          'Tema 1. Introduccion a la inteligencia artificial y a la ingenieria del conocimiento',
        temaSugerido: 'Tema 1',
        pagina: 14,
        parrafoInicio: 1,
      },
      {
        id: 'capitulo',
        texto:
          'Este capítulo dará una visión muy general de estos conceptos para que el alumno pueda situar ambas áreas dentro de la informática. En este tema se presentará una introducción a la Inteligencia Artificial y la Ingeniería del Conocimiento.',
        fuenteTitulo:
          'Tema 1. Introduccion a la inteligencia artificial y a la ingenieria del conocimiento',
        temaSugerido: 'Tema 1',
        pagina: 8,
        parrafoInicio: 1,
      },
    ];

    const r = generarEjerciciosDeterministas({
      chunks,
      parametros: {
        asignaturaId: 'ia-101',
        numEjercicios: 6,
        tipos: ['test_opcion_multiple', 'pregunta_abierta'],
        dificultadMin: 1,
        dificultadMax: 5,
      },
      modelo: 'qwen3.6',
    });

    const texto = r.map((ejercicio) => ejercicio.enunciado).join('\n');
    expect(texto).toContain('inteligencia emergente');
    expect(texto).toContain('hitos de la Inteligencia Artificial');
    expect(texto).toContain('Inteligencia Artificial e Ingeniería del Conocimiento');
    expect(texto).not.toContain('Otro aspecto relacionado');
    expect(texto).not.toContain('Estos hitos dan muestra');
    expect(texto).not.toContain('Este capítulo dará');
  });

  it('prefiere el título del tema antes que el pie de página común del PDF', () => {
    const r = generarEjerciciosDeterministas({
      chunks: [
        {
          id: 'busqueda-con-footer',
          texto:
            'El estado inicial y el test de meta permiten modelar el problema de búsqueda. Ideas clave Inteligencia artificial e ingeniería del conocimiento Tema 2. Ideas clave 9',
          fuenteTitulo: 'Tema 2. Busqueda',
          temaSugerido: 'Tema 2',
          pagina: 9,
          parrafoInicio: 1,
        },
      ],
      parametros: {
        asignaturaId: 'ia-101',
        numEjercicios: 2,
        tipos: ['pregunta_abierta'],
        dificultadMin: 1,
        dificultadMax: 5,
      },
      modelo: 'qwen3.6',
    });

    const texto = r.map((ejercicio) => ejercicio.enunciado).join('\n');
    expect(texto).toContain('Busqueda');
    expect(texto).not.toContain('Inteligencia Artificial e Ingeniería del Conocimiento');
  });

  it('limpia footers del fragmento antes de extraer conceptos de redes neuronales', () => {
    const r = generarEjerciciosDeterministas({
      chunks: [
        {
          id: 'neurona-con-footer',
          texto:
            'Por último, calculamos la salida de la neurona de la capa de salida, que es la salida de la red y: Solución y=0.641 Entrenamientos Inteligencia artificial e ingeniería del conocimiento Tema 8.',
          fuenteTitulo: 'Tema 8. Redes de neuronas',
          temaSugerido: 'Tema 8',
          pagina: 33,
          parrafoInicio: 1,
        },
      ],
      parametros: {
        asignaturaId: 'ia-101',
        numEjercicios: 1,
        tipos: ['pregunta_abierta'],
        dificultadMin: 1,
        dificultadMax: 5,
      },
      modelo: 'qwen3.6',
    });

    expect(r[0]?.enunciado).toContain('redes de neuronas artificiales');
    expect(r[0]?.enunciado).not.toContain('Inteligencia Artificial e Ingeniería del Conocimiento');
  });

  it('normaliza una solucion numerica finita de problema_calculo antes de validar', async () => {
    const drv = driverMock({
      problema_calculo: [jsonProblemaCalculoConSolucionNumerica(CHUNK_ASTAR.id, 'f = g + h')],
    });

    const r = await generarEjercicios({
      chunks: [CHUNK_ASTAR],
      parametros: {
        asignaturaId: 'ia-101',
        numEjercicios: 1,
        tipos: ['problema_calculo'],
        dificultadMin: 1,
        dificultadMax: 3,
      },
      driverLlm: drv,
      modelo: 'claude-opus-4-7',
    });

    expect(r).toHaveLength(1);
    expect(r[0]?.tipo).toBe('problema_calculo');
    if (r[0]?.tipo === 'problema_calculo') {
      expect(r[0].solucion).toBe('330');
    }
  });

  it('asigna ids únicos a cada ejercicio (defensa contra LLM con ids duplicados)', async () => {
    const drv = driverMock({
      test_opcion_multiple: [
        jsonOpcionMultipleValido(CHUNK_ASTAR.id, 'algoritmo A*'),
        jsonOpcionMultipleValido(CHUNK_ASTAR.id, 'coste real (g)'),
      ],
    });
    const r = await generarEjercicios({
      chunks: [CHUNK_ASTAR],
      parametros: {
        asignaturaId: 'ia-101',
        numEjercicios: 2,
        tipos: ['test_opcion_multiple'],
        dificultadMin: 1,
        dificultadMax: 3,
      },
      driverLlm: drv,
      modelo: 'claude-opus-4-7',
    });
    const ids = new Set(r.map((e) => e.id));
    expect(ids.size).toBe(r.length);
  });

  it('repara una cita con espacios o guiones normalizados si los tokens aparecen contiguos', async () => {
    const chunk: ChunkEntrada = {
      id: 'c-tema-07-kmedias',
      texto:
        'Videoclase 2. Clustering mediante el método K- medias  En esta videoclase encontrarás una explicación del algoritmo k- medias.',
      temaSugerido: 'tema-07',
      pagina: 7,
    };
    const drv = driverMock({
      test_opcion_multiple: [
        jsonOpcionMultipleValido(
          chunk.id,
          'Videoclase 2. Clustering mediante el método K-medias En esta videoclase encontrarás',
        ),
      ],
    });

    const r = await generarEjercicios({
      chunks: [chunk],
      parametros: {
        asignaturaId: 'ia-101',
        numEjercicios: 1,
        tipos: ['test_opcion_multiple'],
        dificultadMin: 1,
        dificultadMax: 3,
      },
      driverLlm: drv,
      modelo: 'claude-opus-4-7',
    });

    expect(r).toHaveLength(1);
    expect(r[0]?.cita.fragmentoLiteral).toBe(
      'Videoclase 2. Clustering mediante el método K- medias  En esta videoclase encontrarás',
    );
  });
});

// ---------------------------------------------------------------------
// Anti-alucinación: GEN_CITA_NO_VERIFICABLE
// ---------------------------------------------------------------------

describe('generarEjercicios — defensa anti-alucinación', () => {
  it('LLM devuelve fragmentoLiteral que NO está en el chunk → omite y emite advertencia GEN_CITA_NO_VERIFICABLE', async () => {
    const fragmentoInventado = 'A* es del año 1968 y lo inventó Hart, Nilsson y Raphael.';
    const drv = driverMock({
      // Intento 1 y 2 ambos con fragmento inventado.
      test_opcion_multiple: [
        jsonOpcionMultipleValido(CHUNK_ASTAR.id, fragmentoInventado),
        jsonOpcionMultipleValido(CHUNK_ASTAR.id, fragmentoInventado),
      ],
    });
    try {
      await generarEjercicios({
        chunks: [CHUNK_ASTAR],
        parametros: {
          asignaturaId: 'ia-101',
          numEjercicios: 1,
          tipos: ['test_opcion_multiple'],
          dificultadMin: 1,
          dificultadMax: 3,
        },
        driverLlm: drv,
        modelo: 'claude-opus-4-7',
      });
      throw new Error('debió fallar');
    } catch (e: unknown) {
      if (!esErrorTipado(e)) throw e;
      expect(e.codigo).toBe(CODIGOS_ERROR.GEN_INSUFICIENTES_EJERCICIOS);
      // Aviso interno: la causa del fracaso es GEN_CITA_NO_VERIFICABLE.
      const motivos = (e.metadatos?.motivos ?? []) as ReadonlyArray<string>;
      expect(motivos.some((m) => m.includes('GEN_CITA_NO_VERIFICABLE'))).toBe(true);
    }
  });

  it('LLM devuelve fragmento inventado al primer intento, válido al segundo → genera el ejercicio', async () => {
    const fragmentoInventado = 'inventado por Hart, Nilsson y Raphael en 1968.';
    const fragmentoValido = 'A* combina coste real (g) y heurística (h).';
    const drv = driverMock({
      test_opcion_multiple: [
        jsonOpcionMultipleValido(CHUNK_ASTAR.id, fragmentoInventado),
        jsonOpcionMultipleValido(CHUNK_ASTAR.id, fragmentoValido),
      ],
    });
    const r = await generarEjercicios({
      chunks: [CHUNK_ASTAR],
      parametros: {
        asignaturaId: 'ia-101',
        numEjercicios: 1,
        tipos: ['test_opcion_multiple'],
        dificultadMin: 1,
        dificultadMax: 3,
      },
      driverLlm: drv,
      modelo: 'claude-opus-4-7',
    });
    expect(r).toHaveLength(1);
    expect(r[0]?.cita.fragmentoLiteral).toBe(fragmentoValido);
    // El driver se invocó 2 veces (1 fallida + 1 reintento OK).
    expect(drv.invocaciones).toHaveLength(2);
  });

  it('rechaza citas literales pero recortadas al inicio del chunk y reintenta', async () => {
    const chunkPartido: ChunkEntrada = {
      id: 'c-tema-03-12-dlis',
      texto:
        'ica DLIS (Dynamic Largest Individual Sum) es del primer tipo. Otra frase completa útil para citar.',
      temaSugerido: 'tema-03',
      pagina: 15,
    };
    const drv = driverMock({
      test_opcion_multiple: [
        jsonOpcionMultipleValido(
          chunkPartido.id,
          'ica DLIS (Dynamic Largest Individual Sum) es del primer tipo.',
        ),
        jsonOpcionMultipleValido(chunkPartido.id, 'Otra frase completa útil para citar.'),
      ],
    });
    const r = await generarEjercicios({
      chunks: [chunkPartido],
      parametros: {
        asignaturaId: 'ia-101',
        numEjercicios: 1,
        tipos: ['test_opcion_multiple'],
        dificultadMin: 1,
        dificultadMax: 3,
      },
      driverLlm: drv,
      modelo: 'claude-opus-4-7',
    });

    expect(r).toHaveLength(1);
    expect(r[0]?.cita.fragmentoLiteral).toBe('Otra frase completa útil para citar.');
    expect(drv.invocaciones).toHaveLength(2);
  });

  it('rechaza problemas de cálculo con solución contradictoria y reintenta', async () => {
    const fragmentoValido = 'f = g + h';
    const drv = driverMock({
      problema_calculo: [
        jsonProblemaCalculoIncoherente(CHUNK_ASTAR.id, fragmentoValido),
        jsonProblemaCalculoValido(CHUNK_ASTAR.id, fragmentoValido),
      ],
    });
    const r = await generarEjercicios({
      chunks: [CHUNK_ASTAR],
      parametros: {
        asignaturaId: 'ia-101',
        numEjercicios: 1,
        tipos: ['problema_calculo'],
        dificultadMin: 1,
        dificultadMax: 3,
      },
      driverLlm: drv,
      modelo: 'claude-opus-4-7',
    });

    expect(r).toHaveLength(1);
    expect(r[0]?.tipo).toBe('problema_calculo');
    expect(r[0]?.id).toBe('ej-prob-001');
    expect(drv.invocaciones).toHaveLength(2);
  });

  it('rechaza ejercicios de código que implementan algoritmos no explicados por el fragmento', async () => {
    const fragmentoValido = 'El algoritmo A* combina coste real (g) y heurística (h).';
    const drv = driverMock({
      ejercicio_codigo: [
        jsonCodigoConAlgoritmoAjeno(CHUNK_ASTAR.id, fragmentoValido),
        jsonCodigoConceptualValido(CHUNK_ASTAR.id, fragmentoValido),
      ],
    });
    const r = await generarEjercicios({
      chunks: [CHUNK_ASTAR],
      parametros: {
        asignaturaId: 'ia-101',
        numEjercicios: 1,
        tipos: ['ejercicio_codigo'],
        dificultadMin: 1,
        dificultadMax: 3,
      },
      driverLlm: drv,
      modelo: 'claude-opus-4-7',
    });

    expect(r).toHaveLength(1);
    expect(r[0]?.tipo).toBe('ejercicio_codigo');
    expect(r[0]?.id).toBe('ej-ejer-001');
    expect(drv.invocaciones).toHaveLength(2);
  });

  it('rechaza clasificadores de código cuyos casos positivos no cumplen la condición literal', async () => {
    const chunkBusqueda: ChunkEntrada = {
      id: 'c-busqueda',
      texto:
        'Búsqueda y optimización: una forma muy común de resolver problemas es buscar de forma inteligente entre todas las posibles soluciones del problema.',
      temaSugerido: 'tema-01',
      pagina: 19,
    };
    const fragmentoValido = 'Búsqueda y optimización: una forma muy común de resolver problemas';
    const drv = driverMock({
      ejercicio_codigo: [
        jsonCodigoClasificadorBusquedaInconsistente(chunkBusqueda.id, fragmentoValido),
        jsonCodigoClasificadorBusquedaConsistente(chunkBusqueda.id, fragmentoValido),
      ],
    });

    const r = await generarEjercicios({
      chunks: [chunkBusqueda],
      parametros: {
        asignaturaId: 'ia-101',
        numEjercicios: 1,
        tipos: ['ejercicio_codigo'],
        dificultadMin: 1,
        dificultadMax: 3,
      },
      driverLlm: drv,
      modelo: 'claude-opus-4-7',
    });

    expect(r).toHaveLength(1);
    expect(r[0]?.tipo).toBe('ejercicio_codigo');
    expect(drv.invocaciones).toHaveLength(2);
  });

  it('rechaza clasificadores Python con keywords que no explican sus salidas esperadas', async () => {
    const chunk: ChunkEntrada = {
      id: 'c-creatividad',
      texto:
        'Creatividad computacional: la creatividad computacional involucra cualquier actividad creativa por parte de una máquina. Búsqueda y optimización: buscar de forma inteligente entre soluciones.',
      temaSugerido: 'tema-01',
      pagina: 19,
    };
    const fragmentoValido =
      'Creatividad computacional: la creatividad computacional involucra cualquier actividad creativa';
    const drv = driverMock({
      ejercicio_codigo: [
        jsonCodigoClasificadorKeywordsInconsistente(chunk.id, fragmentoValido),
        jsonCodigoClasificadorKeywordsConsistente(chunk.id, fragmentoValido),
      ],
    });

    const r = await generarEjercicios({
      chunks: [chunk],
      parametros: {
        asignaturaId: 'ia-101',
        numEjercicios: 1,
        tipos: ['ejercicio_codigo'],
        dificultadMin: 1,
        dificultadMax: 3,
      },
      driverLlm: drv,
      modelo: 'claude-opus-4-7',
    });

    expect(r).toHaveLength(1);
    expect(r[0]?.tipo).toBe('ejercicio_codigo');
    expect(drv.invocaciones).toHaveLength(2);
  });

  it('rellena un slot fallido usando un chunk alternativo antes de darlo por KO', async () => {
    const fragmentoAlternativo = 'El aprendizaje supervisado ajusta una función f(x)';
    const drv = driverMock({
      ejercicio_codigo: ['{}', '{}', jsonCodigoValido(CHUNK_SUPERVISADO.id, fragmentoAlternativo)],
    });

    const r = await generarEjercicios({
      chunks: [CHUNK_ASTAR, CHUNK_SUPERVISADO],
      parametros: {
        asignaturaId: 'ia-101',
        numEjercicios: 1,
        tipos: ['ejercicio_codigo'],
        dificultadMin: 1,
        dificultadMax: 3,
      },
      driverLlm: drv,
      modelo: 'claude-opus-4-7',
    });

    expect(r).toHaveLength(1);
    expect(r[0]?.cita.chunkId).toBe(CHUNK_SUPERVISADO.id);
    expect(drv.invocaciones).toHaveLength(3);
  });
});

// ---------------------------------------------------------------------
// JSON inválido / reintento / omisión
// ---------------------------------------------------------------------

describe('generarEjercicios — JSON inválido', () => {
  it('JSON malformado en primer intento, válido en segundo → genera', async () => {
    const drv = driverMock({
      test_opcion_multiple: [
        '{ no es JSON malformado',
        jsonOpcionMultipleValido(CHUNK_ASTAR.id, 'algoritmo A*'),
      ],
    });
    const r = await generarEjercicios({
      chunks: [CHUNK_ASTAR],
      parametros: {
        asignaturaId: 'ia-101',
        numEjercicios: 1,
        tipos: ['test_opcion_multiple'],
        dificultadMin: 1,
        dificultadMax: 3,
      },
      driverLlm: drv,
      modelo: 'claude-opus-4-7',
    });
    expect(r).toHaveLength(1);
  });

  it('JSON malformado en ambos intentos → omite ejercicio + GEN_INSUFICIENTES_EJERCICIOS si <50%', async () => {
    const drv = driverMock({
      test_opcion_multiple: [' no es JSON ', ' tampoco JSON '],
    });
    try {
      await generarEjercicios({
        chunks: [CHUNK_ASTAR],
        parametros: {
          asignaturaId: 'ia-101',
          numEjercicios: 1,
          tipos: ['test_opcion_multiple'],
          dificultadMin: 1,
          dificultadMax: 3,
        },
        driverLlm: drv,
        modelo: 'claude-opus-4-7',
      });
      throw new Error('debió fallar');
    } catch (e: unknown) {
      if (!esErrorTipado(e)) throw e;
      expect(e.codigo).toBe(CODIGOS_ERROR.GEN_INSUFICIENTES_EJERCICIOS);
    }
  });
});

// ---------------------------------------------------------------------
// Insuficientes
// ---------------------------------------------------------------------

describe('generarEjercicios — umbral 50%', () => {
  it('si el 50% se genera, devuelve la lista (no falla)', async () => {
    const drv = driverMock({
      test_opcion_multiple: [
        jsonOpcionMultipleValido(CHUNK_ASTAR.id, 'algoritmo A*'),
        ' JSON inválido ',
        ' JSON inválido tampoco ',
        jsonOpcionMultipleValido(CHUNK_ASTAR.id, 'coste real (g)'),
      ],
    });
    const r = await generarEjercicios({
      chunks: [CHUNK_ASTAR],
      parametros: {
        asignaturaId: 'ia-101',
        numEjercicios: 2,
        tipos: ['test_opcion_multiple'],
        dificultadMin: 1,
        dificultadMax: 3,
      },
      driverLlm: drv,
      modelo: 'claude-opus-4-7',
    });
    expect(r.length).toBeGreaterThanOrEqual(1);
  });
});

// ---------------------------------------------------------------------
// Casos límite
// ---------------------------------------------------------------------

describe('generarEjercicios — casos límite', () => {
  it('chunks vacío → GEN_CHUNKS_VACIOS', async () => {
    const drv = driverMock({});
    try {
      await generarEjercicios({
        chunks: [],
        parametros: {
          asignaturaId: 'ia-101',
          numEjercicios: 1,
          tipos: ['test_opcion_multiple'],
          dificultadMin: 1,
          dificultadMax: 3,
        },
        driverLlm: drv,
        modelo: 'claude-opus-4-7',
      });
      throw new Error('debió fallar');
    } catch (e: unknown) {
      if (!esErrorTipado(e)) throw e;
      expect(e.codigo).toBe(CODIGOS_ERROR.GEN_CHUNKS_VACIOS);
    }
  });

  it('driver LLM lanza → GEN_INSUFICIENTES_EJERCICIOS con causa anidada', async () => {
    const drv: DriverLLM = {
      proveedor: 'anthropic',
      async chat(): Promise<RespuestaLLM> {
        throw new ErrorTipado({
          codigo: 'LLM_PROVEEDOR_FALLO' as 'LLM_PROVEEDOR_FALLO',
          mensaje: 'mock fail',
        });
      },
    };
    try {
      await generarEjercicios({
        chunks: [CHUNK_ASTAR],
        parametros: {
          asignaturaId: 'ia-101',
          numEjercicios: 1,
          tipos: ['test_opcion_multiple'],
          dificultadMin: 1,
          dificultadMax: 3,
        },
        driverLlm: drv,
        modelo: 'claude-opus-4-7',
      });
      throw new Error('debió fallar');
    } catch (e: unknown) {
      if (!esErrorTipado(e)) throw e;
      expect(e.codigo).toBe(CODIGOS_ERROR.GEN_INSUFICIENTES_EJERCICIOS);
    }
  });
});
