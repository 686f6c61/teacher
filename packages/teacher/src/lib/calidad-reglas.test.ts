/**
 * Tests de las reglas deterministas de calidad (formatos reales).
 */
import { describe, expect, it } from 'vitest';
import './calidad-reglas.js';
import { evaluarCalidad } from './calidad.js';
import { contarPreguntasTicket } from './calidad-reglas.js';

describe('contarPreguntasTicket', () => {
  it('cuenta las preguntas numeradas con interrogación del formato real del ticket', () => {
    const md = [
      '# Ticket de salida: Tema 4',
      '## Ticket para el alumnado',
      '**Instrucciones:** Responde brevemente.',
      '1.  **Concepto:** ¿Cuál es la definición esencial?',
      '2.  **Comunicación:** ¿Qué elemento es responsable?',
      '3.  **Arquitectura:** ¿Qué ventaja aporta la separación en capas?',
      '4.  **Tolerancia:** Menciona dos mecanismos. ¿Cuáles?',
      '## Lectura docente rápida',
      '1.  **Porcentaje de OK:** Si >80% acierta, sólido.',
      '2.  **Puntos de fricción:** Confusión técnica.',
    ].join('\n');
    expect(contarPreguntasTicket(md)).toBe(4);
  });

  it('cuenta también numeración en negrita', () => {
    const md = '## Ticket\n**1.** ¿Pregunta uno?\n**2.** ¿Pregunta dos?\n**3.** ¿Tres?';
    expect(contarPreguntasTicket(md)).toBe(3);
  });
});

describe('reglas deterministas de bibliografía', () => {
  it('acepta referencias APA verificadas y honestas', async () => {
    const md = [
      '# Bibliografía docente: Tema 10',
      '',
      '## Lecturas externas verificadas',
      '',
      '1. Buchanan, B. G., & Shortliffe, E. H. (1984). Rule-based expert systems: The MYCIN experiments of the Stanford Heuristic Programming Project. Addison-Wesley.',
      '   - Tipo: Libro avanzado.',
      '   - Verificación: caché local verificada previamente (ISBN 9780201101720).',
      '2. Sprague, R. H. (1980). A framework for the development of decision support systems. MIS Quarterly, 4(4), 1-26.',
      '   - Tipo: Paper clásico.',
      '   - Verificación: Crossref (DOI 10.2307/248957).',
    ].join('\n');

    const resultado = await evaluarCalidad({ tipo: 'bibliografia', markdown: md });

    expect(resultado.criterios.find((c) => c.id === 'apa-verificada')?.estado).toBe('ok');
    expect(resultado.criterios.find((c) => c.id === 'sin-invencion')?.estado).toBe('ok');
  });

  it('falla si una referencia se presenta como verificada sin línea de verificación', async () => {
    const md = [
      '# Bibliografía docente: Tema 10',
      '',
      '## Lecturas externas verificadas',
      '',
      '1. Buchanan, B. G., & Shortliffe, E. H. (1984). Rule-based expert systems: The MYCIN experiments of the Stanford Heuristic Programming Project. Addison-Wesley.',
      '   - Tipo: Libro avanzado.',
    ].join('\n');

    const resultado = await evaluarCalidad({ tipo: 'bibliografia', markdown: md });

    const criterio = resultado.criterios.find((c) => c.id === 'apa-verificada');
    expect(criterio?.estado).toBe('fallo');
    expect(criterio?.motivo).toContain('verificación');
  });
});

describe('reglas deterministas de grafos y Moodle', () => {
  it('acepta un grafo Mermaid conectado y con etiquetas legibles', async () => {
    const md = [
      '# Grafo conceptual',
      '```mermaid',
      'flowchart TB',
      '  tema["Tema 10"]',
      '  c1["Sistemas expertos"]',
      '  c2["Motor de inferencia"]',
      '  c3["Base de conocimiento"]',
      '  tema -->|define| c1',
      '  c1 -->|usa| c2',
      '  c1 -->|consulta| c3',
      '```',
    ].join('\n');

    const resultado = await evaluarCalidad({ tipo: 'grafo-conceptual', markdown: md });

    expect(
      resultado.criterios
        .filter((c) => ['sin-ruido', 'conectividad', 'etiquetas-legibles'].includes(c.id))
        .every((c) => c.estado === 'ok'),
    ).toBe(true);
    expect(resultado.criterios.some((c) => c.estado === 'revisar')).toBe(true);
  });

  it('detecta etiquetas de grafo incompletas o ruidosas', async () => {
    const md = [
      '# Grafo conceptual',
      '```mermaid',
      'flowchart TB',
      '  tema["Tema 10"]',
      '  c1["Uno de los"]',
      '  c2["DSS por"]',
      '  c3["Motor de"]',
      '  tema --> c1',
      '  c1 --> c2',
      '  c2 --> c3',
      '```',
    ].join('\n');

    const resultado = await evaluarCalidad({ tipo: 'grafo-conceptual', markdown: md });

    expect(resultado.criterios.find((c) => c.id === 'sin-ruido')?.estado).toBe('fallo');
  });

  it('falla si el grafo usa relaciones de secuencia o zona documental', async () => {
    const md = [
      '# Grafo conceptual',
      '```mermaid',
      'flowchart TB',
      '  tema["Tema 10"]',
      '  c1["Sistemas expertos"]',
      '  c2["Motor de inferencia"]',
      '  tema -->|define| c1',
      '  c1 -->|secuencia docente| c2',
      '```',
    ].join('\n');

    const resultado = await evaluarCalidad({ tipo: 'grafo-conceptual', markdown: md });

    expect(resultado.criterios.find((c) => c.id === 'sin-ruido')?.estado).toBe('fallo');
    expect(resultado.criterios.find((c) => c.id === 'sin-ruido')?.motivo).toContain(
      'posición documental',
    );
  });

  it('valida XML Moodle básico importable', async () => {
    const xml = [
      '<?xml version="1.0" encoding="UTF-8"?>',
      '<quiz>',
      '<question type="essay">',
      '<questiontext><text>Pregunta</text></questiontext>',
      '<generalfeedback><text>Referencia</text></generalfeedback>',
      '</question>',
      '</quiz>',
    ].join('\n');

    const resultado = await evaluarCalidad({ tipo: 'banco-moodle', markdown: xml });

    expect(resultado.nota).toBe(100);
  });
});
