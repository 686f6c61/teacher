/**
 * Tests del chunker semantico con reglas duras (HU-35, ADR-015).
 *
 * Reglas duras (no se rompen):
 *  - Bloques de codigo Markdown (entre ```...```)
 *  - Tablas Markdown (lineas con `|`)
 *  - Formulas LaTeX en bloque ($$...$$)
 *
 * Estructura primaria: divide por cabeceras h1/h2/h3.
 * Estructura secundaria: si la seccion supera `tamanoObjetivo`, aplica
 * ventana deslizante con overlap respetando las reglas duras.
 */

import { describe, expect, it } from 'vitest';
import { type Chunk, chunkearTexto } from './semantic.js';

describe('chunkearTexto', () => {
  it('produce un solo chunk si el texto cabe en el tamano objetivo', () => {
    const texto = 'Un parrafo corto.';
    const chunks = chunkearTexto(texto, { tamanoObjetivo: 1000, overlap: 100 });
    expect(chunks).toHaveLength(1);
    expect(chunks[0]?.content).toBe(texto);
    expect(chunks[0]?.contentType).toBe('text');
    expect(chunks[0]?.chunkIdx).toBe(0);
  });

  it('divide por cabeceras h1, h2 y h3 detectadas en el texto', () => {
    const texto = [
      '# Tema 1',
      'Contenido del tema 1.',
      '## Subtema 1.1',
      'Contenido del subtema 1.1.',
      '### Sub-subtema 1.1.1',
      'Contenido mas profundo.',
      '# Tema 2',
      'Contenido del tema 2.',
    ].join('\n');
    const chunks = chunkearTexto(texto, { tamanoObjetivo: 1000, overlap: 100 });
    // Esperamos 4 secciones: Tema 1, Subtema 1.1, Sub-subtema 1.1.1, Tema 2
    expect(chunks).toHaveLength(4);
    expect(chunks[0]?.sectionPath).toBe('Tema 1');
    expect(chunks[1]?.sectionPath).toBe('Tema 1 > Subtema 1.1');
    expect(chunks[2]?.sectionPath).toBe('Tema 1 > Subtema 1.1 > Sub-subtema 1.1.1');
    expect(chunks[3]?.sectionPath).toBe('Tema 2');
  });

  it('aplica sliding window cuando la seccion supera el tamano objetivo', () => {
    const seccion = `# Titulo\n${'palabra '.repeat(500)}`;
    const chunks = chunkearTexto(seccion, { tamanoObjetivo: 200, overlap: 40 });
    expect(chunks.length).toBeGreaterThan(1);
    // Todos deben referirse a la misma seccion
    for (const c of chunks) {
      expect(c.sectionPath).toBe('Titulo');
    }
    // Los indices son consecutivos
    for (let i = 0; i < chunks.length; i++) {
      expect(chunks[i]?.chunkIdx).toBe(i);
    }
  });

  it('no rompe un bloque de codigo Markdown', () => {
    const codigo = '```python\ndef f(x):\n    return x + 1\nprint(f(2))\n```';
    const texto = `# Codigo\nIntro corta.\n${codigo}\nMas texto.`;
    const chunks = chunkearTexto(texto, { tamanoObjetivo: 30, overlap: 10 });
    // El bloque de codigo debe aparecer entero en alguno de los chunks
    const concatenado = chunks.map((c) => c.content).join('\n');
    expect(concatenado).toContain(codigo);
    // Y al menos uno de los chunks debe tener contentType code
    const tieneCodigo = chunks.some((c) => c.contentType === 'code');
    expect(tieneCodigo).toBe(true);
  });

  it('no rompe una formula LaTeX en bloque', () => {
    const formula = '$$\nE = m c^2\n\\int_0^{1} x \\, dx = \\frac{1}{2}\n$$';
    const texto = `# Formula\n${formula}\nTexto posterior.`;
    const chunks = chunkearTexto(texto, { tamanoObjetivo: 30, overlap: 10 });
    const concatenado = chunks.map((c) => c.content).join('\n');
    expect(concatenado).toContain(formula);
    const tieneFormula = chunks.some((c) => c.contentType === 'formula');
    expect(tieneFormula).toBe(true);
  });

  it('no rompe una tabla Markdown', () => {
    const tabla = ['| A | B |', '|---|---|', '| 1 | 2 |', '| 3 | 4 |'].join('\n');
    const texto = `# Tabla\n${tabla}\nTras la tabla.`;
    const chunks = chunkearTexto(texto, { tamanoObjetivo: 30, overlap: 10 });
    const concatenado = chunks.map((c) => c.content).join('\n');
    expect(concatenado).toContain(tabla);
    const tieneTabla = chunks.some((c) => c.contentType === 'table');
    expect(tieneTabla).toBe(true);
  });

  it('atribuye un fingerprint diferente a cada chunk', () => {
    const texto = '# A\nContenido A.\n# B\nContenido B.\n';
    const chunks = chunkearTexto(texto, { tamanoObjetivo: 1000, overlap: 100 });
    const fps = new Set(chunks.map((c) => c.fingerprint));
    expect(fps.size).toBe(chunks.length);
  });

  it('valida los parametros de entrada', () => {
    expect(() => chunkearTexto('x', { tamanoObjetivo: 0, overlap: 0 })).toThrow();
    expect(() => chunkearTexto('x', { tamanoObjetivo: 100, overlap: 200 })).toThrow(/overlap/i);
  });

  it('preserva el orden en el array de chunks', () => {
    const texto = `# A\n${'palabra '.repeat(200)}\n# B\n${'otra '.repeat(200)}`;
    const chunks: ReadonlyArray<Chunk> = chunkearTexto(texto, {
      tamanoObjetivo: 100,
      overlap: 20,
    });
    for (let i = 0; i < chunks.length; i++) {
      expect(chunks[i]?.chunkIdx).toBe(i);
    }
  });

  it('no rompe una lista Markdown de 20 items con guion', () => {
    // HU-35: las listas Markdown son bloques duros, no se parten entre items.
    const items = Array.from({ length: 20 }, (_, i) => `- item numero ${i + 1}`);
    const lista = items.join('\n');
    const texto = `# Lista\nIntro corta.\n${lista}\nTras la lista.`;
    const chunks = chunkearTexto(texto, { tamanoObjetivo: 60, overlap: 10 });
    // La lista entera debe aparecer en algun chunk con contentType list.
    const tieneLista = chunks.some((c) => c.contentType === 'list' && c.content.includes(lista));
    expect(tieneLista).toBe(true);
    // Y la lista no debe estar fragmentada entre chunks distintos.
    const chunksConItem = chunks.filter((c) => c.content.includes('- item numero 1'));
    expect(chunksConItem).toHaveLength(1);
    const chunkLista = chunksConItem[0];
    expect(chunkLista?.content).toContain('- item numero 20');
  });

  it('detecta listas numeradas igual que listas con guion, asterisco o mas', () => {
    // HU-35: 1. 2. 3.  -  *  + son todas marcadores validos de item.
    const listaNumerada = ['1. primero', '2. segundo', '3. tercero'].join('\n');
    const listaAsterisco = ['* alfa', '* beta', '* gamma'].join('\n');
    const listaMas = ['+ uno', '+ dos', '+ tres'].join('\n');

    const tNum = `# N\n${listaNumerada}\nfin`;
    const tAst = `# A\n${listaAsterisco}\nfin`;
    const tMas = `# M\n${listaMas}\nfin`;

    const cn = chunkearTexto(tNum, { tamanoObjetivo: 30, overlap: 5 });
    const ca = chunkearTexto(tAst, { tamanoObjetivo: 30, overlap: 5 });
    const cm = chunkearTexto(tMas, { tamanoObjetivo: 30, overlap: 5 });

    expect(cn.some((c) => c.contentType === 'list' && c.content.includes(listaNumerada))).toBe(
      true,
    );
    expect(ca.some((c) => c.contentType === 'list' && c.content.includes(listaAsterisco))).toBe(
      true,
    );
    expect(cm.some((c) => c.contentType === 'list' && c.content.includes(listaMas))).toBe(true);
  });

  it('no se cuelga con 30k caracteres y backticks/dolares sueltos (ReDoS defensivo)', () => {
    // Security review PARANOICO-F2-SLICE-01: aseguramos que la deteccion
    // de bloques duros es lineal con entradas patologicas.
    const ruido = '`' + '$' + 'x';
    const cuerpo = ruido.repeat(10000); // 30 000 chars
    const inicio = Date.now();
    const chunks = chunkearTexto(cuerpo, { tamanoObjetivo: 500, overlap: 50 });
    const dt = Date.now() - inicio;
    expect(chunks.length).toBeGreaterThan(0);
    // Mas de un segundo para 30k chars seria sintoma claro de regresion.
    expect(dt).toBeLessThan(1000);
  });

  it('respeta las fronteras de la lista cuando hay texto antes y despues', () => {
    // HU-35: el texto previo y posterior no se mezcla con la lista.
    const previo = 'Esto es un parrafo previo a la lista que la introduce.';
    const lista = ['- alpha', '- beta', '- gamma', '- delta'].join('\n');
    const posterior = 'Y este es el parrafo que sigue despues de la lista.';
    const texto = `# Seccion\n${previo}\n${lista}\n${posterior}`;

    const chunks = chunkearTexto(texto, { tamanoObjetivo: 200, overlap: 20 });

    const chunkLista = chunks.find((c) => c.contentType === 'list');
    expect(chunkLista).toBeDefined();
    expect(chunkLista?.content).toBe(lista);
    // El chunk de la lista NO contiene texto previo ni posterior.
    expect(chunkLista?.content).not.toContain('parrafo previo');
    expect(chunkLista?.content).not.toContain('parrafo que sigue');
    // El texto previo y posterior aparece en otros chunks de tipo text.
    const concatenadoTexto = chunks
      .filter((c) => c.contentType === 'text')
      .map((c) => c.content)
      .join(' ');
    expect(concatenadoTexto).toContain('parrafo previo');
    expect(concatenadoTexto).toContain('parrafo que sigue');
  });
});
