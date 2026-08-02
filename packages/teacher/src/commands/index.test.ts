/**
 * Tests del dispatcher de slash commands.
 *
 * Cubre TM-SLASH-06: whitelist estática, sin evaluación dinámica.
 */

import { esErrorTipado } from '@uni-686f6c61/core';
import { describe, expect, it } from 'vitest';
import { NOMBRES_COMANDO_VALIDOS } from '../lib/workflows-schema.js';
import { HANDLERS, obtenerHandler } from './index.js';

describe('dispatcher (TM-SLASH-06)', () => {
  it('HANDLERS contiene exactamente 47 entradas', () => {
    expect(HANDLERS.size).toBe(47);
  });

  it('los 3 handlers de F11 cableados a paquetes reales están registrados', () => {
    expect(HANDLERS.has('teacher:generar')).toBe(true);
    expect(HANDLERS.has('teacher:caso')).toBe(true);
    expect(HANDLERS.has('teacher:introductor-tema')).toBe(true);
    expect(HANDLERS.has('teacher:diapositivas')).toBe(true);
    expect(HANDLERS.has('teacher:ficha-actividad')).toBe(true);
    expect(HANDLERS.has('teacher:preguntas-dinamizar')).toBe(true);
    expect(HANDLERS.has('teacher:simulador')).toBe(true);
    expect(HANDLERS.has('teacher:errores-frecuentes')).toBe(true);
    expect(HANDLERS.has('teacher:ejemplos-contraejemplos')).toBe(true);
    expect(HANDLERS.has('teacher:ticket-salida')).toBe(true);
    expect(HANDLERS.has('teacher:banco-analogias')).toBe(true);
    expect(HANDLERS.has('teacher:matriz-competencias')).toBe(true);
    expect(HANDLERS.has('teacher:rubrica')).toBe(true);
    expect(HANDLERS.has('teacher:evaluar')).toBe(true);
  });

  it('los 2 handlers de F13 cableados a paquetes reales están registrados', () => {
    expect(HANDLERS.has('teacher:foro')).toBe(true);
    expect(HANDLERS.has('teacher:exportar')).toBe(true);
  });

  it('registra el visor RAG del índice vectorizado', () => {
    expect(HANDLERS.has('teacher:visor-rag')).toBe(true);
  });

  it('los stubs eliminados en F11-K NO están en HANDLERS', () => {
    expect(HANDLERS.has('teacher:generar-test' as never)).toBe(false);
    expect(HANDLERS.has('teacher:rubrica-nueva' as never)).toBe(false);
    expect(HANDLERS.has('teacher:generate' as never)).toBe(false);
    expect(HANDLERS.has('teacher:rubric' as never)).toBe(false);
    expect(HANDLERS.has('teacher:correct' as never)).toBe(false);
  });

  it('todos los nombres de la whitelist están registrados', () => {
    for (const nombre of NOMBRES_COMANDO_VALIDOS) {
      expect(HANDLERS.has(nombre), `${nombre} no está registrado`).toBe(true);
    }
  });

  it('obtenerHandler devuelve un handler para teacher:status', () => {
    const h = obtenerHandler('teacher:status');
    expect(typeof h).toBe('function');
  });

  it('obtenerHandler rechaza un comando fuera de la whitelist', () => {
    try {
      obtenerHandler('teacher:malicioso');
      throw new Error('debió fallar');
    } catch (e: unknown) {
      expect(esErrorTipado(e)).toBe(true);
      if (esErrorTipado(e)) expect(e.codigo).toBe('SLASH_COMANDO_DESCONOCIDO');
    }
  });

  it('obtenerHandler rechaza payload con path traversal en el nombre', () => {
    try {
      obtenerHandler('../../etc/passwd');
      throw new Error('debió fallar');
    } catch (e: unknown) {
      expect(esErrorTipado(e)).toBe(true);
      if (esErrorTipado(e)) expect(e.codigo).toBe('SLASH_COMANDO_DESCONOCIDO');
    }
  });

  it('obtenerHandler rechaza nombre con caracteres de control', () => {
    try {
      obtenerHandler(`teacher:status${String.fromCharCode(27)}`);
      throw new Error('debió fallar');
    } catch (e: unknown) {
      expect(esErrorTipado(e)).toBe(true);
    }
  });

  it('obtenerHandler rechaza tentativa de inyección de cadena con apóstrofes', () => {
    // El payload adversarial es una cadena cualquiera que no esté en la
    // whitelist. El dispatcher no debe intentar evaluarla.
    const payload = "'); arbitrario('";
    try {
      obtenerHandler(payload);
      throw new Error('debió fallar');
    } catch (e: unknown) {
      expect(esErrorTipado(e)).toBe(true);
    }
  });

  it('obtenerHandler rechaza nombre vacío', () => {
    try {
      obtenerHandler('');
      throw new Error('debió fallar');
    } catch (e: unknown) {
      expect(esErrorTipado(e)).toBe(true);
    }
  });
});
