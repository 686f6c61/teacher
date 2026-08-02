/**
 * Tests de `lib/output.ts` -- cierre TM-SLASH-05 (ANSI escape) y CA-U3
 * (ANSI opt-in).
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { color, formatearTabla, sanitizarParaTty } from './output.js';

describe('sanitizarParaTty', () => {
  it('conserva SGR (color) y elimina cualquier otra secuencia', () => {
    const ESC = String.fromCharCode(27);
    const conColor = `${ESC}[31mROJO${ESC}[0m`;
    expect(sanitizarParaTty(conColor)).toBe(conColor);
    const salida = sanitizarParaTty(`a${ESC}[2Jb`);
    expect(salida).not.toContain(ESC);
    expect(salida).toBe('ab');
  });

  it('elimina BEL (\\x07)', () => {
    const entrada = `hola${String.fromCharCode(7)}mundo`;
    const salida = sanitizarParaTty(entrada);
    expect(salida).not.toContain(String.fromCharCode(7));
  });

  it('elimina secuencia OSC 8 (hyperlink): sin ESC y sin BEL en la salida', () => {
    const entrada = `${String.fromCharCode(27)}]8;;evil://x${String.fromCharCode(7)}link${String.fromCharCode(27)}]8;;${String.fromCharCode(7)}`;
    const salida = sanitizarParaTty(entrada);
    expect(salida).not.toContain(String.fromCharCode(27));
    expect(salida).not.toContain(String.fromCharCode(7));
    // el contenido textual queda visible, pero los caracteres de
    // control que harían el render como hyperlink se han borrado.
  });

  it('preserva \\n y \\t', () => {
    const salida = sanitizarParaTty('linea1\nlinea2\tcol');
    expect(salida).toBe('linea1\nlinea2\tcol');
  });

  it('elimina null byte y BS', () => {
    const entrada = `a${String.fromCharCode(0)}b${String.fromCharCode(8)}c`;
    const salida = sanitizarParaTty(entrada);
    expect(salida).not.toContain(String.fromCharCode(0));
    expect(salida).not.toContain(String.fromCharCode(8));
  });

  it('elimina DCS (\\x1bP) por estar en el filtro de ESC', () => {
    const entrada = `${String.fromCharCode(27)}Pevil${String.fromCharCode(27)}\\`;
    const salida = sanitizarParaTty(entrada);
    expect(salida).not.toContain(String.fromCharCode(27));
  });
});

describe('color (ANSI opt-in)', () => {
  beforeEach(() => {
    delete process.env.NO_COLOR;
    delete process.env.TEACHER_NO_COLOR;
  });

  it('no aplica color si NO_COLOR está definido', () => {
    process.env.NO_COLOR = '1';
    const salida = color('texto', '31', { noColorEnv: true, noTty: false, noColor: false });
    expect(salida).toBe('texto');
  });

  it('no aplica color si stdout no es TTY', () => {
    const salida = color('texto', '31', { noColorEnv: false, noTty: true, noColor: false });
    expect(salida).toBe('texto');
  });

  it('no aplica color si --no-color', () => {
    const salida = color('texto', '31', { noColorEnv: false, noTty: false, noColor: true });
    expect(salida).toBe('texto');
  });

  it('aplica color si TTY y sin overrides', () => {
    const salida = color('texto', '31', { noColorEnv: false, noTty: false, noColor: false });
    expect(salida).toBe(`${String.fromCharCode(27)}[31mtexto${String.fromCharCode(27)}[0m`);
  });

  it('sanitiza el texto antes de aplicar color (defensa en profundidad)', () => {
    const entrada = `evil${String.fromCharCode(27)}[2K`;
    const salida = color(entrada, '31', { noColorEnv: false, noTty: false, noColor: false });
    // El texto sanitizado va dentro del wrapper de color
    expect(salida).not.toContain(`evil${String.fromCharCode(27)}[2K`);
  });
});

describe('formatearTabla', () => {
  it('imprime cabeceras y filas alineadas', () => {
    const salida = formatearTabla(
      [
        { nombre: 'kb', estado: 'ok' },
        { nombre: 'graph', estado: 'ok' },
      ],
      [
        { titulo: 'nombre', clave: 'nombre' },
        { titulo: 'estado', clave: 'estado' },
      ],
      { noColor: true, noTty: true, noColorEnv: false },
    );
    expect(salida).toContain('nombre');
    expect(salida).toContain('estado');
    expect(salida).toContain('kb');
    expect(salida).toContain('graph');
  });

  it('sanitiza valores de celda antes de imprimirlos', () => {
    const salida = formatearTabla(
      [{ nombre: `evil${String.fromCharCode(27)}[31m`, estado: 'x' }],
      [
        { titulo: 'nombre', clave: 'nombre' },
        { titulo: 'estado', clave: 'estado' },
      ],
      { noColor: true, noTty: true, noColorEnv: false },
    );
    expect(salida).not.toContain(String.fromCharCode(27));
  });

  it('trunca celdas que exceden 60 chars con elipsis', () => {
    const texto = 'a'.repeat(120);
    const salida = formatearTabla(
      [{ nombre: texto, estado: 'x' }],
      [
        { titulo: 'nombre', clave: 'nombre' },
        { titulo: 'estado', clave: 'estado' },
      ],
      { noColor: true, noTty: true, noColorEnv: false },
    );
    expect(salida).toContain('...');
    expect(salida.length).toBeLessThan(200);
  });
});

describe('sanitizarParaTty con estilos del menú (auditoría UX)', () => {
  const ESC = String.fromCharCode(27);
  it('conserva las secuencias SGR de color y negrita', () => {
    const conColor = `${ESC}[1mTítulo${ESC}[22m${ESC}[36m[1]${ESC}[39m`;
    expect(sanitizarParaTty(conColor)).toBe(conColor);
  });
  it('sigue eliminando escapes peligrosos de cursor y borrado', () => {
    expect(sanitizarParaTty(`hola${ESC}[2Jmundo`)).toBe('holamundo');
    expect(sanitizarParaTty(`hola${ESC}[10;10Hmundo`)).toBe('holamundo');
  });
  it('sigue eliminando controles C0 sueltos', () => {
    expect(sanitizarParaTty(`hola${String.fromCharCode(7)}mundo`)).toBe('holamundo');
  });
});
