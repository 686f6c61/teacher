/**
 * @module @uni-686f6c61/teacher-generation/types
 *
 * Tipos canónicos del generador de ejercicios (fase 11 F11-G1).
 *
 * Los 4 tipos del producto cerrado por el product owner:
 *   - `test_opcion_multiple`: opción única con 4 opciones A/B/C/D y exactamente 1
 *     correcta.
 *   - `pregunta_abierta`: enunciado + respuesta modelo + 3..5 puntos
 *     clave para corrección.
 *   - `problema_calculo`: enunciado formal + solución + pasos.
 *   - `ejercicio_codigo`: lenguaje + casos de prueba.
 *
 * **Skin-in-the-game obligatorio**: cada ejercicio incluye `cita`
 * con `fragmentoLiteral` (≤300 chars) que DEBE aparecer como
 * substring exacto en el chunk fuente. La defensa anti-alucinación
 * en `generador.ts` rechaza ejercicios cuya cita no es verificable.
 *
 * @see packages/teacher-generation/src/schema.ts
 * @see packages/teacher-generation/src/generador.ts
 */

export type TipoEjercicio =
  | 'test_opcion_multiple'
  | 'pregunta_abierta'
  | 'problema_calculo'
  | 'ejercicio_codigo';

export type IdOpcion = 'A' | 'B' | 'C' | 'D';

export type Dificultad = 1 | 2 | 3 | 4 | 5;

/**
 * Cita verificable al chunk fuente. El `fragmentoLiteral` debe
 * aparecer como substring exacto en el chunk con id `chunkId`. La
 * verificación se realiza en `generador.ts` antes de publicar.
 */
export interface CitaChunk {
  readonly chunkId: string;
  /** Fragmento literal del chunk fuente. Máximo 300 caracteres. */
  readonly fragmentoLiteral: string;
  /** Texto humano para informe ("Tema 1, p. 4"). */
  readonly fuente: string;
}

export interface TelemetriaGeneracionEjercicio {
  readonly tokensEntrada: number;
  readonly tokensSalida: number;
  readonly modeloUsado: string;
  readonly proveedor: string;
  readonly intentos: number;
  readonly duracionMs: number;
}

export interface EjercicioBase {
  readonly id: string;
  readonly tipo: TipoEjercicio;
  readonly enunciado: string;
  readonly cita: CitaChunk;
  readonly dificultad: Dificultad;
  readonly temaSugerido?: string;
  readonly telemetria?: TelemetriaGeneracionEjercicio;
}

export interface OpcionMultiple {
  readonly id: IdOpcion;
  readonly texto: string;
  readonly correcta: boolean;
  readonly explicacion?: string;
}

export interface EjercicioOpcionMultiple extends EjercicioBase {
  readonly tipo: 'test_opcion_multiple';
  /** Opción única: exactamente 4 opciones (A, B, C, D). Una sola correcta. */
  readonly opciones: ReadonlyArray<OpcionMultiple>;
}

export interface EjercicioPreguntaAbierta extends EjercicioBase {
  readonly tipo: 'pregunta_abierta';
  readonly respuestaModelo: string;
  /** 3..5 puntos clave para la corrección. */
  readonly puntosClave: ReadonlyArray<string>;
}

export interface EjercicioProblemaCalculo extends EjercicioBase {
  readonly tipo: 'problema_calculo';
  readonly enunciadoFormal: string;
  readonly solucion: string;
  readonly pasos: ReadonlyArray<string>;
}

export type LenguajeCodigo = 'python' | 'typescript' | 'java' | 'cpp';

export interface CasoPrueba {
  readonly entrada: string;
  readonly salida: string;
}

export interface EjercicioCodigo extends EjercicioBase {
  readonly tipo: 'ejercicio_codigo';
  readonly lenguaje: LenguajeCodigo;
  readonly codigoInicial?: string;
  readonly solucion: string;
  readonly casosPrueba: ReadonlyArray<CasoPrueba>;
}

export type Ejercicio =
  | EjercicioOpcionMultiple
  | EjercicioPreguntaAbierta
  | EjercicioProblemaCalculo
  | EjercicioCodigo;

/**
 * Parámetros que controlan la generación. Validados antes de tocar
 * el LLM con `GEN_PARAMETROS_INVALIDOS`.
 */
export interface ParametrosGeneracion {
  readonly asignaturaId: string;
  /** 1..50 (cota dura para acotar coste). */
  readonly numEjercicios: number;
  /** Tipos solicitados. No vacío. */
  readonly tipos: ReadonlyArray<TipoEjercicio>;
  /**
   * Mapa `temaSugerido → porcentaje`. La suma debe valer 100 ± 0.5.
   * Si está ausente, se distribuyen uniformemente los chunks.
   */
  readonly distribucionPorTema?: Readonly<Record<string, number>>;
  readonly dificultadMin: Dificultad;
  readonly dificultadMax: Dificultad;
  readonly idioma?: 'es-ES';
}

/**
 * Chunk de entrada al generador. Forma mínima: id, texto y
 * (opcional) tema/página para la `cita`.
 */
export interface ChunkEntrada {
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
