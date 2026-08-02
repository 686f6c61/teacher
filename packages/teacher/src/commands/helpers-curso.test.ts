/**
 * Tests de extracción de referencias bibliográficas del propio temario
 * (tipo A del plan de referencias: vienen ya citadas en los PDFs).
 */
import type { ChunkParaGeneracion } from '@uni-686f6c61/teacher-kb';
import { describe, expect, it } from 'vitest';
import {
  extraerConceptosBibliografia,
  extraerReferenciasDelTemario,
  seleccionarBibliografiaExterna,
  seleccionarChunksBibliografia,
  seleccionarChunksGrafo,
} from './helpers-curso.js';

const chunk = (id: string, texto: string): ChunkParaGeneracion => ({
  id,
  texto,
  contentType: 'text',
  pagina: 1,
  fuenteTitulo: 'Tema 1',
  parrafoInicio: 1,
  parrafoFin: 1,
});

describe('extraerReferenciasDelTemario', () => {
  it('extrae las citas APA reales del texto del temario', () => {
    const chunks = [
      chunk(
        'a',
        'Según Sommerville, I. (2005).   Ingeniería del software . Pearson. El proceso...',
      ),
      chunk(
        'b',
        'Pressman, R.S. (2002).   Ingeniería del software, un enfoque práctico . Mc Graw Hill.',
      ),
      chunk(
        'c',
        'Brooks, F. (1987).   No silver bullet: essence and accidents of software engineering . Addison Wesley.',
      ),
    ];
    const refs = extraerReferenciasDelTemario(chunks, 5);
    expect(refs.length).toBe(3);
    expect(refs[0]?.metadataCurada.titulo).toContain('Ingeniería del software');
    expect(refs[0]?.metadataCurada.autores[0]?.apellido).toBe('Sommerville');
    expect(refs[0]?.metadataCurada.anio).toBe(2005);
    expect(refs[0]?.relevancia).toContain('temario');
  });

  it('deduplica la misma cita repetida en varios fragmentos', () => {
    const chunks = [
      chunk('a', 'Sommerville, I. (2005).   Ingeniería del software . Pearson.'),
      chunk('b', 'Sommerville, I. (2005). Ingeniería del software . Pearson.'),
      chunk('c', 'Sommerville, I. (2005).  Ingeniería del software . Pearson.'),
    ];
    expect(extraerReferenciasDelTemario(chunks, 5).length).toBe(1);
  });

  it('ignora texto sin citas', () => {
    expect(extraerReferenciasDelTemario([chunk('a', 'Texto normal sin citas.')], 5)).toHaveLength(
      0,
    );
  });
});

describe('seleccionarChunksGrafo', () => {
  it('prioriza texto docente y no captions de figuras cuando hay contexto suficiente', () => {
    const chunks = [
      {
        ...chunk('fig1', 'Figura detectada en PDF/Tema: demo.pdf, p. 4. Zona visual: x=1.'),
        contentType: 'figure_caption',
      },
      chunk(
        't1',
        '10.1. Introducción y objetivos. Los sistemas expertos ayudan a modelar conocimiento experto y reglas de decisión.',
      ),
      chunk(
        't2',
        '10.2. Sistemas expertos. La base de conocimiento y el motor de inferencia permiten justificar conclusiones.',
      ),
      chunk(
        't3',
        '10.3. Sistemas de soporte a la decisión. Un DSS ayuda al humano a tomar decisiones en contextos cambiantes.',
      ),
    ];

    const seleccionados = seleccionarChunksGrafo(chunks, 3);

    expect(seleccionados.map((c) => c.id)).not.toContain('fig1');
    expect(seleccionados).toHaveLength(3);
  });

  it('mantiene captions si no hay texto docente suficiente', () => {
    const chunks = [
      {
        ...chunk('fig1', 'Figura detectada en PDF/Tema: demo.pdf, p. 4. Zona visual: x=1.'),
        contentType: 'figure_caption',
      },
    ];

    expect(seleccionarChunksGrafo(chunks, 3).map((c) => c.id)).toEqual(['fig1']);
  });
});

describe('seleccionarBibliografiaExterna', () => {
  it('prioriza bibliografía del tema y evita referencias de otros capítulos por coincidencia débil', () => {
    const chunks = [
      chunk(
        'indice',
        'Índice Esquema Videoclases Tema 2. Búsqueda heurística y A*. Tema 9. Ontologías y web semántica. Tema 10. Sistemas expertos y DSS.',
      ),
      chunk(
        't10-1',
        '10.2. Sistemas expertos. La base de conocimiento, las reglas y el motor de inferencia permiten explicar conclusiones al usuario.',
      ),
      chunk(
        't10-2',
        '10.3. Sistemas de soporte a la decisión DSS. Ayudan en la toma de decisiones con modelos, datos y escenarios.',
      ),
    ];

    const refs = seleccionarBibliografiaExterna('Tema 10. Sistemas expertos y DSS', chunks, 8);
    const ids = refs.map((r) => r.id);

    expect(ids).toEqual(
      expect.arrayContaining([
        'buchanan-shortliffe-mycin',
        'giarratano-riley-expert-systems',
        'sprague-dss-framework',
        'keen-scott-morton-dss',
      ]),
    );
    expect(ids).not.toContain('hart-nilsson-raphael-astar');
    expect(ids).not.toContain('gruber-ontology');
  });

  it('mantiene al menos 10 referencias docentes cuando el tema tiene catálogo suficiente', () => {
    const chunks = [
      chunk(
        't10-1',
        '10.2. Sistemas expertos. MYCIN, reglas, base de conocimiento, motor de inferencia, encadenamiento hacia adelante y hacia atrás, explicación e incertidumbre.',
      ),
      chunk(
        't10-2',
        '10.3. DSS. Los sistemas de soporte a la decisión ayudan a la toma de decisiones con modelos, datos, escenarios y apoyo organizativo.',
      ),
    ];

    const refs = seleccionarBibliografiaExterna('Tema 10. Sistemas expertos y DSS', chunks, 10);
    const ids = refs.map((r) => r.id);

    expect(refs.length).toBeGreaterThanOrEqual(10);
    expect(ids).toEqual(
      expect.arrayContaining([
        'waterman-guide-expert-systems',
        'jackson-introduction-expert-systems',
        'clancey-heuristic-classification',
        'davis-shrobe-szolovits-knowledge-representation',
      ]),
    );
  });
});

describe('seleccionarChunksBibliografia', () => {
  it('descarta front matter o índices antes de buscar lecturas externas', () => {
    const chunks = [
      chunk(
        'indice',
        'Índice Esquema Videoclases Tema 2. Búsqueda heurística y A*. Tema 9. Ontologías y web semántica. Tema 10. Sistemas expertos y DSS.',
      ),
      chunk('tema', '10.2. Sistemas expertos. Reglas y motor de inferencia.'),
    ];

    expect(seleccionarChunksBibliografia('Tema 10. Sistemas expertos y DSS', chunks)).toHaveLength(
      1,
    );
  });
});

describe('extraerConceptosBibliografia', () => {
  it('elimina conceptos incompletos o demasiado genéricos de la búsqueda APA', () => {
    const conceptos = extraerConceptosBibliografia([
      chunk('a', 'Sirve para SISTEMAS EXPERTOS. Ventajas y Modelado de Sistemas de soporte.'),
      chunk('b', 'El motor de inferencia usa reglas y una base de conocimiento.'),
    ]);

    expect(conceptos).not.toContain('Sirve');
    expect(conceptos).not.toContain('Ventajas');
    expect(conceptos).not.toContain('Modelado');
    expect(conceptos.some((c) => /Sistemas expertos/iu.test(c))).toBe(true);
  });
});
