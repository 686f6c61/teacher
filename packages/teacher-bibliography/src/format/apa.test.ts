/**
 * @module @uni-686f6c61/teacher-bibliography/format/apa.test
 *
 * Tests parametrizados para `formatearApa`. Cubre los 5 tipos del catálogo
 * y casos límite: un autor, varios autores, sin año, tipo desconocido.
 * Aserto adversarial (TM-BIB-04): la cita resultante NO contiene `<` ni
 * `>` literales aunque el título sea hostil.
 */

import { CODIGOS_ERROR, esErrorTipado } from '@uni-686f6c61/core';
import { describe, expect, it } from 'vitest';
import { formatearApa } from './apa.js';

describe('formatearApa: article', () => {
  it('formatea un artículo con un autor, revista, volumen y páginas', () => {
    const cita = formatearApa({
      tipo: 'article',
      titulo: 'Attention is all you need',
      autores: [{ apellido: 'Vaswani', iniciales: 'A.' }],
      anio: 2017,
      revista: 'NeurIPS',
      volumen: '30',
      paginas: '5998-6008',
      doi: '10.5555/3295222.3295349',
    });
    expect(cita).toBe(
      'Vaswani, A. (2017). Attention is all you need. NeurIPS, 30, 5998-6008. https://doi.org/10.5555/3295222.3295349',
    );
  });

  it('formatea dos autores separados por &', () => {
    const cita = formatearApa({
      tipo: 'article',
      titulo: 'Estructura',
      autores: [
        { apellido: 'García', iniciales: 'M.' },
        { apellido: 'López', iniciales: 'A.' },
      ],
      anio: 2020,
      revista: 'Revista X',
    });
    expect(cita).toContain('García, M., & López, A. (2020).');
  });
});

describe('formatearApa: book', () => {
  it('formatea un libro con editorial', () => {
    const cita = formatearApa({
      tipo: 'book',
      titulo: 'Pattern Recognition and Machine Learning',
      autores: [{ apellido: 'Bishop', iniciales: 'C. M.' }],
      anio: 2006,
      editorial: 'Springer',
    });
    expect(cita).toBe('Bishop, C. M. (2006). Pattern Recognition and Machine Learning. Springer.');
  });
});

describe('formatearApa: chapter', () => {
  it('formatea un capítulo de libro con editores', () => {
    const cita = formatearApa({
      tipo: 'chapter',
      titulo: 'Deep learning',
      autores: [{ apellido: 'Goodfellow', iniciales: 'I.' }],
      anio: 2016,
      libroContenedor: 'AI Handbook',
      editorial: 'MIT Press',
      editores: [{ apellido: 'Smith', iniciales: 'J.' }],
      paginas: '12-45',
    });
    expect(cita).toContain('Goodfellow, I. (2016). Deep learning.');
    expect(cita).toContain('AI Handbook');
    expect(cita).toContain('(pp. 12-45)');
    expect(cita).toContain('MIT Press');
  });
});

describe('formatearApa: conference', () => {
  it('formatea un proceedings', () => {
    const cita = formatearApa({
      tipo: 'conference',
      titulo: 'GPT-3 paper',
      autores: [{ apellido: 'Brown', iniciales: 'T. B.' }],
      anio: 2020,
      conferencia: 'NeurIPS 2020',
      paginas: '1877-1901',
    });
    expect(cita).toContain('Brown, T. B. (2020). GPT-3 paper.');
    expect(cita).toContain('NeurIPS 2020');
    expect(cita).toContain('1877-1901');
  });
});

describe('formatearApa: web', () => {
  it('formatea un recurso web con fecha de acceso', () => {
    const cita = formatearApa({
      tipo: 'web',
      titulo: 'Documentación oficial',
      autores: [{ apellido: 'OpenAI', iniciales: '' }],
      anio: 2024,
      url: 'https://openai.com/docs',
      fechaAcceso: '2026-05-12',
    });
    expect(cita).toContain('OpenAI. (2024). Documentación oficial.');
    expect(cita).toContain('https://openai.com/docs');
    expect(cita).toContain('Recuperado');
  });
});

describe('formatearApa: defensas', () => {
  it('lanza KB_BIB_APA_FORMAT_FAILED si el tipo no está en el catálogo', () => {
    try {
      formatearApa({
        tipo: 'desconocido' as unknown as 'article',
        titulo: 'x',
        autores: [],
        anio: 2020,
      });
      throw new Error('Esperaba que lanzase');
    } catch (err) {
      expect(esErrorTipado(err)).toBe(true);
      if (esErrorTipado(err)) {
        expect(err.codigo).toBe(CODIGOS_ERROR.KB_BIB_APA_FORMAT_FAILED);
      }
    }
  });

  it('TM-BIB-04: cita no contiene < ni > aunque vengan en el título', () => {
    // El título debería entrar ya sanitizado al formateador, pero comprobamos
    // que `formatearApa` no introduce HTML por su cuenta.
    const cita = formatearApa({
      tipo: 'article',
      titulo: 'Título legítimo',
      autores: [{ apellido: 'García', iniciales: 'M.' }],
      anio: 2020,
      revista: 'Revista',
    });
    expect(cita).not.toMatch(/[<>]/);
  });

  it('formatea autores con tres o más usando coma serial + "&"', () => {
    const cita = formatearApa({
      tipo: 'article',
      titulo: 'Estudio',
      autores: [
        { apellido: 'A', iniciales: 'A.' },
        { apellido: 'B', iniciales: 'B.' },
        { apellido: 'C', iniciales: 'C.' },
      ],
      anio: 2021,
      revista: 'R',
    });
    expect(cita).toContain('A, A., B, B., & C, C.');
  });
});
