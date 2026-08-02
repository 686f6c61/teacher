/**
 * @module @uni-686f6c61/teacher-forum/types
 *
 * Tipos canónicos del foro del curso (fase 13 F13-F1).
 *
 * Modelo:
 *   - `PreguntaAlumno`: lo que el alumno pregunta al asistente.
 *   - `ChunkContexto`: forma mínima de un chunk de temario para el
 *     foro. El caller proporciona la lista (el paquete NO toca BD).
 *   - `ReferenciaCita`: cita literal sub-string exacto de un chunk
 *     fuente. **Skin-in-the-game obligatorio**: el `fragmentoLiteral`
 *     debe aparecer en el `chunkId` que indica.
 *   - `ParrafoRespuesta`: un párrafo del asistente con N
 *     referencias. Si todas se omiten por anti-alucinación, el
 *     párrafo se marca con `confianza: 'sin_evidencia'`.
 *   - `RespuestaForo`: respuesta completa con métricas de auditoría
 *     (chunks consultados, modelo, tiempo, confianza global).
 *
 * Reglas de agnosticidad de dominio (regla F12):
 *   - Estos tipos no presuponen ninguna asignatura concreta. El
 *     campo `idiomaPreferido` es opcional; el idioma real de salida
 *     también puede venir del caller como `idiomaSalida`.
 */

export interface PreguntaAlumno {
  /** Texto de la pregunta, en lenguaje natural. */
  readonly texto: string;
  /** Id de la asignatura sobre la que se pregunta. */
  readonly asignaturaId: string;
  /**
   * Idioma preferido para la respuesta si el caller no pasa otra
   * instrucción explícita.
   */
  readonly idiomaPreferido?: 'es-ES' | 'en';
}

/**
 * Forma mínima de un chunk de temario consumida por el foro. Es
 * deliberadamente más pequeña que `RegistroChunk` de `teacher-kb`
 * para evitar acoplamiento al esquema interno de la BD.
 */
export interface ChunkContexto {
  readonly id: string;
  readonly texto: string;
  /** Página del documento original (opcional, para la cita "humana"). */
  readonly pagina?: number;
  /** Tema sugerido del chunk (opcional). */
  readonly temaSugerido?: string;
  /** Tema curado/vinculado si el corpus ya ha pasado por revisión de temas. */
  readonly temaVinculado?: string;
  /** Título humano del PDF o fuente de origen. */
  readonly fuenteTitulo?: string;
  /** Ruta de la fuente original, usada solo como respaldo humano. */
  readonly fuenteRuta?: string;
  /** Párrafo o bloque inicial dentro de la página. */
  readonly parrafoInicio?: number;
  /** Párrafo o bloque final dentro de la página. */
  readonly parrafoFin?: number;
  /** Índice de bloque dentro de la página cuando no hay párrafos reales. */
  readonly bloquePagina?: number;
  /** Total de bloques detectados en la página. */
  readonly bloquesPagina?: number;
}

export interface ReferenciaCita {
  /** Id del chunk de temario citado. */
  readonly chunkId: string;
  /**
   * Fragmento LITERAL substring exacto del chunk citado. Máximo 300
   * caracteres. NO parafraseado, NO traducido.
   */
  readonly fragmentoLiteral: string;
  /** Texto humano corto, ej. "Tema 5, p. 12". */
  readonly fuente?: string;
}

/**
 * Indicador de fiabilidad de un párrafo o de la respuesta completa.
 *
 *   - `alta`: el 100 % de las referencias del párrafo (o de la
 *     respuesta) son substrings verificados.
 *   - `media`: 50 ≤ % verificables < 100.
 *   - `baja`: 0 < % verificables < 50.
 *   - `sin_evidencia`: 0 % verificables (todas las referencias se
 *     omitieron por anti-alucinación).
 */
export type ConfianzaForo = 'alta' | 'media' | 'baja' | 'sin_evidencia';

export interface ParrafoRespuesta {
  readonly texto: string;
  /** Referencias verificadas (las inverificables se descartan). */
  readonly referencias: ReadonlyArray<ReferenciaCita>;
  /** Confianza del párrafo según ratio de citas verificables. */
  readonly confianza: ConfianzaForo;
}

export interface RespuestaForo {
  /** Id de la pregunta (derivado del hash del texto o pasado por el caller). */
  readonly preguntaId: string;
  /** Fecha ISO 8601 de generación. Determinista con reloj inyectable. */
  readonly fecha: string;
  /** Modelo LLM usado. */
  readonly modelo: string;
  /** Lista de párrafos con sus referencias. Puede estar vacía si no hay evidencia. */
  readonly parrafos: ReadonlyArray<ParrafoRespuesta>;
  /** Ids de los chunks consultados (top-K antes de la generación). */
  readonly chunksConsultados: ReadonlyArray<string>;
  /** Tiempo total transcurrido en milisegundos. */
  readonly tiempoMs: number;
  /** Confianza global agregada. */
  readonly confianza: ConfianzaForo;
  /** Advertencias estructuradas (códigos `FORUM_*`). */
  readonly advertencias: ReadonlyArray<string>;
}
