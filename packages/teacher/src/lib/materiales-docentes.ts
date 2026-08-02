/**
 * Generación de artefactos docentes de tema completo. Produce Markdown
 * usable por un profesor y añade siempre referencias exactas al temario
 * con PDF, página y bloque/párrafo cuando existen en el store.
 */
import type { ChunkParaGeneracion } from '@uni-686f6c61/teacher-kb';
import type { ChatArgs, DriverLLM, RespuestaLLM } from '@uni-686f6c61/teacher-llm-router';
import { evaluarYAnotarCalidad } from './calidad.js';
import { extractoLiteral, referenciaExactaChunk } from './course-runtime.js';
import {
  type IdiomaSalida,
  idiomaSalidaDesdeValor,
  instruccionIdiomaSalida,
} from './idioma-salida.js';
import { seccionCriteriosCalidad } from './rubricas.js';

export interface ArgsMaterialTema {
  readonly tema: string;
  readonly asignaturaId: string;
  readonly chunks: ReadonlyArray<ChunkParaGeneracion>;
  readonly driver: DriverLLM;
  readonly modelo: string;
  readonly idiomaSalida?: IdiomaSalida;
  readonly maxTokensSalida?: number;
  readonly timeoutMs?: number;
  /** Tipo de rúbrica de calidad a anunciar en el prompt (plan calidad 2026-06). */
  readonly tipoRubrica?: string;
}

/**
 * Formato canónico de cita visible para el docente. El prompt y el
 * validador de citas débiles deben usar EXACTAMENTE este formato: si el
 * prompt pide un formato y el validador exige otro, todo material del
 * modelo acaba descartado (causa raíz del fallback sistemático observado
 * en la auditoría de 2026-06).
 */
export const INSTRUCCION_FORMATO_CITA =
  '"PDF/Tema: <título del documento o tema>, p. <página>, párr. <párrafo o bloque>"';

/**
 * Telemetría de la última generación de material con LLM (B5, auditoría
 * 2026-06). El caller que escribe el artefacto la consume y la persiste
 * como side-car JSON para que `teacher cost` y la auditoría funcionen.
 */
/**
 * Linaje de generación (plan calidad 2026-06): de qué fragmento exacto
 * del temario salió el material. Justifica la trazabilidad completa de
 * la estrategia de embeddings: tema, página, párrafo e id de chunk.
 */
export interface LinajeChunk {
  readonly tema: string;
  readonly pagina: number | undefined;
  readonly parrafo: number | undefined;
  readonly chunk: string;
}

export interface TelemetriaMaterial {
  readonly tokensEntrada: number;
  readonly tokensSalida: number;
  readonly modelo: string;
  readonly generadoEn: string;
  /** Fragmentos del temario que alimentaron el prompt. */
  readonly linaje?: ReadonlyArray<LinajeChunk>;
}

/** Mapea los chunks del contexto al linaje persistible del side-car. */
export function linajeDesdeChunks(
  chunks: ReadonlyArray<ChunkParaGeneracion>,
): ReadonlyArray<LinajeChunk> {
  return chunks.map((c) => ({
    tema: c.fuenteTitulo ?? 'desconocido',
    pagina: c.pagina,
    parrafo: c.parrafoInicio,
    chunk: c.id,
  }));
}

let telemetriaPendiente: TelemetriaMaterial | undefined;

export function registrarTelemetriaMaterial(t: TelemetriaMaterial): void {
  telemetriaPendiente = t;
}

/** Devuelve y limpia la telemetría de la última generación (o undefined). */
export function consumirTelemetriaMaterial(): TelemetriaMaterial | undefined {
  const t = telemetriaPendiente;
  telemetriaPendiente = undefined;
  return t;
}

const MAX_TOKENS_GUION_DEFECTO = 65_536;
const MAX_TOKENS_VOCABULARIO_DEFECTO = 65_536;
const TIMEOUT_MATERIAL_DEFECTO_MS = 900_000;
const MAX_TOKENS_FRAGMENTO_MATERIAL = 32_768;

export async function generarGuionDocenteTema(argsEntrada: ArgsMaterialTema): Promise<string> {
  const args: ArgsMaterialTema = {
    ...argsEntrada,
    tipoRubrica: argsEntrada.tipoRubrica ?? 'guion-docente',
  };
  const contexto = seleccionarContexto(args.chunks, 12);
  const idiomaSalida = idiomaSalidaDesdeValor(args.idiomaSalida);
  const maxTokens = args.maxTokensSalida ?? MAX_TOKENS_GUION_DEFECTO;
  const fragmentos = await generarFragmentosMarkdown(
    args,
    contexto,
    [
      {
        titulo: 'Objetivos y preparación docente',
        instrucciones:
          'Incluye objetivos medibles, prerrequisitos y qué debe preparar el profesor antes de entrar en clase.',
      },
      {
        titulo: 'Plan de sesión de 90 minutos',
        instrucciones:
          'Propón una secuencia minuto a minuto con explicación, práctica guiada, discusión y cierre.',
      },
      {
        titulo: 'Explicación docente paso a paso',
        instrucciones:
          'Explica el tema en pasos claros, con ejemplos y referencias humanas al temario entre paréntesis: PDF, página y párrafo/bloque. No muestres ids técnicos de chunk.',
      },
      {
        titulo: 'Actividades y preguntas socráticas',
        instrucciones:
          'Diseña actividades de aula con tiempos, preguntas socráticas y criterios de observación.',
      },
      {
        titulo: 'Errores frecuentes y mini-evaluación',
        instrucciones:
          'Lista errores frecuentes, cómo corregirlos y una mini-evaluación con solución orientativa.',
      },
    ],
    maxTokens,
    args.timeoutMs,
    idiomaSalida,
  );
  const motivoGuion = motivoCitasDebiles(fragmentos.texto);
  if (motivoGuion !== undefined) {
    throw new Error(`El modelo devolvió un guion no publicable tras reintentos: ${motivoGuion}.`);
  }
  registrarTelemetriaMaterial({
    tokensEntrada: fragmentos.tokensEntrada,
    tokensSalida: fragmentos.tokensSalida,
    modelo: fragmentos.modeloUsado,
    generadoEn: new Date().toISOString(),
    linaje: linajeDesdeChunks(contexto),
  });
  return evaluarYAnotarCalidad({
    tipo: 'guion-docente',
    driver: args.driver,
    modelo: args.modelo,
    timeoutMs: args.timeoutMs ?? TIMEOUT_MATERIAL_DEFECTO_MS,
    markdown: normalizarMarkdownConReferencias(
      `# Guión docente: ${args.tema}`,
      fragmentos.texto,
      contexto,
      fragmentos.tokensEntrada,
      fragmentos.tokensSalida,
      fragmentos.modeloUsado,
      fragmentos.limiteSalida,
      fragmentos.avisos,
    ),
  });
}

export async function generarVocabularioTema(argsEntrada: ArgsMaterialTema): Promise<string> {
  const args: ArgsMaterialTema = {
    ...argsEntrada,
    tipoRubrica: argsEntrada.tipoRubrica ?? 'vocabulario',
  };
  const contexto = seleccionarContexto(args.chunks, 16);
  const idiomaSalida = idiomaSalidaDesdeValor(args.idiomaSalida);
  const maxTokens = args.maxTokensSalida ?? MAX_TOKENS_VOCABULARIO_DEFECTO;
  const entradasBase = construirEntradasVocabulario(
    args.tema,
    contexto,
    maxTokens >= 20_000 ? 32 : 24,
  );
  const terminosSugeridos = entradasBase.map((entrada) => entrada.termino).join(', ');
  console.error('[progreso] sección: vocabulario clave');
  const construirChat = (correccion?: string): ChatArgs => ({
    modelo: args.modelo,
    temperatura: 0.15,
    maxTokens,
    mensajes: [
      {
        rol: 'system',
        contenido:
          'Eres un profesor universitario experto en diseño docente. No inventas fuentes: si un término no aparece en el temario, lo marcas sin referencia directa. No asumes una materia concreta; el vocabulario se adapta solo al temario aportado. ' +
          instruccionIdiomaSalida(idiomaSalida),
      },
      {
        rol: 'user',
        contenido: [
          `Tema: "${args.tema}". Asignatura: "${args.asignaturaId}".`,
          instruccionIdiomaSalida(idiomaSalida),
          '',
          'Genera un vocabulario docente real, no una plantilla. Debe servir para estudiar y preparar clase.',
          'Ordena los términos por importancia docente. Para cada término escribe: palabra o expresión, definición breve y correcta, ejemplo solo si ayuda, y referencia exacta si el término está soportado por el temario.',
          'Puedes añadir términos de apoyo que sean necesarios para entender el tema aunque no aparezcan literalmente; en ese caso escribe "Referencia: sin referencia directa en el temario seleccionado".',
          '',
          'Formato obligatorio:',
          `# Vocabulario clave: ${args.tema}`,
          '## Términos esenciales',
          '1. **Término**: definición clara en 1-3 frases.',
          '   - Ejemplo: ejemplo breve y específico, si aporta.',
          `   - Referencia: ${INSTRUCCION_FORMATO_CITA}; o sin referencia directa.`,
          '## Términos de apoyo sin referencia directa',
          'Usa esta sección solo si hay términos necesarios que el temario no desarrolla.',
          '## Tabla resumen',
          '| # | Término | Definición breve | Ejemplo | Referencia |',
          '',
          'Reglas de calidad:',
          '- No uses frases como "Definición de trabajo", "concepto del tema que debe explicarse", "pregunta de comprobación" ni texto de plantilla.',
          '- No conviertas frases narrativas en términos: descarta títulos como "Los siguientes son..." o "En función del resultado...".',
          '- No muestres ids técnicos de chunk; la referencia visible siempre debe ser PDF/Tema, página y párrafo/bloque.',
          '- Si una referencia no sostiene la definición, no la cites.',
          ...(correccion !== undefined
            ? [
                '',
                `CORRECCIÓN OBLIGATORIA: tu respuesta anterior se rechazó porque ${correccion}. Corrige ese defecto sin cambiar el resto del formato.`,
              ]
            : []),
          '',
          `Términos candidatos que puedes corregir, fusionar o descartar: ${terminosSugeridos || 'sin candidatos fiables'}.`,
          '',
          'Contexto del temario:',
          contextoParaPrompt(contexto),
        ].join('\n'),
      },
    ],
  });
  const motivoVocabularioNoPublicable = (texto: string): string | undefined => {
    if (vocabularioMarkdownDebil(texto)) {
      return 'tiene forma de plantilla o términos narrativos en vez de vocabulario real';
    }
    return motivoCitasDebiles(texto);
  };
  let respuesta = await chatConTimeout(args.driver, construirChat(), args.timeoutMs);
  let tokensEntradaTotal = respuesta.tokensEntrada;
  let tokensSalidaTotal = respuesta.tokensSalida;
  let motivo = motivoVocabularioNoPublicable(respuesta.texto);
  if (motivo !== undefined) {
    console.error(`[aviso] Respuesta del modelo rechazada (${motivo}); reintento con corrección.`);
    respuesta = await chatConTimeout(args.driver, construirChat(motivo), args.timeoutMs);
    tokensEntradaTotal += respuesta.tokensEntrada;
    tokensSalidaTotal += respuesta.tokensSalida;
    motivo = motivoVocabularioNoPublicable(respuesta.texto);
  }
  if (motivo !== undefined) {
    throw new Error(
      `El modelo devolvió un vocabulario no publicable tras un reintento: ${motivo}.`,
    );
  }
  registrarTelemetriaMaterial({
    tokensEntrada: tokensEntradaTotal,
    tokensSalida: tokensSalidaTotal,
    modelo: respuesta.modeloUsado,
    generadoEn: new Date().toISOString(),
    linaje: linajeDesdeChunks(contexto),
  });
  return evaluarYAnotarCalidad({
    tipo: 'vocabulario',
    driver: args.driver,
    modelo: args.modelo,
    timeoutMs: args.timeoutMs ?? TIMEOUT_MATERIAL_DEFECTO_MS,
    markdown: normalizarMarkdownVocabulario(
      `# Vocabulario docente: ${args.tema}`,
      respuesta.texto,
      entradasBase,
    ),
  });
}

export function generarGuionDocenteDeterminista(args: {
  readonly tema: string;
  readonly asignaturaId: string;
  readonly chunks: ReadonlyArray<ChunkParaGeneracion>;
  readonly motivoDegradado?: string;
}): string {
  const contexto = seleccionarContexto(args.chunks, 10);
  const entradas = construirEntradasVocabulario(args.tema, contexto, 10);
  const conceptos = conceptosGuionDocente(contexto, entradas).slice(0, 8);
  const foco = conceptos.slice(0, 5);
  const bloques = contexto.slice(0, 8).map((chunk, i) => {
    const concepto = conceptoGuionParaChunk(chunk, entradas, conceptos[i] ?? foco[0] ?? args.tema);
    return {
      concepto,
      referencia: referenciaExactaChunk(chunk),
      fragmento: extractoLiteral(chunk.texto, 240),
      idea: ideaDocenteDesdeChunk(concepto, chunk.texto),
      ejemplo: ejemploDocenteDesdeChunk(concepto, chunk.texto),
      comprobacion: comprobacionDocenteDesdeChunk(concepto, chunk.texto),
    };
  });
  return [
    `# Guión docente: ${args.tema}`,
    '',
    '## Ficha docente',
    '',
    `- Asignatura: ${args.asignaturaId}.`,
    `- Tema de trabajo: ${args.tema}.`,
    `- Foco de la sesión: ${foco.join(', ') || 'conceptos principales del tema'}.`,
    '- Producto de clase: explicación guiada, actividad aplicada y mini-evaluación corregible.',
    '- Evidencia obligatoria: cada explicación o respuesta debe poder apuntar a PDF, página y párrafo/bloque.',
    '',
    '## Objetivos de aprendizaje',
    '',
    ...foco.map((c) => `- Explicar ${c} con vocabulario técnico correcto y un ejemplo propio.`),
    '- Separar definición, procedimiento, ejemplo y límite técnico sin mezclar niveles.',
    '- Resolver una tarea breve usando una referencia exacta del temario.',
    '- Defender una respuesta con una cita localizada por PDF, página y párrafo/bloque.',
    '',
    '## Preparación antes de clase',
    '',
    `- Proyectar el fragmento inicial y una tabla con estos conceptos: ${foco.join(', ') || args.tema}.`,
    '- Preparar una tabla con columnas: concepto, dato de entrada, proceso, resultado, límite y cita.',
    '- Llevar un ejemplo resuelto y un contraejemplo para que el alumnado no memorice solo nombres.',
    '- Dejar escrita una respuesta modelo breve para la mini-evaluación final.',
    '',
    '## Plan de sesión de 90 minutos',
    '',
    '- 0-8 min: pregunta inicial y recuperación de ideas previas.',
    '- 8-25 min: explicación de los conceptos núcleo con una cita proyectada y un ejemplo mínimo.',
    '- 25-45 min: resolución guiada en pizarra, mostrando cada decisión y su evidencia.',
    '- 45-65 min: actividad aplicada individual o por parejas usando datos cerrados.',
    '- 65-80 min: corrección comparada; el docente contrasta dos respuestas y muestra el criterio.',
    '- 80-90 min: mini-evaluación de salida y cierre de errores frecuentes.',
    '',
    '## Explicación docente paso a paso',
    '',
    ...bloques.flatMap((bloque, i) => [
      `### Paso ${String(i + 1)}. ${bloque.concepto}`,
      '',
      `- Referencia de apoyo: ${bloque.referencia}.`,
      `- Fragmento base: "${bloque.fragmento}"`,
      `- Idea que debe quedar clara: ${bloque.idea}`,
      `- Ejemplo para explicar en clase: ${bloque.ejemplo}`,
      `- Comprobación rápida: ${bloque.comprobacion}`,
      '',
    ]),
    '## Actividades de aula',
    '',
    '### Actividad 1. Tabla de precisión conceptual (15 min)',
    '',
    `El alumnado completa una tabla con ${Math.max(4, Math.min(6, foco.length))} filas sobre ${foco.join(', ') || args.tema}. Cada fila debe incluir definición operacional, ejemplo, límite y referencia exacta.`,
    '',
    '### Actividad 2. Caso aplicado mínimo (20 min)',
    '',
    `${actividadAplicadaGuion(args.tema, foco[0] ?? args.tema)} La respuesta debe incluir decisión, justificación y un fragmento literal del temario.`,
    '',
    '### Actividad 3. Corrección cruzada con rúbrica (15 min)',
    '',
    'Intercambian respuestas y marcan precisión técnica, evidencia citada, ejemplo correcto, límite reconocido y claridad. El docente resuelve en voz alta una discrepancia.',
    '',
    '## Mini-evaluación con solución orientativa',
    '',
    `Pregunta 1: Explica ${foco[0] ?? args.tema} y ${foco[1] ?? 'un segundo concepto del tema'} con una diferencia clara entre ambos.`,
    'Solución orientativa: debe incluir una definición precisa de cada concepto, una aplicación, una limitación y dos citas localizadas por PDF, página y párrafo/bloque.',
    '',
    `Pregunta 2: Elige uno de estos conceptos (${foco.slice(0, 3).join(', ') || args.tema}) y formula un ejemplo que no copie literalmente el temario.`,
    'Solución orientativa: el ejemplo debe ser coherente con la definición, no contradecir el fragmento citado y declarar qué parte es extrapolación docente.',
    '',
    '## Rúbrica rápida de corrección',
    '',
    '- 30% precisión conceptual y vocabulario técnico.',
    '- 25% uso de evidencia verificable: PDF, página y párrafo/bloque.',
    '- 20% ejemplo o procedimiento aplicable.',
    '- 15% identificación de límites, excepciones o errores frecuentes.',
    '- 10% claridad, orden y respuesta ajustada al tiempo.',
    '',
    '## Errores frecuentes a vigilar',
    '',
    '- Repetir frases del PDF sin explicar qué significan operativamente.',
    '- Usar una cita que no sostiene la conclusión.',
    '- Confundir título, índice o videoclase con contenido conceptual desarrollado.',
    '- No separar definición, ejemplo, procedimiento y limitación.',
    '',
    referenciasMarkdown(contexto),
  ].join('\n');
}

function conceptosGuionDocente(
  chunks: ReadonlyArray<ChunkParaGeneracion>,
  entradas: ReadonlyArray<EntradaVocabulario>,
): ReadonlyArray<string> {
  const vistos = new Set<string>();
  const out: string[] = [];
  const agregar = (concepto: string) => {
    const clave = normalizarClaveConcepto(concepto);
    if (clave.length < 4 || vistos.has(clave) || esConceptoRuido(clave)) return;
    vistos.add(clave);
    out.push(concepto);
  };
  for (const entrada of entradas) agregar(entrada.termino);
  for (const concepto of conceptosDesdeChunks(chunks)) agregar(concepto);
  return out.length > 0 ? out : ['Conceptos principales del tema'];
}

function conceptoGuionParaChunk(
  chunk: ChunkParaGeneracion,
  entradas: ReadonlyArray<EntradaVocabulario>,
  fallback: string,
): string {
  const ref = referenciaExactaChunk(chunk);
  const porReferencia = entradas.find((entrada) => entrada.referencia === ref);
  if (porReferencia !== undefined) return porReferencia.termino;
  const extraido = conceptosDesdeChunks([chunk]).find(
    (concepto) => !esConceptoRuido(normalizarClaveConcepto(concepto)),
  );
  return extraido ?? fallback;
}

function ideaDocenteDesdeChunk(concepto: string, texto: string): string {
  const lower = normalizarClaveConcepto(texto);
  if (lower.includes('busqueda'))
    return 'presentar la búsqueda como modelado de estados, acciones, coste y objetivo; el alumnado debe ver que el algoritmo depende de esa formalización.';
  if (lower.includes('clasificacion'))
    return 'distinguir salida discreta, ejemplos etiquetados y criterio de acierto; no basta con decir que el sistema aprende.';
  if (lower.includes('regresion') || lower.includes('linear regression'))
    return 'separar predicción numérica de clasificación y conectar el error con la calidad del modelo.';
  if (
    lower.includes('satisfacibilidad') ||
    /\bsat\b/u.test(lower) ||
    lower.includes('restricciones')
  )
    return 'explicar variables, dominios, restricciones y consistencia como piezas observables del problema.';
  if (lower.includes('planificacion') || lower.includes('pddl'))
    return 'hacer visible la relación entre estado inicial, acciones aplicables, precondiciones, efectos y meta.';
  if (lower.includes('minimax') || lower.includes('alfa beta'))
    return 'mostrar la alternancia entre decisiones propias y respuesta del rival antes de introducir la poda.';
  if (lower.includes('neurona') || lower.includes('redes de neuronas'))
    return 'relacionar entrada, pesos, sesgo, función de activación y salida sin convertir la analogía biológica en explicación única.';
  if (lower.includes('rdf') || lower.includes('ontologia') || lower.includes('web semantica'))
    return 'convertir el conocimiento en recursos, relaciones y restricciones explícitas que puedan revisarse.';
  return `explicar ${concepto} como herramienta operativa: qué problema aborda, qué datos necesita, qué resultado produce y qué límite muestra el temario.`;
}

function ejemploDocenteDesdeChunk(concepto: string, texto: string): string {
  const lower = normalizarClaveConcepto(texto);
  if (lower.includes('busqueda'))
    return 'usar un grafo pequeño con S como inicio y G como objetivo; anotar frontera, coste acumulado y predecesor en cada paso.';
  if (lower.includes('clasificacion'))
    return 'clasificar mensajes como spam/no spam y calcular aciertos sobre una tabla de casos.';
  if (lower.includes('regresion') || lower.includes('linear regression'))
    return 'predecir un valor continuo, calcular el error absoluto y compararlo con una decisión de clase.';
  if (lower.includes('satisfacibilidad') || /\bsat\b/u.test(lower))
    return 'evaluar una fórmula CNF con una tabla de verdad de dos variables y contar asignaciones satisfactorias.';
  if (lower.includes('restricciones') || lower.includes('csp'))
    return 'plantear coloreado de mapa con variables, dominios y restricciones de desigualdad entre regiones vecinas.';
  if (lower.includes('planificacion') || lower.includes('pddl'))
    return 'resolver el plan mínimo para abrir una puerta bloqueada: desbloquear antes de abrir.';
  if (lower.includes('minimax') || lower.includes('alfa beta'))
    return 'calcular dos niveles de un árbol de juego y justificar qué ramas no cambian la decisión.';
  if (lower.includes('neurona') || lower.includes('redes de neuronas'))
    return 'calcular la salida de una neurona con dos entradas, pesos, sesgo y función escalón.';
  if (lower.includes('rdf') || lower.includes('ontologia') || lower.includes('web semantica'))
    return 'modelar una frase cotidiana como triple sujeto-predicado-objeto y discutir si el predicado está definido.';
  return `pedir al alumnado un ejemplo propio de ${concepto}, con una frase que diga qué dato procede del temario y qué parte es extrapolación.`;
}

function comprobacionDocenteDesdeChunk(concepto: string, texto: string): string {
  const lower = normalizarClaveConcepto(texto);
  if (lower.includes('busqueda'))
    return 'si cambio el coste de una arista, ¿qué parte de la traza debe recalcularse y por qué?';
  if (lower.includes('clasificacion') || lower.includes('regresion'))
    return '¿la salida esperada es una etiqueta o un número continuo, y qué métrica usarías para comprobarlo?';
  if (
    lower.includes('satisfacibilidad') ||
    lower.includes('restricciones') ||
    lower.includes('csp')
  )
    return '¿qué variable, dominio o restricción concreta sostiene tu conclusión?';
  if (lower.includes('planificacion') || lower.includes('pddl'))
    return '¿qué precondición impide aplicar primero la acción que parece más directa?';
  if (lower.includes('minimax') || lower.includes('alfa beta'))
    return '¿qué supone MAX sobre MIN antes de elegir su rama?';
  if (lower.includes('neurona') || lower.includes('redes de neuronas'))
    return '¿qué cambia en la salida si modificas un peso o el sesgo?';
  if (lower.includes('rdf') || lower.includes('ontologia') || lower.includes('web semantica'))
    return '¿qué triple, clase o propiedad permite comprobar la afirmación?';
  return `¿qué frase del fragmento sostiene tu explicación de ${concepto} y qué parte necesita un ejemplo adicional?`;
}

function actividadAplicadaGuion(tema: string, concepto: string): string {
  const clave = normalizarClaveConcepto(`${tema} ${concepto}`);
  if (clave.includes('busqueda'))
    return 'El alumnado resuelve una traza breve de búsqueda sobre un grafo inline y compara dos criterios de expansión.';
  if (clave.includes('aprendizaje supervisado') || clave.includes('clasificacion'))
    return 'El alumnado distingue clasificación y regresión en dos mini-casos con datos numéricos y calcula una métrica sencilla.';
  if (clave.includes('restricciones') || clave.includes('sat'))
    return 'El alumnado formaliza una instancia pequeña con variables, dominios y restricciones, y comprueba una asignación candidata.';
  if (clave.includes('planificacion'))
    return 'El alumnado convierte un objetivo en estado inicial, acciones, precondiciones, efectos y plan mínimo.';
  if (clave.includes('juegos') || clave.includes('minimax'))
    return 'El alumnado evalúa un árbol de juego de dos niveles y defiende la jugada elegida.';
  if (clave.includes('redes de neuronas'))
    return 'El alumnado calcula la salida de una neurona y explica qué papel tiene cada peso.';
  if (clave.includes('web semantica') || clave.includes('rdf') || clave.includes('ontologia'))
    return 'El alumnado escribe triples y justifica qué recursos y propiedades son propios del dominio.';
  return `El alumnado diseña o resuelve un caso pequeño relacionado con ${concepto}.`;
}

export function generarVocabularioDeterminista(args: {
  readonly tema: string;
  readonly asignaturaId: string;
  readonly chunks: ReadonlyArray<ChunkParaGeneracion>;
  readonly motivoDegradado?: string;
}): string {
  const contexto = seleccionarContexto(args.chunks, 16);
  const entradas = construirEntradasVocabulario(args.tema, contexto, 12);
  return exportarVocabularioMarkdown(args.tema, entradas);
}

interface SeccionMaterial {
  readonly titulo: string;
  readonly instrucciones: string;
}

interface FragmentosMaterial {
  readonly texto: string;
  readonly tokensEntrada: number;
  readonly tokensSalida: number;
  readonly modeloUsado: string;
  readonly limiteSalida: number;
  readonly avisos: ReadonlyArray<string>;
}

async function generarFragmentosMarkdown(
  args: ArgsMaterialTema,
  contexto: ReadonlyArray<ChunkParaGeneracion>,
  secciones: ReadonlyArray<SeccionMaterial>,
  maxTokensTotal: number,
  timeoutMs: number | undefined,
  idiomaSalida: IdiomaSalida,
): Promise<FragmentosMaterial> {
  let tokensEntrada = 0;
  let tokensSalida = 0;
  let modeloUsado = args.modelo;
  const textos: string[] = [];
  const avisos: string[] = [];
  const maxTokensPorSeccion = Math.max(
    900,
    maxTokensTotal < 3000
      ? Math.min(MAX_TOKENS_FRAGMENTO_MATERIAL, Math.floor(maxTokensTotal / secciones.length))
      : Math.min(MAX_TOKENS_FRAGMENTO_MATERIAL, Math.ceil(maxTokensTotal / secciones.length)),
  );
  for (const seccion of secciones) {
    console.error(`[progreso] sección: ${seccion.titulo}`);
    const construirChatSeccion = (correccion?: string): ChatArgs => ({
      modelo: args.modelo,
      temperatura: 0.2,
      maxTokens: maxTokensPorSeccion,
      mensajes: [
        {
          rol: 'system',
          contenido:
            'Eres un profesor universitario experto en diseño docente. Redactas con criterio práctico y sin inventar fuentes. No asumes una materia concreta; adaptas ejemplos y actividades solo al temario aportado. Devuelves solo Markdown. ' +
            instruccionIdiomaSalida(idiomaSalida),
        },
        {
          rol: 'user',
          contenido: [
            `Tema: "${args.tema}". Asignatura: "${args.asignaturaId}".`,
            instruccionIdiomaSalida(idiomaSalida),
            `Redacta solo la sección "## ${seccion.titulo}".`,
            seccion.instrucciones,
            seccionCriteriosCalidad(args.tipoRubrica ?? ''),
            '',
            `Usa únicamente el contexto siguiente. Cuando cites en el material visible, escribe la referencia con el formato exacto ${INSTRUCCION_FORMATO_CITA}. No muestres ids técnicos de chunk al docente.`,
            'Regla de comillas: si entrecomillas texto del temario, copia el texto EXACTO del contexto, sin recortar ni reformular dentro de las comillas. Si necesitas resumir o condensar una idea, hazlo con tus palabras y SIN comillas.',
            ...(correccion !== undefined
              ? [
                  '',
                  `CORRECCIÓN OBLIGATORIA: tu respuesta anterior se rechazó porque ${correccion}. Corrige ese defecto sin cambiar el resto.`,
                ]
              : []),
            '',
            contextoParaPrompt(contexto),
          ].join('\n'),
        },
      ],
    });
    let r = await chatConTimeout(args.driver, construirChatSeccion(), timeoutMs);
    tokensEntrada += r.tokensEntrada;
    tokensSalida += r.tokensSalida;
    const motivoSeccion = motivoCitasDebiles(r.texto);
    if (motivoSeccion !== undefined) {
      console.error(
        `[aviso] Sección "${seccion.titulo}" rechazada (${motivoSeccion}); reintento con corrección.`,
      );
      r = await chatConTimeout(args.driver, construirChatSeccion(motivoSeccion), timeoutMs);
      tokensEntrada += r.tokensEntrada;
      tokensSalida += r.tokensSalida;
    }
    modeloUsado = r.modeloUsado;
    if (r.tokensSalida >= maxTokensPorSeccion) {
      avisos.push(
        `La sección "${seccion.titulo}" alcanzó su límite de ${String(maxTokensPorSeccion)} tokens; sube --max-tokens-salida para ampliarla.`,
      );
    }
    textos.push(asegurarTituloSeccion(seccion.titulo, r.texto));
  }
  return {
    texto: textos.join('\n\n'),
    tokensEntrada,
    tokensSalida,
    modeloUsado,
    limiteSalida: maxTokensPorSeccion * secciones.length,
    avisos,
  };
}

function asegurarTituloSeccion(titulo: string, texto: string): string {
  const limpio = sanitizarMarkdownDocente(
    texto
      .trim()
      .replace(/^```(?:markdown|md)?\s*/iu, '')
      .replace(/```$/u, '')
      .trim(),
  );
  if (new RegExp(`^##\\s+${escaparRegex(titulo)}\\b`, 'iu').test(limpio)) return limpio;
  if (limpio.startsWith('## ')) return limpio;
  return `## ${titulo}\n\n${limpio}`;
}

function sanitizarMarkdownDocente(texto: string): string {
  return texto
    .replace(/\bchunk\s+fuente\b/giu, 'fragmento fuente')
    .replace(/\bchunk\s+citado\b/giu, 'fragmento citado')
    .replace(/\bchunk\s+principal\b/giu, 'fragmento principal')
    .replace(/\bchunks\b/giu, 'fragmentos del temario')
    .replace(/\bchunk\b/giu, 'fragmento del temario')
    .replace(/\bsrc_[a-z0-9_:-]+\b/giu, 'referencia técnica interna');
}

/**
 * Detecta chunks que son captions técnicos de figuras. Se identifican por
 * `contentType` cuando el origen lo expone y, como defensa para índices
 * antiguos sin esa columna propagada, por el encabezado literal que escribe
 * el pipeline multimodal.
 */
export function esChunkCaptionFigura(chunk: ChunkParaGeneracion): boolean {
  if (chunk.contentType === 'figure_caption') return true;
  return /^Figura detectada en PDF\/Tema:/iu.test(chunk.texto.trim());
}

function seleccionarContexto(
  chunks: ReadonlyArray<ChunkParaGeneracion>,
  maxChunks: number,
): ReadonlyArray<ChunkParaGeneracion> {
  // Los captions de figuras describen una imagen, no desarrollan el tema:
  // solo se admiten como contexto cuando apenas hay texto docente real.
  const sinCaptions = chunks.filter((chunk) => !esChunkCaptionFigura(chunk));
  const candidatos = sinCaptions.length >= 3 ? sinCaptions : chunks;
  const valorados = candidatos
    .map((chunk, indice) => ({ chunk, indice, puntuacion: puntuarChunkDocente(chunk.texto) }))
    .filter((item) => item.puntuacion > -2)
    .sort((a, b) => b.puntuacion - a.puntuacion || a.indice - b.indice)
    .slice(0, Math.max(1, maxChunks))
    .sort((a, b) => a.indice - b.indice)
    .map((item) => item.chunk);
  if (valorados.length > 0) return valorados;
  return candidatos
    .filter((chunk) => chunk.texto.trim().length >= 80)
    .slice(0, Math.max(1, maxChunks));
}

function puntuarChunkDocente(texto: string): number {
  const limpio = texto.replace(/\s+/g, ' ').trim();
  const lower = limpio.toLocaleLowerCase('es');
  let score = Math.min(4, limpio.length / 450);
  if (/\b\d+\.\s*\d+\./u.test(limpio)) score += 4;
  if (lower.includes('ideas clave')) score += 1.5;
  if (/^(índice|esquema|videoclase|entrenamiento|solución|a fondo)\b/iu.test(limpio)) score -= 8;
  if (lower.includes('accede al vídeo') || lower.includes('panopto')) score -= 5;
  if (lower.includes('para estudiar este tema') || lower.includes('debes completarlo')) score -= 12;
  if (lower.includes('licencia cedro') || lower.includes('disponibles en el aula virtual')) {
    score -= 12;
  }
  if (lower.includes('índice esquema') || lower.includes('indice esquema')) score -= 10;
  if (lower.includes('esquema videoclases')) score -= 10;
  if (lower.includes('figura ') && limpio.length < 700) score -= 2;
  return score;
}

function contextoParaPrompt(chunks: ReadonlyArray<ChunkParaGeneracion>): string {
  return chunks
    .map((chunk, i) =>
      [
        `## Contexto ${String(i + 1)}`,
        `Referencia: ${referenciaExactaChunk(chunk)}`,
        'Texto:',
        recortarTexto(chunk.texto, 3200),
      ].join('\n'),
    )
    .join('\n\n');
}

function normalizarMarkdownConReferencias(
  titulo: string,
  cuerpo: string,
  chunks: ReadonlyArray<ChunkParaGeneracion>,
  tokensEntrada: number,
  tokensSalida: number,
  modeloUsado: string,
  maxTokens: number,
  avisos: ReadonlyArray<string> = [],
): string {
  void tokensEntrada;
  void tokensSalida;
  void modeloUsado;
  void maxTokens;
  void avisos;
  const limpio = sanitizarMarkdownDocente(
    quitarSeccionesInternasDocentes(
      cuerpo
        .trim()
        .replace(/^```(?:markdown|md)?\s*/iu, '')
        .replace(/```$/u, '')
        .trim(),
    ),
  );
  const conTitulo = limpio.startsWith('#') ? limpio : `${titulo}\n\n${limpio}`;
  return [
    conTitulo,
    '',
    '## Referencias exactas del temario',
    '',
    ...chunks.map((chunk) => {
      const literal = extractoLiteral(chunk.texto);
      return `- ${referenciaExactaChunk(chunk)}. Fragmento literal: "${literal}"`;
    }),
    '',
  ].join('\n');
}

function quitarSeccionesInternasDocentes(markdown: string): string {
  return markdown
    .replace(/(?:^|\n)#{2,6}\s+Criterios no aplicables\b[\s\S]*?(?=\n#{1,6}\s+|$)/giu, '\n')
    .replace(/\n{3,}/gu, '\n\n')
    .trim();
}

function referenciasMarkdown(chunks: ReadonlyArray<ChunkParaGeneracion>): string {
  return [
    '## Referencias exactas del temario',
    '',
    ...chunks.map((chunk) => {
      const literal = extractoLiteral(chunk.texto);
      return `- ${referenciaExactaChunk(chunk)}. Fragmento literal: "${literal}"`;
    }),
    '',
  ].join('\n');
}

interface EntradaVocabulario {
  readonly termino: string;
  readonly definicion: string;
  readonly ejemplo?: string;
  readonly referencia?: string;
  readonly fragmento?: string;
  readonly prioridad: number;
  readonly apoyo: boolean;
}

interface DefinicionVocabulario {
  readonly termino: string;
  readonly aliases: ReadonlyArray<string>;
  readonly aliasesReferencia?: ReadonlyArray<string>;
  readonly definicion: string;
  readonly ejemplo?: string;
  readonly prioridad: number;
  readonly apoyo?: boolean;
  readonly activarSi?: RegExp;
}

const DEFINICIONES_VOCABULARIO: ReadonlyArray<DefinicionVocabulario> = [
  {
    termino: 'Inteligencia Artificial',
    aliases: ['inteligencia artificial'],
    definicion:
      'Área de la informática que estudia cómo construir sistemas capaces de realizar tareas asociadas a comportamiento inteligente, como razonar, aprender, percibir, buscar soluciones o actuar en un entorno.',
    ejemplo: 'Un filtro de spam, un sistema de recomendación o un programa que juega al ajedrez.',
    prioridad: 1,
  },
  {
    termino: 'Ingeniería del Conocimiento',
    aliases: ['ingeniería del conocimiento', 'ingenieria del conocimiento'],
    definicion:
      'Disciplina centrada en adquirir, estructurar, representar y mantener conocimiento experto para que un sistema pueda usarlo al resolver problemas.',
    ejemplo: 'Modelar reglas de diagnóstico médico a partir de entrevistas con especialistas.',
    prioridad: 2,
  },
  {
    termino: 'Agente inteligente',
    aliases: ['agente inteligente', 'agentes inteligentes', 'agente', 'agentes'],
    aliasesReferencia: ['agente inteligente', 'agentes inteligentes'],
    definicion:
      'Sistema que percibe un entorno, decide según un criterio y ejecuta acciones para alcanzar objetivos o maximizar una medida de rendimiento.',
    ejemplo: 'Un robot aspirador que detecta obstáculos, decide una ruta y mueve sus actuadores.',
    prioridad: 3,
    apoyo: true,
    activarSi: /\b(inteligencia artificial|ia|agentes?)\b/iu,
  },
  {
    termino: 'Entorno',
    aliases: ['entorno'],
    aliasesReferencia: ['entorno de trabajo', 'entorno del agente'],
    definicion:
      'Parte del mundo sobre la que opera un agente o sistema: contiene el estado relevante, los cambios posibles y las restricciones de actuación.',
    ejemplo: 'Para un robot aspirador, habitaciones, obstáculos, suciedad y batería disponible.',
    prioridad: 4,
    apoyo: true,
    activarSi: /\b(agente|agentes|inteligencia artificial|ia)\b/iu,
  },
  {
    termino: 'Percepción',
    aliases: ['percepción', 'percepcion'],
    aliasesReferencia: ['percepción', 'percepcion'],
    definicion:
      'Información que un sistema recibe del entorno mediante datos de entrada, sensores, señales o mensajes.',
    ejemplo: 'Una cámara que detecta carriles o un texto que recibe un clasificador.',
    prioridad: 5,
    apoyo: true,
    activarSi: /\b(agente|agentes|inteligencia artificial|ia)\b/iu,
  },
  {
    termino: 'Acción',
    aliases: ['acción', 'accion', 'acciones'],
    aliasesReferencia: ['acción del agente', 'acciones del agente'],
    definicion:
      'Cambio que el sistema ejecuta sobre el entorno o sobre un objeto de trabajo como resultado de una decisión.',
    ejemplo: 'Mover un robot, bloquear un correo o devolver una recomendación.',
    prioridad: 6,
    apoyo: true,
    activarSi: /\b(agente|agentes|inteligencia artificial|ia)\b/iu,
  },
  {
    termino: 'Medida de rendimiento',
    aliases: ['medida de rendimiento', 'rendimiento'],
    aliasesReferencia: ['medida de rendimiento'],
    definicion:
      'Criterio con el que se evalúa si las decisiones de un agente o sistema son buenas para la tarea que debe resolver.',
    ejemplo: 'Porcentaje de spam bloqueado sin perder correos legítimos.',
    prioridad: 7,
    apoyo: true,
    activarSi: /\b(agente|agentes|inteligencia artificial|ia)\b/iu,
  },
  {
    termino: 'Aprendizaje automático',
    aliases: ['aprendizaje automático', 'aprendizaje automatico', 'machine learning'],
    definicion:
      'Familia de métodos que ajustan un modelo a partir de datos para hacer predicciones, clasificar, agrupar o tomar decisiones sin programar todas las reglas a mano.',
    ejemplo: 'Entrenar un clasificador con ejemplos de correos spam y no spam.',
    prioridad: 8,
  },
  {
    termino: 'Aprendizaje supervisado',
    aliases: ['aprendizaje supervisado'],
    definicion:
      'Tipo de aprendizaje automático en el que el modelo aprende a partir de ejemplos con entrada y salida esperada conocida.',
    ejemplo:
      'Aprender a clasificar imágenes cuando cada imagen de entrenamiento ya tiene etiqueta.',
    prioridad: 9,
  },
  {
    termino: 'Clasificación',
    aliases: ['clasificación', 'clasificacion'],
    definicion: 'Tarea predictiva en la que se asigna una entrada a una categoría discreta.',
    ejemplo: 'Decidir si un mensaje es spam o no spam.',
    prioridad: 10,
  },
  {
    termino: 'Regresión',
    aliases: ['regresión', 'regresion'],
    definicion: 'Tarea predictiva en la que se estima un valor numérico continuo.',
    ejemplo: 'Predecir el precio de una vivienda a partir de sus características.',
    prioridad: 11,
  },
  {
    termino: 'Aprendizaje no supervisado',
    aliases: ['aprendizaje no supervisado'],
    definicion:
      'Tipo de aprendizaje automático que busca patrones, grupos o estructura en datos sin etiquetas de salida dadas.',
    ejemplo: 'Agrupar clientes por comportamiento de compra sin categorías previas.',
    prioridad: 12,
  },
  {
    termino: 'Aprendizaje por refuerzo',
    aliases: ['aprendizaje por refuerzo'],
    definicion:
      'Paradigma en el que un agente aprende políticas de actuación mediante recompensas o penalizaciones recibidas al interactuar con un entorno.',
    ejemplo: 'Un agente que aprende una estrategia de juego maximizando recompensa acumulada.',
    prioridad: 13,
  },
  {
    termino: 'Procesado de lenguaje natural',
    aliases: ['procesado de lenguaje natural', 'procesamiento de lenguaje natural', 'pln', 'nlp'],
    definicion:
      'Área que trata texto o habla en lengua humana para analizar, comprender, transformar o generar lenguaje.',
    ejemplo: 'Extraer entidades de una pregunta escrita por un estudiante.',
    prioridad: 14,
  },
  {
    termino: 'Búsqueda heurística',
    aliases: ['búsqueda heurística', 'busqueda heuristica'],
    definicion:
      'Estrategia de búsqueda que usa una estimación o regla práctica para priorizar caminos prometedores hacia una solución.',
    ejemplo: 'A* usa una heurística para ordenar qué nodo explorar antes.',
    prioridad: 15,
  },
  {
    termino: 'Heurística',
    aliases: ['heurística', 'heuristica'],
    definicion:
      'Función, criterio o regla aproximada que orienta una búsqueda o decisión cuando explorar todas las opciones sería costoso.',
    ejemplo: 'En un mapa, la distancia en línea recta hasta la meta.',
    prioridad: 16,
  },
  {
    termino: 'Representación del conocimiento',
    aliases: ['representación del conocimiento', 'representacion del conocimiento'],
    definicion:
      'Forma de codificar hechos, relaciones, reglas o restricciones para que un sistema pueda razonar con ellos.',
    ejemplo: 'Una ontología con clases, propiedades y relaciones entre conceptos.',
    prioridad: 17,
  },
  {
    termino: 'Deducción lógica',
    aliases: ['deducción lógica', 'deduccion logica', 'lógica', 'logica'],
    aliasesReferencia: ['deducción lógica', 'deduccion logica', 'lógica difusa', 'logica difusa'],
    definicion:
      'Obtención de conclusiones a partir de premisas y reglas de inferencia formalmente definidas.',
    ejemplo: 'Probar que una conclusión se sigue de unos axiomas aplicando reglas lógicas.',
    prioridad: 18,
  },
  {
    termino: 'Lógica difusa',
    aliases: ['lógica difusa', 'logica difusa'],
    definicion:
      'Modelo lógico que permite grados de pertenencia o verdad, útil cuando los límites entre categorías no son nítidos.',
    ejemplo: 'Representar que una temperatura es “alta” con grado 0,7.',
    prioridad: 19,
  },
  {
    termino: 'Métodos probabilísticos con incertidumbre',
    aliases: ['métodos probabilísticos', 'metodos probabilisticos', 'incertidumbre'],
    definicion:
      'Métodos que representan conocimiento incompleto o incierto mediante probabilidades para actualizar creencias o tomar decisiones.',
    ejemplo:
      'Una red bayesiana que actualiza la probabilidad de una enfermedad al observar síntomas.',
    prioridad: 20,
  },
  {
    termino: 'Redes de creencia',
    aliases: ['redes de creencia', 'redes bayesianas', 'red bayesiana'],
    definicion:
      'Modelos gráficos probabilísticos que representan variables y dependencias para razonar bajo incertidumbre.',
    ejemplo: 'Relacionar lluvia, suelo mojado y tráfico mediante probabilidades condicionadas.',
    prioridad: 21,
  },
  {
    termino: 'Redes semánticas',
    aliases: ['redes semánticas', 'redes semanticas'],
    definicion:
      'Representaciones en forma de grafo donde los nodos son conceptos u objetos y las aristas expresan relaciones semánticas.',
    ejemplo: 'Un grafo que conecta “ave”, “animal” y “vuela” mediante relaciones.',
    prioridad: 22,
  },
  {
    termino: 'Redes de neuronas artificiales',
    aliases: [
      'redes de neuronas artificiales',
      'redes neuronales artificiales',
      'redes neuronales',
    ],
    definicion:
      'Modelos de aprendizaje formados por unidades conectadas que transforman entradas mediante pesos ajustables.',
    ejemplo: 'Una red que aprende a reconocer dígitos manuscritos.',
    prioridad: 23,
  },
  {
    termino: 'Satisfacibilidad booleana',
    aliases: ['satisfacibilidad booleana', 'sat'],
    definicion:
      'Problema de decidir si existe una asignación de valores verdadero/falso que haga verdadera una fórmula lógica booleana.',
    ejemplo:
      'Comprobar si una fórmula CNF tiene al menos una asignación que satisface todas sus cláusulas.',
    prioridad: 24,
  },
  {
    termino: 'Satisfacción de restricciones',
    aliases: ['satisfacción de restricciones', 'satisfaccion de restricciones', 'csp'],
    definicion:
      'Modelo de problema definido por variables, dominios y restricciones que deben cumplirse simultáneamente.',
    ejemplo:
      'Colorear un mapa asignando colores a regiones sin que regiones vecinas compartan color.',
    prioridad: 25,
  },
  {
    termino: 'Planificación automática',
    aliases: ['planificación automática', 'planificacion automatica'],
    definicion:
      'Área que calcula secuencias de acciones para pasar de un estado inicial a metas respetando precondiciones y efectos.',
    ejemplo: 'Planificar pasos para que un robot transporte objetos entre salas.',
    prioridad: 26,
  },
  {
    termino: 'PDDL',
    aliases: ['pddl'],
    definicion:
      'Lenguaje estándar para describir dominios y problemas de planificación mediante acciones, precondiciones, efectos, objetos, estado inicial y metas.',
    ejemplo: 'Definir una acción mover con precondición estar-en y efecto cambiar de ubicación.',
    prioridad: 27,
  },
  {
    termino: 'Minimax',
    aliases: ['minimax'],
    definicion:
      'Algoritmo para juegos adversarios que elige una jugada suponiendo que el rival responderá de forma óptima.',
    ejemplo: 'Elegir una jugada de tres en raya maximizando el peor resultado posible.',
    prioridad: 28,
  },
  {
    termino: 'Poda alfa-beta',
    aliases: ['poda alfa-beta', 'alfa beta', 'alpha beta'],
    definicion:
      'Optimización de minimax que evita explorar ramas que no pueden cambiar la decisión final.',
    ejemplo: 'No evaluar una continuación si ya existe una alternativa garantizada mejor.',
    prioridad: 29,
  },
  {
    termino: 'Algoritmos bioinspirados',
    aliases: ['algoritmos bioinspirados', 'bioinspirados'],
    definicion:
      'Familia de algoritmos que toma inspiración de procesos naturales o biológicos para buscar, optimizar o adaptar soluciones.',
    ejemplo: 'Usar evolución, colonias de hormigas o enjambres como metáforas algorítmicas.',
    prioridad: 30,
  },
  {
    termino: 'Algoritmos genéticos',
    aliases: ['algoritmos genéticos', 'algoritmos geneticos'],
    definicion:
      'Métodos evolutivos que mantienen poblaciones de soluciones y aplican selección, cruce y mutación para mejorar resultados.',
    ejemplo: 'Evolucionar horarios candidatos hasta reducir solapamientos.',
    prioridad: 31,
  },
  {
    termino: 'Colonias de hormigas artificiales',
    aliases: ['colonias de hormigas artificiales', 'colonias de hormigas'],
    definicion:
      'Métodos de optimización inspirados en rastros de feromonas y comportamiento colectivo de hormigas.',
    ejemplo: 'Buscar rutas cortas reforzando caminos buenos entre nodos.',
    prioridad: 32,
  },
  {
    termino: 'Creatividad computacional',
    aliases: ['creatividad computacional'],
    definicion:
      'Área que estudia sistemas capaces de generar artefactos novedosos y valiosos según criterios explícitos o aprendidos.',
    ejemplo: 'Un sistema que propone melodías o diseños y los evalúa con restricciones.',
    prioridad: 33,
  },
  {
    termino: 'Inteligencia emergente',
    aliases: ['inteligencia emergente'],
    definicion:
      'Comportamiento inteligente que aparece por interacción de múltiples componentes o agentes simples, aunque cada uno sea limitado.',
    ejemplo:
      'Un enjambre que encuentra rutas eficientes sin que una unidad tenga el plan completo.',
    prioridad: 34,
  },
  {
    termino: 'Sistema experto',
    aliases: ['sistema experto', 'sistemas expertos'],
    definicion:
      'Sistema basado en conocimiento que aplica reglas, hechos o modelos expertos para aconsejar, diagnosticar o decidir en un dominio concreto.',
    ejemplo: 'Un asistente que recomienda tratamientos aplicando reglas clínicas revisables.',
    prioridad: 35,
  },
  {
    termino: 'Sistema de apoyo a la decisión',
    aliases: ['sistema de apoyo a la decisión', 'sistema de apoyo a la decision', 'dss'],
    definicion:
      'Herramienta que ayuda a una persona a analizar opciones y tomar decisiones, sin sustituir necesariamente el juicio humano.',
    ejemplo: 'Un panel que prioriza pacientes según riesgo y explica los factores usados.',
    prioridad: 36,
  },
  {
    termino: 'Ontología',
    aliases: ['ontología', 'ontologia'],
    definicion:
      'Especificación explícita de conceptos, relaciones y restricciones de un dominio para compartir y razonar sobre conocimiento.',
    ejemplo: 'Una ontología académica con asignaturas, profesores, estudiantes y prerrequisitos.',
    prioridad: 37,
  },
  {
    termino: 'RDF',
    aliases: ['rdf'],
    definicion:
      'Modelo de datos de la Web Semántica que expresa conocimiento como triples sujeto-predicado-objeto.',
    ejemplo: 'curso:IA ex:tieneTema tema:Busqueda.',
    prioridad: 38,
  },
  {
    termino: 'RDFS',
    aliases: ['rdfs', 'rdf schema'],
    definicion:
      'Vocabulario que amplía RDF con clases, propiedades, dominios, rangos y relaciones básicas entre recursos.',
    ejemplo: 'Declarar que una propiedad tiene como dominio Persona y como rango Mascota.',
    prioridad: 39,
  },
  {
    termino: 'OWL',
    aliases: ['owl'],
    definicion:
      'Lenguaje de ontologías de la Web Semántica que permite expresar clases, propiedades y restricciones con distintos niveles de expresividad.',
    ejemplo: 'Definir que una clase es disjunta de otra o que una propiedad es transitiva.',
    prioridad: 40,
  },
  {
    termino: 'OWL Lite',
    aliases: ['owl lite'],
    definicion:
      'Sublenguaje de OWL pensado para jerarquías de conceptos y restricciones simples sobre esos conceptos.',
    ejemplo: 'Describir una taxonomía básica de clases con restricciones sencillas.',
    prioridad: 41,
  },
  {
    termino: 'OWL DL',
    aliases: ['owl dl'],
    definicion:
      'Sublenguaje de OWL que busca alta expresividad manteniendo completitud computacional, decidibilidad y razonamiento automático viable.',
    ejemplo: 'Modelar restricciones de una ontología que un razonador pueda comprobar.',
    prioridad: 42,
  },
  {
    termino: 'OWL Full',
    aliases: ['owl full'],
    definicion:
      'Variante de OWL con expresividad máxima, pensada para combinar recursos RDF/OWL con menos garantías prácticas de razonamiento decidible.',
    ejemplo:
      'Usarlo cuando prima la flexibilidad expresiva frente a las garantías de inferencia automática.',
    prioridad: 43,
  },
  {
    termino: 'SPARQL',
    aliases: ['sparql'],
    definicion:
      'Lenguaje de consulta para recuperar y combinar información expresada como grafos RDF.',
    ejemplo: 'Consultar todos los recursos que tienen una propiedad determinada.',
    prioridad: 41,
  },
  {
    termino: 'Web Semántica',
    aliases: ['web semántica', 'web semantica'],
    definicion:
      'Extensión de la web orientada a publicar datos con significado explícito mediante identificadores, vocabularios y relaciones procesables por máquinas.',
    ejemplo: 'Datos enlazados que permiten consultar autores, cursos y conceptos relacionados.',
    prioridad: 42,
  },
];

function construirEntradasVocabulario(
  tema: string,
  chunks: ReadonlyArray<ChunkParaGeneracion>,
  maxEntradas: number,
): ReadonlyArray<EntradaVocabulario> {
  const entradas = new Map<string, EntradaVocabulario>();
  const textoNormalizado = normalizarClaveConcepto(
    chunks.map((chunk) => textoVocabularioSinBoilerplate(chunk.texto)).join(' '),
  );

  const anadir = (entrada: EntradaVocabulario) => {
    if (!terminoValidoVocabulario(entrada.termino)) return;
    const clave = normalizarClaveConcepto(entrada.termino);
    const previa = entradas.get(clave);
    if (
      previa === undefined ||
      (previa.referencia === undefined && entrada.referencia !== undefined) ||
      entrada.prioridad < previa.prioridad
    ) {
      entradas.set(clave, entrada);
    }
  };

  for (const definicion of DEFINICIONES_VOCABULARIO) {
    const aliasesDeteccion =
      definicion.apoyo === true
        ? (definicion.aliasesReferencia ?? definicion.aliases)
        : definicion.aliases;
    const aparece = aliasesDeteccion.some((alias) => contieneAlias(textoNormalizado, alias));
    const activado = definicionVocabularioActivada(definicion, tema, textoNormalizado);
    if (!aparece && !activado) continue;
    const chunk = chunkParaAliases(definicion.aliasesReferencia ?? definicion.aliases, chunks);
    anadir({
      termino: definicion.termino,
      definicion: definicion.definicion,
      ...(definicion.ejemplo !== undefined ? { ejemplo: definicion.ejemplo } : {}),
      ...(chunk !== undefined
        ? {
            referencia: referenciaExactaChunk(chunk),
            fragmento: fragmentoVocabulario(
              chunk,
              definicion.aliasesReferencia ?? definicion.aliases,
            ),
          }
        : {}),
      prioridad: definicion.prioridad,
      apoyo: definicion.apoyo === true && chunk === undefined,
    });
  }

  for (const entrada of extraerDefinicionesExplicitas(chunks)) anadir(entrada);

  const minimoEntradasSolidas = 7;
  for (const concepto of conceptosDesdeChunks(chunks)) {
    if (entradas.size >= minimoEntradasSolidas) break;
    if (!terminoSeguroExtraidoVocabulario(concepto)) continue;
    if (entradas.has(normalizarClaveConcepto(concepto))) continue;
    const chunk = chunkParaConcepto(concepto, chunks);
    if (chunk === undefined || !terminoValidoVocabulario(concepto)) continue;
    const definicion = definicionDesdeChunk(concepto, chunk);
    if (definicion === undefined) continue;
    anadir({
      termino: concepto,
      definicion,
      ejemplo: `Usarlo para explicar un caso de ${tema} y comprobar qué parte sostiene el temario.`,
      referencia: referenciaExactaChunk(chunk),
      fragmento: fragmentoVocabulario(chunk, [concepto]),
      prioridad: 60,
      apoyo: false,
    });
  }

  return [...entradas.values()]
    .sort((a, b) => Number(a.apoyo) - Number(b.apoyo) || a.prioridad - b.prioridad)
    .slice(0, Math.max(8, maxEntradas));
}

function extraerDefinicionesExplicitas(
  chunks: ReadonlyArray<ChunkParaGeneracion>,
): ReadonlyArray<EntradaVocabulario> {
  const entradas: EntradaVocabulario[] = [];
  for (const chunk of chunks) {
    const texto = textoVocabularioSinBoilerplate(chunk.texto).replace(/\s+/g, ' ').trim();
    const matches = texto.matchAll(
      /(?:^|[.;]\s+|[»"]\s+)([A-ZÁÉÍÓÚÑ][\p{L}\p{N}ÁÉÍÓÚáéíóúñÑ /-]{3,70}):\s+([^.;:]{24,240}[.;])/gu,
    );
    for (const match of matches) {
      const termino = limpiarConcepto(match[1] ?? '');
      const definicionCruda = limpiarDefinicion(match[2] ?? '');
      if (!terminoValidoVocabulario(termino) || definicionCruda.length < 30) continue;
      if (!definicionValidaVocabulario(definicionCruda)) continue;
      entradas.push({
        termino: capitalizarConcepto(termino),
        definicion: definicionCruda,
        referencia: referenciaExactaChunk(chunk),
        fragmento: fragmentoVocabulario(chunk, [termino]),
        prioridad: 45,
        apoyo: false,
      });
    }
  }
  return entradas;
}

function definicionValidaVocabulario(definicion: string): boolean {
  const clave = normalizarClaveConcepto(definicion);
  if (/[,(]\.$/u.test(definicion.trim())) return false;
  if (/\brespuesta\s+a\s+la\s+pregunta\b/u.test(clave)) return false;
  if (/^pregunta\s+\d+\b/u.test(clave)) return false;
  if (
    /\b(este caso|la definicion formal|tal que y|aplicar en es|ideas clave|test inteligencia artificial)\b/u.test(
      clave,
    )
  )
    return false;
  return true;
}

function exportarVocabularioMarkdown(
  tema: string,
  entradas: ReadonlyArray<EntradaVocabulario>,
): string {
  const esenciales = entradas.filter((entrada) => !entrada.apoyo);
  const apoyo = entradas.filter((entrada) => entrada.apoyo);
  const out = [
    `# Vocabulario clave: ${tema}`,
    '',
    'Glosario ordenado por importancia docente. Las referencias se incluyen solo cuando el término queda sostenido por el temario; los términos necesarios sin apoyo literal aparecen marcados sin referencia directa.',
    '',
    '## Términos esenciales',
    '',
    ...esenciales.flatMap((entrada, indice) => entradaMarkdown(entrada, indice + 1)),
  ];
  if (apoyo.length > 0) {
    out.push(
      '## Términos de apoyo sin referencia directa',
      '',
      ...apoyo.flatMap((entrada, indice) => entradaMarkdown(entrada, indice + 1)),
    );
  }
  out.push(...tablaResumenVocabulario(entradas));
  return out.join('\n');
}

function entradaMarkdown(entrada: EntradaVocabulario, indice: number): ReadonlyArray<string> {
  const referencia = entrada.referencia ?? 'sin referencia directa en el temario seleccionado';
  return [
    `${String(indice)}. **${entrada.termino}**: ${entrada.definicion}`,
    ...(entrada.ejemplo !== undefined ? [`   - Ejemplo: ${entrada.ejemplo}`] : []),
    `   - Referencia: ${referencia}.`,
    ...(entrada.fragmento !== undefined ? [`   - Fragmento: "${entrada.fragmento}"`] : []),
    '',
  ];
}

function tablaResumenVocabulario(
  entradas: ReadonlyArray<EntradaVocabulario>,
): ReadonlyArray<string> {
  return [
    '## Tabla resumen',
    '',
    '| # | Término | Definición breve | Ejemplo | Referencia |',
    '|---:|---|---|---|---|',
    ...entradas
      .map((entrada, indice) =>
        [
          String(indice + 1),
          celdaTabla(entrada.termino),
          celdaTabla(recortarTexto(entrada.definicion, 150)),
          celdaTabla(entrada.ejemplo ?? ''),
          celdaTabla(entrada.referencia ?? 'Sin referencia directa'),
        ].join(' | '),
      )
      .map((fila) => `| ${fila} |`),
    '',
  ];
}

function normalizarMarkdownVocabulario(
  titulo: string,
  cuerpo: string,
  entradasFallback: ReadonlyArray<EntradaVocabulario>,
): string {
  const limpio = sanitizarMarkdownDocente(
    cuerpo
      .trim()
      .replace(/^```(?:markdown|md)?\s*/iu, '')
      .replace(/```$/u, '')
      .trim(),
  );
  const conTitulo = limpio.startsWith('#') ? limpio : `${titulo}\n\n${limpio}`;
  if (/^##\s+Tabla resumen\b/imu.test(conTitulo))
    return conTitulo.endsWith('\n') ? conTitulo : `${conTitulo}\n`;
  return [conTitulo, '', ...tablaResumenVocabulario(entradasFallback)].join('\n');
}

function vocabularioMarkdownDebil(texto: string): boolean {
  const normalizado = texto.replace(/\s+/g, ' ').trim();
  return /Definición de trabajo: concepto del tema|concepto que debe explicarse|Pregunta de comprobación|Los siguientes son|En función del resultado existen/iu.test(
    normalizado,
  );
}

/**
 * Devuelve el motivo concreto por el que un material tiene citas débiles o
 * técnicas, o `undefined` si las citas son publicables. El motivo se usa
 * para el reintento correctivo con el modelo y para que el aviso de
 * degradación explique qué pasó en vez de un genérico.
 */
export function motivoCitasDebiles(texto: string): string | undefined {
  const normalizado = texto.replace(/\s+/g, ' ').trim();
  if (/\bsrc_[a-z0-9_:-]+\b/iu.test(normalizado)) {
    return 'muestra un id técnico de fuente (src_...) en vez de la cita docente';
  }
  if (/\bchunk(?:s)?\b/iu.test(normalizado)) {
    return 'menciona un id técnico de chunk en vez de la cita docente PDF/Tema, página y párrafo';
  }
  if (/\?\?/u.test(normalizado)) {
    return 'contiene marcadores sin resolver ("??")';
  }
  if (/FORUM_CITA_NO_VERIFICABLE/iu.test(normalizado)) {
    return 'incluye una cita marcada como no verificable';
  }
  if (/\bPDF\s*,?\s*p(?:á?g(?:ina)?)?\.?\s*\d+/iu.test(normalizado)) {
    return `usa citas incompletas tipo "PDF, p. N"; el formato exigido es ${INSTRUCCION_FORMATO_CITA}`;
  }
  if (/\bTema\s+\d+\s*,\s*p\.\s*\d+(?:\s*,\s*p\.\s*\d+)+/iu.test(normalizado)) {
    return 'agrupa varias páginas en una sola cita; cada cita debe apuntar a una página y párrafo concretos';
  }

  const lineasReferencia = texto
    .split(/\r?\n/u)
    .map((linea) => linea.trim())
    .filter((linea) => /^(?:[-*]\s*)?(?:Referencia|Fuente|Cita)\s*:/iu.test(linea));

  for (const linea of lineasReferencia) {
    if (/sin referencia directa/iu.test(linea)) continue;
    if (referenciaExactaVisible(linea)) continue;
    if (/\b(?:PDF|Tema\s+\d+|temario|documento)\b/iu.test(linea)) {
      return `tiene líneas de referencia sin página y párrafo verificables; el formato exigido es ${INSTRUCCION_FORMATO_CITA}`;
    }
  }
  return undefined;
}

function referenciaExactaVisible(linea: string): boolean {
  return /(?:PDF\/Tema|Tema)\s*:.+?(?:p\.|página)\s*\d+.+?(?:párr\.|párrafo|bloque)\s*\d+/iu.test(
    linea,
  );
}

function chunkParaAliases(
  aliases: ReadonlyArray<string>,
  chunks: ReadonlyArray<ChunkParaGeneracion>,
): ChunkParaGeneracion | undefined {
  let mejor: { readonly chunk: ChunkParaGeneracion; readonly score: number } | undefined;
  for (const chunk of chunks) {
    const texto = normalizarClaveConcepto(textoVocabularioSinBoilerplate(chunk.texto));
    for (const alias of aliases) {
      const clave = normalizarClaveConcepto(alias);
      if (!contieneAlias(texto, alias)) continue;
      const palabras = clave.split(' ').length;
      const score = palabras * 10 + (texto.includes(`${clave}:`) ? 4 : 0);
      if (score > (mejor?.score ?? 0)) mejor = { chunk, score };
    }
  }
  return mejor?.chunk;
}

function contieneAlias(textoNormalizado: string, alias: string): boolean {
  const clave = normalizarClaveConcepto(alias);
  if (clave.length <= 2)
    return new RegExp(`\\b${escaparRegex(clave)}\\b`, 'u').test(textoNormalizado);
  return new RegExp(`\\b${escaparRegex(clave)}\\b`, 'u').test(textoNormalizado);
}

function textoVocabularioSinBoilerplate(texto: string): string {
  return texto
    .replace(/[▸•]+/gu, ' ')
    .replace(/\bRespuesta\s+a\s+la\s+pregunta\s+\d+\s*:[^.]{0,320}\.?/giu, ' ')
    .replace(/\bRespuesta\s+a\s+la\s+pregunta\b[^.]{0,260}\.?/giu, ' ')
    .replace(/\bPregunta\s+\d+\s*:[^.]{0,320}\.?/giu, ' ')
    .replace(/\bDesarrollo\s+paso\s+a\s+paso\b[^.]{0,320}\.?/giu, ' ')
    .replace(/\bAl\s+final\s+tendremos\s+lo\s+siguiente\b[^.]{0,220}\.?/giu, ' ')
    .replace(
      /\b(?:Test|Solución|Ejercicios?)\s+Inteligencia artificial e ingeniería del conocimiento\s+Tema\s+\d+\b[\s\S]{0,120}/giu,
      ' ',
    )
    .replace(/\bInteligencia artificial e ingeniería del conocimiento\s+Tema\s+\d+\b/giu, ' ')
    .replace(/\bIdeas clave\b[\s\S]{0,260}?\bTema\s+\d+\b\.?/giu, ' ')
    .replace(/\bIdeas clave\b[\s\S]{0,220}$/giu, ' ')
    .replace(
      /\bIntroducción y objetivos\s+Para estudiar este tema debes completarlo\b[^.]{0,260}/giu,
      ' ',
    )
    .replace(/\bdisponibles en el aula virtual bajo licencia CEDRO\b[^.]{0,180}/giu, ' ');
}

function definicionVocabularioActivada(
  definicion: DefinicionVocabulario,
  tema: string,
  textoNormalizado: string,
): boolean {
  if (definicion.activarSi === undefined) return false;
  if (definicion.apoyo !== true) return definicion.activarSi.test(textoNormalizado);

  const temaNormalizado = normalizarClaveConcepto(tema);
  const esTemaIntroductorio =
    /\btema 1\b/u.test(temaNormalizado) ||
    /\b(introduccion|inteligencia artificial|ingenieria del conocimiento)\b/u.test(temaNormalizado);
  if (!esTemaIntroductorio) return false;
  return /\b(inteligencia artificial|ia)\b/u.test(textoNormalizado);
}

function definicionDesdeChunk(concepto: string, chunk: ChunkParaGeneracion): string | undefined {
  const frases = textoVocabularioSinBoilerplate(chunk.texto)
    .replace(/\s+/g, ' ')
    .split(/(?<=[.!?])\s+/u)
    .map((frase) => frase.trim())
    .filter((frase) => frase.length >= 40);
  const clave = normalizarClaveConcepto(concepto);
  const frase = frases.find((candidata) => normalizarClaveConcepto(candidata).includes(clave));
  if (frase === undefined) return undefined;
  return limpiarDefinicion(frase);
}

function limpiarDefinicion(texto: string): string {
  const limpio = textoVocabularioSinBoilerplate(texto)
    .replace(/\s+/g, ' ')
    .replace(/\s+([.;,:])/gu, '$1')
    .trim();
  if (limpio.length === 0) return limpio;
  const conPunto = /[.!?]$/u.test(limpio) ? limpio : `${limpio}.`;
  return `${conPunto.slice(0, 1).toLocaleUpperCase('es')}${conPunto.slice(1)}`;
}

function fragmentoVocabulario(chunk: ChunkParaGeneracion, aliases: ReadonlyArray<string>): string {
  const texto = textoVocabularioSinBoilerplate(chunk.texto).replace(/\s+/g, ' ').trim();
  const alrededor = recortarAlrededorDeAlias(texto, aliases, 240);
  const limpio = alrededor
    .replace(/\bLos siguientes son\b.*$/iu, '')
    .replace(/\bEn función del resultado\b.*$/iu, '')
    .replace(/\s+/g, ' ')
    .trim();
  return limpio.length > 0 ? limpio : extractoLiteral(texto, 120);
}

function recortarAlrededorDeAlias(
  texto: string,
  aliases: ReadonlyArray<string>,
  max: number,
): string {
  const lower = texto.toLocaleLowerCase('es');
  let indice = -1;
  let longitudAlias = 0;
  for (const alias of aliases) {
    const variantes = variantesAlias(alias);
    for (const variante of variantes) {
      const i = lower.indexOf(variante.toLocaleLowerCase('es'));
      if (i >= 0 && (indice < 0 || i < indice)) {
        indice = i;
        longitudAlias = variante.length;
      }
    }
  }
  if (indice < 0) return extractoLiteral(texto, max);
  const anteriorPunto = Math.max(
    texto.lastIndexOf('.', indice - 1),
    texto.lastIndexOf(';', indice - 1),
    texto.lastIndexOf('?', indice - 1),
    texto.lastIndexOf('!', indice - 1),
  );
  const inicio = anteriorPunto >= 0 ? anteriorPunto + 1 : Math.max(0, indice - 80);
  const siguiente = siguienteCorteTexto(texto, indice + longitudAlias);
  const fin = siguiente >= 0 ? siguiente + 1 : Math.min(texto.length, indice + max);
  const candidato = texto.slice(inicio, fin).trim();
  if (candidato.length <= max) return candidato;
  const margen = Math.max(0, indice - inicio - 60);
  return `${candidato.slice(margen, margen + max).trim()}...`;
}

function siguienteCorteTexto(texto: string, desde: number): number {
  const cortes = ['.', ';', '?', '!']
    .map((simbolo) => texto.indexOf(simbolo, desde))
    .filter((indice) => indice >= 0);
  return cortes.length > 0 ? Math.min(...cortes) : -1;
}

function variantesAlias(alias: string): ReadonlyArray<string> {
  const base = alias.trim();
  const sinDiacriticos = base.normalize('NFD').replace(/\p{Diacritic}/gu, '');
  return [...new Set([base, sinDiacriticos])].filter((valor) => valor.length > 0);
}

function celdaTabla(texto: string): string {
  return texto.replace(/\|/g, '\\|').replace(/\s+/g, ' ').trim();
}

function terminoValidoVocabulario(termino: string): boolean {
  const limpio = termino.replace(/\s+/g, ' ').trim();
  const clave = normalizarClaveConcepto(limpio);
  const acronimosCortos = new Set(['ia', 'ic', 'rdf', 'owl']);
  if ((clave.length < 4 && !acronimosCortos.has(clave)) || clave.length > 80) return false;
  if (esConceptoRuido(clave)) return false;
  if (/^(especificaciones|conceptos basicos|introduccion y objetivos)$/u.test(clave)) return false;
  if (/^respuesta\s+a\s+la\s+pregunta(?:\s+\d+)?$/u.test(clave)) return false;
  if (/^pregunta\s+\d+(?:\b|$)/u.test(clave)) return false;
  if (/\b(sera|será|resumiendo|despues|después|siguiente|tendremos)\b/u.test(clave)) return false;
  if (clave.split(' ').length > 6) return false;
  if (/^(los|las|un|una|en|segun|según|estos|estas|este|esta|esto|ya|al)\b/u.test(clave))
    return false;
  if (/\b(que|tal|como|aunque|cuando|donde|pongamos|ejemplo|premisas)\b/u.test(clave)) return false;
  if (
    /\b(referencias?\s+bibliograficas?|bibliografica|cedro|labra|gayo|allan|consortium|berners|socialresearchmethods|definicion\s+seria|definicion\s+formal|conceptos\s+basicos|hasta\s+hace|queda\s+relegado|imaginemos|siguiente\s+forma|world\s+wide\s+web|semantic\s+network\s+model|algoritmo\s+es\s+muy\s+sencillo)\b/u.test(
      clave,
    )
  )
    return false;
  if (
    /^(el de problema|la definicion formal es la siguiente|imaginemos el siguiente caso)$/u.test(
      clave,
    )
  )
    return false;
  if (
    /\b(son|estan|están|existen|puede|pueden|debe|deben|hay|tiene|tienen|permite|permiten|incluye|incluyen|veremos|trataremos)\b/u.test(
      clave,
    )
  ) {
    return false;
  }
  return true;
}

function terminoSeguroExtraidoVocabulario(termino: string): boolean {
  const limpio = termino.replace(/\s+/g, ' ').trim();
  const clave = normalizarClaveConcepto(limpio);
  if (!terminoValidoVocabulario(limpio)) return false;
  if (/^[A-ZÁÉÍÓÚÑ][a-záéíóúñ]+$/u.test(limpio) && !/^(rdf|rdfs|owl|sparql|pddl)$/u.test(clave))
    return false;
  if (
    /\b(fuente|figura|tabla|ideas clave|introduccion y objetivos|referencias bibliograficas)\b/u.test(
      clave,
    )
  )
    return false;
  return true;
}

function conceptosDesdeChunks(chunks: ReadonlyArray<ChunkParaGeneracion>): ReadonlyArray<string> {
  const texto = chunks.map((chunk) => textoVocabularioSinBoilerplate(chunk.texto)).join(' ');
  const vistos = new Set<string>();
  const out: string[] = [];
  const agregar = (candidato: string) => {
    const limpio = limpiarConcepto(candidato);
    const clave = limpio
      .normalize('NFD')
      .replace(/\p{Diacritic}/gu, '')
      .toLocaleLowerCase('es')
      .replace(/[^\p{L}\p{N}]+/gu, ' ')
      .trim();
    if (clave.length < 4 || vistos.has(clave) || !terminoValidoVocabulario(limpio)) return;
    vistos.add(clave);
    out.push(capitalizarConcepto(limpio));
  };

  for (const match of texto.matchAll(/\b\d+\.\s*\d+\.\s*([A-ZÁÉÍÓÚÑ][^.:]{6,90})/gu)) {
    agregar(match[1] ?? '');
  }
  for (const match of texto.matchAll(/\b([A-ZÁÉÍÓÚÑ][\p{L}ÁÉÍÓÚáéíóúñÑ ]{5,80}):/gu)) {
    agregar(match[1] ?? '');
  }
  for (const match of texto.matchAll(
    /\b(inteligencia artificial|ingeniería del conocimiento|aprendizaje automático|procesado de lenguaje natural|representación del conocimiento|deducción lógica|lógica difusa|redes semánticas|redes de creencia|creatividad computacional|métodos estadísticos|redes de neuronas artificiales|algoritmos genéticos|colonias de hormigas artificiales|satisfacibilidad booleana|sistemas expertos|ontologías)\b/giu,
  )) {
    agregar(match[1] ?? '');
  }
  const candidatos =
    texto.match(/\b[A-ZÁÉÍÓÚÑ][\p{L}\p{N}]{3,}(?:\s+[A-ZÁÉÍÓÚÑ]?\p{L}{3,}){0,2}/gu) ?? [];
  for (const candidato of candidatos) agregar(candidato);
  return out.length > 0 ? out : ['Conceptos principales', 'Aplicaciones', 'Limitaciones'];
}

function chunkParaConcepto(
  concepto: string,
  chunks: ReadonlyArray<ChunkParaGeneracion>,
): ChunkParaGeneracion | undefined {
  const clave = normalizarClaveConcepto(concepto);
  const palabras = clave.split(' ').filter((p) => p.length > 2);
  let mejor: { chunk: ChunkParaGeneracion; score: number } | undefined;
  for (const chunk of chunks) {
    const texto = normalizarClaveConcepto(textoVocabularioSinBoilerplate(chunk.texto));
    let score = 0;
    if (texto.includes(clave)) score += 5;
    const coincidencias = palabras.filter((p) => texto.includes(p)).length;
    if (palabras.length >= 3 && coincidencias === palabras.length) score += 3;
    if (new RegExp(`\\b\\d+\\s+\\d+\\s+${escaparRegex(clave)}\\b`, 'u').test(texto)) score += 6;
    if (score > (mejor?.score ?? 0)) mejor = { chunk, score };
  }
  return mejor?.chunk;
}

function limpiarConcepto(texto: string): string {
  let limpio = texto.replace(/\s+/g, ' ').trim();
  limpio = limpio
    .replace(/\b(En este|La IA es|Según|Aunque|Sin embargo|Desde el punto|Por otro)\b.*$/u, '')
    .replace(/\b(para que|ya que|como producto)\b.*$/u, '')
    .replace(/[.;,]$/u, '')
    .trim();
  if (limpio.length > 72)
    limpio = limpio
      .slice(0, 72)
      .replace(/\s+\S*$/u, '')
      .trim();
  return limpio;
}

function capitalizarConcepto(texto: string): string {
  const limpio = texto.replace(/\s+/g, ' ').trim();
  if (limpio.length === 0) return limpio;
  return `${limpio.slice(0, 1).toLocaleUpperCase('es')}${limpio.slice(1)}`;
}

function normalizarClaveConcepto(texto: string): string {
  return texto
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLocaleLowerCase('es')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

function escaparRegex(texto: string): string {
  return texto.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

const RUIDO_CONCEPTOS: ReadonlySet<string> = new Set([
  'tema',
  'indice',
  'esquema',
  'videoclase',
  'videoclases',
  'ideas clave',
  'programa',
  'en particular trataremos',
  'introduccion',
  'introducción',
  'introduccion y objetivos',
  'introducción y objetivos',
  'historia',
  'breve historia',
  'breve historia de la inteligencia artificial',
  'la inteligencia artificial hoy en dia',
  'la inteligencia artificial hoy en día',
  'figura',
  'fuente',
  'ejemplo',
  'paso',
  'procesado',
  'tarea',
  'acciones',
  'solucion',
  'solución',
  'respuesta',
  'respuesta a la pregunta',
  'pregunta',
  'test',
]);

function esConceptoRuido(clave: string): boolean {
  if (RUIDO_CONCEPTOS.has(clave)) return true;
  if (clave.includes('esquema') || clave.includes('videoclase')) return true;
  if (/^pregunta\s+\d+\b/u.test(clave)) return true;
  return /^(segun|estos|estas|este|esta|otro|otra|aunque|dependiendo|dicha|dicho|por|para|tambien|también|accede|fuente|figura|ideas clave)\b/u.test(
    clave,
  );
}

function recortarTexto(texto: string, max: number): string {
  const limpio = texto.replace(/\s+/g, ' ').trim();
  if (limpio.length <= max) return limpio;
  return `${limpio.slice(0, max).trim()}...`;
}

async function chatConTimeout(
  driver: DriverLLM,
  args: ChatArgs,
  timeoutMs = TIMEOUT_MATERIAL_DEFECTO_MS,
): Promise<RespuestaLLM> {
  if (timeoutMs <= 0) throw new Error(`Timeout generando material tras ${String(timeoutMs)} ms`);
  const abortController = new AbortController();
  let agotado = false;
  let timeout: ReturnType<typeof setTimeout> | undefined;
  const llamada = driver.chat({ ...args, señalAbort: abortController.signal });
  const limite = new Promise<never>((_resolve, reject) => {
    timeout = setTimeout(() => {
      agotado = true;
      abortController.abort();
      reject(new Error(`Timeout generando material tras ${String(timeoutMs)} ms`));
    }, timeoutMs);
  });
  if (typeof timeout === 'object' && timeout !== null && 'unref' in timeout) {
    timeout.unref();
  }
  try {
    return await Promise.race([llamada, limite]);
  } finally {
    if (timeout !== undefined) clearTimeout(timeout);
    if (agotado) void llamada.catch(() => undefined);
  }
}
