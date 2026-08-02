/**
 * Test del helper de idempotencia (ADR-014): si el fingerprint ya
 * existe en `sources`, el pipeline debe devolver "ya indexado" sin
 * llamar al parser.
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { abrirStore, type Store } from '../store/db.js';
import { insertarSource } from '../store/sources.js';
import { yaIngerida } from './idempotencia.js';

describe('yaIngerida', () => {
  let store: Store;
  beforeEach(() => {
    store = abrirStore({ ruta: ':memory:', dimEmbeddings: 4 });
  });
  afterEach(() => store.cerrar());

  it('devuelve false si el fingerprint no existe', () => {
    expect(yaIngerida(store, 'f'.repeat(64))).toBe(false);
  });

  it('devuelve true si el fingerprint existe con status indexed', () => {
    insertarSource(store, {
      id: 'src-1',
      ruta: '/tmp/a.pdf',
      tipo: 'pdf-digital',
      fingerprint: 'a'.repeat(64),
      fechaIngesta: '2026-05-11T18:00:00Z',
      status: 'indexed',
      metadata: {},
    });
    expect(yaIngerida(store, 'a'.repeat(64))).toBe(true);
  });

  it('devuelve false si la fuente existe pero el status es error', () => {
    insertarSource(store, {
      id: 'src-1',
      ruta: '/tmp/a.pdf',
      tipo: 'pdf-digital',
      fingerprint: 'b'.repeat(64),
      fechaIngesta: '2026-05-11T18:00:00Z',
      status: 'error',
      metadata: {},
    });
    expect(yaIngerida(store, 'b'.repeat(64))).toBe(false);
  });

  it('devuelve false si el status es pending o processing (queda trabajo)', () => {
    insertarSource(store, {
      id: 'src-1',
      ruta: '/tmp/a.pdf',
      tipo: 'pdf-digital',
      fingerprint: 'c'.repeat(64),
      fechaIngesta: '2026-05-11T18:00:00Z',
      status: 'pending',
      metadata: {},
    });
    expect(yaIngerida(store, 'c'.repeat(64))).toBe(false);
  });

  it('devuelve false si el status es superseded (fila historica reemplazada)', () => {
    // ADR-014: una fila superseded indica que existe una version mas
    // reciente; la nueva version debe procesarse, por lo que la fuente
    // se trata como NO ingerida desde el punto de vista del pipeline.
    insertarSource(store, {
      id: 'src-1',
      ruta: '/tmp/a.pdf',
      tipo: 'pdf-digital',
      fingerprint: 'd'.repeat(64),
      fechaIngesta: '2026-05-11T18:00:00Z',
      status: 'superseded',
      metadata: {},
    });
    expect(yaIngerida(store, 'd'.repeat(64))).toBe(false);
  });
});
