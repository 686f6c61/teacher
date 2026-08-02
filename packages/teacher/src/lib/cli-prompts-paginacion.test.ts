/**
 * Tests específicos de `mostrarYElegirConPaginacion` (fase 10 B2,
 * cierra TD-UX-LISTA-MODELOS-01).
 */

import { describe, expect, it } from 'vitest';
import {
  type ItemPaginable,
  type LectorPrompts,
  mostrarYElegirConPaginacion,
} from './cli-prompts.js';

function crearLectorMock(respuestas: ReadonlyArray<string>): LectorPrompts & {
  readonly llamadas: ReadonlyArray<string>;
} {
  const llamadas: string[] = [];
  let idx = 0;
  return {
    async question(p: string) {
      llamadas.push(p);
      const r = respuestas[idx++];
      if (r === undefined) throw new Error(`lectorMock agotado en idx=${String(idx - 1)}`);
      return r;
    },
    close() {},
    get llamadas() {
      return llamadas;
    },
  };
}

function itemsCatalogo(n: number, prefijo = 'modelo'): ReadonlyArray<ItemPaginable> {
  const out: ItemPaginable[] = [];
  for (let i = 0; i < n; i++) {
    out.push({ id: `${prefijo}-${String(i).padStart(2, '0')}`, etiqueta: `Etiqueta ${String(i)}` });
  }
  return out;
}

describe('mostrarYElegirConPaginacion — paginación', () => {
  it('lista <=20 modelos: muestra una sola página y selecciona por número', async () => {
    const lector = crearLectorMock(['3']);
    const escrito: string[] = [];
    const r = await mostrarYElegirConPaginacion({
      lector,
      encabezado: 'Modelos:',
      items: itemsCatalogo(5),
      escribir: (s) => escrito.push(s),
    });
    expect(r).toBe('modelo-02'); // posición 3 en página 1 → idx 2.
    expect(escrito.some((l) => l.includes('Página 1 / 1'))).toBe(true);
  });

  it('lista >20 modelos: navegación m → m → b', async () => {
    const lector = crearLectorMock(['m', 'm', 'b', '1']);
    const escrito: string[] = [];
    const r = await mostrarYElegirConPaginacion({
      lector,
      encabezado: 'Modelos:',
      items: itemsCatalogo(50),
      tamPagina: 20,
      escribir: (s) => escrito.push(s),
    });
    // 50 items / 20 = 3 páginas. Tras m,m estamos en pag 3 (idx 2),
    // tras b volvemos a pag 2 (idx 1, items 20..39). Número 1 = modelo-20.
    expect(r).toBe('modelo-20');
  });

  it('filtro "f gpt-5" reduce a los matches y se aplica al listado', async () => {
    const items: ReadonlyArray<ItemPaginable> = [
      { id: 'openai/gpt-5', etiqueta: 'GPT-5' },
      { id: 'openai/gpt-5.5-pro', etiqueta: 'GPT-5.5 Pro' },
      { id: 'openai/gpt-4o', etiqueta: 'GPT-4o' },
      { id: 'anthropic/claude-opus-4-7', etiqueta: 'Claude Opus 4.7' },
    ];
    const lector = crearLectorMock(['f gpt-5', '1']);
    const escrito: string[] = [];
    const r = await mostrarYElegirConPaginacion({
      lector,
      encabezado: 'Modelos:',
      items,
      escribir: (s) => escrito.push(s),
    });
    expect(r).toBe('openai/gpt-5');
    // Tras filtrar, aparece la coincidencia.
    expect(escrito.some((l) => l.includes('filtro activo: "gpt-5"'))).toBe(true);
    expect(escrito.some((l) => l.includes('2 coincidencias'))).toBe(true);
  });

  it('filtro "f" sin texto reinicia el filtro y vuelve a mostrar todo', async () => {
    const items: ReadonlyArray<ItemPaginable> = [
      { id: 'a', etiqueta: 'A' },
      { id: 'b', etiqueta: 'B' },
    ];
    const lector = crearLectorMock(['f noexiste', 'f', 'a']);
    const r = await mostrarYElegirConPaginacion({
      lector,
      encabezado: 'X',
      items,
      escribir: () => {},
    });
    expect(r).toBe('a');
  });

  it('selección por id literal (no número) en la página actual', async () => {
    const lector = crearLectorMock(['modelo-03']);
    const r = await mostrarYElegirConPaginacion({
      lector,
      encabezado: 'X',
      items: itemsCatalogo(10),
      escribir: () => {},
    });
    expect(r).toBe('modelo-03');
  });

  it('número fuera de rango → re-pregunta', async () => {
    const lector = crearLectorMock(['99', '1']);
    const escrito: string[] = [];
    const r = await mostrarYElegirConPaginacion({
      lector,
      encabezado: 'X',
      items: itemsCatalogo(5),
      escribir: (s) => escrito.push(s),
    });
    expect(r).toBe('modelo-00');
    expect(escrito.some((l) => l.includes('fuera de rango'))).toBe(true);
  });

  it('entrada vacía → undefined (sale sin elegir)', async () => {
    const lector = crearLectorMock(['']);
    const r = await mostrarYElegirConPaginacion({
      lector,
      encabezado: 'X',
      items: itemsCatalogo(3),
      escribir: () => {},
    });
    expect(r).toBeUndefined();
  });

  it('id que no aparece en la página actual → re-pregunta', async () => {
    const lector = crearLectorMock(['modelo-30', 'm', 'modelo-25']);
    const r = await mostrarYElegirConPaginacion({
      lector,
      encabezado: 'X',
      items: itemsCatalogo(30),
      tamPagina: 20,
      escribir: () => {},
    });
    // En página 1 hay modelo-00..19. modelo-30 no existe → re-pregunta.
    // 'm' va a página 2: modelo-20..29. modelo-25 sí existe.
    expect(r).toBe('modelo-25');
  });

  it('paginación con filtro: cambia tamaño total tras filtrar', async () => {
    const lector = crearLectorMock(['f modelo-2', '1']);
    const escrito: string[] = [];
    const r = await mostrarYElegirConPaginacion({
      lector,
      encabezado: 'X',
      items: itemsCatalogo(30),
      tamPagina: 20,
      escribir: (s) => escrito.push(s),
    });
    // Filtra a "modelo-2" → matches en id: modelo-20..29 → 10 items.
    // (modelo-02 NO matchea "modelo-2" como substring del id porque el
    // padding es "modelo-02"; tampoco la etiqueta "Etiqueta 2" coincide
    // con "modelo-2".)
    expect(escrito.some((l) => l.includes('10 coincidencias'))).toBe(true);
    // El primero del filtro es 'modelo-20'.
    expect(r).toBe('modelo-20');
  });
});
