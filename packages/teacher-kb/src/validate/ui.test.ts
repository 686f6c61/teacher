/**
 * Tests del port de UI: el adaptador mock implementa la misma interfaz
 * funcional que el adaptador real de @inquirer/prompts.
 */

import { describe, expect, it } from 'vitest';
import { crearUiMock, type UiPort } from './ui.js';

describe('crearUiMock', () => {
  it('select devuelve la respuesta encolada', async () => {
    const ui: UiPort = crearUiMock(['aceptar']);
    const r = await ui.select<string>({
      mensaje: '¿Qué hacer?',
      elecciones: [
        { nombre: 'Aceptar', valor: 'aceptar' },
        { nombre: 'Renombrar', valor: 'renombrar' },
      ],
    });
    expect(r).toBe('aceptar');
  });

  it('confirm devuelve la respuesta encolada', async () => {
    const ui: UiPort = crearUiMock([true]);
    const r = await ui.confirm({ mensaje: '¿Continuar?' });
    expect(r).toBe(true);
  });

  it('input devuelve el texto encolado', async () => {
    const ui: UiPort = crearUiMock(['logica de predicados']);
    const r = await ui.input({ mensaje: 'Nuevo título:' });
    expect(r).toBe('logica de predicados');
  });

  it('checkbox devuelve el array encolado', async () => {
    const ui: UiPort = crearUiMock([['c1', 'c2']]);
    const r = await ui.checkbox<string>({
      mensaje: '¿Qué chunks?',
      elecciones: [
        { nombre: 'c1', valor: 'c1' },
        { nombre: 'c2', valor: 'c2' },
        { nombre: 'c3', valor: 'c3' },
      ],
    });
    expect(r).toEqual(['c1', 'c2']);
  });

  it('consume la cola en orden de llamada', async () => {
    const ui: UiPort = crearUiMock(['aceptar', true, 'logica']);
    expect(await ui.select<string>({ mensaje: '', elecciones: [] })).toBe('aceptar');
    expect(await ui.confirm({ mensaje: '' })).toBe(true);
    expect(await ui.input({ mensaje: '' })).toBe('logica');
  });

  it('lanza si se agota la cola', async () => {
    const ui: UiPort = crearUiMock([]);
    await expect(ui.select<string>({ mensaje: '', elecciones: [] })).rejects.toThrow();
  });
});
