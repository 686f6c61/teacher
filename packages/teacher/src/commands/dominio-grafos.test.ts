/**
 * Tests de producto para grafos docentes: el mapa debe relacionar
 * conceptos del tema, no convertir el temario en una secuencia visual.
 */
import type { ChunkParaGeneracion } from '@uni-686f6c61/teacher-kb';
import { describe, expect, it } from 'vitest';
import {
  agruparNodosTemaEditorial,
  crearGrafoTemaUniversal,
  crearHtmlEstaticoGrafoDocente,
  crearHtmlInteractivoGrafoDocente,
  formatearGrafoDocenteMarkdown,
  seleccionarAristasTemaEditorial,
  seleccionarConceptosTemaGrafo,
} from './dominio-grafos.js';

const chunk = (id: string, texto: string, pagina: number): ChunkParaGeneracion => ({
  id,
  texto,
  contentType: 'text',
  pagina,
  fuenteTitulo: 'Tema 10. Sistemas expertos y DSS',
  parrafoInicio: 1,
  parrafoFin: 1,
});

describe('grafo conceptual docente', () => {
  it('prioriza conceptos académicos y evita restos documentales', () => {
    const conceptos = seleccionarConceptosTemaGrafo(
      [
        chunk(
          'c1',
          '10.2. Sistemas expertos. Los sistemas expertos se componen de base de conocimiento, reglas y motor de inferencia.',
          9,
        ),
        chunk(
          'c2',
          'Precisamente algunas de las más importantes son ventajas y limitaciones. Descripción visual. Entrenamientos Test.',
          10,
        ),
        chunk(
          'c3',
          '10.3. Sistemas de soporte a la decisión. Un DSS ayuda a comparar escenarios y apoyar decisiones humanas.',
          18,
        ),
      ],
      8,
    );

    expect(conceptos).toEqual(
      expect.arrayContaining(['Sistemas expertos', 'Base de conocimiento', 'Motor de inferencia']),
    );
    expect(conceptos).not.toContain('Precisamente');
    expect(conceptos).not.toContain('Descripción visual');
    expect(conceptos).not.toContain('Entrenamientos Test');
  });

  it('genera relaciones conceptuales, no una cadena tipo kanban', () => {
    const grafo = crearGrafoTemaUniversal('Tema 10', [
      chunk(
        'c1',
        '10.2. Sistemas expertos. Los sistemas expertos se componen de base de conocimiento, reglas y motor de inferencia.',
        9,
      ),
      chunk(
        'c2',
        'La base de conocimiento contiene hechos y reglas. El motor de inferencia usa esas reglas para obtener conclusiones verificables.',
        11,
      ),
      chunk(
        'c3',
        'Las ventajas y limitaciones de los sistemas expertos contrastan con los sistemas de soporte a la decisión, que apoyan decisiones humanas.',
        17,
      ),
    ]);
    const markdown = formatearGrafoDocenteMarkdown(grafo);

    expect(markdown).not.toContain('secuencia docente');
    expect(markdown).not.toContain('misma zona');
    expect(markdown).toContain('subgraph tema_actual["Núcleo · Tema 10"]');
    expect(markdown).not.toContain('g_conceptos_importantes_del_tema');
    expect(
      grafo.aristas.some((arista) => arista.source !== 'tema' && arista.target !== 'tema'),
    ).toBe(true);
    expect(
      grafo.aristas.some((arista) => ['compone', 'usa', 'contrasta'].includes(arista.label)),
    ).toBe(true);
  });

  it('ordena la vista Mermaid como mapa editorial: base, núcleo y aplicación', () => {
    const grafo = crearGrafoTemaUniversal('Tema 10', [
      chunk(
        'c1',
        '10.2. Sistemas expertos. Los sistemas expertos se componen de base de conocimiento, reglas y motor de inferencia.',
        9,
      ),
      chunk(
        'c2',
        'La base de conocimiento contiene hechos y reglas. El motor de inferencia usa esas reglas para obtener conclusiones verificables.',
        11,
      ),
      chunk(
        'c3',
        'Los motores de inferencia se dividen en encadenamiento hacia adelante y encadenamiento hacia atrás.',
        12,
      ),
      chunk(
        'c4',
        'Los sistemas de soporte a la decisión incluyen base de datos, base de conocimiento, modelo o sistema gestor de modelos e interfaz de usuario.',
        18,
      ),
      chunk(
        'c5',
        'Dendral, Mycin, Executive Information System, Group Decision Support System y Clinical Decision Support System son casos usados para aplicar el tema.',
        20,
      ),
    ]);

    const bloques = agruparNodosTemaEditorial(grafo);
    const aristas = seleccionarAristasTemaEditorial(grafo, bloques);

    expect(bloques.nucleo.some((nodo) => nodo.tipo === 'tema')).toBe(true);
    expect(
      new Set([...bloques.base, ...bloques.nucleo, ...bloques.salidas].map((nodo) => nodo.id)),
    ).toEqual(new Set(grafo.nodos.map((nodo) => nodo.id)));
    expect(aristas.every((arista) => arista.label.length <= 40)).toBe(true);
  });

  it('incluye controles de zoom y descarga PNG en el HTML del grafo', () => {
    const grafo = crearGrafoTemaUniversal('Tema 10', [
      chunk(
        'c1',
        '10.2. Sistemas expertos. Los sistemas expertos se componen de base de conocimiento, reglas y motor de inferencia.',
        9,
      ),
      chunk(
        'c2',
        'Los motores de inferencia se dividen en encadenamiento hacia adelante y encadenamiento hacia atrás.',
        12,
      ),
    ]);
    const html = crearHtmlEstaticoGrafoDocente(grafo);

    expect(html).toContain('data-graph-zoom="in"');
    expect(html).toContain('data-graph-zoom="out"');
    expect(html).toContain('data-graph-download-png=');
    expect(html).toContain('Descargar PNG ultra');
    expect(html).toContain('activarArrastreLienzo');
    expect(html).toContain('is-panning');
  });

  it('mantiene el HTML interactivo como mapa Mermaid y evita el layout por columnas', () => {
    const grafo = crearGrafoTemaUniversal('Tema 10', [
      chunk(
        'c1',
        '10.2. Sistemas expertos. Los sistemas expertos se componen de base de conocimiento, reglas y motor de inferencia.',
        9,
      ),
      chunk(
        'c2',
        'Dendral, Mycin y los sistemas de soporte a la decisión se usan como casos de aplicación del tema.',
        20,
      ),
    ]);
    const html = crearHtmlInteractivoGrafoDocente(grafo);

    expect(html).toContain('<pre class="mermaid">');
    expect(html).toContain('data-graph-zoom="in"');
    expect(html).toContain('Descargar PNG ultra');
    expect(html).not.toContain('Tema y foco');
    expect(html).not.toContain('Conceptos principales');
    expect(html).not.toContain('Detalle del temario');
    expect(html).not.toContain('graph-detail');
  });
});
