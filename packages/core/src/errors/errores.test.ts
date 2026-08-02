import { describe, expect, it } from 'vitest';
import { CODIGOS_ERROR } from './codigos.js';
import { ErrorTipado, esErrorTipado } from './errores.js';

describe('CODIGOS_ERROR', () => {
  it('contiene los códigos de configuración esperados', () => {
    expect(CODIGOS_ERROR.CFG_INVALID).toBe('CFG_INVALID');
    expect(CODIGOS_ERROR.CFG_CUSTOM_SIN_MODELOS).toBe('CFG_CUSTOM_SIN_MODELOS');
    expect(CODIGOS_ERROR.CFG_PERFIL_DESCONOCIDO).toBe('CFG_PERFIL_DESCONOCIDO');
  });

  it('contiene los códigos de Ollama host policy (ADR-008 v1.1)', () => {
    expect(CODIGOS_ERROR.OLLAMA_HOST_NOT_ALLOWED).toBe('OLLAMA_HOST_NOT_ALLOWED');
    expect(CODIGOS_ERROR.OLLAMA_HOST_INVALID).toBe('OLLAMA_HOST_INVALID');
  });

  it('contiene los códigos de presupuesto (ADR-009 v1.1)', () => {
    expect(CODIGOS_ERROR.BUDGET_EXCEEDED).toBe('BUDGET_EXCEEDED');
  });

  it('contiene el código de modelo no permitido (ADR-012 v1.1)', () => {
    expect(CODIGOS_ERROR.EMB_MODELO_NO_PERMITIDO).toBe('EMB_MODELO_NO_PERMITIDO');
  });

  it('contiene el código LLM_TIER_INSUFICIENTE y MISSING_API_KEY', () => {
    expect(CODIGOS_ERROR.LLM_TIER_INSUFICIENTE).toBe('LLM_TIER_INSUFICIENTE');
    expect(CODIGOS_ERROR.MISSING_API_KEY).toBe('MISSING_API_KEY');
  });

  it('contiene los códigos de KB (fase 2): ingest y parser', () => {
    expect(CODIGOS_ERROR.INGEST_PDF_INVALIDO).toBe('INGEST_PDF_INVALIDO');
    expect(CODIGOS_ERROR.INGEST_MIME_DESCONOCIDO).toBe('INGEST_MIME_DESCONOCIDO');
    expect(CODIGOS_ERROR.PARSER_NOT_IMPLEMENTED).toBe('PARSER_NOT_IMPLEMENTED');
    expect(CODIGOS_ERROR.KB_SOURCE_NO_ENCONTRADA).toBe('KB_SOURCE_NO_ENCONTRADA');
  });

  it('contiene los códigos de HU-39 + HU-40 (ADR-021): categorización y validación', () => {
    expect(CODIGOS_ERROR.KB_LLM_NAMING_SCHEMA_INVALIDO).toBe('KB_LLM_NAMING_SCHEMA_INVALIDO');
    expect(CODIGOS_ERROR.KB_VALIDATION_ACCION_INVALIDA).toBe('KB_VALIDATION_ACCION_INVALIDA');
    expect(CODIGOS_ERROR.KB_TAXONOMIA_NO_ENCONTRADA).toBe('KB_TAXONOMIA_NO_ENCONTRADA');
    expect(CODIGOS_ERROR.KB_TAXONOMIA_NO_VALIDADA).toBe('KB_TAXONOMIA_NO_VALIDADA');
    expect(CODIGOS_ERROR.KB_TAXONOMIA_YA_VALIDADA).toBe('KB_TAXONOMIA_YA_VALIDADA');
    expect(CODIGOS_ERROR.KB_TOPIC_NO_ENCONTRADO).toBe('KB_TOPIC_NO_ENCONTRADO');
    expect(CODIGOS_ERROR.KB_PRERREQUISITO_DUPLICADO).toBe('KB_PRERREQUISITO_DUPLICADO');
  });

  it('KB_TAXONOMIA_NO_VALIDADA es distinto de KB_TAXONOMIA_NO_ENCONTRADA (semánticas distintas)', () => {
    expect(CODIGOS_ERROR.KB_TAXONOMIA_NO_VALIDADA).not.toBe(
      CODIGOS_ERROR.KB_TAXONOMIA_NO_ENCONTRADA,
    );
  });

  it('contiene los códigos de HU-38 + HU-44 (ADR-025, ADR-026): búsqueda híbrida y manifiestos', () => {
    expect(CODIGOS_ERROR.KB_BUSQUEDA_ALPHA_INVALIDO).toBe('KB_BUSQUEDA_ALPHA_INVALIDO');
    expect(CODIGOS_ERROR.KB_BUSQUEDA_TOPK_INVALIDO).toBe('KB_BUSQUEDA_TOPK_INVALIDO');
    expect(CODIGOS_ERROR.KB_BUSQUEDA_FTS_QUERY_INVALIDA).toBe('KB_BUSQUEDA_FTS_QUERY_INVALIDA');
    expect(CODIGOS_ERROR.KB_MANIFIESTO_CHUNK_INEXISTENTE).toBe('KB_MANIFIESTO_CHUNK_INEXISTENTE');
    expect(CODIGOS_ERROR.KB_MANIFIESTO_DUPLICADO).toBe('KB_MANIFIESTO_DUPLICADO');
    expect(CODIGOS_ERROR.KB_MANIFIESTO_ARTEFACTO_NO_ENCONTRADO).toBe(
      'KB_MANIFIESTO_ARTEFACTO_NO_ENCONTRADO',
    );
    expect(CODIGOS_ERROR.KB_MANIFIESTO_KIND_INVALIDO).toBe('KB_MANIFIESTO_KIND_INVALIDO');
    expect(CODIGOS_ERROR.KB_MANIFIESTO_SOURCE_MODULE_INVALIDO).toBe(
      'KB_MANIFIESTO_SOURCE_MODULE_INVALIDO',
    );
  });

  it('KB_MANIFIESTO_SOURCE_MODULE_INVALIDO es distinto de KB_MANIFIESTO_KIND_INVALIDO', () => {
    // Razón: un consumidor que haga switch debe distinguir entre "kind"
    // inválido y "sourceModule" inválido sin parsear el mensaje textual.
    expect(CODIGOS_ERROR.KB_MANIFIESTO_SOURCE_MODULE_INVALIDO).not.toBe(
      CODIGOS_ERROR.KB_MANIFIESTO_KIND_INVALIDO,
    );
  });

  it('los códigos HU-38/HU-44 son distintos entre sí (semánticas distintas)', () => {
    const codigosNuevos = new Set([
      CODIGOS_ERROR.KB_BUSQUEDA_ALPHA_INVALIDO,
      CODIGOS_ERROR.KB_BUSQUEDA_TOPK_INVALIDO,
      CODIGOS_ERROR.KB_BUSQUEDA_FTS_QUERY_INVALIDA,
      CODIGOS_ERROR.KB_MANIFIESTO_CHUNK_INEXISTENTE,
      CODIGOS_ERROR.KB_MANIFIESTO_DUPLICADO,
      CODIGOS_ERROR.KB_MANIFIESTO_ARTEFACTO_NO_ENCONTRADO,
      CODIGOS_ERROR.KB_MANIFIESTO_KIND_INVALIDO,
      CODIGOS_ERROR.KB_MANIFIESTO_SOURCE_MODULE_INVALIDO,
    ]);
    expect(codigosNuevos.size).toBe(8);
  });

  it('contiene los códigos HU-41 + HU-42 (ADR-027 + ADR-028): calendario', () => {
    expect(CODIGOS_ERROR.KB_CALENDAR_YAML_INVALIDO).toBe('KB_CALENDAR_YAML_INVALIDO');
    expect(CODIGOS_ERROR.KB_CALENDAR_ICAL_INVALIDO).toBe('KB_CALENDAR_ICAL_INVALIDO');
    expect(CODIGOS_ERROR.KB_CALENDAR_TEMA_DESCONOCIDO).toBe('KB_CALENDAR_TEMA_DESCONOCIDO');
    expect(CODIGOS_ERROR.KB_CALENDAR_SESION_NO_ENCONTRADA).toBe('KB_CALENDAR_SESION_NO_ENCONTRADA');
    expect(CODIGOS_ERROR.KB_CALENDAR_RUTA_INVALIDA).toBe('KB_CALENDAR_RUTA_INVALIDA');
    expect(CODIGOS_ERROR.KB_CALENDAR_DEMASIADO_GRANDE).toBe('KB_CALENDAR_DEMASIADO_GRANDE');
    expect(CODIGOS_ERROR.KB_CALENDAR_FORMATO_INVALIDO).toBe('KB_CALENDAR_FORMATO_INVALIDO');
  });

  it('los códigos HU-41/HU-42 son todos distintos entre sí', () => {
    const codigosCalendar = new Set([
      CODIGOS_ERROR.KB_CALENDAR_YAML_INVALIDO,
      CODIGOS_ERROR.KB_CALENDAR_ICAL_INVALIDO,
      CODIGOS_ERROR.KB_CALENDAR_TEMA_DESCONOCIDO,
      CODIGOS_ERROR.KB_CALENDAR_SESION_NO_ENCONTRADA,
      CODIGOS_ERROR.KB_CALENDAR_RUTA_INVALIDA,
      CODIGOS_ERROR.KB_CALENDAR_DEMASIADO_GRANDE,
      CODIGOS_ERROR.KB_CALENDAR_FORMATO_INVALIDO,
    ]);
    expect(codigosCalendar.size).toBe(7);
  });

  it('contiene los códigos del wizard /teacher:setup (fase 9)', () => {
    expect(CODIGOS_ERROR.KB_SETUP_PROVEEDOR_DESCUBRIMIENTO_FALLIDO).toBe(
      'KB_SETUP_PROVEEDOR_DESCUBRIMIENTO_FALLIDO',
    );
    expect(CODIGOS_ERROR.KB_SETUP_API_KEY_INVALIDA).toBe('KB_SETUP_API_KEY_INVALIDA');
    expect(CODIGOS_ERROR.KB_SETUP_RUTA_PDFS_NO_EXISTE).toBe('KB_SETUP_RUTA_PDFS_NO_EXISTE');
    expect(CODIGOS_ERROR.KB_SETUP_HANDSHAKE_FALLIDO).toBe('KB_SETUP_HANDSHAKE_FALLIDO');
    expect(CODIGOS_ERROR.KB_SETUP_PERFIL_BLOQUEADO).toBe('KB_SETUP_PERFIL_BLOQUEADO');
    expect(CODIGOS_ERROR.KB_SETUP_CIFRADO_PASSPHRASE_DEBIL).toBe(
      'KB_SETUP_CIFRADO_PASSPHRASE_DEBIL',
    );
  });

  it('los códigos KB_SETUP_* son todos distintos entre sí', () => {
    const codigosSetup = new Set([
      CODIGOS_ERROR.KB_SETUP_PROVEEDOR_DESCUBRIMIENTO_FALLIDO,
      CODIGOS_ERROR.KB_SETUP_API_KEY_INVALIDA,
      CODIGOS_ERROR.KB_SETUP_RUTA_PDFS_NO_EXISTE,
      CODIGOS_ERROR.KB_SETUP_HANDSHAKE_FALLIDO,
      CODIGOS_ERROR.KB_SETUP_PERFIL_BLOQUEADO,
      CODIGOS_ERROR.KB_SETUP_CIFRADO_PASSPHRASE_DEBIL,
    ]);
    expect(codigosSetup.size).toBe(6);
  });

  it('contiene los códigos KB_ONBOARD_* (fase 9, integración con profile.yml global)', () => {
    expect(CODIGOS_ERROR.KB_ONBOARD_PERFIL_GLOBAL_AUSENTE).toBe('KB_ONBOARD_PERFIL_GLOBAL_AUSENTE');
    expect(CODIGOS_ERROR.KB_ONBOARD_PERFIL_GLOBAL_SIN_PROVEEDORES).toBe(
      'KB_ONBOARD_PERFIL_GLOBAL_SIN_PROVEEDORES',
    );
    expect(CODIGOS_ERROR.KB_ONBOARD_RUTA_PDFS_RAIZ_NO_ACCESIBLE).toBe(
      'KB_ONBOARD_RUTA_PDFS_RAIZ_NO_ACCESIBLE',
    );
  });

  it('contiene KB_SETUP_MODO_INTERACTIVO_PENDIENTE (fase 9, hallazgo H-01 ux-review)', () => {
    expect(CODIGOS_ERROR.KB_SETUP_MODO_INTERACTIVO_PENDIENTE).toBe(
      'KB_SETUP_MODO_INTERACTIVO_PENDIENTE',
    );
  });
});

describe('ErrorTipado', () => {
  it('expone codigo, mensaje, causa y metadatos', () => {
    const causa = new Error('causa interna');
    const err = new ErrorTipado({
      codigo: CODIGOS_ERROR.CFG_INVALID,
      mensaje: 'config inválida',
      causa,
      metadatos: { ruta: '/tmp/a.yml' },
    });
    expect(err.codigo).toBe('CFG_INVALID');
    expect(err.message).toBe('config inválida');
    expect(err.cause).toBe(causa);
    expect(err.metadatos['ruta']).toBe('/tmp/a.yml');
    expect(err.name).toBe('ErrorTipado');
  });

  it('inicializa metadatos vacíos si no se pasan', () => {
    const err = new ErrorTipado({
      codigo: CODIGOS_ERROR.LLM_PROVEEDOR_FALLO,
      mensaje: 'fallo',
    });
    expect(err.metadatos).toEqual({});
    expect(err.cause).toBeUndefined();
  });

  it('serializa a JSON con codigo, mensaje y metadatos', () => {
    const err = new ErrorTipado({
      codigo: CODIGOS_ERROR.BUDGET_EXCEEDED,
      mensaje: 'rebose',
      metadatos: { acumulado: 1.5, max: 1.0 },
    });
    expect(err.toJSON()).toEqual({
      codigo: 'BUDGET_EXCEEDED',
      mensaje: 'rebose',
      metadatos: { acumulado: 1.5, max: 1.0 },
    });
  });

  it('es detectable con esErrorTipado', () => {
    const err = new ErrorTipado({ codigo: CODIGOS_ERROR.ID_INVALIDO, mensaje: 'bad id' });
    expect(esErrorTipado(err)).toBe(true);
    expect(esErrorTipado(new Error('plain'))).toBe(false);
    expect(esErrorTipado('string')).toBe(false);
    expect(esErrorTipado(null)).toBe(false);
  });

  it('es una instancia de Error (para captura en catch genéricos)', () => {
    const err = new ErrorTipado({ codigo: CODIGOS_ERROR.MISSING_API_KEY, mensaje: 'no key' });
    expect(err).toBeInstanceOf(Error);
    expect(err).toBeInstanceOf(ErrorTipado);
  });
});
