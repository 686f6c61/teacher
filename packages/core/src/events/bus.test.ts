import { describe, expect, it, vi } from 'vitest';
import { crearEventBus, EVENTS } from './bus.js';

describe('EventBus', () => {
  it('entrega el payload al handler suscrito', async () => {
    const bus = crearEventBus();
    const handler = vi.fn();
    bus.on('MODULE_READY', handler);
    await bus.emit('MODULE_READY', { module: 'core', version: '1.0.0' });
    expect(handler).toHaveBeenCalledTimes(1);
    expect(handler).toHaveBeenCalledWith({ module: 'core', version: '1.0.0' });
  });

  it('soporta múltiples handlers en orden de suscripción', async () => {
    const bus = crearEventBus();
    const orden: string[] = [];
    bus.on('TOPIC_PROPOSED', () => {
      orden.push('a');
    });
    bus.on('TOPIC_PROPOSED', () => {
      orden.push('b');
    });
    await bus.emit('TOPIC_PROPOSED', { temaId: 'tema-1', status: 'proposed' });
    expect(orden).toEqual(['a', 'b']);
  });

  it('await emit espera a que los handlers asíncronos terminen', async () => {
    const bus = crearEventBus();
    let terminado = false;
    bus.on('INGEST_COMPLETED', async () => {
      await new Promise((r) => setTimeout(r, 10));
      terminado = true;
    });
    await bus.emit('INGEST_COMPLETED', {
      fingerprint: 'abc',
      chunks: 3,
      asignaturaId: 'asg-1',
    });
    expect(terminado).toBe(true);
  });

  it('no propaga al productor un error lanzado por un handler', async () => {
    const bus = crearEventBus();
    bus.on('MODULE_READY', () => {
      throw new Error('boom');
    });
    await expect(
      bus.emit('MODULE_READY', { module: 'x', version: '0.0.0' }),
    ).resolves.toBeUndefined();
  });

  it('notifica al listener de errores cuando un handler rechaza', async () => {
    const bus = crearEventBus();
    const onError = vi.fn();
    bus.onError(onError);
    bus.on('MODULE_READY', async () => {
      throw new Error('handler async fail');
    });
    await bus.emit('MODULE_READY', { module: 'x', version: '0.0.0' });
    expect(onError).toHaveBeenCalledTimes(1);
    const [errRecibido, eventoRecibido] = onError.mock.calls[0] ?? [];
    expect(errRecibido).toBeInstanceOf(Error);
    expect((errRecibido as Error).message).toBe('handler async fail');
    expect(eventoRecibido).toBe('MODULE_READY');
  });

  it('off elimina el handler', async () => {
    const bus = crearEventBus();
    const handler = vi.fn();
    bus.on('TOPIC_VALIDATED', handler);
    bus.off('TOPIC_VALIDATED', handler);
    await bus.emit('TOPIC_VALIDATED', { temaId: 'tema-1', status: 'validated' });
    expect(handler).not.toHaveBeenCalled();
  });

  it('on devuelve una función de desuscripción que elimina el handler', async () => {
    const bus = crearEventBus();
    const handler = vi.fn();
    const off = bus.on('TOPIC_VALIDATED', handler);
    off();
    await bus.emit('TOPIC_VALIDATED', { temaId: 'tema-1', status: 'validated' });
    expect(handler).not.toHaveBeenCalled();
  });

  it('emit sin handlers suscritos no falla y resuelve a undefined', async () => {
    const bus = crearEventBus();
    await expect(
      bus.emit('VERIFICATION_FAILED', {
        artefacto: 'x',
        motivo: 'y',
        registro: {
          id: 'r1',
          artefacto: 'x',
          tipo: 'code',
          resultado: 'fallo',
          detalle: 'z',
          fecha: '2026-05-11T00:00:00Z',
        },
      }),
    ).resolves.toBeUndefined();
  });

  it('expone el catálogo EVENTS como literales tipados', () => {
    expect(EVENTS.MODULE_READY).toBe('MODULE_READY');
    expect(EVENTS.EMBEDDINGS_BACKEND_CHANGED).toBe('EMBEDDINGS_BACKEND_CHANGED');
    expect(EVENTS.ARTIFACT_GENERATED).toBe('ARTIFACT_GENERATED');
  });

  it('un cambio de backend de embeddings se transmite correctamente', async () => {
    const bus = crearEventBus();
    const recibidos: Array<{ anterior: string; nuevo: string; asignaturaId: string }> = [];
    bus.on('EMBEDDINGS_BACKEND_CHANGED', (payload) => {
      recibidos.push({
        anterior: payload.anterior,
        nuevo: payload.nuevo,
        asignaturaId: payload.asignaturaId,
      });
    });
    await bus.emit('EMBEDDINGS_BACKEND_CHANGED', {
      anterior: 'voyage-4-large',
      nuevo: 'bge-m3',
      exigeReindexado: true,
      asignaturaId: 'mat-101',
    });
    expect(recibidos).toEqual([
      { anterior: 'voyage-4-large', nuevo: 'bge-m3', asignaturaId: 'mat-101' },
    ]);
  });

  it('un handler que se desuscribe durante emit no afecta a la tanda en curso', async () => {
    const bus = crearEventBus();
    const llamadas: string[] = [];
    const handlerA = (): void => {
      llamadas.push('a');
      bus.off('MODULE_READY', handlerB);
    };
    const handlerB = (): void => {
      llamadas.push('b');
    };
    bus.on('MODULE_READY', handlerA);
    bus.on('MODULE_READY', handlerB);
    await bus.emit('MODULE_READY', { module: 'x', version: '0.0.0' });
    // El snapshot defensivo asegura que B se invoque en esta tanda aunque A lo desuscriba.
    expect(llamadas).toEqual(['a', 'b']);
  });
});
