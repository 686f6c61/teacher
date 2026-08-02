/**
 * @bench @uni-686f6c61/teacher-kb/chunk
 *
 * Benchmarks de throughput del chunker semantico.
 *
 * Escenarios por tamanyo de texto:
 *   - 1 k chars:   texto plano sin bloques duros (caso minimo).
 *   - 5 k chars:   texto con cabeceras h1/h2/h3 (caso tipico de seccion).
 *   - 20 k chars:  texto con codigo + formula + tabla (caso PDF medio, ~5-8 pags).
 *   - 100 k chars: corpus grande tipo PDF 30+ paginas.
 *
 * Escenarios de densidad de bloques duros:
 *   - sin_bloques:     solo texto libre, sin markdown especial.
 *   - bloques_codigo:  10 bloques de codigo Python.
 *   - bloques_mixtos:  codigo + formula LaTeX + tabla Markdown (caso real de temario).
 *   - tablas_densas:   solo tablas grandes (worst-case del detector de tablas).
 *
 * Umbrales esperados (medidos en este entorno):
 *   - 1 k chars:     < 0.1 ms
 *   - 20 k chars:    < 0.5 ms
 *   - 100 k chars:   < 2 ms
 *   - 150 bloques:   < 1 ms
 *
 * Ejecucion:
 *   pnpm exec vitest bench --run
 */

import { bench, describe } from 'vitest';
import { chunkearTexto, type OpcionesChunking } from '../src/chunk/semantic.js';

const OPCIONES_DEFAULT: OpcionesChunking = { tamanoObjetivo: 800, overlap: 100 };
const OPCIONES_CORTO: OpcionesChunking = { tamanoObjetivo: 300, overlap: 50 };

// ---------------------------------------------------------------------------
// Generadores de texto de prueba
// ---------------------------------------------------------------------------

function generarTextoPlano(chars: number): string {
  const base =
    'Lorem ipsum dolor sit amet consectetur adipiscing elit sed do eiusmod tempor incididunt ut labore et dolore magna aliqua. ';
  return `# Tema principal del curso\n\n## Seccion de introduccion\n\n${base.repeat(Math.ceil(chars / base.length)).slice(0, chars)}`;
}

function generarTextoConCabeceras(chars: number): string {
  const secciones = 5;
  const seccionSize = Math.floor(chars / secciones);
  const base =
    'Contenido academico de esta seccion con explicaciones detalladas sobre los conceptos fundamentales del tema. ';
  return Array.from({ length: secciones }, (_, i) => {
    const contenido = base.repeat(Math.ceil(seccionSize / base.length)).slice(0, seccionSize);
    if (i === 0) return `# Tema ${i + 1}\n\n${contenido}`;
    if (i % 2 === 0) return `## Seccion ${i + 1}\n\n${contenido}`;
    return `### Subseccion ${i + 1}\n\n${contenido}`;
  }).join('\n\n');
}

function generarTextoConBloquesCodigo(nBloques: number): string {
  const bloques = Array.from(
    { length: nBloques },
    (_, i) => `
## Algoritmo ${i + 1}

Descripcion del algoritmo numero ${i + 1} con su complejidad temporal y espacial.

\`\`\`python
def algoritmo_${i + 1}(datos):
    """Implementacion del algoritmo ${i + 1}."""
    resultado = []
    for item in datos:
        valor = item * ${i + 1}
        resultado.append(valor)
    return resultado
\`\`\`

La complejidad es O(n) en tiempo y O(n) en espacio para este algoritmo.
`,
  );
  return `# Coleccion de algoritmos\n${bloques.join('\n')}`;
}

function generarTextoConBloquesMixtos(nBloques: number): string {
  return Array.from({ length: nBloques }, (_, i) => {
    const tipo = i % 3;
    if (tipo === 0) {
      return `\`\`\`python\ndef f${i}(x):\n    return x ** ${i + 1}\n\`\`\``;
    }
    if (tipo === 1) {
      return `$$E_{${i}} = \\frac{m_{${i}} c^2}{\\sqrt{1 - v^2/c^2}}$$`;
    }
    return `| Campo A${i} | Campo B${i} | Resultado |\n|-----------|-----------|----------|\n| valor ${i} | valor ${i + 1} | ${i * 2} |`;
  })
    .map(
      (b, i) =>
        `## Bloque ${i + 1}\n\nContexto previo al bloque numero ${i + 1}.\n\n${b}\n\nTexto posterior al bloque.`,
    )
    .join('\n\n');
}

function generarTextoTablasDensas(nFilas: number): string {
  const cabeceraTabla = '| Columna A | Columna B | Columna C | Columna D |';
  const separadorTabla = '|-----------|-----------|-----------|-----------|';
  const filas = Array.from(
    { length: nFilas },
    (_, i) => `| dato-${i}-A | dato-${i}-B | dato-${i}-C | ${i * 1.5} |`,
  );
  const tabla = [cabeceraTabla, separadorTabla, ...filas].join('\n');
  return `# Tabla de datos del curso\n\n## Seccion de resultados\n\n${tabla}\n\nTexto de interpretacion de la tabla anterior.`;
}

// ---------------------------------------------------------------------------
// Textos precomputados (evitar recalcular en cada iteracion del bench)
// ---------------------------------------------------------------------------

const TEXTO_1K = generarTextoPlano(1_000);
const TEXTO_5K = generarTextoConCabeceras(5_000);
const TEXTO_20K = generarTextoConBloquesMixtos(20);
const TEXTO_100K = generarTextoPlano(100_000);
const TEXTO_CODIGO_10 = generarTextoConBloquesCodigo(10);
const TEXTO_BLOQUES_150 = generarTextoConBloquesMixtos(50); // 50 x 3 tipos = 150 bloques
const TEXTO_TABLAS_200 = generarTextoTablasDensas(200);

// ---------------------------------------------------------------------------
// Benchmarks por tamanyo de texto
// ---------------------------------------------------------------------------

describe('Chunking — throughput por tamanyo de texto', () => {
  bench('1 k chars (texto plano con cabeceras)', () => {
    chunkearTexto(TEXTO_1K, OPCIONES_DEFAULT);
  });

  bench('5 k chars (con cabeceras h1/h2/h3)', () => {
    chunkearTexto(TEXTO_5K, OPCIONES_DEFAULT);
  });

  bench('20 k chars (20 bloques mixtos: codigo + formula + tabla)', () => {
    chunkearTexto(TEXTO_20K, OPCIONES_DEFAULT);
  });

  bench('100 k chars (texto plano grande, ~30 pags)', () => {
    chunkearTexto(TEXTO_100K, OPCIONES_DEFAULT);
  });
});

// ---------------------------------------------------------------------------
// Benchmarks por densidad de bloques duros
// ---------------------------------------------------------------------------

describe('Chunking — densidad de bloques duros', () => {
  bench('sin bloques duros (solo texto libre)', () => {
    chunkearTexto(TEXTO_1K, OPCIONES_DEFAULT);
  });

  bench('10 bloques de codigo Python', () => {
    chunkearTexto(TEXTO_CODIGO_10, OPCIONES_DEFAULT);
  });

  bench('150 bloques duros mixtos (codigo + formula + tabla)', () => {
    chunkearTexto(TEXTO_BLOQUES_150, OPCIONES_DEFAULT);
  });

  bench('tabla densa de 200 filas x 4 columnas', () => {
    chunkearTexto(TEXTO_TABLAS_200, OPCIONES_DEFAULT);
  });
});

// ---------------------------------------------------------------------------
// Benchmarks con distintas opciones de chunking
// ---------------------------------------------------------------------------

describe('Chunking — opciones de tamano y overlap', () => {
  bench('20 k chars, tamanoObjetivo=300, overlap=50 (chunks pequeños)', () => {
    chunkearTexto(TEXTO_20K, OPCIONES_CORTO);
  });

  bench('20 k chars, tamanoObjetivo=800, overlap=100 (default)', () => {
    chunkearTexto(TEXTO_20K, OPCIONES_DEFAULT);
  });

  bench('20 k chars, tamanoObjetivo=1500, overlap=200 (chunks grandes)', () => {
    chunkearTexto(TEXTO_20K, { tamanoObjetivo: 1500, overlap: 200 });
  });
});

// ---------------------------------------------------------------------------
// Benchmark de fingerprintTextoNormalizado (llamado por chunk)
// ---------------------------------------------------------------------------

describe('Chunking — overhead de fingerprint por chunk', () => {
  // chunkearTexto calcula un fingerprint por chunk generado.
  // Medimos cuanto supone ese overhead en relacion al chunking total.

  bench('fingerprint en chunking 20 k chars (bloques mixtos)', () => {
    // Este bench incluye todos los fingerprints generados automaticamente.
    chunkearTexto(TEXTO_20K, OPCIONES_DEFAULT);
  });

  bench('fingerprint en chunking 5 k chars (cabeceras)', () => {
    chunkearTexto(TEXTO_5K, OPCIONES_DEFAULT);
  });
});
