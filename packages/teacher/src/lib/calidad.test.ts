/**
 * Tests del evaluador de calidad por rúbrica (plan calidad 2026-06):
 * capa determinista + juez IA a temperatura 0 con escala cerrada.
 */
import type { ChatArgs, DriverLLM, RespuestaLLM } from '@uni-686f6c61/teacher-llm-router';
import { describe, expect, it } from 'vitest';
import './calidad-reglas.js';
import { evaluarCalidad } from './calidad.js';

function casoValido(preguntas: number): string {
  const lista = Array.from(
    { length: preguntas },
    (_, i) => `${String(i + 1)}. ¿Pregunta abierta ${String(i + 1)} sobre el dilema?`,
  ).join('\n');
  return [
    '# Caso docente: Tema 7',
    '## Situación',
    'Una empresa libera sin pruebas. Referencia: "PDF/Tema: Tema 7, p. 9, párr. 1".',
    '## Preguntas abiertas',
    lista,
    '## Notas para el profesor',
    'Moderar.',
  ].join('\n');
}

function juezFake(puntosPorCriterio: number, noAplica: ReadonlyArray<string> = []): DriverLLM {
  return {
    proveedor: 'openai',
    async chat(args: ChatArgs): Promise<RespuestaLLM> {
      const idsPedidos = [
        ...(args.mensajes.at(-1)?.contenido.matchAll(/"id":\s*"([^"]+)"/gu) ?? []),
      ].map((m) => m[1]);
      const veredictos = idsPedidos.map((id) => ({
        id,
        puntos: noAplica.includes(id ?? '') ? 0 : puntosPorCriterio,
        no_aplica: noAplica.includes(id ?? ''),
        motivo: 'evaluado por juez fake',
      }));
      return {
        texto: JSON.stringify({ veredictos }),
        tokensEntrada: 50,
        tokensSalida: 80,
        modeloUsado: args.modelo,
        proveedor: 'openai',
      };
    },
  };
}

describe('evaluarCalidad', () => {
  it('combina deterministas y juez en una nota 0-100 con desglose', async () => {
    const r = await evaluarCalidad({
      tipo: 'caso',
      markdown: casoValido(5),
      driver: juezFake(2),
      modelo: 'juez-test',
      timeoutMs: 30_000,
    });
    expect(r.nota).toBeGreaterThanOrEqual(90);
    expect(r.nota).toBeLessThanOrEqual(100);
    expect(r.criterios.length).toBeGreaterThanOrEqual(6);
    expect(r.criterios.some((c) => c.estado === 'ok')).toBe(true);
  });

  it('un criterio determinista fallado baja la nota con motivo', async () => {
    const r = await evaluarCalidad({
      tipo: 'caso',
      markdown: casoValido(11),
      driver: juezFake(2),
      modelo: 'juez-test',
      timeoutMs: 30_000,
    });
    const preguntas = r.criterios.find((c) => c.id === 'preguntas-abiertas');
    expect(preguntas?.estado).toBe('fallo');
    expect(preguntas?.motivo).toMatch(/4.*6|preguntas/u);
    expect(r.nota).toBeLessThan(90);
  });

  it('los criterios no-aplica justificados reparten su peso (N/A, no fallo)', async () => {
    const md = `${casoValido(5)}\n## Criterios no aplicables\n- datos-cuantitativos: el tema es conceptual.`;
    const r = await evaluarCalidad({
      tipo: 'diapositivas',
      markdown: md,
      driver: juezFake(2, ['apoyos-pertinentes']),
      modelo: 'juez-test',
      timeoutMs: 30_000,
    });
    const na = r.criterios.find((c) => c.id === 'apoyos-pertinentes');
    expect(na?.estado).toBe('no-aplica');
    expect(r.nota).toBeGreaterThan(0);
  });

  it('sin driver evalúa solo la capa determinista y marca el resto para revisar', async () => {
    const r = await evaluarCalidad({ tipo: 'caso', markdown: casoValido(5) });
    expect(r.criterios.some((c) => c.estado === 'revisar')).toBe(true);
    expect(r.criterios.find((c) => c.id === 'preguntas-abiertas')?.estado).toBe('ok');
  });
});

describe('insertarNotaEnAuditoria', () => {
  it('añade la nota dentro de la sección de auditoría existente', async () => {
    const { insertarNotaEnAuditoria } = await import('./calidad.js');
    const md = '# X\n\nContenido.\n\n## Auditoría docente\n\n- Modelo/modo: m.\n';
    const salida = insertarNotaEnAuditoria(md, {
      tipo: 'caso',
      nota: 87,
      criterios: [
        {
          id: 'a',
          descripcion: 'criterio a',
          peso: 50,
          puntos: 1,
          estado: 'parcial',
          motivo: 'a medias',
        },
      ],
      evaluadoEn: '2026-06-12T00:00:00Z',
    });
    expect(salida).toContain('Calidad: 87/100');
    expect(salida).toContain('Mejorable: criterio a');
    expect(salida.indexOf('Calidad: 87/100')).toBeGreaterThan(
      salida.indexOf('## Auditoría docente'),
    );
  });
});
