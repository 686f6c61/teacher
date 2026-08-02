/**
 * Tests del detector de idioma por diccionario.
 *
 * Usamos diccionarios sintéticos para hacer los tests deterministas y
 * rápidos: no se importan las listas reales de npm (eso lo cubre el
 * pipeline end-to-end).
 */

import { describe, expect, it } from 'vitest';
import { detectarIdioma, UMBRAL_DETECCION_MINIMO } from './language-detect.js';

const dicEs = new Set(['el', 'la', 'los', 'es', 'una', 'definicion', 'algebra']);
const dicEn = new Set(['the', 'and', 'of', 'is', 'this', 'definition']);
const dicCa = new Set(['el', 'la', 'els', 'és', 'una', 'definició']);

describe('detectarIdioma', () => {
  it('detecta castellano cuando predomina su vocabulario', async () => {
    const r = await detectarIdioma(
      'el algebra es una rama de la matematica con una definicion clara',
      { diccionarios: { es: dicEs, en: dicEn, ca: dicCa } },
    );
    expect(r.idioma).toBe('es');
    expect(r.proporciones.es).toBeGreaterThan(r.proporciones.en);
  });

  it('detecta catalán con vocabulario propio', async () => {
    const r = await detectarIdioma('els teoremes són una definició precisa de la matemàtica', {
      diccionarios: { es: dicEs, en: dicEn, ca: dicCa },
    });
    expect(r.idioma).toBe('ca');
  });

  it('detecta inglés', async () => {
    const r = await detectarIdioma(
      'this is the definition of an axiom and the basis of all theorems',
      { diccionarios: { es: dicEs, en: dicEn, ca: dicCa } },
    );
    expect(r.idioma).toBe('en');
  });

  it('devuelve unknown si ningún idioma supera el umbral', async () => {
    const r = await detectarIdioma('zzx qqv mnpr rqlk xyq vbnm', {
      diccionarios: { es: dicEs, en: dicEn, ca: dicCa },
    });
    expect(r.idioma).toBe('unknown');
    expect(Math.max(r.proporciones.es, r.proporciones.en, r.proporciones.ca)).toBeLessThan(
      UMBRAL_DETECCION_MINIMO,
    );
  });

  it('cuenta solo tokens alfabéticos de longitud >= 2', async () => {
    const r = await detectarIdioma('el 1 2 3 ! la', {
      diccionarios: { es: dicEs, en: dicEn, ca: dicCa },
    });
    // Solo "el" y "la" cuentan como tokens; ambos están en `es`.
    expect(r.totalTokens).toBe(2);
    expect(r.proporciones.es).toBe(1);
  });
});
