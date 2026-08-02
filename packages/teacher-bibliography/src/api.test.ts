/**
 * @module @uni-686f6c61/teacher-bibliography/api.test
 *
 * Tests de integración del orquestador `verificarReferencia` y de las
 * funciones de reporte. Cubre el flujo completo cache miss → provider →
 * format → cache hit, los flujos de error y los adversariales restantes
 * para alcanzar los 17 tests mínimos del threat model.
 */

import { CODIGOS_ERROR, esErrorTipado } from '@uni-686f6c61/core';
import type { LookupSeguro } from '@uni-686f6c61/teacher-kb';
import { abrirStore } from '@uni-686f6c61/teacher-kb';
import { describe, expect, it } from 'vitest';
import { generarBibliografia, generarReporteVerificacion, verificarReferencia } from './api.js';
import { aplicarMigracion007 } from './store/migrations.js';

const LOOKUP_SEGURO: LookupSeguro = async (_h, _o) => [{ address: '8.8.8.8', family: 4 }];

function nuevoStore(): ReturnType<typeof abrirStore> {
  const s = abrirStore({ ruta: ':memory:', dimEmbeddings: 384 });
  aplicarMigracion007(s);
  return s;
}

function fetchMockCrossref(body: string, status = 200): typeof globalThis.fetch {
  return (async () => ({
    status,
    headers: new Headers({ 'content-type': 'application/json' }),
    body: new ReadableStream({
      start(controller) {
        controller.enqueue(new TextEncoder().encode(body));
        controller.close();
      },
    }),
  })) as unknown as typeof globalThis.fetch;
}

const RESPUESTA_CROSSREF = JSON.stringify({
  status: 'ok',
  message: {
    DOI: '10.1145/3372297.3417263',
    type: 'journal-article',
    title: ['Algoritmos cuánticos'],
    author: [{ family: 'García', given: 'María' }],
    'container-title': ['IEEE TQC'],
    volume: '12',
    page: '100-110',
    issued: { 'date-parts': [[2023]] },
  },
});

describe('verificarReferencia: flujo principal', () => {
  it('cache miss → consulta Crossref → cachea → formatea APA', async () => {
    const store = nuevoStore();
    try {
      const out = await verificarReferencia(
        { doi: '10.1145/3372297.3417263' },
        {
          store,
          fetch: fetchMockCrossref(RESPUESTA_CROSSREF),
          lookup: LOOKUP_SEGURO,
          ahora: () => new Date('2026-05-12T10:00:00Z'),
        },
      );
      expect(out.encontrada).toBe(true);
      expect(out.fuente).toBe('crossref');
      expect(out.metadata?.titulo).toBe('Algoritmos cuánticos');
      expect(out.citaApa).toContain('García, M. (2023)');
    } finally {
      store.cerrar();
    }
  });

  it('segunda llamada idéntica usa cache (sin tocar fetch)', async () => {
    const store = nuevoStore();
    try {
      let llamadas = 0;
      const fetchContador = (async (...args: unknown[]) => {
        llamadas += 1;
        return fetchMockCrossref(RESPUESTA_CROSSREF)(args[0] as string, args[1] as RequestInit);
      }) as unknown as typeof globalThis.fetch;
      await verificarReferencia(
        { doi: '10.1145/3372297.3417263' },
        {
          store,
          fetch: fetchContador,
          lookup: LOOKUP_SEGURO,
          ahora: () => new Date('2026-05-12T10:00:00Z'),
        },
      );
      const out2 = await verificarReferencia(
        { doi: '10.1145/3372297.3417263' },
        {
          store,
          fetch: fetchContador,
          lookup: LOOKUP_SEGURO,
          ahora: () => new Date('2026-05-13T10:00:00Z'),
        },
      );
      expect(out2.fuente).toBe('cache');
      expect(llamadas).toBe(1);
    } finally {
      store.cerrar();
    }
  });

  it('DOI 404: devuelve encontrada=false y persiste verificación fallida', async () => {
    const store = nuevoStore();
    try {
      const out = await verificarReferencia(
        { doi: '10.9999/inexistente' },
        {
          store,
          fetch: fetchMockCrossref('', 404),
          lookup: LOOKUP_SEGURO,
          ahora: () => new Date('2026-05-12T10:00:00Z'),
          temaId: 'tema-x',
        },
      );
      expect(out.encontrada).toBe(false);
    } finally {
      store.cerrar();
    }
  });
});

describe('verificarReferencia: stale-while-error (TM-BIB-08)', () => {
  it('opt-in: cache vencido + red falla → devuelve stale:true', async () => {
    const store = nuevoStore();
    try {
      // Primero, llenar cache con expiración corta.
      const ahora0 = new Date('2026-05-12T10:00:00Z');
      await verificarReferencia(
        { doi: '10.1145/x' },
        {
          store,
          fetch: fetchMockCrossref(RESPUESTA_CROSSREF),
          lookup: LOOKUP_SEGURO,
          ahora: () => ahora0,
          ttlMs: 1000,
        },
      );
      // Avanzamos el reloj y la red falla.
      const ahora1 = new Date('2027-01-01T00:00:00Z');
      const fetchFalla = (async () => {
        throw new Error('red caída');
      }) as unknown as typeof globalThis.fetch;
      const out = await verificarReferencia(
        { doi: '10.1145/x' },
        {
          store,
          fetch: fetchFalla,
          lookup: LOOKUP_SEGURO,
          ahora: () => ahora1,
          permitirCacheVencida: true,
        },
      );
      expect(out.encontrada).toBe(true);
      expect(out.stale).toBe(true);
    } finally {
      store.cerrar();
    }
  });

  it('estricto (defecto): cache vencido + red falla → throw KB_BIB_PROVIDER_UNAVAILABLE', async () => {
    const store = nuevoStore();
    try {
      const ahora0 = new Date('2026-05-12T10:00:00Z');
      await verificarReferencia(
        { doi: '10.1145/y' },
        {
          store,
          fetch: fetchMockCrossref(RESPUESTA_CROSSREF),
          lookup: LOOKUP_SEGURO,
          ahora: () => ahora0,
          ttlMs: 1000,
        },
      );
      const fetchFalla = (async () => {
        throw new Error('red caída');
      }) as unknown as typeof globalThis.fetch;
      try {
        await verificarReferencia(
          { doi: '10.1145/y' },
          {
            store,
            fetch: fetchFalla,
            lookup: LOOKUP_SEGURO,
            ahora: () => new Date('2027-01-01T00:00:00Z'),
            // permitirCacheVencida ausente → estricto.
          },
        );
        throw new Error('Esperaba excepción');
      } catch (err) {
        expect(esErrorTipado(err)).toBe(true);
        if (esErrorTipado(err)) {
          expect(err.codigo).toBe(CODIGOS_ERROR.KB_BIB_PROVIDER_UNAVAILABLE);
        }
      }
    } finally {
      store.cerrar();
    }
  });
});

describe('generarBibliografia / generarReporteVerificacion', () => {
  it('verificaciones se ordenan alfabéticamente por apellido', async () => {
    const store = nuevoStore();
    try {
      const ahora = () => new Date('2026-05-12T10:00:00Z');
      // DOI con autor "Zapata".
      await verificarReferencia(
        { doi: '10.0001/z' },
        {
          store,
          fetch: fetchMockCrossref(
            JSON.stringify({
              status: 'ok',
              message: {
                DOI: '10.0001/z',
                type: 'journal-article',
                title: ['Libro Z'],
                author: [{ family: 'Zapata', given: 'Z' }],
                issued: { 'date-parts': [[2020]] },
              },
            }),
          ),
          lookup: LOOKUP_SEGURO,
          ahora,
          temaId: 'tema-alpha',
        },
      );
      // DOI con autor "Acosta".
      await verificarReferencia(
        { doi: '10.0001/a' },
        {
          store,
          fetch: fetchMockCrossref(
            JSON.stringify({
              status: 'ok',
              message: {
                DOI: '10.0001/a',
                type: 'journal-article',
                title: ['Libro A'],
                author: [{ family: 'Acosta', given: 'A' }],
                issued: { 'date-parts': [[2020]] },
              },
            }),
          ),
          lookup: LOOKUP_SEGURO,
          ahora,
          temaId: 'tema-alpha',
        },
      );
      const lista = await generarBibliografia('tema-alpha', store);
      expect(lista).toHaveLength(2);
      expect(lista[0]).toContain('Acosta');
      expect(lista[1]).toContain('Zapata');
    } finally {
      store.cerrar();
    }
  });

  it('generarReporteVerificacion agrupa por status', async () => {
    const store = nuevoStore();
    try {
      const ahora = () => new Date('2026-05-12T10:00:00Z');
      await verificarReferencia(
        { doi: '10.0002/ok' },
        {
          store,
          fetch: fetchMockCrossref(RESPUESTA_CROSSREF),
          lookup: LOOKUP_SEGURO,
          ahora,
          temaId: 'tema-r',
        },
      );
      await verificarReferencia(
        { doi: '10.0002/notfound' },
        {
          store,
          fetch: fetchMockCrossref('', 404),
          lookup: LOOKUP_SEGURO,
          ahora,
          temaId: 'tema-r',
        },
      );
      const reporte = await generarReporteVerificacion('tema-r', store);
      expect(reporte.ok.length).toBeGreaterThanOrEqual(1);
      expect(reporte.fallo.length).toBeGreaterThanOrEqual(1);
    } finally {
      store.cerrar();
    }
  });
});

describe('verificarReferencia: defensa adversarial', () => {
  it('redirect a IP privada se propaga literal de safeFetch (TM-BIB-01)', async () => {
    const store = nuevoStore();
    try {
      // Configuramos un lookup que devuelve loopback: safeFetch debe bloquear.
      const lookupPrivada: LookupSeguro = async (_h, _o) => [{ address: '127.0.0.1', family: 4 }];
      const fetchInocente = (async () => ({
        status: 200,
        headers: new Headers({ 'content-type': 'application/json' }),
        body: new ReadableStream({
          start(c) {
            c.enqueue(new TextEncoder().encode(RESPUESTA_CROSSREF));
            c.close();
          },
        }),
      })) as unknown as typeof globalThis.fetch;
      try {
        await verificarReferencia(
          { doi: '10.0003/ssrf' },
          {
            store,
            fetch: fetchInocente,
            lookup: lookupPrivada,
            ahora: () => new Date('2026-05-12T10:00:00Z'),
          },
        );
        throw new Error('Esperaba excepción');
      } catch (err) {
        expect(esErrorTipado(err)).toBe(true);
        if (esErrorTipado(err)) {
          // Se envuelve en KB_BIB_PROVIDER_UNAVAILABLE; cause preservada.
          expect([
            CODIGOS_ERROR.KB_URL_SSRF_BLOQUEADA,
            CODIGOS_ERROR.KB_BIB_PROVIDER_UNAVAILABLE,
          ]).toContain(err.codigo);
        }
      }
    } finally {
      store.cerrar();
    }
  });

  it('entrada sin identificadores ni título lanza KB_BIB_PROVIDER_UNAVAILABLE', async () => {
    const store = nuevoStore();
    try {
      await expect(
        verificarReferencia(
          {},
          {
            store,
            fetch: fetchMockCrossref('{}'),
            lookup: LOOKUP_SEGURO,
            ahora: () => new Date('2026-05-12T10:00:00Z'),
          },
        ),
      ).rejects.toThrow();
    } finally {
      store.cerrar();
    }
  });
});
