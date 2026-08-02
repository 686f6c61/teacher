/**
 * Tests de `lib/doctor.ts` — autodiagnóstico del entorno (C1).
 */
import { describe, expect, it } from 'vitest';
import { ejecutarDoctor } from './doctor.js';

function depsSanas() {
  return {
    probarNativos: () => ({ ok: true as const, detalle: 'better-sqlite3 y sqlite-vec cargan' }),
    probarProveedor: async () => ({
      ok: true as const,
      detalle: 'nan (qwen3.6) responde',
      latenciaMs: 350,
    }),
    existeComando: (_cmd: string) => true,
    esTty: true,
    dirConfigEscribible: () => true,
    estadoIndice: () => ({
      hayCurso: true,
      detalle: 'isw-101: 790 fragmentos, 790 vectorizados',
      ok: true as const,
    }),
  };
}

describe('ejecutarDoctor', () => {
  it('con un entorno sano todos los checks salen ok', async () => {
    const r = await ejecutarDoctor(depsSanas());
    expect(r.ok).toBe(true);
    expect(r.checks.length).toBeGreaterThanOrEqual(6);
    expect(r.checks.every((c) => c.estado === 'ok')).toBe(true);
  });

  it('los nativos sin compilar producen fallo con remedio rebuild:native', async () => {
    const r = await ejecutarDoctor({
      ...depsSanas(),
      probarNativos: () => ({ ok: false as const, detalle: 'no se encontró el binding' }),
    });
    expect(r.ok).toBe(false);
    const check = r.checks.find((c) => c.nombre.includes('nativos'));
    expect(check?.estado).toBe('fallo');
    expect(check?.remedio).toContain('rebuild:native');
  });

  it('el proveedor caído produce fallo con remedio que apunta a setup o red', async () => {
    const r = await ejecutarDoctor({
      ...depsSanas(),
      probarProveedor: async () => ({
        ok: false as const,
        detalle: 'sin perfil configurado',
      }),
    });
    const check = r.checks.find((c) => c.nombre.includes('proveedor'));
    expect(check?.estado).toBe('fallo');
    expect(check?.remedio).toContain('teacher setup');
  });

  it('la falta de Pandoc es aviso (no fallo) e indica qué exportaciones afecta', async () => {
    const r = await ejecutarDoctor({
      ...depsSanas(),
      existeComando: (cmd: string) => cmd !== 'pandoc',
    });
    const check = r.checks.find((c) => c.nombre.includes('exportaciones'));
    expect(check?.estado).toBe('aviso');
    expect(check?.detalle).toContain('pandoc');
    expect(r.ok).toBe(true);
  });

  it('reporta latencia del proveedor en el detalle', async () => {
    const r = await ejecutarDoctor(depsSanas());
    const check = r.checks.find((c) => c.nombre.includes('proveedor'));
    expect(check?.detalle).toContain('350');
  });

  it('sin curso configurado el índice es aviso con remedio onboard/ingest', async () => {
    const r = await ejecutarDoctor({
      ...depsSanas(),
      estadoIndice: () => ({
        hayCurso: false,
        detalle: 'sin course.config.yml en este directorio',
        ok: false as const,
      }),
    });
    const check = r.checks.find((c) => c.nombre.includes('índice'));
    expect(check?.estado).toBe('aviso');
    expect(check?.remedio).toMatch(/onboard|ingest/u);
  });
});
