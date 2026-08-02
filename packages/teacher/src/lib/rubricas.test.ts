/**
 * Tests del motor de rúbricas de calidad por artefacto (plan de
 * calidad 2026-06): carga YAML, validación de esquema y acceso.
 */
import { describe, expect, it } from 'vitest';
import {
  cargarRubricas,
  obtenerRubrica,
  TIPOS_ARTEFACTO_CON_RUBRICA,
  validarRubrica,
} from './rubricas.js';

describe('motor de rúbricas', () => {
  it('carga las rúbricas empaquetadas y cubre todos los tipos declarados', () => {
    const rubricas = cargarRubricas();
    for (const tipo of TIPOS_ARTEFACTO_CON_RUBRICA) {
      const r = rubricas.get(tipo);
      expect(r, `falta la rúbrica de ${tipo}`).toBeDefined();
    }
  });

  it('cada rúbrica tiene pesos que suman 100 y criterios con id único', () => {
    const rubricas = cargarRubricas();
    for (const [tipo, r] of rubricas) {
      const suma = r.criterios.reduce((acc, c) => acc + c.peso, 0);
      expect(suma, `pesos de ${tipo}`).toBe(100);
      const ids = r.criterios.map((c) => c.id);
      expect(new Set(ids).size, `ids duplicados en ${tipo}`).toBe(ids.length);
    }
  });

  it('cada rúbrica de artefacto docente combina reglas deterministas con juicio IA', () => {
    const rubricas = cargarRubricas();
    for (const [tipo, r] of rubricas) {
      expect(
        r.criterios.some((c) => c.comprobacion === 'llm'),
        `falta criterio IA en ${tipo}`,
      ).toBe(true);
    }
  });

  it('obtenerRubrica devuelve la rúbrica del caso docente con sus criterios', () => {
    const r = obtenerRubrica('caso');
    expect(r).toBeDefined();
    expect(r?.criterios.length).toBeGreaterThanOrEqual(4);
    expect(r?.criterios.some((c) => c.comprobacion === 'llm')).toBe(true);
  });

  it('validarRubrica rechaza pesos que no suman 100', () => {
    const invalida = {
      artefacto: 'x',
      version: 1,
      criterios: [
        {
          id: 'a',
          descripcion: 'criterio de prueba largo',
          peso: 50,
          comprobacion: 'llm',
          puede_no_aplicar: false,
        },
      ],
    };
    expect(() => validarRubrica(invalida)).toThrow(/100/u);
  });

  it('las rúbricas declaran qué criterios pueden no aplicar (agnosticidad)', () => {
    const rubricas = cargarRubricas();
    const conNoAplica = [...rubricas.values()].filter((r) =>
      r.criterios.some((c) => c.puede_no_aplicar),
    );
    expect(conNoAplica.length).toBeGreaterThan(0);
  });
});

describe('seccionCriteriosCalidad (inyección en prompts)', () => {
  it('genera la sección con los criterios de la rúbrica y la regla de no-aplica', async () => {
    const { seccionCriteriosCalidad } = await import('./rubricas.js');
    const seccion = seccionCriteriosCalidad('caso');
    expect(seccion).toContain('Criterios de calidad');
    expect(seccion).toContain('dilema');
    expect(seccion).toContain('Criterios no aplicables');
    expect(seccion).toContain('justifiques');
  });

  it('devuelve cadena vacía si el artefacto no tiene rúbrica', async () => {
    const { seccionCriteriosCalidad } = await import('./rubricas.js');
    expect(seccionCriteriosCalidad('inexistente')).toBe('');
  });
});
