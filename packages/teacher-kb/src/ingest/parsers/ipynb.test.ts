/**
 * Tests del parser de Jupyter notebooks (HU-31).
 *
 * El parser opera sobre la representación JSON nativa de un notebook
 * nbformat 4.x. No depende de tree-sitter ni de tesseract: solo
 * `JSON.parse` + validación zod + sanitización de outputs.
 *
 * Casos cubiertos:
 *  - Notebook sintético válido con celdas markdown + code + outputs text/plain.
 *  - Detección del lenguaje del kernel (`metadata.kernelspec.language`).
 *  - Sanitización de outputs `text/html` hostiles (TM2-17): se prefiere
 *    `text/plain` y, si no existe, se aplica strip de tags marcando
 *    `html_stripped` en la metadata de la celda de output.
 *  - Truncado de outputs grandes (>5 KiB).
 *  - Error tipado `IPYNB_FORMAT_INVALIDO` ante JSON inválido,
 *    schema incompatible, tamaño excesivo o celdas patológicas.
 */

import { CODIGOS_ERROR, esErrorTipado } from '@uni-686f6c61/core';
import { describe, expect, it } from 'vitest';
import {
  LIMITE_BYTES_OUTPUT_CELDA,
  LIMITE_CELDAS_NOTEBOOK,
  LIMITE_TAMANO_NOTEBOOK_BYTES,
  parsearIpynb,
} from './ipynb.js';

/** Builder mínimo de un notebook nbformat 4.x para tests deterministas. */
interface NotebookEntrada {
  readonly nbformat?: number;
  readonly nbformat_minor?: number;
  readonly metadata?: Record<string, unknown>;
  readonly cells: ReadonlyArray<Record<string, unknown>>;
}

function aBuffer(nb: NotebookEntrada): Uint8Array {
  const completo = {
    nbformat: nb.nbformat ?? 4,
    nbformat_minor: nb.nbformat_minor ?? 5,
    metadata: nb.metadata ?? {},
    cells: nb.cells,
  };
  return new TextEncoder().encode(JSON.stringify(completo));
}

describe('parsearIpynb (HU-31) — happy path', () => {
  it('separa celdas markdown / code y devuelve texto unificado', async () => {
    const nb = aBuffer({
      metadata: { kernelspec: { language: 'python', name: 'python3' } },
      cells: [
        {
          cell_type: 'markdown',
          source: ['# Título\n', 'Texto introductorio.'],
        },
        {
          cell_type: 'code',
          source: ['print("hola mundo")'],
          outputs: [
            {
              output_type: 'stream',
              name: 'stdout',
              text: 'hola mundo\n',
            },
          ],
          execution_count: 1,
        },
      ],
    });

    const resultado = await parsearIpynb(nb);

    expect(resultado.celdas).toHaveLength(3); // markdown + code + output
    const tipos = resultado.celdas.map((c) => c.tipo);
    expect(tipos).toEqual(['markdown', 'code', 'output']);
    expect(resultado.celdas[0]?.contenido).toContain('Título');
    expect(resultado.celdas[1]?.contenido).toContain('print("hola mundo")');
    expect(resultado.celdas[1]?.lenguaje).toBe('python');
    expect(resultado.celdas[2]?.contenido).toContain('hola mundo');
    expect(resultado.texto).toContain('Título');
    expect(resultado.texto).toContain('hola mundo');
  });

  it('detecta lenguaje desconocido cuando no hay kernelspec.language', async () => {
    const nb = aBuffer({
      metadata: {},
      cells: [
        {
          cell_type: 'code',
          source: 'x <- 1',
          outputs: [],
        },
      ],
    });
    const resultado = await parsearIpynb(nb);
    expect(resultado.celdas[0]?.lenguaje).toBe('desconocido');
  });

  it('acepta language_info.name como alternativa a kernelspec.language', async () => {
    const nb = aBuffer({
      metadata: { language_info: { name: 'r' } },
      cells: [
        {
          cell_type: 'code',
          source: 'summary(x)',
          outputs: [],
        },
      ],
    });
    const resultado = await parsearIpynb(nb);
    expect(resultado.celdas[0]?.lenguaje).toBe('r');
  });

  it('acepta source tanto como string como como array de strings', async () => {
    const nb = aBuffer({
      cells: [
        { cell_type: 'markdown', source: 'línea única' },
        { cell_type: 'markdown', source: ['parte uno\n', 'parte dos'] },
      ],
    });
    const resultado = await parsearIpynb(nb);
    expect(resultado.celdas[0]?.contenido).toBe('línea única');
    expect(resultado.celdas[1]?.contenido).toBe('parte uno\nparte dos');
  });

  it('produce paginas vacías (no aplica numeración estilo PDF)', async () => {
    const nb = aBuffer({
      cells: [{ cell_type: 'markdown', source: 'algo' }],
    });
    const resultado = await parsearIpynb(nb);
    expect(resultado.paginas).toEqual([]);
  });
});

describe('parsearIpynb (HU-31) — sanitización de outputs (TM2-17)', () => {
  it('prefiere data["text/plain"] frente a data["text/html"] hostil', async () => {
    const nb = aBuffer({
      cells: [
        {
          cell_type: 'code',
          source: 'df.head()',
          outputs: [
            {
              output_type: 'execute_result',
              execution_count: 1,
              data: {
                'text/html': '<script>alert("xss")</script><table>...</table>',
                'text/plain': 'col1  col2\n0     1     2',
              },
              metadata: {},
            },
          ],
        },
      ],
    });
    const resultado = await parsearIpynb(nb);
    const output = resultado.celdas.find((c) => c.tipo === 'output');
    expect(output).toBeDefined();
    expect(output?.contenido).toContain('col1');
    expect(output?.contenido).not.toContain('<script>');
    expect(output?.contenido).not.toContain('alert');
    expect(output?.htmlStripped).toBeUndefined();
  });

  it('aplica strip de tags si solo existe data["text/html"]', async () => {
    const nb = aBuffer({
      cells: [
        {
          cell_type: 'code',
          source: 'display(HTML(...))',
          outputs: [
            {
              output_type: 'display_data',
              data: {
                'text/html':
                  '<div onclick="alert(1)">contenido <b>negrita</b> &amp; m&aacute;s</div>',
              },
              metadata: {},
            },
          ],
        },
      ],
    });
    const resultado = await parsearIpynb(nb);
    const output = resultado.celdas.find((c) => c.tipo === 'output');
    expect(output).toBeDefined();
    expect(output?.contenido).toContain('contenido');
    expect(output?.contenido).toContain('negrita');
    expect(output?.contenido).not.toContain('<div');
    expect(output?.contenido).not.toContain('onclick');
    expect(output?.contenido).not.toContain('<b>');
    expect(output?.htmlStripped).toBe(true);
  });

  it('output de tipo stream conserva el texto plano', async () => {
    const nb = aBuffer({
      cells: [
        {
          cell_type: 'code',
          source: 'print(x)',
          outputs: [
            {
              output_type: 'stream',
              name: 'stdout',
              text: ['línea 1\n', 'línea 2\n'],
            },
          ],
        },
      ],
    });
    const resultado = await parsearIpynb(nb);
    const output = resultado.celdas.find((c) => c.tipo === 'output');
    expect(output?.contenido).toContain('línea 1');
    expect(output?.contenido).toContain('línea 2');
  });

  it('output de tipo error compone ename + evalue + traceback', async () => {
    const nb = aBuffer({
      cells: [
        {
          cell_type: 'code',
          source: '1/0',
          outputs: [
            {
              output_type: 'error',
              ename: 'ZeroDivisionError',
              evalue: 'division by zero',
              traceback: ['Traceback line 1', 'Traceback line 2'],
            },
          ],
        },
      ],
    });
    const resultado = await parsearIpynb(nb);
    const output = resultado.celdas.find((c) => c.tipo === 'output');
    expect(output?.contenido).toContain('ZeroDivisionError');
    expect(output?.contenido).toContain('division by zero');
  });

  it('trunca outputs cuyo contenido supera 5 KiB y marca truncated', async () => {
    const textoLargo = 'a'.repeat(LIMITE_BYTES_OUTPUT_CELDA + 100);
    const nb = aBuffer({
      cells: [
        {
          cell_type: 'code',
          source: 'print(grande)',
          outputs: [
            {
              output_type: 'stream',
              name: 'stdout',
              text: textoLargo,
            },
          ],
        },
      ],
    });
    const resultado = await parsearIpynb(nb);
    const output = resultado.celdas.find((c) => c.tipo === 'output');
    expect(output).toBeDefined();
    expect(output?.truncated).toBe(true);
    expect(Buffer.byteLength(output?.contenido ?? '', 'utf8')).toBeLessThanOrEqual(
      LIMITE_BYTES_OUTPUT_CELDA,
    );
  });

  it('ignora outputs cuyo único MIME es application/octet-stream', async () => {
    const nb = aBuffer({
      cells: [
        {
          cell_type: 'code',
          source: 'mostrar_grafico()',
          outputs: [
            {
              output_type: 'display_data',
              data: {
                'image/png': 'iVBORw0KGgoAAAANSU...',
              },
              metadata: {},
            },
          ],
        },
      ],
    });
    const resultado = await parsearIpynb(nb);
    // No debe producir una celda de output con la base64 cruda.
    const outputs = resultado.celdas.filter((c) => c.tipo === 'output');
    for (const o of outputs) {
      expect(o.contenido).not.toContain('iVBORw0KGgo');
    }
  });
});

describe('parsearIpynb (HU-31) — errores tipados', () => {
  it('JSON malformado lanza IPYNB_FORMAT_INVALIDO', async () => {
    const buf = new TextEncoder().encode('{ no es un json valido');
    try {
      await parsearIpynb(buf);
      throw new Error('esperaba IPYNB_FORMAT_INVALIDO');
    } catch (e: unknown) {
      expect(esErrorTipado(e)).toBe(true);
      if (esErrorTipado(e)) {
        expect(e.codigo).toBe(CODIGOS_ERROR.IPYNB_FORMAT_INVALIDO);
      }
    }
  });

  it('JSON válido pero schema incompatible (nbformat 3) lanza IPYNB_FORMAT_INVALIDO', async () => {
    const buf = aBuffer({
      nbformat: 3,
      cells: [],
    });
    try {
      await parsearIpynb(buf);
      throw new Error('esperaba IPYNB_FORMAT_INVALIDO');
    } catch (e: unknown) {
      expect(esErrorTipado(e)).toBe(true);
      if (esErrorTipado(e)) {
        expect(e.codigo).toBe(CODIGOS_ERROR.IPYNB_FORMAT_INVALIDO);
      }
    }
  });

  it('fichero >50 MiB lanza IPYNB_FORMAT_INVALIDO sin parsear', async () => {
    // No hace falta construir 50 MiB reales: cualquier longitud > límite
    // basta. Fabricamos un Uint8Array delgado con length sintética
    // simulando un buffer enorme. Como la implementación mide
    // `buf.byteLength`, usamos un buffer real de longitud justa.
    const buf = new Uint8Array(LIMITE_TAMANO_NOTEBOOK_BYTES + 1);
    // El primer byte no necesita ser JSON válido: el chequeo de tamaño
    // ocurre antes que el parseo.
    try {
      await parsearIpynb(buf);
      throw new Error('esperaba IPYNB_FORMAT_INVALIDO');
    } catch (e: unknown) {
      expect(esErrorTipado(e)).toBe(true);
      if (esErrorTipado(e)) {
        expect(e.codigo).toBe(CODIGOS_ERROR.IPYNB_FORMAT_INVALIDO);
        expect(e.metadatos['razon']).toBe('tamano_excedido');
      }
    }
  });

  it('notebook con >5000 celdas lanza IPYNB_FORMAT_INVALIDO', async () => {
    const celdas: Array<Record<string, unknown>> = [];
    for (let i = 0; i <= LIMITE_CELDAS_NOTEBOOK; i++) {
      celdas.push({ cell_type: 'markdown', source: 'x' });
    }
    const buf = aBuffer({ cells: celdas });
    try {
      await parsearIpynb(buf);
      throw new Error('esperaba IPYNB_FORMAT_INVALIDO');
    } catch (e: unknown) {
      expect(esErrorTipado(e)).toBe(true);
      if (esErrorTipado(e)) {
        expect(e.codigo).toBe(CODIGOS_ERROR.IPYNB_FORMAT_INVALIDO);
        expect(e.metadatos['razon']).toBe('demasiadas_celdas');
      }
    }
  });

  it('JSON con profundidad excesiva lanza IPYNB_FORMAT_INVALIDO', async () => {
    // Construimos un JSON profundamente anidado (>64 niveles) en un campo
    // de metadata. Sustituye al pseudo-test "objeto patológico".
    let payload = '0';
    for (let i = 0; i < 100; i++) {
      payload = `[${payload}]`;
    }
    const buf = new TextEncoder().encode(
      `{"nbformat":4,"nbformat_minor":5,"metadata":{"x":${payload}},"cells":[]}`,
    );
    try {
      await parsearIpynb(buf);
      throw new Error('esperaba IPYNB_FORMAT_INVALIDO');
    } catch (e: unknown) {
      expect(esErrorTipado(e)).toBe(true);
      if (esErrorTipado(e)) {
        expect(e.codigo).toBe(CODIGOS_ERROR.IPYNB_FORMAT_INVALIDO);
      }
    }
  });

  it('lista vacía de celdas es válida (no lanza)', async () => {
    const buf = aBuffer({ cells: [] });
    const resultado = await parsearIpynb(buf);
    expect(resultado.celdas).toEqual([]);
    expect(resultado.texto).toBe('');
  });

  it('cell_type desconocido se ignora (no lanza)', async () => {
    const buf = aBuffer({
      cells: [
        { cell_type: 'raw', source: 'contenido raw que no procesamos' },
        { cell_type: 'markdown', source: 'sí procesamos esto' },
      ],
    });
    const resultado = await parsearIpynb(buf);
    expect(resultado.celdas.find((c) => c.tipo === 'markdown')).toBeDefined();
    // No debe haber una celda con tipo "raw": la celda raw se ignora.
    const tipos = resultado.celdas.map((c) => c.tipo);
    expect(tipos).not.toContain('raw');
  });
});

describe('parsearIpynb (HU-31) — normalización de lenguaje (gap HU-31↔HU-33)', () => {
  it('kernel typescript se normaliza a typescript (delegable a code.ts)', async () => {
    const nb = aBuffer({
      metadata: { kernelspec: { language: 'typescript', name: 'tslab' } },
      cells: [{ cell_type: 'code', source: 'const x: number = 1;' }],
    });
    const resultado = await parsearIpynb(nb);
    expect(resultado.celdas[0]?.lenguaje).toBe('typescript');
  });

  it('kernel ts (alias) se normaliza a typescript', async () => {
    const nb = aBuffer({
      metadata: { kernelspec: { language: 'ts', name: 'tslab' } },
      cells: [{ cell_type: 'code', source: 'const x: number = 1;' }],
    });
    const resultado = await parsearIpynb(nb);
    expect(resultado.celdas[0]?.lenguaje).toBe('typescript');
  });

  it('kernel javascript se normaliza a javascript', async () => {
    const nb = aBuffer({
      metadata: { kernelspec: { language: 'javascript', name: 'ijavascript' } },
      cells: [{ cell_type: 'code', source: 'const x = 1;' }],
    });
    const resultado = await parsearIpynb(nb);
    expect(resultado.celdas[0]?.lenguaje).toBe('javascript');
  });

  it('kernel js (alias) se normaliza a javascript', async () => {
    const nb = aBuffer({
      metadata: { kernelspec: { language: 'js', name: 'ijavascript' } },
      cells: [{ cell_type: 'code', source: 'const x = 1;' }],
    });
    const resultado = await parsearIpynb(nb);
    expect(resultado.celdas[0]?.lenguaje).toBe('javascript');
  });

  it('kernel rust se normaliza a rust', async () => {
    const nb = aBuffer({
      metadata: { kernelspec: { language: 'rust', name: 'rust' } },
      cells: [{ cell_type: 'code', source: 'fn main() {}' }],
    });
    const resultado = await parsearIpynb(nb);
    expect(resultado.celdas[0]?.lenguaje).toBe('rust');
  });

  it('kernel go se normaliza a go', async () => {
    const nb = aBuffer({
      metadata: { kernelspec: { language: 'go', name: 'gophernotes' } },
      cells: [{ cell_type: 'code', source: 'func main() {}' }],
    });
    const resultado = await parsearIpynb(nb);
    expect(resultado.celdas[0]?.lenguaje).toBe('go');
  });

  it('language_info.name=typescript se normaliza a typescript', async () => {
    const nb = aBuffer({
      metadata: { language_info: { name: 'typescript' } },
      cells: [{ cell_type: 'code', source: 'const x = 1;' }],
    });
    const resultado = await parsearIpynb(nb);
    expect(resultado.celdas[0]?.lenguaje).toBe('typescript');
  });

  it('kernel desconocido (haskell) sigue cayendo a "desconocido"', async () => {
    const nb = aBuffer({
      metadata: { kernelspec: { language: 'haskell', name: 'ihaskell' } },
      cells: [{ cell_type: 'code', source: 'main = putStrLn "hi"' }],
    });
    const resultado = await parsearIpynb(nb);
    expect(resultado.celdas[0]?.lenguaje).toBe('desconocido');
  });

  it('python3 (variante con sufijo) se normaliza a python', async () => {
    const nb = aBuffer({
      metadata: { language_info: { name: 'python3' } },
      cells: [{ cell_type: 'code', source: 'x = 1' }],
    });
    const resultado = await parsearIpynb(nb);
    expect(resultado.celdas[0]?.lenguaje).toBe('python');
  });
});
