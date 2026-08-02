import { crearEventBus, ErrorTipado } from '@uni-686f6c61/core';
import { describe, expect, it, vi } from 'vitest';
import type { BackendEmbeddings, BackendEmbeddingsId } from '../backends/base.js';
import { crearEmbeddingsRouter } from './router.js';

function backendFake(id: BackendEmbeddingsId, dim = 16): BackendEmbeddings {
  return {
    id,
    familias: ['text', 'code'],
    async embeddear(args) {
      const v = args.textos.map((t) => {
        const arr: number[] = new Array(dim);
        for (let i = 0; i < dim; i++) {
          arr[i] = (t.charCodeAt(i % t.length) + i) / 1000;
        }
        return arr;
      });
      return {
        vectores: v,
        modelo: `${id}-mock`,
        dim,
        generadoEn: new Date().toISOString(),
        familia: args.familia,
        proveedor: id,
      };
    },
  };
}

describe('crearEmbeddingsRouter', () => {
  it('embeddear texto usa el backendTexto y devuelve manifiesto completo', async () => {
    const router = crearEmbeddingsRouter({
      asignaturaId: 'mat-101',
      backendTexto: 'voyage-4-large',
      crearBackendPersonalizado: (id) => backendFake(id, 1024),
    });
    const r = await router.embeddear({ textos: ['hola'], familia: 'text' });
    expect(r.proveedor).toBe('voyage-4-large');
    expect(r.dim).toBe(1024);
    expect(r.familia).toBe('text');
    expect(r.modelo).toBe('voyage-4-large-mock');
    expect(r.generadoEn).toMatch(/^\d{4}-\d{2}-\d{2}T/);
  });

  it('embeddear code usa el backendCodigo si se declara', async () => {
    const router = crearEmbeddingsRouter({
      asignaturaId: 'mat-101',
      backendTexto: 'voyage-4-large',
      backendCodigo: 'voyage-code-3',
      crearBackendPersonalizado: (id) => backendFake(id),
    });
    const r = await router.embeddear({ textos: ['x'], familia: 'code' });
    expect(r.proveedor).toBe('voyage-code-3');
  });

  it('embeddear code reutiliza backendTexto si backendCodigo está ausente', async () => {
    const router = crearEmbeddingsRouter({
      asignaturaId: 'mat-101',
      backendTexto: 'voyage-4-large',
      crearBackendPersonalizado: (id) => backendFake(id),
    });
    const r = await router.embeddear({ textos: ['x'], familia: 'code' });
    expect(r.proveedor).toBe('voyage-4-large');
  });

  it('backendActual refleja el slot actual', () => {
    const router = crearEmbeddingsRouter({
      asignaturaId: 'mat-101',
      backendTexto: 'voyage-4-large',
      backendCodigo: 'voyage-code-3',
      crearBackendPersonalizado: (id) => backendFake(id),
    });
    expect(router.backendActual('text')).toBe('voyage-4-large');
    expect(router.backendActual('code')).toBe('voyage-code-3');
  });
});

describe('crearEmbeddingsRouter — cambio de backend', () => {
  it('rechaza cambio sin confirmar con EMB_CAMBIO_BACKEND_SIN_CONFIRMAR', async () => {
    const router = crearEmbeddingsRouter({
      asignaturaId: 'mat-101',
      backendTexto: 'voyage-4-large',
      crearBackendPersonalizado: (id) => backendFake(id),
    });
    try {
      await router.cambiarBackend({
        familia: 'text',
        nuevo: 'bge-m3',
        confirmado: false,
      });
      throw new Error('debió fallar');
    } catch (e: unknown) {
      expect(e).toBeInstanceOf(ErrorTipado);
      if (e instanceof ErrorTipado) {
        expect(e.codigo).toBe('EMB_CAMBIO_BACKEND_SIN_CONFIRMAR');
      }
    }
  });

  it('cambio confirmado actualiza el slot y emite EMBEDDINGS_BACKEND_CHANGED', async () => {
    const bus = crearEventBus();
    const handler = vi.fn();
    bus.on('EMBEDDINGS_BACKEND_CHANGED', handler);
    const router = crearEmbeddingsRouter({
      asignaturaId: 'mat-101',
      backendTexto: 'voyage-4-large',
      bus,
      crearBackendPersonalizado: (id) => backendFake(id),
    });
    await router.cambiarBackend({
      familia: 'text',
      nuevo: 'bge-m3',
      confirmado: true,
    });
    expect(router.backendActual('text')).toBe('bge-m3');
    expect(handler).toHaveBeenCalledTimes(1);
    expect(handler).toHaveBeenCalledWith({
      anterior: 'voyage-4-large',
      nuevo: 'bge-m3',
      exigeReindexado: true,
      asignaturaId: 'mat-101',
    });
  });

  it('cambio confirmado sin bus también actualiza el slot', async () => {
    const router = crearEmbeddingsRouter({
      asignaturaId: 'mat-101',
      backendTexto: 'voyage-4-large',
      crearBackendPersonalizado: (id) => backendFake(id),
    });
    await router.cambiarBackend({
      familia: 'code',
      nuevo: 'voyage-code-3',
      confirmado: true,
    });
    expect(router.backendActual('code')).toBe('voyage-code-3');
  });
});

// PERF-02: cache de instancias de backend.
describe('crearEmbeddingsRouter — cache de instancias (PERF-02)', () => {
  it('reutiliza la misma instancia de backend en llamadas sucesivas', async () => {
    const instancias: Array<BackendEmbeddings> = [];
    const router = crearEmbeddingsRouter({
      asignaturaId: 'mat-101',
      backendTexto: 'voyage-4-large',
      crearBackendPersonalizado: (id) => {
        const b = backendFake(id);
        instancias.push(b);
        return b;
      },
    });
    await router.embeddear({ textos: ['a'], familia: 'text' });
    await router.embeddear({ textos: ['b'], familia: 'text' });
    await router.embeddear({ textos: ['c'], familia: 'text' });
    // El crearBackendPersonalizado se invoca una sola vez por id.
    expect(instancias.length).toBe(1);
  });

  it('mantiene instancias separadas por familia (text vs code)', async () => {
    const idsInvocadas: string[] = [];
    const router = crearEmbeddingsRouter({
      asignaturaId: 'mat-101',
      backendTexto: 'voyage-4-large',
      backendCodigo: 'voyage-code-3',
      crearBackendPersonalizado: (id) => {
        idsInvocadas.push(id);
        return backendFake(id);
      },
    });
    await router.embeddear({ textos: ['a'], familia: 'text' });
    await router.embeddear({ textos: ['x'], familia: 'code' });
    await router.embeddear({ textos: ['b'], familia: 'text' });
    await router.embeddear({ textos: ['y'], familia: 'code' });
    expect(idsInvocadas).toEqual(['voyage-4-large', 'voyage-code-3']);
  });

  it('invalida la cache al cambiar de backend (cambiarBackend)', async () => {
    const idsInvocadas: string[] = [];
    const router = crearEmbeddingsRouter({
      asignaturaId: 'mat-101',
      backendTexto: 'voyage-4-large',
      crearBackendPersonalizado: (id) => {
        idsInvocadas.push(id);
        return backendFake(id);
      },
    });
    await router.embeddear({ textos: ['a'], familia: 'text' });
    await router.cambiarBackend({ familia: 'text', nuevo: 'bge-m3', confirmado: true });
    await router.embeddear({ textos: ['b'], familia: 'text' });
    // Primero voyage, luego bge-m3.
    expect(idsInvocadas).toEqual(['voyage-4-large', 'bge-m3']);
  });
});

// Cobertura de la rama "construir vía factory real" (sin crearBackendPersonalizado).
describe('crearEmbeddingsRouter — sin crearBackendPersonalizado', () => {
  it('usa el factory real con mock=true (voyage) sin tocar red', async () => {
    const router = crearEmbeddingsRouter({
      asignaturaId: 'mat-101',
      backendTexto: 'voyage-4-large',
      mock: true,
    });
    const r = await router.embeddear({ textos: ['x'], familia: 'text' });
    expect(r.proveedor).toBe('voyage-4-large');
    expect(r.dim).toBeGreaterThan(0);
  });

  it('rechaza embeddear con familia que el backend no soporta', async () => {
    const router = crearEmbeddingsRouter({
      asignaturaId: 'mat-101',
      backendTexto: 'voyage-4-large',
      crearBackendPersonalizado: (id) => ({
        id,
        familias: ['text'],
        async embeddear() {
          return {
            vectores: [],
            modelo: 'x',
            dim: 1,
            generadoEn: new Date().toISOString(),
            familia: 'text',
            proveedor: id,
          };
        },
      }),
    });
    await expect(router.embeddear({ textos: ['x'], familia: 'code' })).rejects.toBeInstanceOf(
      ErrorTipado,
    );
  });
});

describe('crearEmbeddingsRouter — propaga dim', () => {
  it('aplica dimTexto a familia text', async () => {
    let dimRecibida: number | undefined;
    const router = crearEmbeddingsRouter({
      asignaturaId: 'mat-101',
      backendTexto: 'voyage-4-large',
      dimTexto: 256,
      crearBackendPersonalizado: (id) => ({
        id,
        familias: ['text', 'code'],
        async embeddear(args) {
          dimRecibida = args.dim;
          return {
            vectores: [[0]],
            modelo: 'mock',
            dim: args.dim ?? 1024,
            generadoEn: new Date().toISOString(),
            familia: args.familia,
            proveedor: id,
          };
        },
      }),
    });
    await router.embeddear({ textos: ['x'], familia: 'text' });
    expect(dimRecibida).toBe(256);
  });
});
