import { describe, expect, it } from 'vitest';
import { handlers, NOMBRES_COMANDO_VALIDOS, PACKAGE_NAME, PACKAGE_VERSION } from './index.js';

describe('@uni-686f6c61/teacher', () => {
  it('expone el nombre del paquete', () => {
    expect(PACKAGE_NAME).toBe('@uni-686f6c61/teacher');
  });

  it('expone la versión pública actual', () => {
    expect(PACKAGE_VERSION).toBe('0.6.0');
  });

  it('expone los 47 handlers en `handlers`', () => {
    expect(Object.keys(handlers).length).toBe(47);
    expect(handlers).toHaveProperty('ingest');
    expect(handlers).toHaveProperty('status');
    expect(handlers).toHaveProperty('onboard');
    expect(handlers).toHaveProperty('proposeTopics');
    expect(handlers).toHaveProperty('grafoConceptual');
    expect(handlers).toHaveProperty('setup');
    expect(handlers).toHaveProperty('generar');
    expect(handlers).toHaveProperty('caso');
    expect(handlers).toHaveProperty('introductorTema');
    expect(handlers).toHaveProperty('diapositivas');
    expect(handlers).toHaveProperty('fichaActividad');
    expect(handlers).toHaveProperty('preguntasDinamizar');
    expect(handlers).toHaveProperty('simulador');
    expect(handlers).toHaveProperty('erroresFrecuentes');
    expect(handlers).toHaveProperty('ejemplosContraejemplos');
    expect(handlers).toHaveProperty('ticketSalida');
    expect(handlers).toHaveProperty('bancoAnalogias');
    expect(handlers).toHaveProperty('matrizCompetencias');
    expect(handlers).toHaveProperty('rubrica');
    expect(handlers).toHaveProperty('evaluar');
    expect(handlers).toHaveProperty('foro');
    expect(handlers).toHaveProperty('exportar');
    expect(handlers).toHaveProperty('exportHtml');
    expect(handlers).toHaveProperty('visorRag');
  });

  it('los nombres del catálogo cuadran con las funciones', () => {
    expect(NOMBRES_COMANDO_VALIDOS.length).toBe(47);
  });
});
