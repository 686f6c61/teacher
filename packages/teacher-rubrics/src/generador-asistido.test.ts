/**
 * Tests del generador asistido `generarRubricDesdeDescripcion`
 * (fase 11 F11-R1).
 *
 * El driver LLM se inyecta; cero llamadas reales a APIs.
 */

import { CODIGOS_ERROR, ErrorTipado, esErrorTipado } from '@uni-686f6c61/core';
import type { ChatArgs, DriverLLM, RespuestaLLM } from '@uni-686f6c61/teacher-llm-router';
import { describe, expect, it } from 'vitest';
import { generarRubricDesdeDescripcion } from './generador-asistido.js';

function driverConRespuesta(texto: string): DriverLLM {
  return {
    proveedor: 'anthropic',
    async chat(): Promise<RespuestaLLM> {
      return {
        texto,
        tokensEntrada: 10,
        tokensSalida: 200,
        modeloUsado: 'claude-opus-4-7',
        proveedor: 'anthropic',
      };
    },
  };
}

function driverConRespuestaEInvocaciones(
  texto: string,
): DriverLLM & { readonly invocaciones: ReadonlyArray<ChatArgs> } {
  const invocaciones: ChatArgs[] = [];
  return {
    proveedor: 'anthropic',
    async chat(args: ChatArgs): Promise<RespuestaLLM> {
      invocaciones.push(args);
      return {
        texto,
        tokensEntrada: 10,
        tokensSalida: 200,
        modeloUsado: args.modelo,
        proveedor: 'anthropic',
      };
    },
    get invocaciones() {
      return invocaciones;
    },
  };
}

function driverQueFalla(codigo: string): DriverLLM {
  return {
    proveedor: 'anthropic',
    async chat(): Promise<RespuestaLLM> {
      throw new ErrorTipado({
        codigo: codigo as 'LLM_PROVEEDOR_FALLO',
        mensaje: 'mock fail',
      });
    },
  };
}

const JSON_RUBRIC_VALIDA = `{
  "id": "rub-gen-1",
  "nombre": "Rúbrica generada",
  "asignaturaId": "ia-101",
  "version": 1,
  "notaMaxima": 10,
  "artefactoEvaluado": {
    "tipo": "laboratorio",
    "id": "lab-busqueda",
    "titulo": "Laboratorio de búsqueda heurística",
    "entregablesEsperados": ["Informe técnico", "Código fuente", "Defensa breve"]
  },
  "criterios": [
    {
      "id": "claridad",
      "nombre": "Claridad",
      "descripcion": "Lo bien que se entiende.",
      "categoria": "comunicacion_exposicion",
      "entregableAsociado": "Defensa breve",
      "evidencias": ["Explica el objetivo con vocabulario del tema.", "Ordena la explicación en pasos verificables."],
      "condicionesCumplimiento": ["Nombra el algoritmo usado.", "Justifica la decisión principal."],
      "penalizacionesCriticas": ["La exposición contradice el informe entregado."],
      "metodoEvaluacion": "Elegir el nivel según condiciones cumplidas y contradicciones detectadas.",
      "peso": 0.5,
      "descriptores": [
        {"nivel": 1, "etiqueta": "Insuficiente", "descripcion": "Mal", "puntuacion": 0},
        {"nivel": 2, "etiqueta": "Aprobado", "descripcion": "Bien", "puntuacion": 0.7},
        {"nivel": 3, "etiqueta": "Notable", "descripcion": "Muy bien", "puntuacion": 0.85},
        {"nivel": 4, "etiqueta": "Excelente", "descripcion": "Perfecto", "puntuacion": 1}
      ]
    },
    {
      "id": "correccion",
      "nombre": "Corrección técnica",
      "descripcion": "Sin errores.",
      "categoria": "tecnico",
      "entregableAsociado": "Informe técnico",
      "evidencias": ["La solución resuelve el caso planteado.", "Los resultados se justifican con el método usado."],
      "condicionesCumplimiento": ["Usa el algoritmo adecuado.", "Comprueba el resultado final."],
      "penalizacionesCriticas": ["El resultado no corresponde al enunciado."],
      "metodoEvaluacion": "Asignar el nivel por corrección del método, resultado y comprobación.",
      "peso": 0.5,
      "descriptores": [
        {"nivel": 1, "etiqueta": "Insuficiente", "descripcion": "Mal", "puntuacion": 0},
        {"nivel": 2, "etiqueta": "Aprobado", "descripcion": "Bien", "puntuacion": 0.7},
        {"nivel": 3, "etiqueta": "Notable", "descripcion": "Muy bien", "puntuacion": 0.85},
        {"nivel": 4, "etiqueta": "Excelente", "descripcion": "Perfecto", "puntuacion": 1}
      ]
    }
  ]
}`;

describe('generarRubricDesdeDescripcion — feliz', () => {
  it('genera y devuelve rúbrica válida', async () => {
    const r = await generarRubricDesdeDescripcion({
      descripcion: 'Ejercicio sobre A* con explicación del algoritmo.',
      driverLlm: driverConRespuesta(JSON_RUBRIC_VALIDA),
      modelo: 'claude-opus-4-7',
      asignaturaId: 'ia-101',
      id: 'rub-gen-1',
    });
    expect(r.id).toBe('rub-gen-1');
    expect(r.criterios).toHaveLength(2);
    expect(r.artefactoEvaluado?.tipo).toBe('laboratorio');
    expect(r.criterios[0]?.categoria).toBe('comunicacion_exposicion');
  });

  it('extrae el JSON de una respuesta envuelta en ```json ... ```', async () => {
    const respuestaEnvuelta = `\`\`\`json\n${JSON_RUBRIC_VALIDA}\n\`\`\``;
    const r = await generarRubricDesdeDescripcion({
      descripcion: 'x',
      driverLlm: driverConRespuesta(respuestaEnvuelta),
      modelo: 'claude-opus-4-7',
      asignaturaId: 'ia-101',
      id: 'rub-gen-1',
    });
    expect(r.id).toBe('rub-gen-1');
  });

  it('extrae el JSON aunque venga con texto explicativo antes y después', async () => {
    const respuesta = `Aquí tienes la rúbrica:\n${JSON_RUBRIC_VALIDA}\nEspero que te sirva.`;
    const r = await generarRubricDesdeDescripcion({
      descripcion: 'x',
      driverLlm: driverConRespuesta(respuesta),
      modelo: 'claude-opus-4-7',
      asignaturaId: 'ia-101',
      id: 'rub-gen-1',
    });
    expect(r.id).toBe('rub-gen-1');
  });

  it('usa 131072 tokens por defecto y permite ajustar el presupuesto de salida', async () => {
    const drvDefecto = driverConRespuestaEInvocaciones(JSON_RUBRIC_VALIDA);
    await generarRubricDesdeDescripcion({
      descripcion: 'Ejercicio sobre búsqueda heurística.',
      driverLlm: drvDefecto,
      modelo: 'claude-opus-4-7',
      asignaturaId: 'ia-101',
      id: 'rub-gen-1',
    });
    expect(drvDefecto.invocaciones[0]?.maxTokens).toBe(131072);

    const drvExtendido = driverConRespuestaEInvocaciones(JSON_RUBRIC_VALIDA);
    await generarRubricDesdeDescripcion({
      descripcion: 'Ejercicio sobre búsqueda heurística.',
      driverLlm: drvExtendido,
      modelo: 'claude-opus-4-7',
      asignaturaId: 'ia-101',
      id: 'rub-gen-1',
      maxTokensSalida: 8192,
    });
    expect(drvExtendido.invocaciones[0]?.maxTokens).toBe(8192);
  });

  it('aplica timeout operativo y aborta la llamada al driver', async () => {
    let señalAbortada = false;
    const driver: DriverLLM = {
      proveedor: 'anthropic',
      async chat(args: ChatArgs): Promise<RespuestaLLM> {
        await new Promise((_resolve, reject) => {
          args.señalAbort?.addEventListener('abort', () => {
            señalAbortada = true;
            reject(new Error('abortado'));
          });
        });
        throw new Error('inalcanzable');
      },
    };

    await expect(
      generarRubricDesdeDescripcion({
        descripcion: 'Laboratorio de búsqueda heurística.',
        driverLlm: driver,
        modelo: 'claude-opus-4-7',
        asignaturaId: 'ia-101',
        id: 'rub-gen-1',
        timeoutMs: 5,
      }),
    ).rejects.toMatchObject({
      codigo: CODIGOS_ERROR.RUBRIC_GENERACION_INVALIDA,
      metadatos: { motivo: 'driver-fallo' },
    });
    expect(señalAbortada).toBe(true);
  });

  it('pide criterios atómicos, observables y separados por bloques docentes', async () => {
    const drv = driverConRespuestaEInvocaciones(JSON_RUBRIC_VALIDA);
    await generarRubricDesdeDescripcion({
      descripcion: 'Laboratorio con informe, código y exposición.',
      driverLlm: drv,
      modelo: 'claude-opus-4-7',
      asignaturaId: 'ia-101',
      id: 'rub-gen-1',
    });
    const prompt = drv.invocaciones[0]?.mensajes.find((m) => m.rol === 'user')?.contenido ?? '';
    expect(prompt).toContain('array de 8..12 objetos atómicos');
    expect(prompt).toContain('criterios técnicos');
    expect(prompt).toContain('criterios de realización y entrega');
    expect(prompt).toContain('criterios de comunicación');
    expect(prompt).toContain('"evidencias"');
    expect(prompt).toContain('"condicionesCumplimiento"');
    expect(prompt).toContain('"penalizacionesCriticas"');
    expect(prompt).toContain('"metodoEvaluacion"');
  });
});

describe('generarRubricDesdeDescripcion — fallos', () => {
  it('LLM devuelve JSON inválido → RUBRIC_GENERACION_INVALIDA', async () => {
    try {
      await generarRubricDesdeDescripcion({
        descripcion: 'x',
        driverLlm: driverConRespuesta('esto no es JSON {{{'),
        modelo: 'claude-opus-4-7',
        asignaturaId: 'ia-101',
        id: 'rub-gen-1',
      });
      throw new Error('debió fallar');
    } catch (e: unknown) {
      if (!esErrorTipado(e)) throw e;
      expect(e.codigo).toBe(CODIGOS_ERROR.RUBRIC_GENERACION_INVALIDA);
    }
  });

  it('LLM devuelve JSON con pesos mal → RUBRIC_GENERACION_INVALIDA', async () => {
    const malRubric = JSON_RUBRIC_VALIDA.replace('"peso": 0.5', '"peso": 0.3').replace(
      '"peso": 0.5',
      '"peso": 0.3',
    );
    try {
      await generarRubricDesdeDescripcion({
        descripcion: 'x',
        driverLlm: driverConRespuesta(malRubric),
        modelo: 'claude-opus-4-7',
        asignaturaId: 'ia-101',
        id: 'rub-gen-1',
      });
      throw new Error('debió fallar');
    } catch (e: unknown) {
      if (!esErrorTipado(e)) throw e;
      expect(e.codigo).toBe(CODIGOS_ERROR.RUBRIC_GENERACION_INVALIDA);
      // Causa debe incluir el código original (pesos no suman) en metadatos.
      expect(e.metadatos?.codigoOriginal).toBe(CODIGOS_ERROR.RUBRIC_PESOS_NO_SUMAN_UNO);
    }
  });

  it('LLM lanza → propaga como RUBRIC_GENERACION_INVALIDA con causa anidada', async () => {
    try {
      await generarRubricDesdeDescripcion({
        descripcion: 'x',
        driverLlm: driverQueFalla('LLM_PROVEEDOR_FALLO'),
        modelo: 'claude-opus-4-7',
        asignaturaId: 'ia-101',
        id: 'rub-gen-1',
      });
      throw new Error('debió fallar');
    } catch (e: unknown) {
      if (!esErrorTipado(e)) throw e;
      expect(e.codigo).toBe(CODIGOS_ERROR.RUBRIC_GENERACION_INVALIDA);
      expect(e.metadatos?.causaTipo).toBe('ErrorTipado');
    }
  });

  it('sobrescribe id y asignaturaId del JSON con los proporcionados', async () => {
    // El LLM podría devolver `id: "rub-gen-1"` pero el caller quiere "rub-x".
    // El generador debe sobreescribir esos campos con los del caller.
    const r = await generarRubricDesdeDescripcion({
      descripcion: 'x',
      driverLlm: driverConRespuesta(JSON_RUBRIC_VALIDA),
      modelo: 'claude-opus-4-7',
      asignaturaId: 'mate-2',
      id: 'rub-x',
    });
    expect(r.id).toBe('rub-x');
    expect(r.asignaturaId).toBe('mate-2');
  });

  it('rellena nombre por defecto si el LLM lo omite', async () => {
    const sinNombre = JSON_RUBRIC_VALIDA.replace('  "nombre": "Rúbrica generada",\n', '');
    const r = await generarRubricDesdeDescripcion({
      descripcion: 'Ejercicio sobre búsqueda heurística.',
      driverLlm: driverConRespuesta(sinNombre),
      modelo: 'claude-opus-4-7',
      asignaturaId: 'ia-101',
      id: 'rub-gen-1',
    });
    expect(r.nombre).toBe('Rúbrica de Ejercicio sobre búsqueda heurística.');
  });

  it('id inválido del caller → RUBRIC_ID_INVALIDO', async () => {
    try {
      await generarRubricDesdeDescripcion({
        descripcion: 'x',
        driverLlm: driverConRespuesta(JSON_RUBRIC_VALIDA),
        modelo: 'claude-opus-4-7',
        asignaturaId: 'ia-101',
        id: 'Mi Rúbrica',
      });
      throw new Error('debió fallar');
    } catch (e: unknown) {
      if (!esErrorTipado(e)) throw e;
      expect(e.codigo).toBe(CODIGOS_ERROR.RUBRIC_ID_INVALIDO);
    }
  });

  it('descripción vacía → RUBRIC_GENERACION_INVALIDA antes del LLM', async () => {
    let llmInvocado = false;
    const driver: DriverLLM = {
      proveedor: 'anthropic',
      async chat() {
        llmInvocado = true;
        return {
          texto: JSON_RUBRIC_VALIDA,
          tokensEntrada: 0,
          tokensSalida: 0,
          modeloUsado: 'x',
          proveedor: 'anthropic',
        };
      },
    };
    try {
      await generarRubricDesdeDescripcion({
        descripcion: '',
        driverLlm: driver,
        modelo: 'claude-opus-4-7',
        asignaturaId: 'ia-101',
        id: 'rub-gen-1',
      });
      throw new Error('debió fallar');
    } catch (e: unknown) {
      if (!esErrorTipado(e)) throw e;
      expect(e.codigo).toBe(CODIGOS_ERROR.RUBRIC_GENERACION_INVALIDA);
      expect(e.metadatos?.motivo).toBe('descripcion-vacia');
      expect(llmInvocado).toBe(false);
    }
  });
});
