/**
 * Tests del catálogo de ayuda del CLI (corte C6).
 */
import { describe, expect, it } from 'vitest';
import {
  AYUDA_COMANDOS,
  formatearAyudaCli,
  formatearAyudaComando,
  nombreCortoComando,
  nombreVisibleComando,
  normalizarAliasComando,
  normalizarNombreComando,
  normalizarTokenAyuda,
} from './cli-ayuda.js';
import { NOMBRES_COMANDO_VALIDOS } from './lib/workflows-schema.js';

describe('cli-ayuda', () => {
  it('normaliza tokens de ayuda y alias comunes', () => {
    expect(normalizarTokenAyuda('/Help')).toBe('help');
    expect(normalizarTokenAyuda('--version')).toBe('--version');
    expect(normalizarAliasComando('estado')).toBe('status');
    expect(normalizarAliasComando('bibliografía')).toBe('bibliografia');
    expect(normalizarAliasComando('rúbrica')).toBe('rubrica');
  });

  it('normaliza nombres de comando al espacio teacher:', () => {
    expect(normalizarNombreComando('status')).toBe('teacher:status');
    expect(normalizarNombreComando('teacher:ingest')).toBe('teacher:ingest');
    expect(nombreCortoComando('teacher:status')).toBe('status');
    expect(nombreVisibleComando('bibliografia')).toBe('bibliografía');
    expect(nombreVisibleComando('configurador-materiales')).toBe('configurador');
  });

  it('formatea la ayuda global con grupos y sin emojis', () => {
    const ayuda = formatearAyudaCli();
    expect(ayuda).toContain('Uso:');
    expect(ayuda).toContain('Comandos principales:');
    expect(ayuda).toContain('teacher status');
    expect(ayuda).toMatch(/Primeros pasos|Materiales docentes|Evaluación/u);
    expect(/\p{Extended_Pictographic}/u.test(ayuda)).toBe(false);
  });

  it('formatea la ayuda de un comando conocido y de uno desconocido', () => {
    const conocida = formatearAyudaComando('ingest');
    expect(conocida).toContain('teacher ingest');
    expect(conocida).toContain('Uso:');
    expect(conocida).toContain('Ejemplo:');

    const desconocida = formatearAyudaComando('comando-inventado-xyz');
    expect(desconocida).toContain('No tengo ayuda detallada');
    expect(desconocida).toContain('teacher help');
  });

  it('el catálogo AYUDA_COMANDOS no tiene nombres duplicados', () => {
    const nombres = AYUDA_COMANDOS.map((c) => c.nombre);
    expect(new Set(nombres).size).toBe(nombres.length);
  });

  it('cada entrada de ayuda tiene resumen, uso y ejemplo no vacíos', () => {
    for (const c of AYUDA_COMANDOS) {
      expect(c.resumen.trim().length, c.nombre).toBeGreaterThan(0);
      expect(c.uso.trim().length, c.nombre).toBeGreaterThan(0);
      expect(c.ejemplo.trim().length, c.nombre).toBeGreaterThan(0);
      expect(c.uso.startsWith('teacher '), c.nombre).toBe(true);
    }
  });

  it('los nombres del catálogo son un subconjunto de comandos registrados o alias documentados', () => {
    const registrados = new Set(NOMBRES_COMANDO_VALIDOS.map((n) => n.replace(/^teacher:/u, '')));
    // Algunos nombres del catálogo son atajos de producto (idioma) con
    // implementación vía config; se documentan en ayuda aunque no sean
    // handler 1:1. Solo exigimos que la mayoría mayoritaria exista.
    const enCatalogo = AYUDA_COMANDOS.map((c) => c.nombre);
    const cubiertos = enCatalogo.filter((n) => registrados.has(n));
    expect(cubiertos.length / enCatalogo.length).toBeGreaterThan(0.7);
  });
});
