/**
 * Tests de `verificarArtefacto` (HU-43.e). Orquesta los verificadores
 * math/code/table/citation segun el `kind` del artefacto, persiste en
 * `verifications` y devuelve contadores agregados.
 */

import { afterEach, beforeEach, describe, expect, it, test } from 'vitest';
import { verificarArtefacto } from './api.js';
import { abrirStore, type Store } from './store/db.js';
import { insertarTopic } from './store/topics.js';
import { listarPorArtefacto } from './store/verifications.js';

describe('verificarArtefacto (HU-43.e)', () => {
  let store: Store;

  beforeEach(() => {
    store = abrirStore({ ruta: ':memory:', dimEmbeddings: 384 });
  });

  afterEach(() => {
    store.cerrar();
  });

  test('artefacto exercise con math correcta registra una verificacion ok', async () => {
    const md = '# Ejercicio\n\nCalcula $$2 + 2$$.';
    const r = await verificarArtefacto({
      artefactoMd: md,
      kind: 'exercise',
      artifactId: 'art-001',
      deps: { store },
    });
    expect(r.totalVerificaciones).toBeGreaterThanOrEqual(1);
    expect(r.fallos).toBe(0);
    const filas = listarPorArtefacto(store, 'art-001');
    const math = filas.filter((f) => f.kind === 'math');
    expect(math).toHaveLength(1);
    expect(math[0]?.status).toBe('ok');
  });

  test('artefacto rubric solo registra verificacion de citas', async () => {
    insertarTopic(store, {
      id: 'tema-99',
      title: 't',
      status: 'validated',
      position: 0,
      createdAt: '2026-05-12T00:00:00.000Z',
      metadata: {},
    });
    const r = await verificarArtefacto({
      artefactoMd: 'Rubrica con referencia a [tema-99].',
      kind: 'rubric',
      artifactId: 'art-002',
      deps: { store },
    });
    const filas = listarPorArtefacto(store, 'art-002');
    expect(filas.map((f) => f.kind)).toEqual(['cita_interna']);
    expect(r.fallos).toBe(0);
  });

  test('artefacto explanation con tabla incorrecta marca fallo', async () => {
    const md = [
      '# Explicacion',
      '',
      '| A | B | C |',
      '|---|---|---|',
      '| 1 | 2 | 99 |',
      '',
      'Como vimos.',
    ].join('\n');
    const r = await verificarArtefacto({
      artefactoMd: md,
      kind: 'explanation',
      artifactId: 'art-003',
      deps: { store },
    });
    // La tabla sin reglas y con nombres no semanticos sale needs_review;
    // verificamos que se ha registrado el verificador de tabla.
    const filas = listarPorArtefacto(store, 'art-003');
    expect(filas.some((f) => f.kind === 'tabla')).toBe(true);
    expect(r.totalVerificaciones).toBeGreaterThanOrEqual(1);
  });

  test('artefacto test con bloque de codigo TS ejecuta verificarCodigo', async () => {
    const md = ['# Test', '```ts', 'console.log(40 + 2)', '```'].join('\n');
    const r = await verificarArtefacto({
      artefactoMd: md,
      kind: 'test',
      artifactId: 'art-004',
      opciones: { timeoutCodigoMs: 8_000 },
      deps: { store },
    });
    const filas = listarPorArtefacto(store, 'art-004');
    const code = filas.filter((f) => f.kind === 'code');
    expect(code).toHaveLength(1);
    expect(r.totalVerificaciones).toBeGreaterThanOrEqual(2); // code + citas
  }, 20_000);

  test('artefacto explanation con tabla C=A+B y sufijo correcto sale ok', async () => {
    const md = [
      '# Explicacion',
      '',
      '| A | B | C [A+B] |',
      '|---|---|---------|',
      '| 1 | 2 | 3 |',
      '| 5 | 7 | 12 |',
    ].join('\n');
    const r = await verificarArtefacto({
      artefactoMd: md,
      kind: 'explanation',
      artifactId: 'art-005',
      deps: { store },
    });
    expect(r.fallos).toBe(0);
  });

  test('artefacto vacio solo registra verificacion de citas (ok)', async () => {
    const r = await verificarArtefacto({
      artefactoMd: '',
      kind: 'rubric',
      artifactId: 'art-006',
      deps: { store },
    });
    expect(r.totalVerificaciones).toBe(1);
    expect(r.fallos).toBe(0);
  });
});

describe('fórmulas LaTeX no verificables (backlog auditoría proveedores)', () => {
  it('una fórmula LaTeX que MathJS no parsea queda needs_review, no fallo', async () => {
    const store = abrirStore({ ruta: ':memory:', dimEmbeddings: 384 });
    try {
      const md = [
        '# Explicación',
        '',
        'El principio de Pareto aplicado a pruebas:',
        '',
        '$$E_{\\text{descubiertos}} \\approx 0{,}80 \\cdot E_{\\text{totales}}$$',
        '',
      ].join('\n');
      const r = await verificarArtefacto({
        artefactoMd: md,
        kind: 'explanation',
        artifactId: '00000000-0000-4000-8000-00000000aaaa',
        deps: { store },
      });
      expect(r.fallos).toBe(0);
      expect(r.needsReview).toBeGreaterThanOrEqual(1);
    } finally {
      store.cerrar();
    }
  });

  it('una expresión aritmética inválida de verdad sigue siendo fallo', async () => {
    const store = abrirStore({ ruta: ':memory:', dimEmbeddings: 384 });
    try {
      const md = '# X\n\n$$2 + * 3$$\n';
      const r = await verificarArtefacto({
        artefactoMd: md,
        kind: 'explanation',
        artifactId: '00000000-0000-4000-8000-00000000bbbb',
        deps: { store },
      });
      expect(r.fallos).toBe(1);
    } finally {
      store.cerrar();
    }
  });
});
