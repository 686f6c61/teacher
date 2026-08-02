/**
 * @module @uni-686f6c61/teacher-lab
 *
 * Laboratorios y prácticas docentes generados desde chunks verificables.
 */

import { CODIGOS_ERROR, ErrorTipado } from '@uni-686f6c61/core';

/**
 * Nombre canónico del paquete tal como aparece en npm y en el DAG interno.
 *
 * @example
 * import { PACKAGE_NAME } from '@uni-686f6c61/teacher-lab';
 * console.log(PACKAGE_NAME); // '@uni-686f6c61/teacher-lab'
 */
export const PACKAGE_NAME = '@uni-686f6c61/teacher-lab' as const;

/**
 * Versión del paquete en formato semver. Se actualiza en cada release.
 *
 * @example
 * import { PACKAGE_VERSION } from '@uni-686f6c61/teacher-lab';
 * console.log(PACKAGE_VERSION); // '0.6.0'
 */
export const PACKAGE_VERSION = '0.6.0' as const;

export interface ChunkLaboratorio {
  readonly id: string;
  readonly texto: string;
  readonly contentType?: string;
  readonly temaSugerido?: string;
  readonly temaVinculado?: string;
  readonly fuenteTitulo?: string;
  readonly fuenteRuta?: string;
  readonly pagina?: number;
  readonly parrafoInicio?: number;
  readonly parrafoFin?: number;
  readonly bloquePagina?: number;
  readonly bloquesPagina?: number;
}

export interface CitaLaboratorio {
  readonly chunkId: string;
  readonly fragmentoLiteral: string;
  readonly fuente: string;
}

export interface ActividadLaboratorio {
  readonly titulo: string;
  readonly duracionMin: number;
  readonly instrucciones: string;
  readonly entregable: string;
}

export interface LaboratorioDocente {
  readonly id: string;
  readonly tema: string;
  readonly titulo: string;
  readonly duracionMin: number;
  readonly enunciado?: string;
  readonly objetivos: ReadonlyArray<string>;
  readonly requisitos: ReadonlyArray<string>;
  readonly materiales: ReadonlyArray<string>;
  readonly preparacionDocente: ReadonlyArray<string>;
  readonly actividades: ReadonlyArray<ActividadLaboratorio>;
  readonly evaluacion: {
    readonly criterios: ReadonlyArray<string>;
  };
  readonly solucionOrientativa: string;
  readonly cita: CitaLaboratorio;
  readonly contextoFuente?: {
    readonly chunkId: string;
    readonly texto: string;
    readonly temaSugerido?: string;
    readonly temaVinculado?: string;
    readonly fuenteTitulo?: string;
    readonly fuenteRuta?: string;
    readonly pagina?: number;
    readonly parrafoInicio?: number;
    readonly parrafoFin?: number;
    readonly bloquePagina?: number;
    readonly bloquesPagina?: number;
  };
  readonly telemetria?: {
    readonly tokensEntrada: number;
    readonly tokensSalida: number;
    readonly modeloUsado: string;
    readonly proveedor: string;
    readonly intentos: number;
    readonly duracionMs: number;
  };
}

export type EstadoAuditoriaLaboratorio = 'OK' | 'REVISAR' | 'KO';
export type SeveridadAuditoriaLaboratorio = 'alta' | 'media' | 'baja';

export interface IssueAuditoriaLaboratorio {
  readonly codigo: string;
  readonly severidad: SeveridadAuditoriaLaboratorio;
  readonly mensaje: string;
}

export interface PuntuacionesAuditoriaLaboratorio {
  readonly alineacionTemario: number;
  readonly utilidadDocente: number;
  readonly utilidadAlumno: number;
  readonly ejecutabilidad: number;
  readonly evaluacionSolucion: number;
  readonly especificidad: number;
  readonly trazabilidad: number;
}

export interface FilaAuditoriaLaboratorio {
  readonly id: string;
  readonly tema: string;
  readonly titulo: string;
  readonly estado: EstadoAuditoriaLaboratorio;
  readonly puntuacion: number;
  readonly puntuaciones: PuntuacionesAuditoriaLaboratorio;
  readonly issues: ReadonlyArray<IssueAuditoriaLaboratorio>;
  readonly tokensEntrada: number;
  readonly tokensSalida: number;
  readonly intentos: number;
}

export interface AuditoriaLaboratorios {
  readonly resumen: {
    readonly esperado: number;
    readonly generado: number;
    readonly ok: number;
    readonly revisar: number;
    readonly ko: number;
    readonly puntuacionMedia: number;
    readonly tokensEntrada: number;
    readonly tokensSalida: number;
  };
  readonly filas: ReadonlyArray<FilaAuditoriaLaboratorio>;
}

export interface ArgsGenerarLaboratorio {
  readonly tema: string;
  readonly chunks: ReadonlyArray<ChunkLaboratorio>;
  readonly driverLlm: DriverLaboratorioLLM;
  readonly modelo: string;
  readonly idiomaSalida?: 'es' | 'en';
  readonly maxTokensSalida?: number;
  readonly timeoutMs?: number;
}

export interface DriverLaboratorioLLM {
  readonly proveedor: string;
  chat(args: {
    readonly modelo: string;
    readonly temperatura?: number;
    readonly maxTokens?: number;
    readonly señalAbort?: AbortSignal;
    readonly mensajes: ReadonlyArray<{
      readonly rol: 'system' | 'user' | 'assistant';
      readonly contenido: string;
    }>;
  }): Promise<{
    readonly texto: string;
    readonly tokensEntrada: number;
    readonly tokensSalida: number;
    readonly modeloUsado: string;
    readonly proveedor: string;
  }>;
}

const MAX_TOKENS_LAB_DEFECTO = 131_072;
const MAX_INTENTOS_LABORATORIO = 2;
const TIMEOUT_LAB_DEFECTO_MS = 900_000;

interface JuicioCalidadLaboratorio {
  readonly veredicto: 'OK' | 'REVISAR' | 'KO';
  readonly puntuacion100: number;
  readonly riesgos: ReadonlyArray<string>;
  readonly mejoras: ReadonlyArray<string>;
}

export async function generarLaboratorio(
  args: ArgsGenerarLaboratorio,
): Promise<LaboratorioDocente> {
  if (args.chunks.length === 0) {
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.GEN_CHUNKS_VACIOS,
      mensaje: 'No hay chunks de temario para generar el laboratorio.',
      metadatos: { tema: args.tema },
    });
  }
  const contexto = elegirContextoLaboratorio(args.chunks);
  const chunk = contexto[0];
  if (chunk === undefined) {
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.GEN_CHUNKS_VACIOS,
      mensaje: 'No hay chunks de temario para generar el laboratorio.',
      metadatos: { tema: args.tema },
    });
  }
  let razonReintento: string | undefined;
  let ultimoError: unknown;
  const deadlineMs = Date.now() + (args.timeoutMs ?? TIMEOUT_LAB_DEFECTO_MS);
  for (let intento = 1; intento <= MAX_INTENTOS_LABORATORIO; intento++) {
    const inicioMs = Date.now();
    try {
      const r = await chatLaboratorioConTimeout(
        args.driverLlm,
        {
          modelo: args.modelo,
          temperatura: 0.35,
          maxTokens: args.maxTokensSalida ?? MAX_TOKENS_LAB_DEFECTO,
          mensajes: [
            {
              rol: 'system',
              contenido:
                'Eres un profesor universitario que diseña laboratorios prácticos. Devuelves solo JSON válido. No inventas referencias: la cita debe copiarse literalmente del chunk. ' +
                instruccionIdiomaLaboratorio(args.idiomaSalida),
            },
            {
              rol: 'user',
              contenido: promptLaboratorio(
                args.tema,
                chunk,
                contexto,
                razonReintento,
                args.idiomaSalida,
              ),
            },
          ],
        },
        tiempoRestanteLaboratorio(deadlineMs),
        'borrador de laboratorio',
      );
      const raw = extraerJson(r.texto);
      const labBorrador = validarLaboratorio(raw, args.tema, chunk);
      const revision = await chatLaboratorioConTimeout(
        args.driverLlm,
        {
          modelo: args.modelo,
          temperatura: 0.15,
          maxTokens: args.maxTokensSalida ?? MAX_TOKENS_LAB_DEFECTO,
          mensajes: [
            {
              rol: 'system',
              contenido:
                'Eres un revisor pedagógico y técnico de laboratorios universitarios. Corriges errores conceptuales, tiempos irreales y entregables vagos. Devuelves solo JSON válido. ' +
                instruccionIdiomaLaboratorio(args.idiomaSalida),
            },
            {
              rol: 'user',
              contenido: promptRevisionLaboratorio(
                args.tema,
                chunk,
                contexto,
                labBorrador,
                args.idiomaSalida,
              ),
            },
          ],
        },
        tiempoRestanteLaboratorio(deadlineMs),
        'revisión de laboratorio',
      );
      let lab = validarLaboratorio(extraerJson(revision.texto), args.tema, chunk);
      let tokensEntrada = r.tokensEntrada + revision.tokensEntrada;
      let tokensSalida = r.tokensSalida + revision.tokensSalida;
      let modeloUsado = revision.modeloUsado || r.modeloUsado;
      let proveedor = revision.proveedor || r.proveedor;
      const juicio = await chatLaboratorioConTimeout(
        args.driverLlm,
        {
          modelo: args.modelo,
          temperatura: 0.1,
          maxTokens: 4096,
          mensajes: [
            {
              rol: 'system',
              contenido:
                'Eres un auditor pedagogico universitario exigente. Devuelves solo JSON valido y compacto.',
            },
            { rol: 'user', contenido: promptAuditoriaInternaLaboratorio(lab) },
          ],
        },
        tiempoRestanteLaboratorio(deadlineMs),
        'auditoría de laboratorio',
      );
      tokensEntrada += juicio.tokensEntrada;
      tokensSalida += juicio.tokensSalida;
      modeloUsado = juicio.modeloUsado || modeloUsado;
      proveedor = juicio.proveedor || proveedor;
      const feedback = leerJuicioCalidad(extraerJson(juicio.texto));
      if (feedback.veredicto !== 'OK' || feedback.puntuacion100 < 90) {
        const reparacion = await chatLaboratorioConTimeout(
          args.driverLlm,
          {
            modelo: args.modelo,
            temperatura: 0.15,
            maxTokens: args.maxTokensSalida ?? MAX_TOKENS_LAB_DEFECTO,
            mensajes: [
              {
                rol: 'system',
                contenido:
                  'Eres un profesor universitario senior que repara laboratorios hasta que sean publicables. Devuelves solo JSON válido. ' +
                  instruccionIdiomaLaboratorio(args.idiomaSalida),
              },
              {
                rol: 'user',
                contenido: promptReparacionLaboratorio(
                  args.tema,
                  chunk,
                  contexto,
                  lab,
                  feedback,
                  args.idiomaSalida,
                ),
              },
            ],
          },
          tiempoRestanteLaboratorio(deadlineMs),
          'reparación de laboratorio',
        );
        tokensEntrada += reparacion.tokensEntrada;
        tokensSalida += reparacion.tokensSalida;
        modeloUsado = reparacion.modeloUsado || modeloUsado;
        proveedor = reparacion.proveedor || proveedor;
        lab = validarLaboratorio(extraerJson(reparacion.texto), args.tema, chunk);
      }
      return {
        ...lab,
        telemetria: {
          tokensEntrada,
          tokensSalida,
          modeloUsado,
          proveedor,
          intentos: intento,
          duracionMs: Date.now() - inicioMs,
        },
      };
    } catch (causa: unknown) {
      ultimoError = causa;
      razonReintento = motivoReintentoLaboratorio(causa);
    }
  }
  throw ultimoError instanceof Error ? ultimoError : laboratorioInvalido('sin-respuesta-valida');
}

export function generarLaboratorioDeterminista(args: {
  readonly tema: string;
  readonly chunks: ReadonlyArray<ChunkLaboratorio>;
  readonly motivoDegradado?: string;
}): LaboratorioDocente {
  if (args.chunks.length === 0) {
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.GEN_CHUNKS_VACIOS,
      mensaje: 'No hay chunks de temario para generar el laboratorio.',
      metadatos: { tema: args.tema },
    });
  }
  const contexto = elegirContextoLaboratorio(args.chunks);
  const chunk = contexto[0];
  if (chunk === undefined) {
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.GEN_CHUNKS_VACIOS,
      mensaje: 'No hay chunks de temario para generar el laboratorio.',
      metadatos: { tema: args.tema },
    });
  }
  const plantilla = plantillaLaboratorioDeterminista(args.tema, chunk, contexto);
  const solucion = [
    plantilla.solucionOrientativa,
    '',
    `Referencia de corrección: ${referenciaExactaChunk(chunk)}.`,
    `Fragmento que debe localizar el alumnado: "${fragmentoReferenciaChunk(chunk.texto)}".`,
  ]
    .filter((linea) => linea.length > 0)
    .join('\n');
  const lab: LaboratorioDocente = {
    id: `lab-${slug(args.tema)}-determinista`,
    tema: args.tema,
    titulo: plantilla.titulo,
    duracionMin: 90,
    enunciado: construirEnunciadoAlumno({
      id: `lab-${slug(args.tema)}-determinista`,
      tema: args.tema,
      titulo: plantilla.titulo,
      duracionMin: 90,
      objetivos: plantilla.objetivos,
      requisitos: plantilla.requisitos,
      materiales: plantilla.materiales,
      preparacionDocente: plantilla.preparacionDocente,
      actividades: plantilla.actividades,
      evaluacion: { criterios: plantilla.criterios },
      solucionOrientativa: solucion,
      cita: {
        chunkId: chunk.id,
        fragmentoLiteral: fragmentoReferenciaChunk(chunk.texto),
        fuente: referenciaExactaChunk(chunk),
      },
    }),
    objetivos: plantilla.objetivos,
    requisitos: plantilla.requisitos,
    materiales: plantilla.materiales,
    preparacionDocente: [
      ...plantilla.preparacionDocente,
      `Revisar la referencia exacta del chunk antes de clase: ${referenciaExactaChunk(chunk)}.`,
      'Tener preparada una versión proyectable de los datos inline para que el alumnado no dependa de archivos externos.',
    ],
    actividades: plantilla.actividades,
    evaluacion: { criterios: plantilla.criterios },
    solucionOrientativa: solucion,
    cita: {
      chunkId: chunk.id,
      fragmentoLiteral: fragmentoReferenciaChunk(chunk.texto),
      fuente: referenciaExactaChunk(chunk),
    },
    contextoFuente: {
      chunkId: chunk.id,
      texto: chunk.texto,
      ...(chunk.temaSugerido !== undefined ? { temaSugerido: chunk.temaSugerido } : {}),
      ...(chunk.temaVinculado !== undefined ? { temaVinculado: chunk.temaVinculado } : {}),
      ...(chunk.fuenteTitulo !== undefined ? { fuenteTitulo: chunk.fuenteTitulo } : {}),
      ...(chunk.fuenteRuta !== undefined ? { fuenteRuta: chunk.fuenteRuta } : {}),
      ...(chunk.pagina !== undefined ? { pagina: chunk.pagina } : {}),
      ...(chunk.parrafoInicio !== undefined ? { parrafoInicio: chunk.parrafoInicio } : {}),
      ...(chunk.parrafoFin !== undefined ? { parrafoFin: chunk.parrafoFin } : {}),
      ...(chunk.bloquePagina !== undefined ? { bloquePagina: chunk.bloquePagina } : {}),
      ...(chunk.bloquesPagina !== undefined ? { bloquesPagina: chunk.bloquesPagina } : {}),
    },
    telemetria: {
      tokensEntrada: estimarTokens(contexto.map((c) => c.texto).join('\n')),
      tokensSalida: estimarTokens(solucion) + 1200,
      modeloUsado: 'deterministic-fallback',
      proveedor: 'deterministic',
      intentos: 0,
      duracionMs: 0,
    },
  };
  return normalizarLaboratorioDocente(lab);
}

interface PlantillaLaboratorioDeterminista {
  readonly titulo: string;
  readonly objetivos: ReadonlyArray<string>;
  readonly requisitos: ReadonlyArray<string>;
  readonly materiales: ReadonlyArray<string>;
  readonly preparacionDocente: ReadonlyArray<string>;
  readonly actividades: ReadonlyArray<ActividadLaboratorio>;
  readonly criterios: ReadonlyArray<string>;
  readonly solucionOrientativa: string;
}

function plantillaLaboratorioDeterminista(
  tema: string,
  chunk: ChunkLaboratorio,
  contexto: ReadonlyArray<ChunkLaboratorio>,
): PlantillaLaboratorioDeterminista {
  const n = numeroTema(tema, chunk);
  if (n === 2) return plantillaBusqueda(tema, chunk);
  if (n === 3) return plantillaCsp(tema, chunk);
  if (n === 4) return plantillaPddl(tema, chunk);
  if (n === 5) return plantillaJuegos(tema, chunk);
  if (n === 6) return plantillaSupervisado(tema, chunk);
  if (n === 7) return plantillaNoSupervisado(tema, chunk);
  if (n === 8) return plantillaRedes(tema, chunk);
  if (n === 9) return plantillaWebSemantica(tema, chunk);
  if (n === 10) return plantillaExpertos(tema, chunk);
  return plantillaIaIntro(tema, chunk, contexto);
}

function plantillaIaIntro(
  tema: string,
  chunk: ChunkLaboratorio,
  contexto: ReadonlyArray<ChunkLaboratorio>,
): PlantillaLaboratorioDeterminista {
  const concepto = conceptoDocenteSeguro(
    conceptoCorto(chunk, contexto),
    'IA, agentes e ingeniería del conocimiento',
  );
  return {
    titulo: `Laboratorio de clasificación de sistemas de IA y agentes en ${tema}`,
    objetivos: [
      'Distinguir sistema de IA, agente, entorno, percepción, acción y medida de rendimiento.',
      `Aplicar ${concepto} para justificar decisiones de diseño con evidencias del temario.`,
      'Construir una matriz de evidencias que conecte cada decisión con una cita del temario.',
    ],
    requisitos: ['Lectura previa del tema introductorio', 'Conocer tablas de comparación simples'],
    materiales: [
      'Datos inline: casos A=Filtro de spam, B=Robot aspirador, C=Chatbot sin herramientas, D=Sistema experto médico, E=Jugador de ajedrez con operador humano.',
      'Tabla inline con columnas: Caso, objetivo, entradas percibidas, acciones posibles, autonomía, medida de rendimiento, evidencia del temario.',
      `Fragmento de referencia para localizar en clase: "${fragmentoReferenciaChunk(chunk.texto)}".`,
    ],
    preparacionDocente: [
      'Proyectar los cinco casos y fijar el criterio: un agente percibe un entorno, decide y actúa sobre él con una medida de rendimiento.',
      'Preparar una fila resuelta de ejemplo para mostrar diferencia entre IA como campo y agente como arquitectura de percepción-acción.',
    ],
    actividades: [
      {
        titulo: 'Matriz de clasificación de agentes',
        duracionMin: 30,
        instrucciones:
          'El alumnado completa la tabla inline. Para cada caso debe decidir si es sistema de IA, agente completo, agente parcial o sistema no autónomo, y escribir una evidencia verificable desde el fragmento citado.',
        entregable:
          'Tabla con cinco filas clasificadas y una justificación breve por caso usando PDF, página y párrafo/bloque.',
      },
      {
        titulo: 'Rediseño mínimo de un sistema',
        duracionMin: 30,
        instrucciones:
          'Cada grupo elige un caso parcial y añade exactamente una percepción, una acción y una medida de rendimiento. Debe indicar qué cambia en el modelo y qué sigue sin resolverse.',
        entregable:
          'Ficha de rediseño con percepción, acción, rendimiento, límite técnico y cita del temario.',
      },
      {
        titulo: 'Contraste docente y mini-defensa',
        duracionMin: 30,
        instrucciones:
          'Se comparan dos decisiones dudosas en pizarra. El docente exige que cada defensa incluya criterio, evidencia literal, contraejemplo y decisión final.',
        entregable:
          'Defensa de 6-8 líneas con criterio explícito, fragmento citado y decisión final revisada.',
      },
    ],
    criterios: [
      '30% clasificación coherente de los cinco casos con evidencia verificable.',
      '35% rediseño técnicamente plausible con percepción, acción y rendimiento diferenciados.',
      '25% defensa oral o escrita con contraejemplo y cita exacta.',
      '10% claridad de tabla y uso correcto de vocabulario de IA/agentes.',
    ],
    solucionOrientativa:
      'Una solución sólida clasifica el filtro de spam como sistema de IA con acción limitada sobre mensajes; el robot aspirador como agente porque percibe, decide y actúa físicamente; el chatbot sin herramientas como sistema de IA conversacional con actuación externa limitada; el sistema experto médico como sistema de apoyo a decisión si no actúa directamente; y el jugador de ajedrez con operador humano como actuación mediada. La comprobación consiste en revisar que cada fila contiene una entrada percibida, una acción posible y una medida de rendimiento cuando se afirma que hay agente completo. Un error habitual es decir que todo sistema de IA es agente: debe penalizarse si no hay acción sobre entorno o si la medida de rendimiento queda implícita. Otro error es atribuir a McCarthy una definición de agente de percepción-acción-rendimiento; se debe formular como criterio de arquitectura de agente. El docente puede verificar la entrega mirando que cada grupo localiza la evidencia en el PDF, página y párrafo/bloque, y que el rediseño no añade aprendizaje automático si lo que faltaba era sensor, efector o criterio de evaluación.',
  };
}

function plantillaBusqueda(
  tema: string,
  chunk: ChunkLaboratorio,
): PlantillaLaboratorioDeterminista {
  return {
    titulo: `Laboratorio de búsqueda con frontera y costes verificables en ${tema}`,
    objetivos: [
      'Modelar estados, acciones, coste acumulado y objetivo en un grafo pequeño.',
      'Ejecutar coste uniforme o A* distinguiendo nodo encolado, nodo extraído y nodo expandido.',
      'Detectar errores de gestión de frontera mediante una traza reproducible.',
    ],
    requisitos: ['Grafos ponderados básicos', 'Uso de una cola de prioridad o tabla ordenada'],
    materiales: [
      'Grafo inline: S-A coste 2, S-B coste 5, A-C coste 2, A-D coste 7, B-D coste 1, C-G coste 5, D-G coste 2.',
      'Heurística inline para A*: h(S)=6, h(A)=5, h(B)=3, h(C)=4, h(D)=1, h(G)=0.',
      `Fragmento de referencia para localizar en clase: "${fragmentoReferenciaChunk(chunk.texto)}".`,
    ],
    preparacionDocente: [
      'Preparar una tabla con columnas paso, frontera, extraído, coste g, heurística h, f y predecesor.',
      'Decidir antes de clase la convención de desempate: menor f, luego menor g, luego orden alfabético.',
    ],
    actividades: [
      {
        titulo: 'Traza manual de coste uniforme',
        duracionMin: 30,
        instrucciones:
          'Ejecuta coste uniforme desde S hasta G. En cada paso extrae un nodo de la frontera, actualiza costes si aparece una ruta mejor y marca entradas obsoletas sin expandirlas.',
        entregable:
          'Tabla de traza con frontera completa, nodo extraído, coste acumulado y predecesor elegido.',
      },
      {
        titulo: 'Comparación con A*',
        duracionMin: 30,
        instrucciones:
          'Repite la traza con A*. Calcula f=g+h para cada candidato y conserva la misma convención de desempate. Señala qué nodos se ahorran frente a coste uniforme.',
        entregable: 'Tabla A* con g, h, f y lista de nodos extraídos en orden.',
      },
      {
        titulo: 'Diagnóstico de implementación',
        duracionMin: 30,
        instrucciones:
          'Escribe pseudocódigo de lazy deletion: si una entrada sale de la cola con coste mayor que el coste actual registrado, se descarta. La práctica no usa reapertura de cerrados; se centra en frontera correcta.',
        entregable: 'Pseudocódigo de 12-20 líneas y explicación del bug que evita.',
      },
    ],
    criterios: [
      '35% traza de coste uniforme correcta y reproducible.',
      '30% traza A* con f=g+h y desempate declarado.',
      '25% pseudocódigo de frontera con lazy deletion o decrease-key correcto.',
      '10% vocabulario preciso: encolar, extraer, expandir y objetivo.',
    ],
    solucionOrientativa:
      'En coste uniforme, la ruta óptima esperada es S-A-C-G con coste 9 o S-B-D-G con coste 8 según el orden de actualizaciones: al revisar el grafo se obtiene S-B-D-G con coste 8, porque S-B cuesta 5, B-D suma 6 y D-G suma 8. Una traza correcta no expande una entrada obsoleta si aparece un coste menor antes de extraerla. Con A*, los valores f deben calcularse como g+h: S empieza con 6; A tiene 7; B tiene 8; D desde B tiene 7; G desde D tiene 8. La comprobación docente consiste en comparar el coste final, el predecesor de G y el orden de extracción. Un error habitual es contar como expandido un nodo solo encolado; otro es olvidar descartar una entrada antigua de la cola cuando ya existe un coste mejor en el mapa. La entrega es correcta si la tabla permite reconstruir el camino y si el pseudocódigo explica cuándo se descarta una entrada de la cola.',
  };
}

function plantillaCsp(tema: string, chunk: ChunkLaboratorio): PlantillaLaboratorioDeterminista {
  return {
    titulo: `Laboratorio AC-3 con dominios y arcos dirigidos en ${tema}`,
    objetivos: [
      'Formalizar un CSP con variables, dominios y restricciones binarias.',
      'Ejecutar AC-3 respetando que el arco Xi->Xj elimina valores de Xi.',
      'Separar propagación local de consistencia global.',
    ],
    requisitos: ['Conocer dominios finitos', 'Entender restricciones de desigualdad'],
    materiales: [
      'Instancia oficial inline: aristas A-B, A-C, B-C, C-D, D-E. Dominios A={R}, B={R,V}, C={R,V,A}, D={R,V,A}, E={R,V,A}. Restricción en cada arista: distinto color.',
      'Tabla inline: arco revisado, dominio antes de Xi, valores eliminados de Xi, dominio después de Xi, arcos añadidos a la cola.',
      `Fragmento de referencia para localizar en clase: "${fragmentoReferenciaChunk(chunk.texto)}".`,
    ],
    preparacionDocente: [
      'Dibujar el grafo en pizarra y remarcar que los arcos son dirigidos aunque la restricción sea simétrica.',
      'Preparar la cola inicial con ambos sentidos para cada arista y una asignación final válida para contrastar.',
    ],
    actividades: [
      {
        titulo: 'Modelo CSP completo',
        duracionMin: 25,
        instrucciones:
          'Escribe variables, dominios y restricciones. Duplica cada arista como dos arcos dirigidos para la cola AC-3 y justifica por qué la restricción de desigualdad es simétrica.',
        entregable:
          'Tupla CSP y cola inicial de arcos dirigidos con dominios copiados literalmente.',
      },
      {
        titulo: 'Traza AC-3 con eliminaciones reales',
        duracionMin: 40,
        instrucciones:
          'Procesa la cola. En esta instancia B->A elimina R de B, C->A elimina R de C, C->B elimina V de C y D->C elimina A de D. Registra solo eliminaciones de Xi.',
        entregable: 'Tabla de traza con cada eliminación, dominio final y explicación de soporte.',
      },
      {
        titulo: 'Verificación y límite de AC-3',
        duracionMin: 25,
        instrucciones:
          'Propón una asignación final válida y explica por qué AC-3 no sustituye a una búsqueda completa en problemas globalmente inconsistentes como K4 con 3 colores.',
        entregable:
          'Asignación válida para la instancia oficial y párrafo de límite de consistencia local.',
      },
    ],
    criterios: [
      '30% modelo CSP y cola inicial completos.',
      '40% traza AC-3 con orientación correcta de arcos y eliminaciones.',
      '20% asignación final verificada contra todas las aristas.',
      '10% explicación prudente de la diferencia entre consistencia local y global.',
    ],
    solucionOrientativa:
      'La traza esperada debe eliminar valores del dominio de Xi, no de Xj. Con A={R}, el arco B->A elimina R de B y deja B={V}. El arco C->A elimina R de C; después, al revisar C->B, C no puede usar V y queda C={A}. Al revisar D->C, D elimina A y queda D={R,V}; E conserva {R,V,A} hasta que se impongan más arcos. Una asignación válida posible es A=R, B=V, C=A, D=R, E=V. La comprobación consiste en revisar cada arista: A-B distinto, A-C distinto, B-C distinto, C-D distinto y D-E distinto. Un error habitual es invertir el sentido del arco y borrar el valor en el dominio vecino; esa frase cambia la semántica porque AC-3 siempre revisa valores de Xi frente a Xj. Otro error es prometer que AC-3 detecta toda inconsistencia global; para K4 con 3 colores puede hacer falta búsqueda o consistencia de orden superior. El docente debe aceptar trazas equivalentes si respetan orientación, dominios finales y justificación de soporte.',
  };
}

function plantillaPddl(tema: string, chunk: ChunkLaboratorio): PlantillaLaboratorioDeterminista {
  return {
    titulo: `Laboratorio PDDL de mundo de bloques autocontenido en ${tema}`,
    objetivos: [
      'Traducir un problema de planificación a predicados, acciones, precondiciones y efectos.',
      'Escribir dominio y problema PDDL mínimos para mundo de bloques.',
      'Verificar manualmente un plan paso a paso sin depender de scripts frágiles.',
    ],
    requisitos: ['Lógica de predicados básica', 'Lectura de acciones STRIPS/PDDL'],
    materiales: [
      'Dominio inline: predicados (on ?x ?y), (ontable ?x), (clear ?x), (holding ?x), (handempty). Acciones pickup, putdown, stack y unstack con efectos negativos explícitos.',
      'Problema inline: bloques A B C, estado inicial ontable A/B/C, clear A/B/C, handempty; objetivo (on A B) y (on B C).',
      `Fragmento de referencia para localizar en clase: "${fragmentoReferenciaChunk(chunk.texto)}".`,
    ],
    preparacionDocente: [
      'Escribir en pizarra el plan canónico: pickup B, stack B C, pickup A, stack A B.',
      'Preparar una tabla de estados con columnas acción, precondiciones satisfechas, hechos añadidos y hechos eliminados.',
    ],
    actividades: [
      {
        titulo: 'Dominio PDDL mínimo',
        duracionMin: 30,
        instrucciones:
          'Redacta las cuatro acciones. En stack ?x ?y usa precondición holding ?x y clear ?y; efectos: not holding ?x, not clear ?y, clear ?x, handempty, on ?x ?y.',
        entregable:
          'Dominio PDDL copiable con predicados declarados y efectos negativos completos.',
      },
      {
        titulo: 'Problema y plan',
        duracionMin: 30,
        instrucciones:
          'Escribe el problema con A, B y C. Aplica el plan pickup B, stack B C, pickup A, stack A B, verificando precondiciones antes de cada acción.',
        entregable: 'problem.pddl y tabla de verificación manual del plan en cuatro pasos.',
      },
      {
        titulo: 'Diagnóstico de errores PDDL',
        duracionMin: 30,
        instrucciones:
          'Revisa paréntesis, nombre de dominio, objetos, predicados no declarados, precondiciones no satisfechas y efectos negativos omitidos. Si no hay planificador, usa solo la tabla manual.',
        entregable:
          'Checklist de diagnóstico con al menos seis comprobaciones y una corrección aplicada.',
      },
    ],
    criterios: [
      '35% dominio PDDL con acciones completas y coherentes.',
      '30% problema PDDL con estado inicial y objetivo correctos.',
      '25% verificación manual de precondiciones y efectos en cada paso.',
      '10% checklist de diagnóstico útil para corregir errores reales.',
    ],
    solucionOrientativa:
      'El plan correcto desde todos los bloques en mesa es pickup B, stack B C, pickup A, stack A B. Tras pickup B se elimina ontable B y clear B, se elimina handempty y aparece holding B. Tras stack B C se elimina holding B y clear C, aparecen on B C, clear B y handempty. Después pickup A deja holding A y elimina ontable A, clear A y handempty. Finalmente stack A B crea on A B, clear A y handempty, y elimina holding A y clear B. El objetivo queda satisfecho porque on B C se mantuvo desde el segundo paso y on A B aparece en el último. La comprobación docente debe rechazar planes que intentan pickup B después de stack A B, porque B ya no está clear. También debe penalizar dominios sin efectos negativos: si no se elimina holding ?x o clear ?y, el modelo permite estados imposibles. Si se usa Fast Downward, el comando debe incluir dominio, problema y estrategia; si no está instalado, la tabla manual es suficiente y verificable.',
  };
}

function plantillaJuegos(tema: string, chunk: ChunkLaboratorio): PlantillaLaboratorioDeterminista {
  return {
    titulo: `Laboratorio minimax para Nim normal play en ${tema}`,
    objetivos: [
      'Modelar un juego como estados, acciones, turno y utilidad desde la perspectiva de MAX.',
      'Implementar o trazar minimax en un caso pequeño con resultado verificable.',
      'Comparar minimax puro y poda alfa-beta sin mezclar nodos, partidas y posiciones.',
    ],
    requisitos: ['Recursión básica', 'Árboles de juego y utilidad terminal'],
    materiales: [
      'Juego inline: Nim normal play con un montón de n fichas; cada jugador retira 1, 2 o 3; gana quien retira la última ficha.',
      'Estados a analizar inline: n=1..10. Convención: +1 gana MAX, -1 gana MIN. Terminal n=0 vale -1 si le toca a MAX y +1 si le toca a MIN.',
      `Fragmento de referencia para localizar en clase: "${fragmentoReferenciaChunk(chunk.texto)}".`,
    ],
    preparacionDocente: [
      'Preparar la tabla de estados perdedores: múltiplos de 4 para el jugador al turno.',
      'Fijar antes de clase que los nodos contados son llamadas recursivas realizadas, incluida la raíz.',
    ],
    actividades: [
      {
        titulo: 'Modelo de estado y utilidad',
        duracionMin: 25,
        instrucciones:
          'Define estado n, jugador al turno y acciones legales min(3,n). Escribe la condición terminal indicando quién acaba de mover y quién recibe el turno.',
        entregable: 'Definición formal de estado, acciones, utilidad y tabla n=0..4.',
      },
      {
        titulo: 'Minimax y patrón ganador',
        duracionMin: 35,
        instrucciones:
          'Calcula valores para n=1..10. Marca la acción óptima y comprueba que n múltiplo de 4 es perdedor para quien mueve.',
        entregable: 'Tabla con n, acciones legales, valor minimax, acción óptima y justificación.',
      },
      {
        titulo: 'Poda alfa-beta y conteo',
        duracionMin: 30,
        instrucciones:
          'Aplica alfa-beta con orden de acciones 1,2,3. Cuenta solo llamadas realizadas; los hijos podados no se cuentan. Compara con minimax puro mediante recurrencia.',
        entregable: 'Tabla de nodos visitados y explicación de una poda concreta.',
      },
    ],
    criterios: [
      '30% modelo de juego y utilidad terminal sin contradicciones.',
      '30% tabla n=1..10 con patrón de múltiplos de 4 correctamente justificado.',
      '25% conteo de llamadas y poda alfa-beta con convención explícita.',
      '15% explicación clara de diferencias entre estado, posición, partida y nodo.',
    ],
    solucionOrientativa:
      'En Nim normal play con acciones 1, 2 o 3, los estados perdedores para el jugador que mueve son 0, 4 y 8; por extensión, los múltiplos de 4. Para n=10 la jugada óptima retira 2 fichas y deja n=8 al rival. La utilidad debe interpretarse desde MAX: si n=0 y le toca a MAX, MAX no puede mover porque MIN retiró la última ficha, por tanto el valor es -1; si le toca a MIN, el valor es +1 para MAX. Esta convención debe mantenerse en toda la tabla. Para minimax puro con n=10 y acciones disponibles hasta 3, el conteo de llamadas no es un árbol ternario completo; se verifica con T(0)=1 y T(n)=1+T(n-1)+T(n-2)+T(n-3) cuando existen esas acciones, lo que da T(10)=600 contando la raíz. La comprobación docente revisa que no se mezclen partidas terminales, posiciones únicas y llamadas recursivas. En alfa-beta, una poda solo cuenta los nodos realmente visitados antes del corte.',
  };
}

function plantillaSupervisado(
  tema: string,
  chunk: ChunkLaboratorio,
): PlantillaLaboratorioDeterminista {
  return {
    titulo: `Laboratorio de validación supervisada sin fuga de datos en ${tema}`,
    objetivos: [
      'Separar entrenamiento y prueba antes de ajustar transformaciones o modelos.',
      'Calcular una métrica interpretable y compararla con un baseline simple.',
      'Detectar data leakage y sobreajuste con una tabla de resultados.',
    ],
    requisitos: ['Regresión o clasificación básica', 'Cálculo de métricas train/test'],
    materiales: [
      'Dataset inline CSV: horas,asistencia,nota; 2,60,4.2; 3,65,5.0; 4,70,5.8; 5,80,6.9; 6,85,7.4; 7,90,8.1; 8,95,8.7; 9,98,9.2.',
      'Partición inline: train filas 1-6, test filas 7-8. Baseline: predecir la media de y_train.',
      `Fragmento de referencia para localizar en clase: "${fragmentoReferenciaChunk(chunk.texto)}".`,
    ],
    preparacionDocente: [
      'Calcular antes de clase la media de y_train y una predicción lineal aproximada para contrastar.',
      'Preparar una pregunta trampa: normalizar usando todo el dataset antes de dividir produce fuga de datos.',
    ],
    actividades: [
      {
        titulo: 'Partición y baseline',
        duracionMin: 25,
        instrucciones:
          'Copia el CSV inline, separa train/test con la partición indicada y calcula la media de nota en train. Usa esa media como predicción baseline en test.',
        entregable: 'Tabla con y_test, predicción baseline, errores y MSE baseline.',
      },
      {
        titulo: 'Modelo lineal y evaluación',
        duracionMin: 35,
        instrucciones:
          'Ajusta una recta simple nota = a + b*horas usando solo train. Evalúa en train y test. Si usas software, fija semilla o indica que el ajuste es determinista.',
        entregable:
          'Coeficientes, predicciones test, MSE train, MSE test y comparación con baseline.',
      },
      {
        titulo: 'Auditoría de fuga de datos',
        duracionMin: 30,
        instrucciones:
          'Enumera tres decisiones que causarían fuga de datos y reescribe el flujo correcto. Incluye una comprobación de que ninguna estadística de test se usa antes de evaluar.',
        entregable: 'Checklist de data leakage con flujo corregido y evidencia de train/test.',
      },
    ],
    criterios: [
      '30% partición y baseline calculados desde train.',
      '30% evaluación train/test con métricas reproducibles.',
      '25% identificación de fugas de datos y flujo corregido.',
      '15% interpretación: sobreajuste, generalización y límites del dataset pequeño.',
    ],
    solucionOrientativa:
      'La media de y_train se calcula con las seis primeras notas: (4.2+5.0+5.8+6.9+7.4+8.1)/6 = 6.23 aproximadamente. El baseline predice 6.23 para las dos filas test, por lo que los errores frente a 8.7 y 9.2 son grandes. Un modelo lineal con horas como variable debería mejorar el baseline en este dataset casi lineal, pero la conclusión debe ser prudente porque solo hay dos puntos de test. La comprobación principal es que ninguna media, escalado, selección de variables ni ajuste usa filas 7-8 antes de evaluar. Un error habitual es calcular normalización con las ocho filas; eso contamina el entrenamiento con información de test. Otro error es reportar solo MSE de train y concluir que el modelo generaliza. El docente debe revisar que cada entrega contiene baseline, métrica de test, comparación y una frase sobre límites de tamaño muestral.',
  };
}

function plantillaNoSupervisado(
  tema: string,
  chunk: ChunkLaboratorio,
): PlantillaLaboratorioDeterminista {
  return {
    titulo: `Laboratorio k-medias con centroides e inercia verificables en ${tema}`,
    objetivos: [
      'Ejecutar k-medias manualmente con asignación, actualización y criterio de parada.',
      'Calcular inercia como suma de distancias cuadradas a centroides.',
      'Detectar errores de asignación en puntos ambiguos.',
    ],
    requisitos: ['Distancia euclídea', 'Media aritmética de puntos 2D'],
    materiales: [
      'Dataset inline: (2,3), (3,4), (5,5), (8,8), (9,9), (10,10), (3,8), (4,9).',
      'Centroides iniciales inline: C1=(2,3), C2=(10,10). Criterio de parada: asignaciones sin cambio o máximo 5 iteraciones.',
      `Fragmento de referencia para localizar en clase: "${fragmentoReferenciaChunk(chunk.texto)}".`,
    ],
    preparacionDocente: [
      'Preparar una tabla de distancias cuadradas para la primera iteración.',
      'Remarcar que el punto (4,9) está más cerca de (10,10) que de (2,3) en la primera asignación.',
    ],
    actividades: [
      {
        titulo: 'Primera asignación',
        duracionMin: 30,
        instrucciones:
          'Calcula distancias cuadradas de cada punto a C1 y C2. Asigna cada punto al centroide más cercano y marca explícitamente el caso (4,9).',
        entregable:
          'Tabla de distancias cuadradas, cluster asignado y justificación del punto ambiguo.',
      },
      {
        titulo: 'Actualización de centroides',
        duracionMin: 30,
        instrucciones:
          'Recalcula centroides como media de los puntos asignados. Usa coordenadas con dos decimales y no cambies asignaciones sin recalcular distancias.',
        entregable: 'Centroides actualizados y fórmula de media aplicada a cada cluster.',
      },
      {
        titulo: 'Inercia y criterio de parada',
        duracionMin: 30,
        instrucciones:
          'Calcula la inercia como suma de distancias cuadradas de cada punto a su centroide final provisional. Explica si el algoritmo debe iterar otra vez.',
        entregable: 'Cálculo de inercia punto a punto y decisión de continuar/parar.',
      },
    ],
    criterios: [
      '35% tabla de distancias y asignaciones correctas.',
      '25% centroides recalculados con todos los puntos del cluster.',
      '25% inercia como suma de distancias cuadradas punto a punto.',
      '15% explicación de convergencia y sensibilidad a centroides iniciales.',
    ],
    solucionOrientativa:
      'En la primera asignación, (2,3), (3,4) y (5,5) quedan con C1; (8,8), (9,9), (10,10), (3,8) y (4,9) quedan con C2 porque (4,9) está más cerca de (10,10) que de (2,3). Los centroides tras esa asignación son C1=(3.33,4.00) y C2=(6.80,8.80). La comprobación docente debe revisar que nadie incluya (4,9) en el cluster izquierdo sin recalcular distancias. La inercia se calcula sumando distancias cuadradas desde cada punto a su centroide asignado, no distancias euclídeas simples. Si en una segunda iteración cambian asignaciones, se recalculan centroides antes de volver a calcular la inercia final. Un error habitual es mover un punto por intuición visual y mantener centroides anteriores; otro es sumar distancias no cuadradas. La entrega es válida si cada número puede rastrearse a una fila de distancia y si se declara un criterio de parada claro.',
  };
}

function plantillaRedes(tema: string, chunk: ChunkLaboratorio): PlantillaLaboratorioDeterminista {
  return {
    titulo: `Laboratorio de perceptrón y patrones binarios en ${tema}`,
    objetivos: [
      'Diferenciar experimento didáctico de pesos y aprendizaje con la regla del perceptrón.',
      'Aplicar una función de activación umbral con sesgo y pesos explícitos.',
      'Evaluar errores de clasificación con casos de prueba binarios.',
    ],
    requisitos: ['Vectores binarios', 'Producto escalar y umbral'],
    materiales: [
      'Datos inline: AND con entradas (0,0)->0, (0,1)->0, (1,0)->0, (1,1)->1. Pesos iniciales w=(0,0), sesgo b=0, tasa de aprendizaje eta=1.',
      'Regla del perceptrón inline: y_hat=1 si w·x+b >= 0.5; actualización de pesos w=w+eta*(y-y_hat)*x, b=b+eta*(y-y_hat).',
      `Fragmento de referencia para localizar en clase: "${fragmentoReferenciaChunk(chunk.texto)}".`,
    ],
    preparacionDocente: [
      'Preparar una traza de una época completa para AND y una visualización de cómo cambia el sesgo.',
      'Aclarar que elegir pesos de forma didáctica no es entrenamiento; la actualización debe depender del error.',
    ],
    actividades: [
      {
        titulo: 'Clasificador umbral manual',
        duracionMin: 25,
        instrucciones:
          'Propón pesos y sesgo que implementen AND. Comprueba los cuatro casos de la tabla y señala por qué umbral 0.5 con w=(1,1), b=-1.5 no funciona igual que b=-1.',
        entregable: 'Tabla de producto w·x+b, salida y error para los cuatro casos.',
      },
      {
        titulo: 'Regla de perceptrón',
        duracionMin: 35,
        instrucciones:
          'Ejecuta una época con w=(0,0), b=0 y eta=1. Aplica la actualización solo cuando haya error y registra pesos después de cada caso.',
        entregable: 'Traza de entrenamiento con x, y, y_hat, error, w nuevo y b nuevo.',
      },
      {
        titulo: 'Evaluación y ambigüedad',
        duracionMin: 30,
        instrucciones:
          'Evalúa el modelo final en los cuatro casos. Si una regla produce salidas ambiguas, define antes el desempate o corrige pesos y sesgo.',
        entregable:
          'Matriz de confusión 2x2 y comentario sobre elección didáctica de pesos frente a aprendizaje.',
      },
    ],
    criterios: [
      '30% aplicación correcta de producto escalar, sesgo y umbral.',
      '30% actualizaciones de perceptrón calculadas desde el error.',
      '25% evaluación completa en los cuatro casos sin aceptar ambigüedad.',
      '15% explicación clara entre experimento didáctico y entrenamiento real.',
    ],
    solucionOrientativa:
      'Para AND, una configuración manual válida es w=(1,1), b=-1.5 y umbral 0 si se usa y_hat=1 cuando w·x+b >= 0; equivalentemente puede formularse con umbral 1.5 y sesgo 0. Lo importante es no mezclar convenciones. Con la regla del perceptrón, cada actualización de pesos debe calcularse a partir de y-y_hat y de la tasa de aprendizaje. Si el modelo predice 1 para (0,0), el sesgo debe bajar; si predice 0 para (1,1), pesos y sesgo deben subir. La comprobación docente revisa que la tabla incluya los cuatro casos y que no se llame aprendizaje automático a escoger pesos sin regla de actualización. Un error habitual es aceptar una clase secundaria también activa; aquí solo hay salida binaria, por lo que toda ambigüedad debe resolverse antes de evaluar. La entrega correcta muestra traza, modelo final, matriz de confusión y una frase sobre limitaciones del ejemplo AND.',
  };
}

function plantillaWebSemantica(
  tema: string,
  chunk: ChunkLaboratorio,
): PlantillaLaboratorioDeterminista {
  return {
    titulo: `Laboratorio RDF/Turtle con URIs y validación sintáctica en ${tema}`,
    objetivos: [
      'Diseñar URIs estables para recursos de un dominio académico.',
      'Escribir triples Turtle con prefijos propios y vocabularios reales sin inventar propiedades.',
      'Validar sintaxis y contar triples esperados.',
    ],
    requisitos: ['Noción de URI, recurso, literal y triple RDF'],
    materiales: [
      'Dominio inline: curso IA-UNIVERSIDAD, profesor Ana Pérez, estudiante 2024-089, tema Búsqueda, sesión 2026-03-10.',
      'Prefijos inline: @prefix ex: <https://universidad.example/recurso/> . @prefix schema: <https://schema.org/> . Relación propia ex:imparte documentada como propiedad local.',
      `Fragmento de referencia para localizar en clase: "${fragmentoReferenciaChunk(chunk.texto)}".`,
    ],
    preparacionDocente: [
      'Preparar una distinción clara: URL es un tipo de URI; no son categorías excluyentes.',
      'Tener una instalación opcional de rdflib o Apache Jena riot para validar sintaxis; si no, revisar conteo y prefijos manualmente.',
    ],
    actividades: [
      {
        titulo: 'Diseño de URIs',
        duracionMin: 25,
        instrucciones:
          'Convierte cada entidad del dominio inline en una URI HTTPS. Evita prefixed names con barras en el nombre local; usa URI completa entre ángulos cuando haga falta.',
        entregable: 'Tabla con entidad, URI propuesta, tipo RDF y justificación de estabilidad.',
      },
      {
        titulo: 'Grafo Turtle de 10 triples',
        duracionMin: 40,
        instrucciones:
          'Escribe exactamente 10 triples Turtle. Usa schema:Person o schema:Course cuando proceda y ex:imparte para la relación docente local. No uses foaf:teaches ni dc:teaches.',
        entregable: 'Bloque Turtle copiable con 10 triples exactos y prefijos declarados.',
      },
      {
        titulo: 'Validación y auditoría',
        duracionMin: 25,
        instrucciones:
          'Valida sintaxis con rdflib/riot si está disponible o revisa manualmente prefijos, puntos, literales entre comillas dobles y conteo exacto de triples.',
        entregable:
          'Informe de validación con número de triples, errores corregidos y límite de la validación sintáctica.',
      },
    ],
    criterios: [
      '30% URIs válidas, HTTPS y consistentes.',
      '35% Turtle con exactamente 10 triples y prefijos correctos.',
      '20% uso honesto de vocabularios: propiedad propia cuando no hay estándar elegido.',
      '15% validación sintáctica y explicación de sus límites semánticos.',
    ],
    solucionOrientativa:
      'Una solución correcta puede usar <https://universidad.example/recurso/curso/IA-UNIVERSIDAD> como curso, <https://universidad.example/recurso/persona/ana-perez> como docente y <https://universidad.example/recurso/estudiante/2024-089> como estudiante. El bloque Turtle debe declarar prefijos y cerrar cada triple con punto. ex:imparte es aceptable si se documenta como propiedad local; foaf:teaches y dc:teaches no deben tratarse como propiedades estándar. La comprobación docente cuenta exactamente 10 triples, revisa que los literales usen comillas dobles y que las URIs con barras vayan entre ángulos o se construyan con @base. Un error habitual es decir que una URL no es URI; debe corregirse indicando que URL es subconjunto de URI. Otro error es creer que rdflib valida que una propiedad exista en FOAF; normalmente valida sintaxis RDF, no la semántica del vocabulario. La entrega es válida si el grafo parsea y el informe explica esa diferencia.',
  };
}

function plantillaExpertos(
  tema: string,
  chunk: ChunkLaboratorio,
): PlantillaLaboratorioDeterminista {
  return {
    titulo: `Laboratorio de sistema experto con reglas y certeza en ${tema}`,
    objetivos: [
      'Separar hechos iniciales, hechos derivados, reglas y explicación de inferencia.',
      'Ejecutar encadenamiento hacia adelante con una base de reglas pequeña.',
      'Aplicar un modelo explícito de factores de certeza sin mezclar convenciones.',
    ],
    requisitos: ['Reglas IF-THEN', 'Tablas de hechos y trazas de inferencia'],
    materiales: [
      'Base inline: R1 si fiebre y tos entonces infección_respiratoria CF=0.7; R2 si infección_respiratoria y saturación_baja entonces derivación_urgente CF=0.9; R3 si alergia_estacional entonces infección_respiratoria CF=0.3.',
      'Caso inline: fiebre=true, tos=true, saturación_baja=true, alergia_estacional=false. Modelo CF: propagación por producto y combinación alternativa por máximo.',
      `Fragmento de referencia para localizar en clase: "${fragmentoReferenciaChunk(chunk.texto)}".`,
    ],
    preparacionDocente: [
      'Preparar una traza con iteración 1 derivando infección_respiratoria y iteración 2 consumiendo ese hecho para derivación_urgente.',
      'Declarar antes de clase el modelo CF: producto para regla encadenada y máximo para conclusiones alternativas.',
    ],
    actividades: [
      {
        titulo: 'Base de conocimiento y hechos',
        duracionMin: 25,
        instrucciones:
          'Representa reglas, hechos iniciales y hechos derivados en una tabla. Marca qué reglas están activables en la primera iteración.',
        entregable:
          'Tabla de reglas con antecedentes, conclusión, CF y estado inicial de activación.',
      },
      {
        titulo: 'Encadenamiento hacia adelante',
        duracionMin: 35,
        instrucciones:
          'Ejecuta iteraciones hasta punto fijo. Una regla puede consumir hechos derivados en iteraciones anteriores; registra agenda, regla disparada y nuevo hecho.',
        entregable:
          'Traza de inferencia con agenda, hechos añadidos y explicación de cada disparo.',
      },
      {
        titulo: 'Certeza y explicación al usuario',
        duracionMin: 30,
        instrucciones:
          'Calcula CF de infección_respiratoria y derivación_urgente con el modelo declarado. Redacta una explicación breve para un DSS sin convertirlo en diagnóstico médico real.',
        entregable: 'Cálculo CF completo y explicación de decisión con límites del sistema.',
      },
    ],
    criterios: [
      '30% reglas y hechos representados sin ambigüedad.',
      '30% traza de encadenamiento que consume hechos derivados correctamente.',
      '25% cálculo CF con producto/máximo declarado y aplicado.',
      '15% explicación responsable de DSS y límites de uso.',
    ],
    solucionOrientativa:
      'Resultado esperado: con fiebre y tos verdaderos, R1 dispara en la primera iteración y deriva infección_respiratoria con CF=0.7. Como saturación_baja es verdadera, en la segunda iteración R2 consume infección_respiratoria y deriva derivación_urgente con CF=0.7*0.9=0.63 bajo el modelo de producto. R3 no dispara porque alergia_estacional=false; si disparara como conclusión alternativa de infección_respiratoria se combinaría por máximo, no por suma arbitraria. La comprobación docente debe mirar que el alumnado no evalúe solo hechos iniciales: los hechos derivados pueden activar reglas posteriores. También debe revisar que no se mezclen modelos CF en el mismo cálculo. La tabla verificable mínima contiene agenda, regla disparada, hecho nuevo y valor CF por iteración. La explicación final puede decir que el DSS recomienda derivación urgente por la cadena fiebre+tos -> infección_respiratoria y saturación_baja -> derivación_urgente, pero debe indicar que es una práctica docente, no una herramienta clínica. Errores habituales: sobrescribir conclusiones sin criterio, sumar CF por encima de 1 o no registrar iteraciones.',
  };
}

function numeroTema(tema: string, chunk: ChunkLaboratorio): number | undefined {
  const texto = `${tema} ${chunk.fuenteTitulo ?? ''} ${chunk.temaSugerido ?? ''}`;
  const match = texto.match(/\btema\s*(\d{1,2})\b/iu);
  if (match?.[1] === undefined) return undefined;
  const n = Number(match[1]);
  return Number.isFinite(n) ? n : undefined;
}

function conceptoCorto(chunk: ChunkLaboratorio, contexto: ReadonlyArray<ChunkLaboratorio>): string {
  const texto = contexto.map((c) => c.texto).join(' ');
  const candidatos = [
    ...Array.from(texto.matchAll(/\b\d+\.\s*\d+\.\s*([A-ZÁÉÍÓÚÑ][^.:]{8,70})/gu), (m) =>
      limpiarTituloConcepto(m[1] ?? ''),
    ),
    ...(texto.match(
      /\b(inteligencia artificial|ingeniería del conocimiento|búsqueda|satisfacibilidad|planificación automática|minimax|aprendizaje supervisado|k-medias|redes neuronales|web semántica|sistemas expertos)\b/giu,
    ) ?? []),
  ].filter((c) => c.length > 0);
  return candidatos[0] ?? limpiarTituloConcepto(chunk.fuenteTitulo ?? 'concepto principal');
}

function limpiarTituloConcepto(texto: string): string {
  return texto
    .replace(/\s+/g, ' ')
    .replace(/[.;,:]$/u, '')
    .trim()
    .slice(0, 80);
}

function conceptoDocenteSeguro(concepto: string, fallback: string): string {
  const normalizado = concepto.toLocaleLowerCase('es');
  if (
    normalizado.includes('introducción y objetivos') ||
    normalizado.includes('en este tema') ||
    normalizado.includes('ideas clave') ||
    normalizado.length < 4
  ) {
    return fallback;
  }
  return concepto;
}

function estimarTokens(texto: string): number {
  return Math.max(1, Math.ceil(texto.length / 4));
}

type ArgsChatLaboratorio = Parameters<DriverLaboratorioLLM['chat']>[0];
type RespuestaChatLaboratorio = Awaited<ReturnType<DriverLaboratorioLLM['chat']>>;

async function chatLaboratorioConTimeout(
  driver: DriverLaboratorioLLM,
  args: Omit<ArgsChatLaboratorio, 'señalAbort'>,
  timeoutMs: number,
  etapa: string,
): Promise<RespuestaChatLaboratorio> {
  if (timeoutMs <= 0) throw timeoutLaboratorio(etapa, 0);
  const abortController = new AbortController();
  let agotado = false;
  let timeout: ReturnType<typeof setTimeout> | undefined;
  const llamada = driver.chat({ ...args, señalAbort: abortController.signal });
  const limite = new Promise<never>((_resolve, reject) => {
    timeout = setTimeout(() => {
      agotado = true;
      abortController.abort();
      reject(timeoutLaboratorio(etapa, timeoutMs));
    }, timeoutMs);
    if (typeof timeout === 'object' && timeout !== null && 'unref' in timeout) {
      timeout.unref();
    }
  });
  try {
    return await Promise.race([llamada, limite]);
  } finally {
    if (timeout !== undefined) clearTimeout(timeout);
    if (agotado) void llamada.catch(() => undefined);
  }
}

function tiempoRestanteLaboratorio(deadlineMs: number): number {
  return Math.max(0, deadlineMs - Date.now());
}

function timeoutLaboratorio(etapa: string, timeoutMs: number): ErrorTipado {
  return new ErrorTipado({
    codigo: CODIGOS_ERROR.LLM_PROVEEDOR_FALLO,
    mensaje: `Timeout generando ${etapa} tras ${String(timeoutMs)} ms.`,
    metadatos: { etapa, timeoutMs },
  });
}

function elegirContextoLaboratorio(
  chunks: ReadonlyArray<ChunkLaboratorio>,
): ReadonlyArray<ChunkLaboratorio> {
  const chunksTexto = chunks.filter((chunk) => !esCaptionFigura(chunk));
  const candidatos = chunksTexto.length >= 3 ? chunksTexto : chunks;
  const contexto = candidatos
    .map((chunk, indice) => ({ chunk, indice, puntuacion: puntuarChunkLaboratorio(chunk.texto) }))
    .filter((item) => item.puntuacion > -4)
    .sort((a, b) => b.puntuacion - a.puntuacion || a.indice - b.indice)
    .slice(0, 8)
    .sort((a, b) => a.indice - b.indice)
    .map((item) => item.chunk);
  if (contexto.length === 0) {
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.GEN_CHUNKS_VACIOS,
      mensaje: 'No hay chunks de temario para generar el laboratorio.',
    });
  }
  return contexto;
}

function esCaptionFigura(chunk: ChunkLaboratorio): boolean {
  if (chunk.contentType === 'figure_caption') return true;
  return /^Figura detectada en PDF\/Tema:/iu.test(chunk.texto.trim());
}

function puntuarChunkLaboratorio(texto: string): number {
  const limpio = texto.replace(/\s+/g, ' ').trim();
  const lower = limpio.toLocaleLowerCase('es');
  let score = Math.min(5, limpio.length / 500);
  if (/\b\d+\.\s*\d+\./u.test(limpio)) score += 4;
  if (lower.includes('ideas clave')) score += 1;
  if (lower.includes('actividad') || lower.includes('ejercicio')) score += 1;
  if (lower.includes('aplicaciones') || lower.includes('algoritmo')) score += 1;
  if (lower.includes('introducción y objetivos') || lower.includes('introduccion y objetivos')) {
    score -= 4;
  }
  if (/^(índice|esquema|videoclase|entrenamiento|solución|a fondo)\b/iu.test(limpio)) score -= 8;
  if (
    lower.includes('para estudiar este tema') ||
    lower.includes('debes completarlo con') ||
    lower.includes('disponibles en el aula virtual') ||
    lower.includes('bajo licencia cedro') ||
    lower.includes('bibliografía') ||
    lower.includes('bibliografia') ||
    /\bcedro\b/u.test(lower)
  ) {
    score -= 8;
  }
  if (lower.includes('accede al vídeo') || lower.includes('panopto')) score -= 5;
  if (lower.includes('laboratorio') || lower.includes('práctica')) score -= 3;
  if (lower.includes('figura detectada en pdf/tema') || lower.includes('zona visual')) score -= 10;
  if (limpio.length < 220) score -= 3;
  return score;
}

function promptLaboratorio(
  tema: string,
  chunk: ChunkLaboratorio,
  contexto: ReadonlyArray<ChunkLaboratorio>,
  razonReintento?: string,
  idiomaSalida?: 'es' | 'en',
): string {
  const temaFuente = chunk.temaSugerido !== undefined ? ` (${chunk.temaSugerido})` : '';
  const contextoAdicional = contexto.filter((c) => c.id !== chunk.id);
  const bloqueReintento =
    razonReintento !== undefined
      ? `\nLa respuesta anterior fue rechazada por: ${razonReintento}. Corrige el problema y devuelve JSON completo que cumpla exactamente el esquema.\n`
      : '\n';
  return (
    `Tema solicitado: ${tema}\n` +
    instruccionIdiomaLaboratorio(idiomaSalida) +
    '\n' +
    `Referencia docente: ${referenciaExactaChunk(chunk)}\n` +
    `Chunk fuente${temaFuente}, id ${chunk.id}:\n\n"""${chunk.texto}"""\n\n` +
    contextoComplementario(contextoAdicional) +
    'Diseña un laboratorio práctico usable por un docente en una sesión de 60 a 120 minutos. ' +
    'Debe poder hacerse desde cero por estudiantes y no debe reutilizar laboratorios existentes del temario. ' +
    'El laboratorio debe anclarse en conceptos concretos del chunk, con enunciado claro para el alumnado, objetivos, preparación docente, actividades paso a paso, entregables, criterios de evaluación y solución orientativa.\n' +
    'Nivel esperado: alumnado universitario. "Básico" significa comprensión y aplicación inicial del temario, no tarea infantil. "Intermedio" exige decidir y justificar. "Reto" exige transferir a un caso con ambigüedad, detectar errores o defender límites.\n' +
    'Las actividades deben estar graduadas y usar, cuando encaje, casos cotidianos de calle con los que el alumno pueda empatizar: horarios, compras, transporte, recomendaciones, redes sociales, juegos, gestión de tareas, decisiones domésticas o situaciones universitarias. Mantén rigor técnico y conexión explícita con el tema.\n' +
    'Exigencias de calidad: 3 a 6 actividades, suma de tiempos coherente con la duración, instrucciones accionables, entregables inspeccionables por el profesor, criterios con pesos o evidencias, y solución orientativa con resultado esperado, verificación y errores habituales. Evita enunciados vagos basados solo en debatir o reflexionar.\n\n' +
    'Autocontencion obligatoria: no menciones anexos, plantillas, esqueletos, repositorios, PDFs, hojas proporcionadas, datasets externos ni validadores propios si no incluyes su contenido exacto dentro del JSON. Si necesitas datos, matrices, tarjetas, reglas, grafos, codigo inicial o tablas rellenables, escríbelos inline en materiales, actividades o solucionOrientativa. El docente debe poder impartirlo sin buscar archivos adicionales.\n\n' +
    'No trates el chunk como autoridad infalible: si el texto fuente es impreciso, úsalo como punto de partida pero formula el laboratorio con la definición técnica correcta y avisa de la precisión terminológica en preparación o solución.\n\n' +
    guardarrailesInicialesPorTema(tema) +
    'Reglas de cita:\n' +
    `- cita.chunkId debe valer exactamente "${chunk.id}".\n` +
    '- cita.fragmentoLiteral debe ser una subcadena exacta del chunk, 5 a 20 palabras si es posible. Conserva espacios, hifenación y tildes del PDF.\n\n' +
    bloqueReintento +
    'Devuelve SOLO este JSON:\n' +
    `{\n` +
    `  "id": "lab-${slug(tema)}",\n` +
    `  "tema": "${tema}",\n` +
    `  "titulo": "<titulo docente concreto>",\n` +
    `  "duracionMin": 90,\n` +
    `  "enunciado": "<enunciado claro para el alumnado, en segunda persona o imperativo, que explique el problema, los datos de partida, las tareas que debe resolver, las restricciones y los entregables finales>",\n` +
    `  "objetivos": ["<objetivo 1>", "<objetivo 2>", "<objetivo 3>"],\n` +
    `  "requisitos": ["<requisito 1>", "<requisito 2>"],\n` +
    `  "materiales": ["<material 1>", "<material 2>"],\n` +
    `  "preparacionDocente": ["<paso docente 1>", "<paso docente 2>"],\n` +
    `  "actividades": [{"titulo": "Nivel básico universitario: <actividad concreta>", "duracionMin": 20, "instrucciones": "<instrucciones accionables con datos, pasos o comprobaciones>", "entregable": "<artefacto evaluable>"}],\n` +
    `  "evaluacion": {"criterios": ["<criterio con evidencia o peso>", "<criterio con evidencia o peso>", "<criterio con evidencia o peso>"]},\n` +
    `  "solucionOrientativa": "<guia de 180-350 palabras con resultado esperado, comprobacion y errores habituales>",\n` +
    `  "cita": {"chunkId": "${chunk.id}", "fragmentoLiteral": "<substring exacto>", "fuente": "<PDF/tema/pagina/parrafo>"}\n` +
    `}`
  );
}

function instruccionIdiomaLaboratorio(idiomaSalida: 'es' | 'en' | undefined): string {
  if (idiomaSalida === 'en') {
    return (
      'Output language: English. Write all lab fields for teachers and students in English. ' +
      'Do not translate cita.fragmentoLiteral: it must remain an exact substring of the source chunk. '
    );
  }
  return (
    'Idioma de salida: español. Escribe los campos docentes y del alumnado en español. ' +
    'No traduzcas cita.fragmentoLiteral: debe ser una subcadena exacta del chunk fuente. '
  );
}

function guardarrailesInicialesPorTema(tema: string): string {
  const temaNormalizado = slug(tema);
  if (temaNormalizado.includes('tema-3') || /satisfacibilidad|restricciones|csp/iu.test(tema)) {
    return 'Restricciones especificas para Tema 3 SAT/CSP: usa como nucleo una unica instancia oficial de AC-3, sin inventar una segunda instancia W-X-Y-Z ni plantillas autocorregidas. Instancia oficial: grafo A-B, A-C, B-C, C-D, D-E con dominios A={R}, B={R,V}, C={R,V,A}, D={R,V,A}, E={R,V,A}. En AC-3 el arco Xi->Xj elimina valores de Xi: B->A elimina R de B, C->A elimina R de C, C->B elimina V de C y D->C elimina A de D. No escribas A->B elimina de B. Extension separada: K4 con 3 colores demuestra incompletitud global de AC-3; no digas que PC-2 lo detecta siempre. Si usas camino-consistencia, hazlo como concepto local sobre pares y variable intermedia, con una conclusion prudente.\n\n';
  }
  if (temaNormalizado.includes('tema-4') || /planificaci[oó]n|pddl/iu.test(tema)) {
    return 'Restricciones especificas para Tema 4 PDDL: incluye dominio y problema PDDL minimos inline; usa mundo de bloques canonico con pickup, putdown, stack y unstack. No inventes un parser/verificador PDDL con regex. Si no hay planificador, da verificacion manual del plan canonico pickup B, stack B C, pickup A, stack A B y tabla de estados.\n\n';
  }
  if (temaNormalizado.includes('tema-5') || /juegos|minimax|nim/iu.test(tema)) {
    return 'Restricciones especificas para Tema 5 juegos: evita Nim misere como nucleo salvo que sea imprescindible. Prefiere Nim normal play o un arbol minimax pequeño completamente verificable. Si usas terminal state==0, define la utilidad desde la perspectiva de MAX y el turno de forma consistente. No mezcles partidas terminales, posiciones unicas y nodos de llamada.\n\n';
  }
  if (temaNormalizado.includes('tema-7') || /k[-\s]?medias|clustering/iu.test(tema)) {
    return 'Restricciones especificas para Tema 7 k-medias: usa un dataset pequeno y recalcula cada asignacion antes de dar centroides o SSE. Si usas el dataset [(2,3),(3,4),(5,5),(8,8),(9,9),(10,10),(3,8),(4,9)], recuerda que (4,9) se asigna al centroide (10,10), no al cluster izquierdo. La inercia siempre suma distancias cuadradas por punto.\n\n';
  }
  if (temaNormalizado.includes('tema-8') || /red(?:es)?\s+de\s+neuronas|neuronal/iu.test(tema)) {
    return 'Restricciones especificas para Tema 8 redes neuronales: si propones clasificacion multiclase, las salidas deben ser interpretables sin ambiguedad o incluir una regla de prioridad definida antes de evaluar. No aceptes como solucion final que una clase secundaria tambien se active. Diferencia ajuste manual didactico de aprendizaje automatico real.\n\n';
  }
  return '';
}

function contextoComplementario(chunks: ReadonlyArray<ChunkLaboratorio>): string {
  if (chunks.length === 0) return '';
  const bloques = chunks
    .slice(0, 7)
    .map((chunk, i) =>
      [
        `Contexto adicional ${String(i + 1)} (${referenciaExactaChunk(chunk)}):`,
        `"""${recortarTexto(chunk.texto, 900)}"""`,
      ].join('\n'),
    )
    .join('\n\n');
  return [
    'Contexto adicional del mismo tema para enriquecer el diseño. Puedes usarlo para objetivos, actividades y solución, pero la cita verificable del JSON debe seguir apuntando al chunk fuente principal anterior.',
    bloques,
    '',
  ].join('\n');
}

function recortarTexto(texto: string, max: number): string {
  const limpio = texto.replace(/\s+/g, ' ').trim();
  if (limpio.length <= max) return limpio;
  return `${limpio.slice(0, max).trim()}...`;
}

function promptRevisionLaboratorio(
  tema: string,
  chunk: ChunkLaboratorio,
  contexto: ReadonlyArray<ChunkLaboratorio>,
  lab: LaboratorioDocente,
  idiomaSalida?: 'es' | 'en',
): string {
  const contextoAdicional = contexto.filter((c) => c.id !== chunk.id);
  return (
    `Tema: ${tema}\n` +
    instruccionIdiomaLaboratorio(idiomaSalida) +
    '\n' +
    `Chunk fuente, id ${chunk.id}:\n\n"""${chunk.texto}"""\n\n` +
    contextoComplementario(contextoAdicional) +
    `Borrador de laboratorio:\n${JSON.stringify(lab, null, 2)}\n\n` +
    'Revisa y corrige el borrador antes de publicarlo para un docente. Mantén el mismo esquema JSON. No añadas comentarios fuera del JSON.\n\n' +
    'Rubrica de revision obligatoria:\n' +
    '- Debe ser conceptualmente correcto; si un ejemplo, formula, conteo o algoritmo no es seguro, simplificalo o sustituyelo por uno canonico y verificable.\n' +
    '- Si el chunk fuente contiene una formulacion imprecisa, no la repitas como regla. Corrige la terminologia y convierte la imprecision en nota docente o comprobacion critica.\n' +
    '- Debe ser ejecutable en 60-120 minutos; no asignes 5 minutos a tareas que requieren implementar o depurar codigo.\n' +
    '- Debe ser autocontenido: no dependas de archivos, fichas, repositorios, graficos, validadores online o codigo externo no incluido. Queda prohibido decir "anexo", "plantilla proporcionada", "repositorio del curso", "/labs/..." o "esqueleto" si el contenido no aparece literalmente dentro del JSON. Si necesitas un recurso, incluyelo inline como texto copiables en materiales, instrucciones o solucionOrientativa.\n' +
    '- Debe incluir un enunciado para el alumnado: claro, directo, sin jerga interna, con datos de partida, tareas, restricciones, entregables y criterio de éxito. El alumno debe saber qué hacer antes de leer las actividades detalladas.\n' +
    '- Las actividades con revision por parejas/grupos deben tener protocolo de fallback para ausencias, numero impar o trabajo individual.\n' +
    '- Cada actividad debe tener instrucciones accionables y un entregable evaluable.\n' +
    '- La solucion debe incluir resultado esperado, comprobacion concreta y errores habituales que el docente pueda detectar.\n' +
    '- La cita debe conservar chunkId exacto y fragmentoLiteral copiado literalmente del chunk.\n\n' +
    'Guardarrailes conceptuales frecuentes en esta asignatura:\n' +
    '- IA/agentes: McCarthy define el campo de estudio; no afirmes que todo sistema de IA sea un agente inteligente. Distingue sistema de IA y agente que percibe/actua. La definicion con percepcion, accion y medida de rendimiento es la formulacion de agente de Russell y Norvig; no se la atribuyas a McCarthy 1956. Si usas tarjetas historicas, lista ejemplos concretos dentro del laboratorio. Si clasificas ChatGPT sin herramientas, marca actuacion parcial o no completa y mantén el mismo criterio en actividades, rubrica y solucion. En Deep Blue, el operador humano no es sensor/efector autonomo del sistema: explicalo como actuacion mediada o indirecta. Si pides convertir un sistema en agente, la mejora debe ser sensor, modelo interno o efector, no un mecanismo de aprendizaje no solicitado. Incluye criterios temporales si la actividad requiere hoja compartida o dinamica en tiempo real.\n' +
    '- Busqueda: si se mejora el coste de un nodo, usa frontera/open set o reinsercion controlada; no enseñes reexpansion recursiva del subarbol como tecnica estandar. En coste uniforme con costes no negativos y cola de prioridad correcta, un camino mas barato a un nodo en frontera se actualiza antes de expandirlo; no afirmes que sus sucesores ya cerrados o expandidos deban regenerarse en ese ejemplo. No propongas como actividad principal una variante incorrecta "sin reinsercion" que deje sucesores obsoletos: distrae y enseña una patologia. Si necesitas mostrar el fallo, etiquetalo como implementacion defectuosa y mantenlo fuera de la solucion central. Si usas heapq, enseña explicitamente lazy deletion (entrada obsoleta con mejor coste actual en mapa) o usa una estructura con decrease-key; incluye el snippet de la cola o pseudocodigo, no dependas de archivo externo busqueda_errores.py. Incluye el grafo completo inline con costes y el resultado esperado. Define "nodo expandido" como nodo extraido de la cola, no solo encolado. En empates de heapq usa contador monotono para desempate estable. Si hablas de un bug, proporciona el grafo completo y el orden de extraccion. b^d es cota teorica del arbol sin poda, no numero de estados unicos.\n' +
    '- SAT/CSP: verifica conteos de clausulas y consistencia de grafos; no dejes ejemplos donde la propia solucion diga que el docente debe inventar otra instancia. En coloreado con restricciones binarias de desigualdad, AC-3 sobre un triangulo con 2 colores puede terminar sin dominio vacio aunque no exista solucion global: no pidas que AC-3 detecte dominio vacio en ese caso. Si quieres mostrar limitacion, dilo explicitamente y usa backtracking o consistencia de orden superior/clique, no prometas que PC-2 siempre detecta K4. No titules ni describas una actividad como "con eliminaciones reales" si la solucion no muestra eliminaciones. Para laboratorio principal de AC-3 usa UNA instancia oficial durante todo el laboratorio, por ejemplo grafo A-B, A-C, B-C, C-D, D-E con dominios A={R}, B={R,V}, C={R,V,A}, D={R,V,A}, E={R,V,A}. En AC-3 el arco Xi->Xj elimina valores de Xi, por tanto en esa instancia B->A elimina R de B, C->A elimina R de C, C->B elimina V de C y D->C elimina A de D; no escribas A->B elimina de B. No debe quedar dominio vacio y existe solucion global; si despues muestras K4, hazlo como extension separada de incompletitud global. K4 requiere 4 colores porque contiene una clique de tamaño 4 (numero cromatico de K4 = 4), no por el teorema de los cuatro colores de mapas planares. Incluye un esquema visual ASCII o lista de aristas antes de pedir la formalizacion. Aclara que una conclusion negativa ("AC-3 no elimina nada/no detecta") puede ser correcta y evaluable. Si usas consistencia de camino, explica que opera sobre pares de variables y una tercera variable intermedia, no sobre caminos graficos informales, y no afirmes que resuelve por si sola toda inconsistencia global de K4 con 3 colores. Declara explicitamente dominios y aristas en cada actividad; incluye pseudocodigo si pides forward checking. Evita laboratorios con variantes que dejen una parte de la rubrica sin aplicar: si hay Instancia A y B, especifica que entregables y criterios corresponden a cada una. Para laboratorios SAT/CSP con implementacion, mantén 90-100 minutos, proporciona esqueleto de codigo o pseudocodigo, y no cambies entre 2, 3 y 4 colores salvo que cada cambio tenga una finalidad pedagogica explicita y coherente.\n' +
    '- PDDL: especifica precondiciones y efectos negativos completos; usa el mundo de bloques clasico con pickup, putdown, stack y unstack salvo que declares claramente una version restringida a estados iniciales con todos los bloques en mesa. Incluye inline un dominio PDDL minimo y un problem.pddl minimo; no references plantilla externa. Define putdown siempre con precondicion (holding ?x) y efectos (ontable ?x), (clear ?x), (handempty), (not (holding ?x)). En stack ?x ?y, el efecto positivo (clear ?x) es discutible mientras se sostiene ?x; usa efectos canonicos: (not (holding ?x)), (not (clear ?y)), (clear ?x), (handempty), (on ?x ?y), aclarando que clear ?x significa que no hay bloque encima tras depositarlo. Si el objetivo es (on A B) y (on B C) desde todos en mesa, un plan correcto es pickup B, stack B C, pickup A, stack A B; no propongas pickup B despues de stack A B. Si pides comentar el chunk, incluye el fragmento necesario en el laboratorio. Si usas Fast Downward, da un comando ejecutable con --search, por ejemplo ./fast-downward.py domain.pddl problem.pddl --search "lazy_greedy([ff()])"; menciona version o comando probado y da fallback manual con el plan canonico y una tabla de estados, no un parser casero. No inventes planificador-minimal.py ni verificador-pddl.py con regex: esos scripts dan falsa confianza y no sustituyen a un planificador PDDL. Incluye checklist de diagnostico: parentesis, nombre de dominio, predicados no declarados, objetos, precondiciones y efectos negativos.\n' +
    '- Juegos/Nim/Tres en Raya: fija normal play o misere play y haz consistente terminal/utilidad; por defecto usa Nim normal play salvo que la distincion misere sea el objetivo explicito. En misere, donde pierde quien toma la ultima ficha, el estado vacio (0,0) es ganador para el jugador al que le toca mover porque el movimiento anterior ya perdio; no escribas V(0,0)=-1 para el jugador actual. No mezcles empate con estado no terminal. Incluye inline la clase/tupla de estado o pseudocodigo suficiente; no dependas de una plantilla externa. En Nim normal play, desde [1,3,5] la suma nim es 7 y la unica jugada que deja nim-sum 0 es cambiar 5 a 2, retirando 3; no inventes otra jugada optima. Si el minimax devuelve valor desde la perspectiva de MAX, el caso terminal state==0 depende del turno: si le toca a MAX devuelve -1 y si le toca a MIN devuelve +1; formula claramente "+1 cuando gana MAX, -1 cuando gana MIN". Para Nim con 10 fichas y acciones 1-3, los estados perdedores son multiplos de 4; no inventes conteos de nodos como si el arbol fuera ternario completo, porque las ramas terminan antes. Si pides conteo exacto, usa recurrencia T(0)=1, T(n)=1+T(n-1)+T(n-2)+T(n-3) cuando existan esas acciones; para n=10 y contando la raiz, T(10)=600. En Tres en Raya, 255.168 es el numero clasico de partidas/secuencias terminales legales, no posiciones unicas; posiciones de tablero alcanzables son unas 5.478 (765 si se factorizan simetrias). Para p casillas libres sin terminalidad anticipada, los nodos de llamada cumplen T(0)=1 y T(p)=1+p*T(p-1); por tanto T(1)=2, T(2)=5 y T(4)=65. En poda alfa-beta, cuenta solo llamadas realizadas; los hijos no llamados por la poda no se cuentan. Si ejecutas desde tablero vacio, fija timeout, limite de profundidad o instrumentacion de tiempo. Incluye orden de movimientos para mostrar mejor la poda y menciona simetrias solo como extension, no como requisito oculto.\n' +
    '- Aprendizaje supervisado: evita data leakage; calcula metricas train/test cuando hables de sobreajuste. Fija random_state y versiones si das valores numericos esperados. Si necesitas dataset sintetico, incluye el snippet completo de generacion inline con semilla y columnas; no lo mandes a un anexo. Si pides validacion cruzada, explica que cross_val_score entrena modelos nuevos por fold y no evalua el modelo ya ajustado. Si usas baseline de media, aclara si la media sale de y_train y la formula R2=1-MSE_modelo/MSE_baseline. En regresion manual, incluye sanity checks comparando coeficientes con sklearn y explica tolerancias numericas. Si comparas con polinomio, advierte que R2 de test puede bajar, subir ligeramente o incluso ser negativo segun seed; no prometas sobreajuste visible siempre. Si usas intervalos de prediccion, define Sxx=sum((x_i-media_x)^2), leverage y dependencias. Si pides Breusch-Pagan, incluye statsmodels en materiales o da alternativa local sin statsmodels.\n' +
    '- k-medias: ajusta tiempos a ejecucion real; no menciones silueta formal si no se calcula. Incluye el dataset completo inline como lista de puntos si se necesita. La inercia de k-medias es suma de distancias CUADRADAS a centroides, no suma de distancias euclideas. Usa un unico criterio de convergencia claro o explica la prioridad entre criterios. Si das dataset, centroides o inercias, comprueba todas las distancias y sumas. No afirmes que un punto ambiguo cambia de cluster sin verificarlo numericamente. Para el dataset [(1,1),(1,2),(2,1),(2,2),(5,4),(5,5),(6,4),(6,5),(8,1),(8,2),(9,1),(9,2),(4,3)] con centroides finales (1.5,1.5), (5.2,4.2), (8.5,1.5), la inercia total es 9.6, no 8.16; si no quieres depender de ese numero, pide al alumnado calcularlo y da una formula de comprobacion. Para el dataset [(2,3),(3,4),(5,5),(8,8),(9,9),(10,10),(3,8),(4,9)] con centroides iniciales (2,3) y (10,10), el punto (4,9) esta mas cerca de (10,10) que de (2,3), los centroides tras la primera asignacion son (3.25,5.0) y (7.75,9.0), y no (3.25,5.5) y (9,9).\n' +
    '- Redes neuronales: comprueba umbrales, pesos, indices y funcion de activacion. Trata el chunk con respeto: no digas que su uso biologico de "funcion" es un error, traducelo a terminos computacionales (arquitectura fija, pesos ajustables, funcion de activacion). Si el titulo promete puente biologico-computacional, incluye una mini comparacion con umbral/potencial de accion. Si usas matrices 5x7, escribe todas las matrices inline como arrays o filas de 0/1; no las mandes a un anexo. En una matriz 5x7 entendida como 5 columnas y 7 filas, aplanada por filas, la columna central usa indices 2,7,12,17,22,27,32; si usas 7 columnas y 5 filas, dilo explicitamente. Una neurona que pretende AND necesita umbral mayor que cada entrada individual y menor o igual que la suma conjunta (por ejemplo pesos 1,1 y umbral 1.5 funciona para entradas binarias). No llames aprendizaje automatico a un ajuste manual de pesos: llamalo experimento didactico de pesos o implementa regla de perceptron real con tasa de aprendizaje, error y actualizacion usando sesgo b para evitar signos ambiguos. Si haces clasificacion multiclase, no aceptes salidas ambiguas como correctas; define antes una regla de desempate/prioridad evaluable o diseña detectores/umbrales que separen clases. Si defines detectores por posiciones de pixeles, explica los rangos exactos y no cuentes posiciones excluidas en la solucion. No digas "S_I tambien activo pero aceptado" como solucion final. Incluye al menos un caso 4/5 o 4/7 pixeles activados para discutir margen del umbral. Haz obligatoria una visualizacion de heatmap de pesos si el laboratorio habla de reconocimiento visual. No describas un peso 0 como conexion excitadora. No afirmes accuracy aleatoria del 25% si la arquitectura sin entrenar no predice clases uniformemente; mide o evita el numero.\n' +
    '- URI/RDF: una URL es un tipo de URI (URL es subconjunto de URI). Esta prohibido definir URI vs URL por estabilidad temporal o tratarlas como categorias excluyentes. Si el chunk lo sugiere, corrigelo explicitamente. Si necesitas una hoja de dominio academico, incluye los datos ficticios completos inline. Los prefijos Turtle expanden a URI completas; usa validadores RDF/Turtle, no validadores HTML. Los fragmentos # y los parametros ? pueden ser URIs validas; discute hash vs slash o persistencia como decisiones de diseño, no como validez sintactica. No inventes propiedades dentro de vocabularios estandar: foaf:teaches y dc:teaches no son propiedades FOAF/DC canonicas. Para docencia usa una propiedad propia ex:imparte/ex:docenteDe documentada, o un vocabulario real elegido explicitamente; deja claro que riot/rdflib validan sintaxis Turtle, no la semantica de que una propiedad exista en FOAF. Si pides exactamente N triples, la solucion debe listar exactamente N triples y el validador/checklist debe comprobar el conteo; no digas que los triples extra no penalizan. No prometas un validador_turtle.py sin dependencias salvo que incluyas un parser real; prefiere rdflib con pip install rdflib, Apache Jena riot, o fallback online W3C/validator. Si usas prefixed names cuyo local name empieza por digito, aclara compatibilidad Turtle 1.1 o evita el caso con URI entre angulos. Usa HTTPS en patrones de URI salvo que la fuente exija HTTP. En ejemplos Turtle, no escribas ex:estudiante/2024-089 como prefixed name; usa <https://universidad.example/recurso/estudiante/2024-089> o @base con <estudiante/2024-089>. En Turtle usa comillas dobles para literales en ejemplos copiables; evita comillas simples. Da alternativa offline con rdflib o riot y fallback individual para actividades por parejas.\n' +
    '- Sistemas expertos: el encadenamiento hacia adelante evalua antecedentes sobre hechos actuales/derivados, no solo hechos iniciales; separa reglas deterministas de incertidumbre. Incluye inline la base de reglas minima, el caso de prueba y cualquier tabla rellenable; no referencias una plantilla o esqueleto externo. Si diseñas un checkpoint con hechos derivados, la solucion debe mostrar iteraciones reales: regla intermedia produce hecho derivado y otra regla lo consume. Define si la resolucion de conflictos por especificidad aplica dentro de la misma iteracion y si una conclusion previa puede sobrescribirse. Si usas factores de certeza, declara un modelo concreto y no lo mezcles: por ejemplo maximo simple para conclusiones alternativas o producto para propagar confianza, con justificacion. Incluye un ejemplo numerico completo de propagacion CF y especifica si las certezas se acumulan, se combinan o se reemplazan. No asignes 5 minutos por rol si el fallback individual debe reproducir una entrevista completa; reduce alcance o amplia tiempo. Para DSS con CSV, incluye snippet de carga y conteo condicional o proporciona tabla de frecuencias precalculada; no conviertas el laboratorio en parsing de datos.\n'
  );
}

function promptAuditoriaInternaLaboratorio(lab: LaboratorioDocente): string {
  return (
    'Audita este laboratorio como profesor exigente que lo usaria manana. ' +
    'Puntua 0-5: utilidadDocente, utilidadAlumno, correccionConceptual, ejecutabilidad, solucionEvaluable, especificidadTema. ' +
    'OK solo si todas las dimensiones >=4, no hay riesgo grave, la puntuacion global es al menos 90/100, el laboratorio es autocontenido y el enunciado permite al alumnado saber exactamente que hacer, con que datos, que entregar y como sera evaluado. REVISAR si alguna es 3, la puntuacion global queda por debajo de 90, hay mejoras importantes, falta claridad en el enunciado, o se mencionan anexos/plantillas/esqueletos/datasets/repositorios no incluidos literalmente en el JSON. KO si alguna <=2 o hay error conceptual grave. ' +
    'Devuelve SOLO JSON compacto y valido: ' +
    '{"veredicto":"OK|REVISAR|KO","puntuacion100":0,"scores":{"utilidadDocente":0,"utilidadAlumno":0,"correccionConceptual":0,"ejecutabilidad":0,"solucionEvaluable":0,"especificidadTema":0},"riesgos":["max 3 riesgos concretos"],"mejoras":["max 3 mejoras concretas"]}.\n\n' +
    `Laboratorio:\n${JSON.stringify(lab, null, 2)}`
  );
}

function promptReparacionLaboratorio(
  tema: string,
  chunk: ChunkLaboratorio,
  contexto: ReadonlyArray<ChunkLaboratorio>,
  lab: LaboratorioDocente,
  feedback: JuicioCalidadLaboratorio,
  idiomaSalida?: 'es' | 'en',
): string {
  const contextoAdicional = contexto.filter((c) => c.id !== chunk.id);
  return (
    `Tema: ${tema}\n` +
    instruccionIdiomaLaboratorio(idiomaSalida) +
    '\n' +
    `Chunk fuente, id ${chunk.id}:\n\n"""${chunk.texto}"""\n\n` +
    contextoComplementario(contextoAdicional) +
    `Laboratorio a reparar:\n${JSON.stringify(lab, null, 2)}\n\n` +
    `Auditoria recibida: ${JSON.stringify(feedback, null, 2)}\n\n` +
    'Repara el laboratorio para que sea OK sobresaliente (al menos 90/100) segun la auditoria, no solo para que parezca mas largo. Mantén el mismo esquema JSON y la cita exacta al chunk. Devuelve solo JSON valido.\n\n' +
    'Reglas de reparacion:\n' +
    '- Corrige cualquier error conceptual aunque venga del chunk; si el chunk es impreciso, conviertelo en nota critica docente.\n' +
    '- Elimina contradicciones internas en solucion, actividades y criterios.\n' +
    '- Si hay algoritmos o trazas, usa un ejemplo pequeño y completamente verificable. No incluyas una traza dudosa.\n' +
    '- El laboratorio debe ser autocontenido. Elimina referencias a anexos, plantillas, esqueletos, repositorios, PDFs, datasets, hojas proporcionadas o casos de prueba no incluidos. Si una actividad necesita ese material, escribe el material completo inline en el propio JSON.\n' +
    '- Añade o reescribe enunciado para el alumnado: debe explicar el problema en lenguaje directo, los datos de partida, las tareas a realizar, las restricciones, los entregables y que cuenta como entrega valida.\n' +
    '- Revisa con lupa las reglas especificas de IA/agentes, busqueda con frontera, AC-3, PDDL, juegos/minimax, regresion, k-medias, redes neuronales, RDF/Turtle y sistemas expertos: corrige indices, formulas, comandos, dependencias, duraciones, vocabularios y convenciones de conteo antes de responder.\n' +
    '- Atiende mejoras de sobresaliente: atribuye Russell y Norvig al modelo percepcion-accion-rendimiento; define nodos expandidos y desempates heapq; separa AC-3 con eliminaciones reales de limitaciones K4; incluye checklist PDDL; fija timeout/orden de movimientos en juegos; añade sanity checks en regresion; diferencia ajuste manual de perceptron real; usa rdflib/riot para Turtle; y declara un modelo de factores de certeza con ejemplo numerico completo.\n' +
    '- En CSP/AC-3: no pidas un dominio vacio si la traza correcta no lo produce. Si AC-3 es incompleto para el caso, formula la actividad como demostracion de esa limitacion y detecta el fallo con busqueda o consistencia de camino. Si una actividad promete eliminaciones reales, la solucion debe mostrar exactamente esas eliminaciones; si no, cambia el titulo y la tarea para que diga "sin eliminaciones" o "limitacion de AC-3". Si usas K4, justifica que requiere 4 colores por ser clique de tamaño 4; no lo atribuyas al teorema de los cuatro colores. Mantén el laboratorio SAT/CSP en 90-100 minutos y evita progresiones confusas entre 2/3/4 colores.\n' +
    '- En busqueda/UCS/A*: no conviertas una actualizacion normal de un nodo en frontera en "regenerar descendientes ya generados/expandidos". En coste uniforme con costes no negativos, si D esta en frontera con coste 5 y aparece D con coste 4 antes de expandirse, se hace decrease-key/reinsercion/lazy deletion y punto. Evita variantes incorrectas con sucesores obsoletos como nucleo del laboratorio. Para hablar de reopen de cerrados usa A* con heuristica inconsistente y dilo explicitamente.\n' +
    '- En Nim/Minimax: no devuelvas siempre -1 en state==0 si afirmas que el valor es desde la perspectiva de MAX; en ese enfoque el terminal depende de si mueve MAX o MIN. Evita Nim misere salvo que sea imprescindible; si lo usas, recuerda que bajo "pierde quien toma la ultima ficha" el estado vacio es victoria para quien recibe el turno y derrota para quien acaba de mover. No uses 3280 nodos para state=10 con acciones 1-3: contando cada llamada y la raiz, el minimax puro recorre 600 nodos. Si no puedes garantizar el conteo exacto, pide al alumnado medirlo con su contador y da solo la recurrencia de comprobacion.\n' +
    '- En Tres en Raya/Minimax: no llames posiciones unicas a las 255.168 partidas terminales legales. Si hablas de estados unicos de tablero, usa unas 5.478 posiciones alcanzables; si hablas de arbol de llamadas desde tablero vacio, documenta la convencion de conteo y no mezcles nodos, partidas y posiciones.\n' +
    '- En k-medias: recalcula las asignaciones antes de escribir la solucion. Un punto no puede estar a la vez asignado al cluster central y ser incluido en el cluster izquierdo en la misma iteracion. No des inercias cerradas sin sumar las distancias cuadradas punto a punto; si detectas duda, convierte el numero en tarea de comprobacion con formula y tolerancia.\n' +
    '- En RDF/Turtle: no uses foaf:teaches ni dc:teaches como si fueran propiedades estandar. Si necesitas una relacion de docencia, define ex:imparte en el namespace propio o usa un vocabulario real y cita su URI. Recuerda que un parser RDF no comprueba que la propiedad exista en el vocabulario, solo que la sintaxis sea valida.\n' +
    '- Si la tarea no cabe en el tiempo, reduce alcance o sube duracion hasta maximo 120 minutos.\n' +
    '- Si hay dependencia de herramienta externa, da una alternativa local o de contingencia.\n' +
    '- La solucion orientativa debe servir para corregir: resultado esperado, comprobacion concreta y errores habituales.\n' +
    '- No uses formulaciones prohibidas ya señaladas por la auditoria.\n'
  );
}

function extraerJson(texto: string): unknown {
  let candidato = texto.trim();
  const matchBloque = candidato.match(/```(?:json)?\s*\n?([\s\S]*?)\n?```/);
  if (matchBloque?.[1] !== undefined) candidato = matchBloque[1].trim();
  if (!candidato.startsWith('{')) {
    const inicio = candidato.indexOf('{');
    const fin = candidato.lastIndexOf('}');
    if (inicio === -1 || fin <= inicio) {
      throw new ErrorTipado({
        codigo: CODIGOS_ERROR.GEN_LLM_JSON_INVALIDO,
        mensaje: 'El laboratorio no contiene un objeto JSON.',
      });
    }
    candidato = candidato.slice(inicio, fin + 1);
  }
  try {
    return JSON.parse(candidato);
  } catch (causa: unknown) {
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.GEN_LLM_JSON_INVALIDO,
      mensaje: 'El laboratorio no es JSON válido.',
      causa,
    });
  }
}

function leerJuicioCalidad(raw: unknown): JuicioCalidadLaboratorio {
  if (raw === null || typeof raw !== 'object') return juicioRevisar('auditoria-no-objeto');
  const obj = raw as Record<string, unknown>;
  const veredictoRaw = obj['veredicto'];
  const veredicto =
    veredictoRaw === 'OK' || veredictoRaw === 'REVISAR' || veredictoRaw === 'KO'
      ? veredictoRaw
      : 'REVISAR';
  const puntuacionRaw = obj['puntuacion100'];
  return {
    veredicto,
    puntuacion100:
      typeof puntuacionRaw === 'number' && Number.isFinite(puntuacionRaw)
        ? Math.round(puntuacionRaw)
        : 0,
    riesgos: leerStringsOpcionales(obj, 'riesgos'),
    mejoras: leerStringsOpcionales(obj, 'mejoras'),
  };
}

function juicioRevisar(motivo: string): JuicioCalidadLaboratorio {
  return {
    veredicto: 'REVISAR',
    puntuacion100: 0,
    riesgos: [motivo],
    mejoras: ['Reparar laboratorio con criterios docentes estrictos.'],
  };
}

function validarLaboratorio(
  raw: unknown,
  tema: string,
  chunk: ChunkLaboratorio,
): LaboratorioDocente {
  if (raw === null || typeof raw !== 'object') throw laboratorioInvalido('raiz-no-objeto');
  const obj = raw as Record<string, unknown>;
  const cita = leerObjeto(obj, 'cita');
  const fragmentoModelo = leerString(cita, 'fragmentoLiteral');
  const fragmentoLiteral = chunk.texto.includes(fragmentoModelo)
    ? fragmentoModelo
    : repararFragmentoPorTokens(chunk.texto, fragmentoModelo);
  const fragmentoFinal = fragmentoLiteral ?? fragmentoReferenciaChunk(chunk.texto);
  const actividades = leerArray(obj, 'actividades').map((a) => {
    if (a === null || typeof a !== 'object') throw laboratorioInvalido('actividad-no-objeto');
    const act = a as Record<string, unknown>;
    return {
      titulo: leerString(act, 'titulo'),
      duracionMin: leerNumero(act, 'duracionMin'),
      instrucciones: leerString(act, 'instrucciones'),
      entregable: leerString(act, 'entregable'),
    };
  });
  if (actividades.length < 1) throw laboratorioInvalido('sin-actividades');
  const evaluacion = leerObjeto(obj, 'evaluacion');
  const enunciado = leerStringOpcional(obj, 'enunciado');
  const lab: LaboratorioDocente = {
    id: slug(leerString(obj, 'id')),
    tema,
    titulo: leerString(obj, 'titulo'),
    duracionMin: leerNumero(obj, 'duracionMin'),
    ...(enunciado !== undefined ? { enunciado } : {}),
    objetivos: leerStrings(obj, 'objetivos', 3),
    requisitos: leerStrings(obj, 'requisitos', 1),
    materiales: leerStrings(obj, 'materiales', 1),
    preparacionDocente: leerStrings(obj, 'preparacionDocente', 1),
    actividades,
    evaluacion: { criterios: leerStrings(evaluacion, 'criterios', 3) },
    solucionOrientativa: leerString(obj, 'solucionOrientativa'),
    cita: {
      chunkId: chunk.id,
      fragmentoLiteral: fragmentoFinal,
      fuente: referenciaExactaChunk(chunk),
    },
    contextoFuente: {
      chunkId: chunk.id,
      texto: chunk.texto,
      ...(chunk.temaSugerido !== undefined ? { temaSugerido: chunk.temaSugerido } : {}),
      ...(chunk.temaVinculado !== undefined ? { temaVinculado: chunk.temaVinculado } : {}),
      ...(chunk.fuenteTitulo !== undefined ? { fuenteTitulo: chunk.fuenteTitulo } : {}),
      ...(chunk.fuenteRuta !== undefined ? { fuenteRuta: chunk.fuenteRuta } : {}),
      ...(chunk.pagina !== undefined ? { pagina: chunk.pagina } : {}),
      ...(chunk.parrafoInicio !== undefined ? { parrafoInicio: chunk.parrafoInicio } : {}),
      ...(chunk.parrafoFin !== undefined ? { parrafoFin: chunk.parrafoFin } : {}),
      ...(chunk.bloquePagina !== undefined ? { bloquePagina: chunk.bloquePagina } : {}),
      ...(chunk.bloquesPagina !== undefined ? { bloquesPagina: chunk.bloquesPagina } : {}),
    },
  };
  return normalizarLaboratorioDocente(lab);
}

function normalizarLaboratorioDocente(lab: LaboratorioDocente): LaboratorioDocente {
  const enunciadoCrudo = lab.enunciado?.trim();
  const enunciado =
    enunciadoCrudo !== undefined && !enunciadoTextoDebil(enunciadoCrudo)
      ? enunciadoCrudo
      : construirEnunciadoAlumno(lab);
  return {
    ...lab,
    titulo: normalizarTextoDocente(lab.titulo),
    enunciado: normalizarTextoDocente(enunciado),
    objetivos: lab.objetivos.map(normalizarTextoDocente),
    requisitos: lab.requisitos.map(normalizarTextoDocente),
    materiales: lab.materiales.map(normalizarTextoDocente),
    preparacionDocente: lab.preparacionDocente.map(normalizarTextoDocente),
    actividades: lab.actividades.map((act, indice) => ({
      ...act,
      titulo: normalizarTextoDocente(
        tituloActividadConNivel(act.titulo, indice, lab.actividades.length),
      ),
      instrucciones: normalizarTextoDocente(act.instrucciones),
      entregable: normalizarTextoDocente(act.entregable),
    })),
    evaluacion: {
      criterios: lab.evaluacion.criterios.map(normalizarTextoDocente),
    },
    solucionOrientativa: normalizarTextoDocente(lab.solucionOrientativa),
  };
}

function tituloActividadConNivel(titulo: string, indice: number, total: number): string {
  if (/\bnivel\s+(?:b[aá]sico|intermedio|reto|dif[ií]cil|medio|f[aá]cil)\b/iu.test(titulo)) {
    return titulo;
  }
  const faciles = total >= 3 ? Math.max(1, Math.floor(total * 0.3)) : 0;
  const medios = total >= 3 ? Math.max(1, Math.floor(total * 0.3)) : 0;
  const nivel =
    total < 3
      ? 'Nivel medio universitario'
      : indice < faciles
        ? 'Nivel básico universitario'
        : indice < faciles + medios
          ? 'Nivel intermedio universitario'
          : 'Nivel reto universitario';
  return `${nivel}: ${titulo}`;
}

function normalizarTextoDocente(texto: string): string {
  return texto
    .replace(/\b(este|el)(?:\s+mismo)?\s+JSON\b/giu, (match) => {
      const articulo = match.trim().split(/\s+/u)[0]?.toLowerCase();
      const reemplazo = articulo === 'el' ? 'el laboratorio' : 'este laboratorio';
      return /^[A-ZÁÉÍÓÚÑ]/u.test(match) ? capitalizarPrimera(reemplazo) : reemplazo;
    })
    .replace(/\bchunk\s+fuente\b/giu, 'fragmento fuente')
    .replace(/\bchunk\s+citado\b/giu, 'fragmento citado')
    .replace(/\bchunk\s+principal\b/giu, 'fragmento principal')
    .replace(/\bchunks\b/giu, 'fragmentos del temario')
    .replace(/\bchunk\b/giu, 'fragmento del temario')
    .replace(/\bsrc_[a-z0-9_:-]+\b/giu, 'referencia técnica interna');
}

function construirEnunciadoAlumno(lab: LaboratorioDocente): string {
  const titulo = limpiarFraseEnunciado(lab.titulo);
  const materiales = resumirListaEnunciado(lab.materiales, 4);
  const tareas = lab.actividades
    .slice(0, 5)
    .map((act, indice) => `${String(indice + 1)}. ${limpiarFraseEnunciado(act.titulo)}`)
    .join('; ');
  const entregables = lab.actividades
    .map((act) => limpiarFraseEnunciado(act.entregable))
    .filter((e) => e.length > 0)
    .join('; ');
  const criterios = resumirListaEnunciado(lab.evaluacion.criterios, 3);
  const fuente = lab.cita.fuente.trim();
  return [
    `En este laboratorio trabajarás ${lab.tema} mediante la práctica "${titulo}". Vas a producir una entrega autocontenida: datos usados, decisiones intermedias, resultado final y una justificación que el docente pueda comprobar con el temario.`,
    `Punto de partida: utiliza los materiales incluidos (${materiales}). Lee la referencia del temario señalada al final del documento antes de empezar, porque algunas decisiones deberán justificarse con vocabulario técnico y localización PDF, página y párrafo/bloque.`,
    `Qué debes hacer: ${tareas}. Sigue el orden de las actividades, anota los cálculos, clasificaciones, reglas, tablas o decisiones intermedias, y deja claro qué criterio usas en cada paso.`,
    `Entrega final: ${entregables}. Si trabajas en grupo, la entrega debe identificar las decisiones comunes y cualquier discrepancia relevante antes de la defensa o puesta en común.`,
    `Condiciones de validez: la respuesta debe ser autocontenida, legible y verificable; debe respetar los tiempos de la sesión (${String(lab.duracionMin)} minutos), usar correctamente los términos del tema y permitir revisar los criterios de evaluación (${criterios}). Referencia base: ${fuente}.`,
  ].join('\n\n');
}

function limpiarFraseEnunciado(texto: string): string {
  return texto
    .replace(/\s+/g, ' ')
    .replace(/[.;\s]+$/u, '')
    .trim();
}

function resumirListaEnunciado(valores: ReadonlyArray<string>, max: number): string {
  const limpios = valores
    .map(limpiarFraseEnunciado)
    .filter((v) => v.length > 0)
    .slice(0, max);
  if (limpios.length === 0) return 'los recursos incluidos en el laboratorio';
  return limpios.join('; ');
}

function capitalizarPrimera(texto: string): string {
  return `${texto.slice(0, 1).toUpperCase()}${texto.slice(1)}`;
}

function leerStringsOpcionales(obj: Record<string, unknown>, clave: string): ReadonlyArray<string> {
  const valor = obj[clave];
  if (!Array.isArray(valor)) return [];
  return valor.filter((v): v is string => typeof v === 'string' && v.trim().length > 0);
}

function leerStringOpcional(obj: Record<string, unknown>, clave: string): string | undefined {
  const valor = obj[clave];
  return typeof valor === 'string' && valor.trim().length > 0 ? valor.trim() : undefined;
}

function fragmentoReferenciaChunk(texto: string): string {
  const palabras = Array.from(
    texto.matchAll(/[\p{L}\p{N}][\p{L}\p{N},.;:()¿?¡!"«»'-]*/gu),
    (m) => ({
      texto: m[0] ?? '',
      inicio: m.index ?? 0,
      fin: (m.index ?? 0) + (m[0] ?? '').length,
    }),
  );
  const primera = palabras[0];
  const ultima = palabras[Math.min(15, palabras.length) - 1];
  if (primera === undefined || ultima === undefined) return texto.slice(0, 160).trim();
  return texto.slice(primera.inicio, ultima.fin).trim();
}

function leerObjeto(obj: Record<string, unknown>, clave: string): Record<string, unknown> {
  const valor = obj[clave];
  if (valor === null || typeof valor !== 'object' || Array.isArray(valor)) {
    throw laboratorioInvalido(`${clave}-no-objeto`);
  }
  return valor as Record<string, unknown>;
}

function leerString(obj: Record<string, unknown>, clave: string): string {
  const valor = obj[clave];
  if (typeof valor !== 'string' || valor.trim().length === 0) {
    throw laboratorioInvalido(`${clave}-no-string`);
  }
  return valor.trim();
}

function leerNumero(obj: Record<string, unknown>, clave: string): number {
  const valor = obj[clave];
  if (typeof valor !== 'number' || !Number.isFinite(valor)) {
    throw laboratorioInvalido(`${clave}-no-numero`);
  }
  return Math.round(valor);
}

function leerArray(obj: Record<string, unknown>, clave: string): ReadonlyArray<unknown> {
  const valor = obj[clave];
  if (!Array.isArray(valor)) throw laboratorioInvalido(`${clave}-no-array`);
  return valor;
}

function leerStrings(
  obj: Record<string, unknown>,
  clave: string,
  minimo: number,
): ReadonlyArray<string> {
  const valores = leerArray(obj, clave).filter((v): v is string => typeof v === 'string');
  if (valores.length < minimo) throw laboratorioInvalido(`${clave}-insuficientes`);
  return valores.map((v) => v.trim()).filter((v) => v.length > 0);
}

function laboratorioInvalido(motivo: string): ErrorTipado {
  return new ErrorTipado({
    codigo: CODIGOS_ERROR.GEN_LLM_JSON_INVALIDO,
    mensaje: 'El laboratorio no cumple el esquema esperado.',
    metadatos: { motivo },
  });
}

function motivoReintentoLaboratorio(causa: unknown): string {
  if (causa instanceof ErrorTipado) {
    const metadatos = causa.metadatos as Record<string, unknown> | undefined;
    const motivo = typeof metadatos?.['motivo'] === 'string' ? metadatos['motivo'] : causa.codigo;
    return String(motivo);
  }
  if (causa instanceof Error) return causa.constructor.name;
  return 'error-desconocido';
}

export function exportarLaboratorioMd(lab: LaboratorioDocente): string {
  const labNormalizado = normalizarLaboratorioDocente(lab);
  const out: string[] = [];
  out.push(`# ${labNormalizado.titulo}`);
  out.push('');
  out.push(
    `**Tema:** ${labNormalizado.tema}. **Duración:** ${String(labNormalizado.duracionMin)} min.`,
  );
  out.push('');
  out.push('## Enunciado para el alumnado');
  out.push('');
  out.push(labNormalizado.enunciado ?? construirEnunciadoAlumno(labNormalizado));
  out.push('');
  pushLista(out, 'Objetivos', labNormalizado.objetivos);
  pushLista(out, 'Requisitos', labNormalizado.requisitos);
  pushLista(out, 'Materiales', labNormalizado.materiales);
  pushLista(out, 'Preparación docente', labNormalizado.preparacionDocente);
  out.push('## Actividades');
  out.push('');
  for (const act of labNormalizado.actividades) {
    out.push(`### ${act.titulo} (${String(act.duracionMin)} min)`);
    out.push('');
    out.push(act.instrucciones);
    out.push('');
    out.push(`**Entregable:** ${act.entregable}`);
    out.push('');
  }
  pushLista(out, 'Criterios de evaluación', labNormalizado.evaluacion.criterios);
  out.push('## Solución orientativa');
  out.push('');
  out.push(labNormalizado.solucionOrientativa);
  out.push('');
  out.push(`> **Referencia del temario:** ${labNormalizado.cita.fuente}.`);
  out.push(`> Fragmento literal: "${labNormalizado.cita.fragmentoLiteral}"`);
  if (labNormalizado.contextoFuente !== undefined) {
    out.push('');
    out.push('## Fuente usada del temario');
    out.push('');
    if (labNormalizado.contextoFuente.fuenteTitulo !== undefined) {
      out.push(`**PDF/Tema:** ${labNormalizado.contextoFuente.fuenteTitulo}.`);
    }
    if (labNormalizado.contextoFuente.pagina !== undefined) {
      out.push(`**Página:** ${String(labNormalizado.contextoFuente.pagina)}.`);
    }
    const localizador = formatearLocalizadorParrafo(labNormalizado.contextoFuente);
    if (localizador !== undefined) out.push(`**Párrafo/bloque:** ${localizador}.`);
    out.push('');
    out.push('```text');
    out.push(labNormalizado.contextoFuente.texto);
    out.push('```');
  }
  return `${out.join('\n')}\n`;
}

export function auditarLaboratorios(
  laboratorios: ReadonlyArray<LaboratorioDocente>,
  esperado = laboratorios.length,
): AuditoriaLaboratorios {
  const filas = laboratorios.map(auditarLaboratorio);
  const ok = filas.filter((f) => f.estado === 'OK').length;
  const revisar = filas.filter((f) => f.estado === 'REVISAR').length;
  const ko = filas.filter((f) => f.estado === 'KO').length;
  const puntuacionMedia =
    filas.length === 0
      ? 0
      : Math.round(filas.reduce((acc, f) => acc + f.puntuacion, 0) / filas.length);
  return {
    resumen: {
      esperado,
      generado: laboratorios.length,
      ok,
      revisar,
      ko,
      puntuacionMedia,
      tokensEntrada: filas.reduce((acc, f) => acc + f.tokensEntrada, 0),
      tokensSalida: filas.reduce((acc, f) => acc + f.tokensSalida, 0),
    },
    filas,
  };
}

export function exportarAuditoriaLaboratoriosMd(auditoria: AuditoriaLaboratorios): string {
  const out = [
    '# Auditoria semantica de laboratorios',
    '',
    `Esperados: ${String(auditoria.resumen.esperado)}. Generados: ${String(auditoria.resumen.generado)}. OK: ${String(auditoria.resumen.ok)}. Revisar: ${String(auditoria.resumen.revisar)}. KO: ${String(auditoria.resumen.ko)}.`,
    `Puntuacion media: ${String(auditoria.resumen.puntuacionMedia)}/100. Tokens LLM: entrada ${String(auditoria.resumen.tokensEntrada)}, salida ${String(auditoria.resumen.tokensSalida)}.`,
    '',
    '| Tema | Estado | Puntuacion | Tokens | Intentos | Titulo | Issues |',
    '|---|---:|---:|---:|---:|---|---|',
  ];
  for (const fila of auditoria.filas) {
    out.push(
      `| ${fila.tema} | ${fila.estado} | ${String(fila.puntuacion)} | ${String(fila.tokensEntrada)}+${String(fila.tokensSalida)} | ${String(fila.intentos)} | ${escaparTablaMd(fila.titulo)} | ${escaparTablaMd(resumirIssues(fila.issues))} |`,
    );
  }
  out.push('');
  out.push('## Rubrica aplicada');
  out.push('');
  out.push('- Alineacion con temario: el laboratorio nace de conceptos concretos del tema.');
  out.push(
    '- Utilidad docente: preparacion, materiales y criterios permiten impartirlo sin rehacerlo.',
  );
  out.push('- Utilidad alumno: actividades y entregables son claros, graduales y evaluables.');
  out.push('- Ejecutabilidad: tiempos, requisitos y pasos encajan en una sesion real.');
  out.push('- Evaluacion y solucion: hay criterios, resultado esperado y comprobaciones.');
  out.push('- Especificidad: evita vaguedades y usa contenido tecnico propio del tema.');
  out.push('- Trazabilidad: cita, localizacion y telemetria tecnica estan presentes.');
  return `${out.join('\n')}\n`;
}

export function exportarLaboratoriosCompletosMd(
  laboratorios: ReadonlyArray<LaboratorioDocente>,
  titulo = 'Laboratorios por tema',
): string {
  const out = [`# ${titulo}`, '', exportarIndiceLaboratoriosMd(laboratorios).trim(), ''];
  for (const lab of laboratorios) {
    out.push('---', '', exportarLaboratorioMd(lab).trim(), '');
  }
  return `${out.join('\n')}\n`;
}

export function exportarIndiceLaboratoriosMd(
  laboratorios: ReadonlyArray<LaboratorioDocente>,
): string {
  const out = ['# Indice de laboratorios', '', `Laboratorios: ${String(laboratorios.length)}.`, ''];
  for (const lab of laboratorios) {
    const labNormalizado = normalizarLaboratorioDocente(lab);
    out.push(`- ${labNormalizado.tema}: ${labNormalizado.titulo}`);
  }
  return `${out.join('\n')}\n`;
}

function auditarLaboratorio(lab: LaboratorioDocente): FilaAuditoriaLaboratorio {
  const labNormalizado = normalizarLaboratorioDocente(lab);
  const issues: IssueAuditoriaLaboratorio[] = [];
  const sumaActividades = labNormalizado.actividades.reduce((acc, act) => acc + act.duracionMin, 0);
  pushIssue(issues, labNormalizado.duracionMin < 60 || labNormalizado.duracionMin > 120, {
    codigo: 'LAB_DURACION_FUERA_RANGO',
    severidad: 'alta',
    mensaje: 'La duracion debe quedar entre 60 y 120 minutos.',
  });
  pushIssue(issues, Math.abs(sumaActividades - labNormalizado.duracionMin) > 15, {
    codigo: 'LAB_TIEMPOS_NO_CUADRAN',
    severidad: 'media',
    mensaje: 'La suma de actividades se aleja demasiado de la duracion total.',
  });
  pushIssue(issues, labNormalizado.actividades.length < 3, {
    codigo: 'LAB_POCAS_ACTIVIDADES',
    severidad: 'alta',
    mensaje: 'Hay menos de tres actividades accionables.',
  });
  pushIssue(issues, labNormalizado.preparacionDocente.length < 2, {
    codigo: 'LAB_PREPARACION_DOCENTE_ESCASA',
    severidad: 'media',
    mensaje: 'La preparacion docente deberia tener al menos dos pasos.',
  });
  pushIssue(issues, labNormalizado.materiales.length < 2, {
    codigo: 'LAB_MATERIALES_ESCASOS',
    severidad: 'media',
    mensaje: 'Los materiales no bastan para preparar la sesion.',
  });
  pushIssue(issues, enunciadoAlumnoDebil(labNormalizado), {
    codigo: 'LAB_ENUNCIADO_ALUMNO_DEBIL',
    severidad: 'alta',
    mensaje:
      'Falta un enunciado claro para el alumnado con tarea, datos, entregables y condiciones de validez.',
  });
  pushIssue(issues, labNormalizado.evaluacion.criterios.length < 3, {
    codigo: 'LAB_EVALUACION_ESCASA',
    severidad: 'alta',
    mensaje: 'Faltan criterios de evaluacion suficientes.',
  });
  pushIssue(issues, labNormalizado.solucionOrientativa.length < 450, {
    codigo: 'LAB_SOLUCION_DEBIL',
    severidad: 'media',
    mensaje: 'La solucion orientativa es demasiado corta para guiar al docente.',
  });
  pushIssue(issues, !tieneEvidenciaVerificable(labNormalizado.solucionOrientativa), {
    codigo: 'LAB_SOLUCION_POCO_VERIFICABLE',
    severidad: 'media',
    mensaje: 'La solucion no contiene comprobaciones, resultados o ejemplos claros.',
  });
  pushIssue(issues, actividadDemasiadoVaga(labNormalizado), {
    codigo: 'LAB_ACTIVIDAD_VAGA',
    severidad: 'media',
    mensaje: 'Alguna actividad tiene instrucciones o entregable poco evaluable.',
  });
  pushIssue(issues, recursoExternoNoIncluido(labNormalizado), {
    codigo: 'LAB_RECURSO_EXTERNO_NO_INCLUIDO',
    severidad: 'alta',
    mensaje:
      'El laboratorio depende de anexos, plantillas, repositorios, datasets o esqueletos no incluidos en el propio documento.',
  });
  pushIssue(issues, tituloVago(labNormalizado.titulo), {
    codigo: 'LAB_TITULO_VAGO',
    severidad: 'baja',
    mensaje: 'El titulo no comunica una tarea docente concreta.',
  });
  pushIssue(issues, citaDebil(labNormalizado.cita), {
    codigo: 'LAB_CITA_DEBIL',
    severidad: 'alta',
    mensaje: 'La cita no incluye chunk y fragmento literal suficientes.',
  });
  pushIssue(issues, labNormalizado.telemetria === undefined, {
    codigo: 'LAB_TELEMETRIA_AUSENTE',
    severidad: 'baja',
    mensaje: 'Falta telemetria de tokens y modelo.',
  });
  pushIssue(issues, contradiccionAc3(labNormalizado), {
    codigo: 'LAB_CSP_AC3_CONTRADICTORIO',
    severidad: 'alta',
    mensaje:
      'El laboratorio promete eliminaciones/fallo de AC-3 pero la solucion indica que no ocurren.',
  });
  pushIssue(issues, contradiccionNim(labNormalizado), {
    codigo: 'LAB_NIM_MINIMAX_CONTRADICTORIO',
    severidad: 'alta',
    mensaje:
      'El laboratorio contiene un caso terminal o conteo de nodos de Nim/Minimax incoherente.',
  });
  pushIssue(issues, contradiccionKMedias(labNormalizado), {
    codigo: 'LAB_KMEDIAS_CONTRADICTORIO',
    severidad: 'alta',
    mensaje: 'El laboratorio contiene asignaciones o inercias contradictorias de k-medias.',
  });
  pushIssue(issues, contradiccionJuegos(labNormalizado), {
    codigo: 'LAB_JUEGOS_CONTEO_CONTRADICTORIO',
    severidad: 'alta',
    mensaje: 'El laboratorio mezcla partidas, nodos y posiciones unicas en juegos/minimax.',
  });
  pushIssue(issues, contradiccionRdf(labNormalizado), {
    codigo: 'LAB_RDF_INCONSISTENTE',
    severidad: 'alta',
    mensaje:
      'El laboratorio usa RDF/Turtle con vocabulario, conteo o reglas internas inconsistentes.',
  });
  pushIssue(issues, contradiccionRedes(labNormalizado), {
    codigo: 'LAB_REDES_APRENDIZAJE_MANUAL_CONFUSO',
    severidad: 'alta',
    mensaje:
      'El laboratorio de redes neuronales mezcla aprendizaje automatico con ajuste manual sin regla de perceptron o backpropagacion.',
  });
  pushIssue(issues, contradiccionExpertos(labNormalizado), {
    codigo: 'LAB_EXPERTOS_CF_AMBIGUO',
    severidad: 'alta',
    mensaje:
      'El laboratorio usa factores de certeza con un modelo de propagacion ambiguo o discutible.',
  });
  pushIssue(issues, contradiccionBusqueda(labNormalizado), {
    codigo: 'LAB_BUSQUEDA_REEXPANSION_ERRONEA',
    severidad: 'alta',
    mensaje:
      'El laboratorio presenta como necesaria una regeneracion de sucesores en coste uniforme que corresponde a una gestion incorrecta de la frontera.',
  });
  pushIssue(issues, contradiccionPddl(labNormalizado), {
    codigo: 'LAB_PDDL_PLAN_INVALIDO',
    severidad: 'alta',
    mensaje: 'El laboratorio contiene un plan de mundo de bloques con precondiciones incumplidas.',
  });
  const puntuaciones = puntuarLaboratorio(labNormalizado, issues);
  const puntuacion = Math.round(
    (Object.values(puntuaciones).reduce((acc, v) => acc + v, 0) / 35) * 100,
  );
  const altas = issues.filter((i) => i.severidad === 'alta').length;
  const medias = issues.filter((i) => i.severidad === 'media').length;
  const estado: EstadoAuditoriaLaboratorio =
    altas > 0 || puntuacion < 65 ? 'KO' : medias > 0 || puntuacion < 90 ? 'REVISAR' : 'OK';
  return {
    id: labNormalizado.id,
    tema: labNormalizado.tema,
    titulo: labNormalizado.titulo,
    estado,
    puntuacion,
    puntuaciones,
    issues,
    tokensEntrada: labNormalizado.telemetria?.tokensEntrada ?? 0,
    tokensSalida: labNormalizado.telemetria?.tokensSalida ?? 0,
    intentos: labNormalizado.telemetria?.intentos ?? 0,
  };
}

function puntuarLaboratorio(
  lab: LaboratorioDocente,
  issues: ReadonlyArray<IssueAuditoriaLaboratorio>,
): PuntuacionesAuditoriaLaboratorio {
  const sumaActividades = lab.actividades.reduce((acc, act) => acc + act.duracionMin, 0);
  return {
    alineacionTemario: puntuar([
      lab.tema.trim().length > 0,
      lab.cita.fuente.includes(lab.tema) || lab.cita.fuente.includes('Tema'),
      extraerTerminosClave(lab).length >= 8,
      lab.objetivos.length >= 3,
      lab.titulo.length >= 20,
    ]),
    utilidadDocente: puntuar([
      lab.preparacionDocente.length >= 2,
      lab.materiales.length >= 2,
      lab.evaluacion.criterios.length >= 3,
      lab.solucionOrientativa.length >= 450,
      issues.every((i) => i.codigo !== 'LAB_SOLUCION_POCO_VERIFICABLE'),
    ]),
    utilidadAlumno: puntuar([
      !enunciadoAlumnoDebil(lab),
      lab.actividades.length >= 3,
      lab.actividades.every((a) => a.instrucciones.length >= 90),
      lab.actividades.every((a) => a.entregable.length >= 25),
      !actividadDemasiadoVaga(lab),
    ]),
    ejecutabilidad: puntuar([
      lab.duracionMin >= 60 && lab.duracionMin <= 120,
      Math.abs(sumaActividades - lab.duracionMin) <= 15,
      lab.actividades.every((a) => a.duracionMin >= 5),
      lab.requisitos.length >= 1,
      lab.materiales.length >= 1,
    ]),
    evaluacionSolucion: puntuar([
      lab.evaluacion.criterios.length >= 3,
      lab.solucionOrientativa.length >= 450,
      tieneEvidenciaVerificable(lab.solucionOrientativa),
      lab.evaluacion.criterios.some((c) => /%|\bpuntos?\b|\bevidencia\b/iu.test(c)),
      lab.actividades.every((a) => a.entregable.length >= 25),
    ]),
    especificidad: puntuar([
      !tituloVago(lab.titulo),
      extraerTerminosClave(lab).length >= 10,
      lab.actividades.some((a) =>
        /\b(codigo|tabla|modelo|grafo|formula|algoritmo|base|uri|pddl)\b/iu.test(a.instrucciones),
      ),
      lab.solucionOrientativa.length >= 450,
      lab.actividades.every(
        (a) => !/discute libremente|reflexiona libremente|puesta en comun/iu.test(a.instrucciones),
      ),
    ]),
    trazabilidad: puntuar([
      lab.cita.chunkId.length > 0,
      contarPalabras(lab.cita.fragmentoLiteral) >= 5,
      lab.cita.fuente.length > 0,
      (lab.telemetria?.tokensEntrada ?? 0) > 0,
      (lab.telemetria?.tokensSalida ?? 0) > 0,
    ]),
  };
}

function puntuar(condiciones: ReadonlyArray<boolean>): number {
  return condiciones.reduce((acc, ok) => acc + (ok ? 1 : 0), 0);
}

function pushIssue(
  issues: IssueAuditoriaLaboratorio[],
  condicion: boolean,
  issue: IssueAuditoriaLaboratorio,
): void {
  if (condicion) issues.push(issue);
}

function actividadDemasiadoVaga(lab: LaboratorioDocente): boolean {
  return lab.actividades.some((act) => {
    const entregable = act.entregable.trim();
    return (
      act.instrucciones.length < 90 ||
      entregable.length < 25 ||
      /^(reflexion|debate|puesta en comun|comentario)$/iu.test(entregable)
    );
  });
}

function enunciadoAlumnoDebil(lab: LaboratorioDocente): boolean {
  return enunciadoTextoDebil(lab.enunciado ?? '');
}

function enunciadoTextoDebil(texto: string): boolean {
  const enunciado = texto.trim();
  if (enunciado.length < 450) return true;
  const tieneTarea = /\b(tarea|debes|vas a|qué debes hacer|que debes hacer|consiste en)\b/iu.test(
    enunciado,
  );
  const tieneDatos =
    /\b(datos|materiales|punto de partida|caso|tabla|grafo|reglas|dataset)\b/iu.test(enunciado);
  const tieneEntrega = /\b(entrega|entregable|informe|tabla|código|codigo|ficha|traza)\b/iu.test(
    enunciado,
  );
  const tieneValidez =
    /\b(válid[ao]|validez|criterios?|evaluaci[oó]n|verificable|comprobable)\b/iu.test(enunciado);
  return !(tieneTarea && tieneDatos && tieneEntrega && tieneValidez);
}

function recursoExternoNoIncluido(lab: LaboratorioDocente): boolean {
  const texto = [
    ...lab.materiales,
    ...lab.preparacionDocente,
    ...lab.actividades.flatMap((a) => [a.titulo, a.instrucciones, a.entregable]),
    lab.solucionOrientativa,
  ].join(' ');
  const referenciaExterna =
    /\b(anexo|repositorio\s+del\s+curso|\/labs\/|plantilla\s+(?:proporcionada|incluida|pre-?rellena)|esqueleto\s+(?:de\s+)?(?:c[oó]digo|motor|python)|hoja\s+de\s+trabajo\s+(?:proporcionada|adjunta|externa|aparte|del\s+anexo)|dataset\s+(?:externo|del\s+anexo)|caso\s+de\s+prueba\s+del\s+docente|matrices\s+del\s+anexo|materialActividad\d+|este\s+JSON)\b/iu.test(
      texto,
    );
  if (!referenciaExterna) return false;
  const indicaInline =
    /\b(en\s+el\s+propio\s+laboratorio|incluid[ao]\s+literalmente|a\s+continuaci[oó]n|copiables?|inline|snippet\s+inline|tabla\s+inline|datos\s+inline)\b/iu.test(
      texto,
    );
  return !indicaInline;
}

function tituloVago(titulo: string): boolean {
  return titulo.length < 20 || /^(laboratorio|practica|actividad)(\s+\w+){0,3}$/iu.test(titulo);
}

function citaDebil(cita: CitaLaboratorio): boolean {
  return (
    cita.chunkId.trim().length === 0 ||
    cita.fuente.trim().length === 0 ||
    contarPalabras(cita.fragmentoLiteral) < 5
  );
}

function contradiccionAc3(lab: LaboratorioDocente): boolean {
  const textoActividades = lab.actividades.map((a) => `${a.titulo} ${a.instrucciones}`).join(' ');
  if (!/AC-?3|arco-?consistencia/iu.test(textoActividades)) return false;
  const textoCompleto = `${textoActividades} ${lab.solucionOrientativa}`;
  const separaInstancias =
    /instancia\s+A[^.]{0,140}eliminaciones/iu.test(textoCompleto) &&
    /instancia\s+B[^.]{0,180}(sin eliminaciones|no detecta|limitaci[oó]n)/iu.test(textoCompleto);
  if (separaInstancias) return false;
  const separaOficialK4 =
    /instancia\s+oficial[\s\S]{0,1200}(eliminaciones|elimina|dominios\s+finales)/iu.test(
      textoCompleto,
    ) &&
    /K[₄4][\s\S]{0,1200}(no\s+elimina|no\s+vac[ií]a|no\s+detecta|limitaci[oó]n)/iu.test(
      textoCompleto,
    );
  if (separaOficialK4) return false;
  const limitacionK4Explicita =
    /K[₄4]/iu.test(textoCompleto) &&
    /AC-?3[^.]{0,180}(no vac[ií]a|dominios intactos|no detecta)/iu.test(textoCompleto) &&
    /incomplet[ao]|consistencia global|orden superior/iu.test(textoCompleto);
  if (limitacionK4Explicita) return false;
  const prometeEliminacion =
    /eliminaciones reales|dominio vac[ií]o|producir[aá] dominio|detecta inconsistencia|debe producir/iu.test(
      textoActividades,
    );
  const solucionNiega =
    /ninguna eliminaci[oó]n|sin eliminaci[oó]n|no elimina ning[uú]n|no produce dominio vac[ií]o/iu.test(
      lab.solucionOrientativa,
    );
  const orientacionAc3Incorrecta =
    /A\s*(?:->|→)\s*B[^.]{0,140}elimina[^.]{0,80}(?:de\s+)?B|A\s*(?:->|→)\s*C[^.]{0,140}elimina[^.]{0,80}(?:de\s+)?C/iu.test(
      textoCompleto,
    );
  const pc2DetectaK4 =
    /K[₄4][\s\S]{0,900}(?:PC-?2|consistencia\s+de\s+camino)[^.]{0,180}(?:detecta|detectar[ií]a|elimina|vac[ií]a)/iu.test(
      textoCompleto,
    ) &&
    !/K[₄4][\s\S]{0,900}(?:PC-?2|consistencia\s+de\s+camino)[^.]{0,80}no\s+(?:detecta|elimina|vac[ií]a)/iu.test(
      textoCompleto,
    );
  return (prometeEliminacion && solucionNiega) || orientacionAc3Incorrecta || pc2DetectaK4;
}

function contradiccionNim(lab: LaboratorioDocente): boolean {
  const texto = [
    lab.titulo,
    ...lab.objetivos,
    ...lab.actividades.flatMap((a) => [a.titulo, a.instrucciones, a.entregable]),
    lab.solucionOrientativa,
  ].join(' ');
  if (!/\b(Nim|minimax|alfa-?beta|alpha-?beta)\b/iu.test(texto)) return false;
  const valorMax = /perspectiva de MAX|jugador MAX|para MAX|MAX\)/iu.test(texto);
  const terminalSiempreMenosUno =
    /state\s*={0,2}\s*0[^.]{0,80}retorn[ae]?\s*-?1|retorn[ae]?\s*-?1[^.]{0,80}state\s*={0,2}\s*0/iu.test(
      texto,
    );
  const conteoTernarioCompleto = /\b3280\b|1\s*\+\s*3\s*\+\s*9\s*\+\s*27/iu.test(texto);
  const misere = /\bmis[eè]re|misère|pierde\s+quien\s+(?:realiza|toma)\s+(?:el\s+)?[uú]ltim/iu.test(
    texto,
  );
  const terminalMisereInvertido =
    /\(0\s*,\s*0\)[^.]{0,180}(?:jugador\s+actual\s+no\s+puede\s+mover,\s+ha\s+perdido|quien\s+recibe[^.]{0,80}pierde|V\s*\(\s*0\s*,\s*0\s*\)\s*=\s*-1)/iu.test(
      texto,
    ) || /V\s*\(\s*0\s*,\s*0\s*\)\s*=\s*-1[^.]{0,180}(?:mis[eè]re|misère)/iu.test(texto);
  return (
    (valorMax && terminalSiempreMenosUno) ||
    conteoTernarioCompleto ||
    (misere && terminalMisereInvertido)
  );
}

function contradiccionKMedias(lab: LaboratorioDocente): boolean {
  const texto = [
    lab.titulo,
    ...lab.objetivos,
    ...lab.actividades.flatMap((a) => [a.titulo, a.instrucciones, a.entregable]),
    lab.solucionOrientativa,
  ].join(' ');
  if (!/\b(k-medias|kmeans|k-means|centroide|Voronoi|inercia)\b/iu.test(texto)) return false;
  const ambiguoCentral = /punto\s+\(4,3\)[^.]{0,140}(central|cluster\s+1)/iu.test(texto);
  const ambiguoIzquierdo =
    /cluster\s+0[^.]{0,160}(incluyendo|incluye)[^.]{0,80}(ambiguo|\(4,3\))|ambiguo[^.]{0,120}cluster\s+izquierdo/iu.test(
      texto,
    );
  const inerciaIncorrectaConDataset =
    /\(1,1\).+\(9,2\).+\(4,3\)/isu.test(texto) &&
    /inercia\s+total\s+k\s*=\s*3[^.]{0,40}(8[,.]16|10[,.]16)/iu.test(texto);
  const datasetVoronoiOcho =
    /\(2,3\).+\(3,4\).+\(5,5\).+\(8,8\).+\(9,9\).+\(10,10\).+\(3,8\).+\(4,9\)/isu.test(texto);
  const asignacionOriginalOchoIncorrecta =
    /(?:iteraci[oó]n\s*0|primera\s+asignaci[oó]n|centroides\s+iniciales)[^\n.]{0,220}\(4,9\)[^\n.]{0,140}asign[ao]\s+(?:a\s+|al\s+)?(?:C[₁1]\b|cluster\s+1|cluster\s+izquierdo)/iu.test(
      texto,
    );
  const resultadoOchoIncorrecto =
    /C[₁1]\s*=\s*\{[^\n}]*\(4,9\)|\(\s*3[,.]25\s*,\s*5[,.]5\s*\)|\b36[,.]5625\b/iu.test(texto);
  return (
    (ambiguoCentral && ambiguoIzquierdo) ||
    inerciaIncorrectaConDataset ||
    (datasetVoronoiOcho && (asignacionOriginalOchoIncorrecta || resultadoOchoIncorrecto))
  );
}

function contradiccionJuegos(lab: LaboratorioDocente): boolean {
  const texto = [
    lab.titulo,
    ...lab.objetivos,
    ...lab.actividades.flatMap((a) => [a.titulo, a.instrucciones, a.entregable]),
    lab.solucionOrientativa,
  ].join(' ');
  if (!/\b(Tres en Raya|tic-?tac-?toe|minimax|alfa-?beta|alpha-?beta)\b/iu.test(texto)) {
    return false;
  }
  return /255[.\s]?168[^.]{0,120}(posiciones\s+unicas|posiciones\s+únicas|estados\s+unicos|estados\s+únicos)/iu.test(
    texto,
  );
}

function contradiccionRdf(lab: LaboratorioDocente): boolean {
  const texto = [
    lab.titulo,
    ...lab.objetivos,
    ...lab.materiales,
    ...lab.preparacionDocente,
    ...lab.actividades.flatMap((a) => [a.titulo, a.instrucciones, a.entregable]),
    lab.solucionOrientativa,
  ].join(' ');
  if (!/\b(RDF|Turtle|URI|Web Semantica|Web Semántica|tripleta)\b/iu.test(texto)) return false;
  const validadorSinParser =
    /\bvalidador_turtle\.py\b/iu.test(texto) &&
    !/\b(rdflib|riot|jena|rapper|parser\s+RDF|Turtle\s+1\.1)\b/iu.test(texto);
  const pideOchoTriples = /\bexactamente\s+8\s+(?:l[ií]neas\s+de\s+)?triples\b/iu.test(texto);
  const pideUnicoRdfType =
    /\b(?:un|ún|u)n?ico\s+triple\s+rdf:type\b/iu.test(texto) ||
    /\bexactamente\s+un\s+triple\s+rdf:type\b/iu.test(texto);
  const rdfTypeEnSolucion = lab.solucionOrientativa.match(/\brdf:type\b/giu)?.length ?? 0;
  const conteoRdfTypeContradictorio = pideOchoTriples && pideUnicoRdfType && rdfTypeEnSolucion >= 2;
  const triplesExtraNoPenalizan =
    pideOchoTriples &&
    /triples\s+adicionales[^.]{0,80}no\s+(?:suman\s+ni\s+restan|penalizan)/iu.test(texto);
  const ocurrencias = Array.from(texto.matchAll(/\b(?:foaf|dc):teaches\b/giu));
  return (
    validadorSinParser ||
    conteoRdfTypeContradictorio ||
    triplesExtraNoPenalizan ||
    ocurrencias.some((match) => {
      const inicio = Math.max(0, (match.index ?? 0) - 120);
      const fin = Math.min(texto.length, (match.index ?? 0) + 160);
      const contexto = texto.slice(inicio, fin);
      return !/\b(no|nunca|evita|evitar|error|incorrect[ao]|inventad[ao]s?|prohibid[ao]s?|can[oó]nicas)\b/iu.test(
        contexto,
      );
    })
  );
}

function contradiccionRedes(lab: LaboratorioDocente): boolean {
  const texto = [
    lab.titulo,
    ...lab.objetivos,
    ...lab.preparacionDocente,
    ...lab.actividades.flatMap((a) => [a.titulo, a.instrucciones, a.entregable]),
    lab.solucionOrientativa,
  ].join(' ');
  if (!/\b(red(?:es)? neuronal(?:es)?|perceptr[oó]n|neurona|backpropagation)\b/iu.test(texto)) {
    return false;
  }
  const aprendizajePrometido =
    /\b(aprendizaje\s+autom[aá]tico|aprendizaje\s+supervisado|entrenamiento|entrenar)\b/iu.test(
      texto,
    );
  const ajusteManual =
    /\b(ajuste\s+manual|pesos\s+manuales|modific(?:ar|ando)\s+pesos\s+a\s+mano|pesos\s+a\s+mano)\b/iu.test(
      texto,
    );
  const mencionaRegla =
    /\b(regla\s+del\s+perceptr[oó]n|tasa\s+de\s+aprendizaje|actualizaci[oó]n\s+de\s+pesos|w\s*(?:<-|=))\b/iu.test(
      texto,
    );
  const niegaRegla =
    /\b(no\s+se\s+aplica\s+regla|sin\s+regla|no\s+aplica[^.]{0,60}perceptr[oó]n)\b/iu.test(texto);
  const metodoNoNegado =
    /\b(backpropagation|gradiente)\b/iu.test(texto) &&
    !/\b(no|ni|sin)\b[^.]{0,60}\b(backpropagation|gradiente)\b/iu.test(texto);
  const reglaReal = metodoNoNegado || (mencionaRegla && !niegaRegla);
  const ambiguedadAceptada =
    /\bS_I\b[^.]{0,180}(?:tambi[eé]n\s+activ[ao]|ambig[üu]edad\s+aceptad[ao]|prioridad\s*:\s*S_[TL])/iu.test(
      texto,
    ) ||
    /ambig[üu]edad\s+aceptad[ao][^.]{0,180}(?:modelo\s+simple|did[aá]ctic[ao]|S_I)/iu.test(texto);
  return (aprendizajePrometido && ajusteManual && !reglaReal) || ambiguedadAceptada;
}

function contradiccionExpertos(lab: LaboratorioDocente): boolean {
  const texto = [
    lab.titulo,
    ...lab.objetivos,
    ...lab.preparacionDocente,
    ...lab.actividades.flatMap((a) => [a.titulo, a.instrucciones, a.entregable]),
    lab.solucionOrientativa,
  ].join(' ');
  if (
    !/\b(sistema\s+experto|encadenamiento|reglas?|factor(?:es)?\s+de\s+certeza|\bCF\b)\b/iu.test(
      texto,
    )
  ) {
    return false;
  }
  const usaCerteza = /\b(factor(?:es)?\s+de\s+certeza|\bCF\b|certeza)\b/iu.test(texto);
  const soloMinimo =
    /\b(min(?:imo)?|m[ií]nimo)\b/iu.test(texto) &&
    !/\b(producto|multiplic|combina|acumula|reemplaza|modelo\s+de\s+certeza|MYCIN)\b/iu.test(texto);
  return usaCerteza && soloMinimo;
}

function contradiccionBusqueda(lab: LaboratorioDocente): boolean {
  const texto = [
    lab.titulo,
    ...lab.objetivos,
    ...lab.preparacionDocente,
    ...lab.actividades.flatMap((a) => [a.titulo, a.instrucciones, a.entregable]),
    lab.solucionOrientativa,
  ].join(' ');
  if (!/\b(cost[e]? uniforme|uniform-cost|UCS|A\*)\b/iu.test(texto)) return false;
  const ucs = /\b(cost[e]? uniforme|uniform-cost|UCS)\b/iu.test(texto);
  const reexpansion =
    /regener(ar|aci[oó]n)\s+sucesores|descendientes\s+ya\s+generados|sucesores\s+ya\s+generados|reexpand(ir|ido)/iu.test(
      texto,
    );
  const sinMatiz =
    !/heur[ií]stica\s+inconsistente|costes?\s+negativos|implementaci[oó]n\s+defectuosa/iu.test(
      texto,
    );
  return ucs && reexpansion && sinMatiz;
}

function contradiccionPddl(lab: LaboratorioDocente): boolean {
  const texto = [
    lab.titulo,
    ...lab.objetivos,
    ...lab.actividades.flatMap((a) => [a.titulo, a.instrucciones, a.entregable]),
    lab.solucionOrientativa,
  ].join(' ');
  if (!/\b(PDDL|mundo de bloques|blocks world|pickup|stack)\b/iu.test(texto)) return false;
  const planInvalido =
    /pickup\s+A[^.]{0,80}stack\s+A\s+B[^.]{0,80}pickup\s+C[^.]{0,80}stack\s+B\s+C/iu.test(texto);
  const parserCasero =
    /\b(?:verificador-?pddl\.py|planificador-minimal\.py|diagn[oó]stico\s+sint[aá]ctico\s+b[aá]sico)\b/iu.test(
      texto,
    ) && !/\b(Fast\s+Downward|VAL\s+validator|planutils|unified-planning)\b/iu.test(texto);
  const conteoPlanIncoherente =
    /plan\s+verificado\s*\(\s*10\s+acciones\s*\)[^.]{0,260}unstack\s+A\s+B[^.]{0,260}stack\s+D\s+C/iu.test(
      texto,
    );
  return planInvalido || parserCasero || conteoPlanIncoherente;
}

function tieneEvidenciaVerificable(texto: string): boolean {
  return /\b(resultado|esperad[oa]|verific|comprueba|codigo|tabla|valor|formula|ejemplo|error)\b/iu.test(
    texto,
  );
}

function contarPalabras(texto: string): number {
  return Array.from(texto.matchAll(/[\p{L}\p{N}]+/gu)).length;
}

function extraerTerminosClave(lab: LaboratorioDocente): ReadonlyArray<string> {
  const texto = [
    lab.titulo,
    ...lab.objetivos,
    ...lab.actividades.flatMap((a) => [a.titulo, a.instrucciones, a.entregable]),
    lab.solucionOrientativa,
  ].join(' ');
  const stop = new Set([
    'para',
    'con',
    'del',
    'los',
    'las',
    'una',
    'unos',
    'unas',
    'que',
    'por',
    'como',
    'desde',
    'sobre',
    'debe',
    'deben',
    'tema',
    'laboratorio',
    'actividad',
  ]);
  const terminos = new Set<string>();
  for (const match of texto.matchAll(/[\p{L}\p{N}]{4,}/gu)) {
    const termino = (match[0] ?? '')
      .normalize('NFD')
      .replace(/\p{Diacritic}/gu, '')
      .toLocaleLowerCase('es');
    if (!stop.has(termino)) terminos.add(termino);
  }
  return [...terminos];
}

function resumirIssues(issues: ReadonlyArray<IssueAuditoriaLaboratorio>): string {
  if (issues.length === 0) return '-';
  return issues.map((i) => i.codigo).join(', ');
}

function escaparTablaMd(texto: string): string {
  return texto.replaceAll('|', '\\|').replace(/\s+/g, ' ').trim();
}

function pushLista(out: string[], titulo: string, valores: ReadonlyArray<string>): void {
  out.push(`## ${titulo}`);
  out.push('');
  for (const valor of valores) out.push(`- ${valor}`);
  out.push('');
}

function referenciaExactaChunk(chunk: ChunkLaboratorio): string {
  const partes: string[] = [];
  let tieneFuente = false;
  if (chunk.fuenteTitulo !== undefined && chunk.fuenteTitulo.trim().length > 0) {
    partes.push(`PDF/Tema: ${chunk.fuenteTitulo.trim()}`);
    tieneFuente = true;
  }
  const tema = chunk.temaVinculado?.trim() ?? chunk.temaSugerido?.trim();
  if (!tieneFuente && tema !== undefined && tema.length > 0) {
    partes.push(`Tema: ${tema}`);
  }
  if (partes.length === 0) partes.push('Temario de la asignatura');
  if (chunk.pagina !== undefined) partes.push(`p. ${String(chunk.pagina)}`);
  const localizadorParrafo = formatearLocalizadorParrafo(chunk);
  if (localizadorParrafo !== undefined) partes.push(localizadorParrafo);
  return partes.join(', ');
}

function formatearLocalizadorParrafo(
  chunk: Pick<ChunkLaboratorio, 'parrafoInicio' | 'parrafoFin' | 'bloquePagina' | 'bloquesPagina'>,
): string | undefined {
  if (chunk.parrafoInicio !== undefined && chunk.parrafoFin !== undefined) {
    if (chunk.parrafoInicio === chunk.parrafoFin) return `párr. ${String(chunk.parrafoInicio)}`;
    return `párr. ${String(chunk.parrafoInicio)}-${String(chunk.parrafoFin)}`;
  }
  if (chunk.bloquePagina !== undefined) {
    const total = chunk.bloquesPagina !== undefined ? `/${String(chunk.bloquesPagina)}` : '';
    return `bloque ${String(chunk.bloquePagina)}${total}`;
  }
  return undefined;
}

function repararFragmentoPorTokens(
  textoChunk: string,
  fragmentoModelo: string,
): string | undefined {
  const tokensModelo = tokenizar(fragmentoModelo).map((t) => t.texto);
  if (tokensModelo.length < 4) return undefined;
  const tokensChunk = tokenizar(textoChunk);
  for (let i = 0; i <= tokensChunk.length - tokensModelo.length; i++) {
    let ok = true;
    for (let j = 0; j < tokensModelo.length; j++) {
      if (tokensChunk[i + j]?.texto !== tokensModelo[j]) {
        ok = false;
        break;
      }
    }
    if (!ok) continue;
    const primero = tokensChunk[i];
    const ultimo = tokensChunk[i + tokensModelo.length - 1];
    if (primero === undefined || ultimo === undefined) return undefined;
    return textoChunk.slice(primero.inicio, ultimo.fin);
  }
  return undefined;
}

function tokenizar(texto: string): ReadonlyArray<{ texto: string; inicio: number; fin: number }> {
  return Array.from(texto.matchAll(/[\p{L}\p{N}]+/gu), (m) => {
    const raw = m[0] ?? '';
    const inicio = m.index ?? 0;
    return {
      texto: raw
        .normalize('NFD')
        .replace(/\p{Diacritic}/gu, '')
        .toLocaleLowerCase('es'),
      inicio,
      fin: inicio + raw.length,
    };
  });
}

function slug(texto: string): string {
  return texto
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLocaleLowerCase('es')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
}
