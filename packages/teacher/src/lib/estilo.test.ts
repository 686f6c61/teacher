/**
 * Tests del módulo de estilo del menú (auditoría UX 2026-06).
 */
import { describe, expect, it } from 'vitest';
import { crearEstilo } from './estilo.js';

describe('crearEstilo', () => {
  it('con color activo aplica negrita al título y deja el texto dentro', () => {
    const e = crearEstilo(true);
    expect(e.titulo('Materiales')).toContain('Materiales');
    expect(e.titulo('Materiales')).toContain('[1m');
  });

  it('sin color devuelve el texto idéntico (terminales sin TTY, NO_COLOR)', () => {
    const e = crearEstilo(false);
    expect(e.titulo('Materiales')).toBe('Materiales');
    expect(e.numero('[1]')).toBe('[1]');
    expect(e.descripcion('Plan de clase')).toBe('Plan de clase');
    expect(e.exito('ok')).toBe('ok');
    expect(e.aviso('ojo')).toBe('ojo');
    expect(e.fallo('mal')).toBe('mal');
    expect(e.atajo('clase')).toBe('clase');
  });

  it('numera en cian y atenúa descripciones cuando hay color', () => {
    const e = crearEstilo(true);
    expect(e.numero('[1]')).toContain('[36m');
    expect(e.descripcion('texto')).toContain('[2m');
  });
});
