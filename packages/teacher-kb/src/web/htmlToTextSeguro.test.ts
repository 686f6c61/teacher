/**
 * Tests del wrapper aislante de `html-to-text@10.0.0` (HU-34, ADR-036).
 */

import { describe, expect, it } from 'vitest';
import { htmlToTextSeguro } from './htmlToTextSeguro.js';

describe('htmlToTextSeguro (HU-34, ADR-036)', () => {
  it('extrae texto plano de HTML básico', () => {
    const r = htmlToTextSeguro('<h1>Título</h1><p>Contenido.</p>');
    expect(r).toContain('Título');
    expect(r).toContain('Contenido.');
  });

  it('elimina <script> y su contenido (TM2-17)', () => {
    const r = htmlToTextSeguro('<p>Hola</p><script>document.body.innerText="PWNED"</script>');
    expect(r).not.toContain('PWNED');
    expect(r).toContain('Hola');
  });

  it('elimina <style>', () => {
    const r = htmlToTextSeguro('<style>.x{color:red}</style><p>Hola</p>');
    expect(r).not.toContain('color:red');
    expect(r).toContain('Hola');
  });

  it('elimina <iframe>', () => {
    const r = htmlToTextSeguro('<iframe src="evil"></iframe><p>Hola</p>');
    expect(r).not.toContain('evil');
    expect(r).toContain('Hola');
  });

  it('preserva jerarquía de encabezados (h1-h3) y cuerpo en el texto', () => {
    const r = htmlToTextSeguro('<h1>Uno</h1><h2>Dos</h2><h3>Tres</h3><p>Cuerpo</p>');
    const bajo = r.toLowerCase();
    expect(bajo).toContain('uno');
    expect(bajo).toContain('dos');
    expect(bajo).toContain('tres');
    expect(bajo).toContain('cuerpo');
  });

  it('procesa listas <ul>/<ol>', () => {
    const r = htmlToTextSeguro('<ul><li>uno</li><li>dos</li></ul>');
    expect(r).toContain('uno');
    expect(r).toContain('dos');
  });

  it('retorna cadena vacía para HTML vacío', () => {
    expect(htmlToTextSeguro('').trim()).toBe('');
    expect(htmlToTextSeguro('<html></html>').trim()).toBe('');
  });

  it('respeta opcional limiteCaracteres truncando con elipsis', () => {
    const r = htmlToTextSeguro(`<p>${'a'.repeat(1000)}</p>`, { limiteCaracteres: 50 });
    expect(r.length).toBeLessThanOrEqual(60);
  });
});
