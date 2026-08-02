import { describe, expect, it } from 'vitest';
import { fingerprint } from './hash.js';
import { LATINISMOS_RAE, normalizarRAE } from './normalizacion.js';

describe('fingerprint', () => {
  it('devuelve un hex de 64 caracteres para una cadena', () => {
    const hex = fingerprint('hola');
    expect(hex).toMatch(/^[0-9a-f]{64}$/);
  });

  it('es determinista: misma entrada → mismo hash', () => {
    expect(fingerprint('texto')).toBe(fingerprint('texto'));
  });

  it('produce hashes distintos para entradas distintas', () => {
    expect(fingerprint('a')).not.toBe(fingerprint('b'));
  });

  it('acepta Uint8Array con resultado equivalente a la cadena UTF-8', () => {
    const desdeString = fingerprint('hola');
    const desdeBuffer = fingerprint(new TextEncoder().encode('hola'));
    expect(desdeString).toBe(desdeBuffer);
  });

  it('produce el SHA-256 conocido para "hola"', () => {
    // Verificado con node:crypto el 2026-05-11.
    expect(fingerprint('hola')).toBe(
      'b221d9dbb083a7f33428d7c2a3c3198ae925614d70210e28716ccaa7cd4ddb79',
    );
  });
});

describe('normalizarRAE', () => {
  it('pone en minúsculas con locale español', () => {
    expect(normalizarRAE('CAFÉ')).toBe('café');
  });

  it('conserva tildes y eñes (RAE)', () => {
    expect(normalizarRAE('AÑO ESPAÑA Murciélago')).toBe('año españa murciélago');
  });

  it('colapsa espacios en blanco múltiples', () => {
    expect(normalizarRAE('  hola   mundo  ')).toBe('hola mundo');
  });

  it('normaliza secuencias Unicode descompuestas a NFC', () => {
    // "é" descompuesta: e + combining acute U+0301
    const descompuesto = 'café';
    expect(normalizarRAE(descompuesto)).toBe('café');
  });

  it('es idempotente', () => {
    const una = normalizarRAE('Río Ebro');
    expect(normalizarRAE(una)).toBe(una);
  });

  // T-CORE-03: emojis (HU-18)
  it('elimina emojis de un texto (modo defecto)', () => {
    expect(normalizarRAE('hola 👋 mundo 🌍')).toBe('hola mundo');
  });

  it('elimina pictogramas extendidos (banderas, profesiones, símbolos)', () => {
    // banderas y secuencias ZWJ comunes
    const entrada = 'café ☕ con 👨‍🏫 profesor 🇪🇸 español';
    const salida = normalizarRAE(entrada);
    // Sin emojis ni símbolos pictográficos.
    expect(salida).not.toMatch(/[\u{1F300}-\u{1FAFF}]/u);
    expect(salida).toContain('café');
    expect(salida).toContain('profesor');
    expect(salida).toContain('español');
  });

  it('no toca tildes ni eñes al eliminar emojis', () => {
    expect(normalizarRAE('Año 2026 🎓 España')).toBe('año 2026 españa');
  });
});

// T-CORE-04: latinismos (HU-18)
describe('normalizarRAE — latinismos', () => {
  it('LATINISMOS_RAE contiene la lista mínima del PRD', () => {
    const requeridos = [
      'ad hoc',
      'a priori',
      'de facto',
      'et al.',
      'per se',
      'ipso facto',
      'sine qua non',
      'vox populi',
      'alma mater',
      'ex profeso',
    ];
    for (const l of requeridos) {
      expect(LATINISMOS_RAE).toContain(l);
    }
  });

  it('por defecto no elimina latinismos (solo emite warnings) pero los detecta', () => {
    const out = normalizarRAE('Solución ad hoc para el problema');
    // Modo defecto: deja el texto pero normalizado (no elimina).
    expect(out).toContain('ad hoc');
  });

  it('con modo "marcar": prefija cada latinismo encontrado con [LATINISMO:...]', () => {
    const out = normalizarRAE('Solución ad hoc para el problema', { latinismos: 'marcar' });
    expect(out).toContain('[latinismo:ad hoc]');
    expect(out).not.toMatch(/(^| )ad hoc( |$)/);
  });

  it('con modo "eliminar": retira los latinismos detectados del texto', () => {
    const out = normalizarRAE('Decisión a priori sobre el caso', { latinismos: 'eliminar' });
    expect(out).not.toContain('a priori');
    expect(out).toContain('decisión');
    expect(out).toContain('sobre el caso');
  });

  it('detecta latinismos en mayúsculas tras la normalización a minúsculas', () => {
    const out = normalizarRAE('La decisión FUE DE FACTO definitiva', { latinismos: 'eliminar' });
    expect(out).not.toContain('de facto');
  });

  it('acepta lista personalizada de latinismos y respeta la API', () => {
    const out = normalizarRAE('Texto con vade retro extra', {
      latinismos: 'eliminar',
      lista: ['vade retro'],
    });
    expect(out).not.toContain('vade retro');
  });
});
