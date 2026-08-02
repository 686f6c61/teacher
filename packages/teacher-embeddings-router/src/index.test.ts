import { describe, expect, it } from 'vitest';
import {
  construirManifiesto,
  crearBackend,
  crearBackendVoyageMock,
  crearEmbeddingsRouter,
  MODELOS_TRANSFORMERS_LOCAL_PERMITIDOS,
  PACKAGE_NAME,
  PACKAGE_VERSION,
  verificarHostOllama,
} from './index.js';

describe('@uni-686f6c61/teacher-embeddings-router (barrel público)', () => {
  it('expone nombre y versión', () => {
    expect(PACKAGE_NAME).toBe('@uni-686f6c61/teacher-embeddings-router');
    expect(PACKAGE_VERSION).toBe('0.6.0');
  });

  it('expone factory, router, manifiesto y mock de Voyage', () => {
    expect(typeof crearBackend).toBe('function');
    expect(typeof crearEmbeddingsRouter).toBe('function');
    expect(typeof construirManifiesto).toBe('function');
    expect(typeof crearBackendVoyageMock).toBe('function');
  });

  it('expone política de host y whitelist', () => {
    expect(typeof verificarHostOllama).toBe('function');
    // ADR-012 v1.2 (fase 10 bloque A5): añade Xenova/clip-vit-base-patch32
    // a los 3 modelos previos. Esperado: 4.
    expect(MODELOS_TRANSFORMERS_LOCAL_PERMITIDOS.size).toBe(4);
    expect(MODELOS_TRANSFORMERS_LOCAL_PERMITIDOS.has('Xenova/clip-vit-base-patch32')).toBe(true);
  });
});
