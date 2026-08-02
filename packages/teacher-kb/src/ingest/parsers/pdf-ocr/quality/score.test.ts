/**
 * Tests de la puntuación combinada de calidad OCR.
 */

import { describe, expect, it } from 'vitest';
import { puntuarPagina, UMBRAL_CALIDAD_DEFECTO } from './score.js';

const dicEs = new Set([
  'el',
  'la',
  'los',
  'las',
  'es',
  'una',
  'un',
  'de',
  'del',
  'en',
  'al',
  'definicion',
  'algebra',
  'matematica',
  'teorema',
  'demostracion',
  'capitulo',
  'introduccion',
  'que',
  'con',
  'por',
  'para',
  'mas',
  'pero',
  'su',
  'lector',
  'estudie',
  'cuidado',
  'entendera',
  'teoria',
  'completa',
  'precisa',
  'rama',
  'preciso',
]);
const dicEn = new Set(['the', 'and', 'of', 'is', 'this', 'definition']);
const dicCa = new Set(['els', 'la', 'les', 'és', 'una', 'definició']);

describe('puntuarPagina', () => {
  it('marca needs_review para texto basura con entropía alta y 0 palabras de diccionario', async () => {
    const basura = 'qwxzkpfv ~~~ |||  ^^^ ~~ jklmnvbxqz wpqrtgxyz';
    const r = await puntuarPagina({
      texto: basura,
      diccionarios: { es: dicEs, en: dicEn, ca: dicCa },
    });
    expect(r.calidad).toBeLessThan(UMBRAL_CALIDAD_DEFECTO);
    expect(r.estado).toBe('needs_review');
  });

  it('aprueba texto en castellano legible', async () => {
    const texto =
      'El capitulo uno es una introduccion al algebra y la matematica. ' +
      'Una definicion precisa de un teorema con su demostracion completa. ' +
      'El lector que estudie con cuidado entenderá la teoría.';
    const r = await puntuarPagina({
      texto,
      diccionarios: { es: dicEs, en: dicEn, ca: dicCa },
    });
    expect(r.idioma).toBe('es');
    expect(r.estado).toBe('ok');
    expect(r.calidad).toBeGreaterThanOrEqual(UMBRAL_CALIDAD_DEFECTO);
  });

  it('respeta umbral personalizado', async () => {
    const texto = 'el algebra es una rama de la matematica';
    const conUmbralAlto = await puntuarPagina({
      texto,
      umbral: 0.99,
      diccionarios: { es: dicEs, en: dicEn, ca: dicCa },
    });
    expect(conUmbralAlto.estado).toBe('needs_review');
    const conUmbralBajo = await puntuarPagina({
      texto,
      umbral: 0.05,
      diccionarios: { es: dicEs, en: dicEn, ca: dicCa },
    });
    expect(conUmbralBajo.estado).toBe('ok');
  });

  it('texto vacío puntúa 0 y queda needs_review', async () => {
    const r = await puntuarPagina({
      texto: '',
      diccionarios: { es: dicEs, en: dicEn, ca: dicCa },
    });
    expect(r.calidad).toBe(0);
    expect(r.estado).toBe('needs_review');
  });

  it('penaliza texto plagado de símbolos pese a tener entropía intermedia', async () => {
    const lleno = '~~~~~~~~^^^^|||||~~~~~~^^^^|||~~~~';
    const r = await puntuarPagina({
      texto: lleno,
      diccionarios: { es: dicEs, en: dicEn, ca: dicCa },
    });
    expect(r.senales.ratioNoAlfanumerico).toBeGreaterThan(0.4);
    expect(r.estado).toBe('needs_review');
  });
});
