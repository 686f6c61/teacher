/**
 * @module @uni-686f6c61/teacher-generation/generador
 *
 * Generador principal de ejercicios (fase 11 F11-G1).
 *
 * Pipeline por cada ejercicio pedido:
 *   1. Selección de chunk (distribución por tema o uniforme).
 *   2. Prompt específico por tipo + skin-in-the-game obligatorio.
 *   3. Llamada al LLM con `DriverLLM` inyectado.
 *   4. Extracción del JSON (defensiva: admite ```json```, texto suelto).
 *   5. Validación con `parsearEjercicio` (schema zod + cruzadas).
 *   6. **Defensa anti-alucinación y calidad de cita**: el
 *      `cita.fragmentoLiteral` DEBE aparecer como substring exacto
 *      en el `texto` del chunk fuente y empezar/terminar en límites
 *      legibles. Si no, reintento 1 vez con `razonReintento`
 *      explícito. Si vuelve a fallar, ejercicio omitido con
 *      `GEN_CITA_NO_VERIFICABLE`.
 *   7. Inyección defensiva de `id` único y `cita.chunkId` correcto.
 *
 * Si <50% de los pedidos se generan correctamente, lanza
 * `GEN_INSUFICIENTES_EJERCICIOS` con metadatos de motivos.
 */

import { CODIGOS_ERROR, ErrorTipado } from '@uni-686f6c61/core';
import type { DriverLLM } from '@uni-686f6c61/teacher-llm-router';
import { distribuirNumeroPorTipos, seleccionarChunksPorTema } from './distribucion.js';
import { promptParaTipo, promptSistema } from './prompts.js';
import { parsearEjercicio, parsearParametrosGeneracion } from './schema.js';
import type {
  ChunkEntrada,
  Dificultad,
  Ejercicio,
  ParametrosGeneracion,
  TelemetriaGeneracionEjercicio,
  TipoEjercicio,
} from './types.js';

export interface ArgsGenerarEjercicios {
  readonly chunks: ReadonlyArray<ChunkEntrada>;
  readonly parametros: ParametrosGeneracion;
  readonly driverLlm: DriverLLM;
  readonly modelo: string;
  /** Temperatura LLM. Defecto 0.4 (algo de variedad pero baja). */
  readonly temperatura?: number;
  /** Presupuesto máximo de tokens de salida por llamada LLM. Defecto 131072. */
  readonly maxTokensSalida?: number;
  /** Timeout por llamada LLM. Si se agota, se aborta el intento y se reintenta. */
  readonly timeoutMsPorEjercicio?: number;
  /** Idioma visible del material generado; las citas literales conservan el idioma fuente. */
  readonly idiomaSalida?: 'es' | 'en';
  /** Callback opcional para progreso observable desde CLI/tests. */
  readonly onProgress?: (evento: EventoProgresoGeneracion) => void;
}

/** Resultado interno por ejercicio antes de filtrar fallidos. */
interface IntentoEjercicio {
  readonly ok: boolean;
  readonly ejercicio?: Ejercicio;
  readonly motivo?: string;
}

export type EventoProgresoGeneracion =
  | {
      readonly tipo: 'inicio';
      readonly indice: number;
      readonly total: number;
      readonly ejercicioTipo: TipoEjercicio;
      readonly chunkId: string;
      readonly fuente?: string;
    }
  | {
      readonly tipo: 'ok';
      readonly indice: number;
      readonly total: number;
      readonly ejercicioTipo: TipoEjercicio;
      readonly chunkId: string;
      readonly fuente?: string;
      readonly tokensEntrada: number;
      readonly tokensSalida: number;
      readonly duracionMs: number;
    }
  | {
      readonly tipo: 'fallo';
      readonly indice: number;
      readonly total: number;
      readonly ejercicioTipo: TipoEjercicio;
      readonly chunkId: string;
      readonly fuente?: string;
      readonly motivo: string;
    };

const MAX_INTENTOS_POR_EJERCICIO = 2;
const MAX_CHUNKS_ALTERNATIVOS_POR_SLOT = 4;
const RATIO_MINIMO_EXITO = 0.5;
const MAX_TOKENS_SALIDA_DEFECTO = 131_072;

/**
 * Extrae un objeto JSON de un texto. Acepta JSON puro, JSON envuelto
 * en bloque markdown ```json```, o JSON con texto antes/después
 * (busca primer `{` y último `}`).
 */
function extraerJson(texto: string): unknown {
  let candidato = texto.trim();
  const matchBloque = candidato.match(/```(?:json)?\s*\n?([\s\S]*?)\n?```/);
  if (matchBloque?.[1] !== undefined) {
    candidato = matchBloque[1].trim();
  }
  if (!candidato.startsWith('{')) {
    const inicio = candidato.indexOf('{');
    const fin = candidato.lastIndexOf('}');
    if (inicio === -1 || fin === -1 || fin <= inicio) {
      throw new Error('no se ha encontrado un objeto JSON en la respuesta');
    }
    candidato = candidato.slice(inicio, fin + 1);
  }
  return JSON.parse(candidato);
}

/**
 * Genera UN ejercicio con reintento. Devuelve `{ok: false}` si
 * todos los intentos fallan.
 */
async function generarUnEjercicio(args: {
  readonly tipo: TipoEjercicio;
  readonly chunk: ChunkEntrada;
  readonly driverLlm: DriverLLM;
  readonly modelo: string;
  readonly ejercicioId: string;
  readonly dificultad: Dificultad;
  readonly temperatura: number;
  readonly maxTokensSalida: number;
  readonly timeoutMsPorEjercicio?: number;
  readonly idiomaSalida?: 'es' | 'en';
}): Promise<IntentoEjercicio> {
  let razonReintento: string | undefined;
  for (let intento = 1; intento <= MAX_INTENTOS_POR_EJERCICIO; intento++) {
    const userPrompt = promptParaTipo(args.tipo, {
      chunk: args.chunk,
      dificultad: args.dificultad,
      ejercicioId: args.ejercicioId,
      ...(args.idiomaSalida !== undefined ? { idiomaSalida: args.idiomaSalida } : {}),
      ...(razonReintento !== undefined ? { razonReintento } : {}),
    });
    let respuesta: string;
    let telemetria: TelemetriaGeneracionEjercicio;
    const inicioMs = Date.now();
    try {
      const r = await chatGeneracionConTimeout(
        args.driverLlm,
        {
          modelo: args.modelo,
          temperatura: args.temperatura,
          maxTokens: args.maxTokensSalida,
          mensajes: [
            { rol: 'system', contenido: promptSistema(args.idiomaSalida ?? 'es') },
            { rol: 'user', contenido: userPrompt },
          ],
        },
        args.timeoutMsPorEjercicio,
      );
      respuesta = r.texto;
      telemetria = {
        tokensEntrada: r.tokensEntrada,
        tokensSalida: r.tokensSalida,
        modeloUsado: r.modeloUsado,
        proveedor: r.proveedor,
        intentos: intento,
        duracionMs: Date.now() - inicioMs,
      };
    } catch (causa: unknown) {
      razonReintento = `el driver LLM lanzó ${
        causa instanceof Error ? causa.constructor.name : 'error'
      }`;
      continue;
    }

    let raw: unknown;
    try {
      raw = extraerJson(respuesta);
    } catch (causa: unknown) {
      razonReintento = `JSON inválido: ${
        causa instanceof Error ? causa.message.slice(0, 200) : 'desconocido'
      }`;
      continue;
    }

    // Inyección defensiva: forzar id y chunkId correctos antes de validar.
    if (typeof raw === 'object' && raw !== null) {
      const obj = raw as Record<string, unknown>;
      obj['id'] = args.ejercicioId;
      if (typeof obj['cita'] === 'object' && obj['cita'] !== null) {
        const cita = obj['cita'] as Record<string, unknown>;
        cita['chunkId'] = args.chunk.id;
      }
      normalizarRawAntesDeValidar(obj);
    }

    let parsed: Ejercicio;
    try {
      parsed = parsearEjercicio(raw);
    } catch (causa: unknown) {
      razonReintento =
        causa instanceof ErrorTipado
          ? `validación fallida (${causa.codigo}): ${causa.message.slice(0, 200)}`
          : 'validación fallida';
      continue;
    }

    const parsedConCitaExacta = normalizarCitaLiteralDesdeChunk(parsed, args.chunk.texto);
    const validacionCita = validarCitaLiteralLegible(
      args.chunk.texto,
      parsedConCitaExacta.cita.fragmentoLiteral,
    );
    if (!validacionCita.ok) {
      razonReintento = `${validacionCita.motivo} en el chunk fuente "${args.chunk.id}"`;
      continue;
    }

    const validacionCoherencia = validarCoherenciaEjercicio(parsedConCitaExacta, args.chunk);
    if (!validacionCoherencia.ok) {
      razonReintento = validacionCoherencia.motivo;
      continue;
    }

    return {
      ok: true,
      ejercicio: normalizarReferenciaDocente(parsedConCitaExacta, args.chunk, telemetria),
    };
  }

  return {
    ok: false,
    motivo:
      razonReintento === undefined
        ? `GEN_LLM_JSON_INVALIDO tras ${String(MAX_INTENTOS_POR_EJERCICIO)} intentos`
        : `GEN_CITA_NO_VERIFICABLE: ${razonReintento}`,
  };
}

type ArgsChatGeneracion = Parameters<DriverLLM['chat']>[0];
type RespuestaChatGeneracion = Awaited<ReturnType<DriverLLM['chat']>>;

async function chatGeneracionConTimeout(
  driver: DriverLLM,
  args: Omit<ArgsChatGeneracion, 'señalAbort'>,
  timeoutMs: number | undefined,
): Promise<RespuestaChatGeneracion> {
  if (timeoutMs === undefined) return driver.chat(args);
  if (timeoutMs <= 0) throw new Error(`timeout tras ${String(timeoutMs)} ms`);
  const abortController = new AbortController();
  let agotado = false;
  let timeout: ReturnType<typeof setTimeout> | undefined;
  const llamada = driver.chat({ ...args, señalAbort: abortController.signal });
  const limite = new Promise<never>((_resolve, reject) => {
    timeout = setTimeout(() => {
      agotado = true;
      abortController.abort();
      reject(new Error(`timeout tras ${String(timeoutMs)} ms`));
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

function elegirDificultad(min: number, max: number): 1 | 2 | 3 | 4 | 5 {
  // Determinista: media aritmética redondeada al entero más cercano.
  // Mantiene los tests reproducibles. La variedad la introduce el LLM
  // con la temperatura, no este selector.
  const medio = Math.round((min + max) / 2);
  return Math.max(1, Math.min(5, medio)) as 1 | 2 | 3 | 4 | 5;
}

function dificultadUniversitariaParaSlot(args: {
  readonly indice: number;
  readonly total: number;
  readonly min: number;
  readonly max: number;
}): Dificultad {
  if (args.total <= 2) return elegirDificultad(args.min, args.max);
  const faciles = Math.max(1, Math.floor(args.total * 0.3));
  const medios = Math.max(1, Math.floor(args.total * 0.3));
  const objetivo = args.indice < faciles ? 2 : args.indice < faciles + medios ? 3 : 5;
  return clampDificultad(objetivo, args.min, args.max);
}

function clampDificultad(valor: number, min: number, max: number): Dificultad {
  const minSeguro = Math.max(1, Math.min(5, Math.round(min)));
  const maxSeguro = Math.max(minSeguro, Math.min(5, Math.round(max)));
  return Math.max(minSeguro, Math.min(maxSeguro, valor)) as Dificultad;
}

function normalizarRawAntesDeValidar(obj: Record<string, unknown>): void {
  if (obj['tipo'] !== 'problema_calculo') return;
  const solucion = obj['solucion'];
  if (typeof solucion === 'number' && Number.isFinite(solucion)) {
    obj['solucion'] = String(solucion);
  }
}

function normalizarCitaLiteralDesdeChunk(ejercicio: Ejercicio, textoChunk: string): Ejercicio {
  if (textoChunk.includes(ejercicio.cita.fragmentoLiteral)) return ejercicio;
  const reparado = repararFragmentoPorTokens(textoChunk, ejercicio.cita.fragmentoLiteral);
  if (reparado === undefined) return ejercicio;
  return {
    ...ejercicio,
    cita: {
      ...ejercicio.cita,
      fragmentoLiteral: reparado,
    },
  };
}

interface TokenConRango {
  readonly texto: string;
  readonly inicio: number;
  readonly fin: number;
}

function repararFragmentoPorTokens(
  textoChunk: string,
  fragmentoModelo: string,
): string | undefined {
  const tokensModelo = tokenizarNormalizado(fragmentoModelo);
  if (tokensModelo.length < 4) return undefined;
  const tokensChunk = tokenizarConRangos(textoChunk);
  if (tokensChunk.length < tokensModelo.length) return undefined;
  for (let i = 0; i <= tokensChunk.length - tokensModelo.length; i++) {
    let coincide = true;
    for (let j = 0; j < tokensModelo.length; j++) {
      if (tokensChunk[i + j]?.texto !== tokensModelo[j]) {
        coincide = false;
        break;
      }
    }
    if (!coincide) continue;
    const primero = tokensChunk[i];
    const ultimo = tokensChunk[i + tokensModelo.length - 1];
    if (primero === undefined || ultimo === undefined) return undefined;
    return textoChunk.slice(primero.inicio, ultimo.fin);
  }
  return undefined;
}

function tokenizarNormalizado(texto: string): ReadonlyArray<string> {
  return tokenizarConRangos(texto).map((t) => t.texto);
}

function tokenizarConRangos(texto: string): ReadonlyArray<TokenConRango> {
  const tokens: TokenConRango[] = [];
  for (const match of texto.matchAll(/[\p{L}\p{N}]+/gu)) {
    const raw = match[0] ?? '';
    const inicio = match.index ?? 0;
    tokens.push({
      texto: normalizarToken(raw),
      inicio,
      fin: inicio + raw.length,
    });
  }
  return tokens;
}

function normalizarToken(texto: string): string {
  return texto
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLocaleLowerCase('es');
}

function validarCitaLiteralLegible(
  textoChunk: string,
  fragmentoLiteral: string,
): { readonly ok: true } | { readonly ok: false; readonly motivo: string } {
  if (fragmentoLiteral !== fragmentoLiteral.trim()) {
    return { ok: false, motivo: 'el fragmentoLiteral citado tiene espacios al inicio o al final' };
  }

  const inicio = textoChunk.indexOf(fragmentoLiteral);
  if (inicio === -1) {
    return { ok: false, motivo: 'el fragmentoLiteral citado no aparece' };
  }

  const fin = inicio + fragmentoLiteral.length;
  const primer = fragmentoLiteral[0] ?? '';
  const ultimo = fragmentoLiteral[fragmentoLiteral.length - 1] ?? '';
  const anterior = inicio > 0 ? (textoChunk[inicio - 1] ?? '') : '';
  const siguiente = fin < textoChunk.length ? (textoChunk[fin] ?? '') : '';

  if (inicio > 0 && esCaracterPalabra(anterior) && esCaracterPalabra(primer)) {
    return { ok: false, motivo: 'el fragmentoLiteral citado empieza a mitad de palabra' };
  }
  if (inicio === 0 && empiezaConMinuscula(fragmentoLiteral)) {
    return { ok: false, motivo: 'el fragmentoLiteral citado empieza con un recorte no legible' };
  }
  if (fin < textoChunk.length && esCaracterPalabra(ultimo) && esCaracterPalabra(siguiente)) {
    return { ok: false, motivo: 'el fragmentoLiteral citado termina a mitad de palabra' };
  }

  return { ok: true };
}

function esCaracterPalabra(ch: string): boolean {
  return /^[\p{L}\p{N}_]$/u.test(ch);
}

function empiezaConMinuscula(texto: string): boolean {
  const primerCaracterNoEspacio = texto.trimStart()[0] ?? '';
  if (!/^\p{L}$/u.test(primerCaracterNoEspacio)) return false;
  return (
    primerCaracterNoEspacio === primerCaracterNoEspacio.toLocaleLowerCase('es') &&
    primerCaracterNoEspacio !== primerCaracterNoEspacio.toLocaleUpperCase('es')
  );
}

function validarCoherenciaEjercicio(
  ejercicio: Ejercicio,
  chunk: ChunkEntrada,
): { readonly ok: true } | { readonly ok: false; readonly motivo: string } {
  if (ejercicio.tipo === 'ejercicio_codigo') {
    return validarCoherenciaEjercicioCodigo(ejercicio, chunk);
  }
  if (ejercicio.tipo !== 'problema_calculo') return { ok: true };
  if (ejercicio.pasos.length === 0) {
    return { ok: false, motivo: 'GEN_PROBLEMA_INCOHERENTE: faltan pasos de solución' };
  }

  const textoPasos = ejercicio.pasos.join('\n');
  const textoProblema = [
    ejercicio.enunciado,
    ejercicio.enunciadoFormal,
    ejercicio.solucion,
    textoPasos,
  ].join('\n');
  if (/\b(año actual|actual es|fecha actual|hoy|current year|today)\b/iu.test(textoProblema)) {
    return {
      ok: false,
      motivo:
        'GEN_PROBLEMA_INCOHERENTE: el problema usa fecha actual o datos temporales externos al fragmento',
    };
  }
  if (
    /\b(corregimos|corregir|correcci[oó]n|sin embargo|no coincide|ajustar|revisando|duda|deber[ií]a)\b/iu.test(
      textoPasos,
    )
  ) {
    return {
      ok: false,
      motivo: 'GEN_PROBLEMA_INCOHERENTE: los pasos contienen autocorrecciones o contradicciones',
    };
  }

  const ultimosPasos = ejercicio.pasos.slice(-2).join(' ');
  const numerosSolucion = extraerNumeros(ejercicio.solucion);
  if (numerosSolucion.length > 0) {
    const numerosFinales = new Set(extraerNumeros(ultimosPasos));
    const apareceNumeroSolucion = numerosSolucion.some((n) => numerosFinales.has(n));
    if (!apareceNumeroSolucion) {
      return {
        ok: false,
        motivo: 'GEN_PROBLEMA_INCOHERENTE: la solución numérica no aparece en los últimos pasos',
      };
    }
    return { ok: true };
  }

  const solucion = normalizarComparacion(ejercicio.solucion);
  const finales = normalizarComparacion(ultimosPasos);
  if (solucion.length > 0 && !finales.includes(solucion)) {
    return {
      ok: false,
      motivo: 'GEN_PROBLEMA_INCOHERENTE: la solución simbólica no aparece en los últimos pasos',
    };
  }
  return { ok: true };
}

function validarCoherenciaEjercicioCodigo(
  ejercicio: Extract<Ejercicio, { readonly tipo: 'ejercicio_codigo' }>,
  chunk: ChunkEntrada,
): { readonly ok: true } | { readonly ok: false; readonly motivo: string } {
  const textoEjercicio = normalizarComparacion(
    [
      ejercicio.enunciado,
      ejercicio.codigoInicial ?? '',
      ejercicio.solucion,
      ...ejercicio.casosPrueba.flatMap((caso) => [caso.entrada, caso.salida]),
    ].join('\n'),
  );
  if (/\blambda\b/iu.test(textoEjercicio)) {
    return {
      ok: false,
      motivo: 'GEN_CODIGO_INCOHERENTE: los casos de prueba no deben usar lambdas',
    };
  }

  const textoChunk = normalizarComparacion(chunk.texto);
  for (const termino of TERMINOS_CODIGO_QUE_DEBEN_APARECER_EN_CHUNK) {
    const normalizado = normalizarComparacion(termino);
    if (textoEjercicio.includes(normalizado) && !textoChunk.includes(normalizado)) {
      return {
        ok: false,
        motivo: `GEN_CODIGO_INCOHERENTE: introduce "${termino}" sin que aparezca en el fragmento`,
      };
    }
  }
  const validacionCasos = validarCasosCodigoPorInspeccion(ejercicio);
  if (!validacionCasos.ok) return validacionCasos;
  const validacionKeywords = validarClasificadorKeywordsPython(ejercicio);
  if (!validacionKeywords.ok) return validacionKeywords;
  return { ok: true };
}

function validarCasosCodigoPorInspeccion(
  ejercicio: Extract<Ejercicio, { readonly tipo: 'ejercicio_codigo' }>,
): { readonly ok: true } | { readonly ok: false; readonly motivo: string } {
  const solucion = normalizarComparacion(ejercicio.solucion);
  const solucionSinComillas = solucion.replace(/['"]/gu, '');
  if (!solucionSinComillas.includes('busqueda in frase')) return { ok: true };

  for (const caso of ejercicio.casosPrueba) {
    const salida = normalizarComparacion(caso.salida);
    if (!salida.includes('busqueda y optimizacion')) continue;
    const entrada = normalizarComparacion(caso.entrada);
    if (!entrada.includes('busqueda')) {
      return {
        ok: false,
        motivo:
          'GEN_CODIGO_INCOHERENTE: un caso positivo de búsqueda no contiene la palabra que comprueba la solución',
      };
    }
  }
  return { ok: true };
}

function validarClasificadorKeywordsPython(
  ejercicio: Extract<Ejercicio, { readonly tipo: 'ejercicio_codigo' }>,
): { readonly ok: true } | { readonly ok: false; readonly motivo: string } {
  if (ejercicio.lenguaje !== 'python') return { ok: true };
  const keywordsPorCategoria = extraerKeywordsPython(ejercicio.solucion);
  if (keywordsPorCategoria.size === 0) return { ok: true };
  const normalizaAcentos =
    ejercicio.solucion.includes('unicodedata') || ejercicio.solucion.includes('normalize');

  for (const caso of ejercicio.casosPrueba) {
    for (const [categoria, keywords] of keywordsPorCategoria) {
      const itemsEsperados = extraerItemsCategoria(caso.salida, categoria);
      for (const item of itemsEsperados) {
        const itemComparacion = normalizarTextoCodigo(item, normalizaAcentos);
        const coincide = keywords.some((keyword) =>
          itemComparacion.includes(normalizarTextoCodigo(keyword, normalizaAcentos)),
        );
        if (!coincide) {
          return {
            ok: false,
            motivo: `GEN_CODIGO_INCOHERENTE: el caso esperado para "${categoria}" no contiene ninguna keyword que comprueba la solución`,
          };
        }
      }
    }
  }
  return { ok: true };
}

function extraerKeywordsPython(solucion: string): Map<string, ReadonlyArray<string>> {
  const salida = new Map<string, ReadonlyArray<string>>();
  const regex = /palabras_clave_([a-zA-Z_][a-zA-Z0-9_]*)\s*=\s*\[([^\]]+)\]/gu;
  for (const match of solucion.matchAll(regex)) {
    const categoria = match[1]?.trim();
    const cuerpo = match[2] ?? '';
    if (categoria === undefined || categoria.length === 0) continue;
    const keywords = Array.from(cuerpo.matchAll(/['"]([^'"]+)['"]/gu), (m) => m[1] ?? '').filter(
      (keyword) => keyword.trim().length > 0,
    );
    if (keywords.length > 0) salida.set(categoria, keywords);
  }
  return salida;
}

function extraerItemsCategoria(salidaEsperada: string, categoria: string): ReadonlyArray<string> {
  const escapada = escaparRegex(categoria);
  const regex = new RegExp(`['"]${escapada}['"]\\s*:\\s*\\[([^\\]]*)\\]`, 'u');
  const cuerpo = salidaEsperada.match(regex)?.[1] ?? '';
  if (cuerpo.length === 0) return [];
  return Array.from(cuerpo.matchAll(/['"]([^'"]+)['"]/gu), (m) => m[1] ?? '').filter(
    (item) => item.trim().length > 0,
  );
}

function normalizarTextoCodigo(texto: string, normalizaAcentos: boolean): string {
  const base = texto.toLocaleLowerCase('es');
  if (!normalizaAcentos) return base;
  return base.normalize('NFD').replace(/\p{Diacritic}/gu, '');
}

function escaparRegex(texto: string): string {
  return texto.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
}

const TERMINOS_CODIGO_QUE_DEBEN_APARECER_EN_CHUNK = [
  'búsqueda en anchura',
  'breadth first search',
  'bfs',
  'retropropagación',
  'backpropagation',
  'gradiente',
  'gradientes',
  'tasa de aprendizaje',
  'pesos',
  'peso',
  'minimax',
  'perceptrón',
  'perceptron',
  'árbol de decisión',
  'regresión logística',
] as const;

function normalizarReferenciaDocente(
  ejercicio: Ejercicio,
  chunk: ChunkEntrada,
  telemetria: TelemetriaGeneracionEjercicio,
): Ejercicio {
  const fuente = referenciaExactaChunk(chunk);
  const temaSugerido = chunk.temaSugerido ?? ejercicio.temaSugerido;
  const ejercicioConLocalizador =
    ejercicio.tipo === 'test_opcion_multiple'
      ? normalizarExplicacionCorrectaConLocalizador(ejercicio, fuente)
      : ejercicio;
  return {
    ...ejercicioConLocalizador,
    ...(temaSugerido !== undefined ? { temaSugerido } : {}),
    telemetria,
    cita: {
      ...ejercicioConLocalizador.cita,
      fuente,
      chunkId: chunk.id,
    },
  };
}

function normalizarExplicacionCorrectaConLocalizador(
  ejercicio: Extract<Ejercicio, { readonly tipo: 'test_opcion_multiple' }>,
  fuente: string,
): Extract<Ejercicio, { readonly tipo: 'test_opcion_multiple' }> {
  return {
    ...ejercicio,
    opciones: ejercicio.opciones.map((opcion) => {
      if (!opcion.correcta) return opcion;
      const explicacionBase = opcion.explicacion?.trim();
      const localizador = `Referencia: ${fuente}.`;
      if (
        explicacionBase !== undefined &&
        explicacionBase.length > 0 &&
        explicacionBase.includes(fuente)
      ) {
        return opcion;
      }
      return {
        ...opcion,
        explicacion:
          explicacionBase !== undefined && explicacionBase.length > 0
            ? `${explicacionBase} ${localizador}`
            : localizador,
      };
    }),
  };
}

function referenciaExactaChunk(chunk: ChunkEntrada): string {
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
  if (partes.length === 0) {
    partes.push('Temario de la asignatura');
  }
  if (chunk.pagina !== undefined) {
    partes.push(`p. ${String(chunk.pagina)}`);
  }
  const localizadorParrafo = formatearLocalizadorParrafo(chunk);
  if (localizadorParrafo !== undefined) partes.push(localizadorParrafo);
  return partes.join(', ');
}

function formatearLocalizadorParrafo(chunk: ChunkEntrada): string | undefined {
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

function extraerNumeros(texto: string): ReadonlyArray<string> {
  return Array.from(texto.matchAll(/-?\d+(?:[.,]\d+)?/g), (m) => normalizarNumero(m[0] ?? ''));
}

function normalizarNumero(texto: string): string {
  const n = texto.replace(',', '.');
  if (!n.includes('.')) return n;
  return n.replace(/0+$/u, '').replace(/\.$/u, '');
}

function normalizarComparacion(texto: string): string {
  return texto
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLocaleLowerCase('es')
    .replace(/[`*_{}[\]().,;:¡!¿?=+\-–—/\\\s]+/gu, ' ')
    .trim();
}

/**
 * Genera la lista de ejercicios. Lanza errores tipados:
 *
 *   - `GEN_PARAMETROS_INVALIDOS` si `parametros` no valida.
 *   - `GEN_CHUNKS_VACIOS` si `chunks` está vacío.
 *   - `GEN_INSUFICIENTES_EJERCICIOS` si <50% se generan correctamente.
 */
export async function generarEjercicios(
  args: ArgsGenerarEjercicios,
): Promise<ReadonlyArray<Ejercicio>> {
  // Validación de parámetros (lanza `GEN_PARAMETROS_INVALIDOS`).
  const params = parsearParametrosGeneracion(args.parametros);
  // Validación de chunks.
  if (args.chunks.length === 0) {
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.GEN_CHUNKS_VACIOS,
      mensaje: 'No hay chunks de temario para generar ejercicios.',
      metadatos: { asignaturaId: params.asignaturaId },
    });
  }

  // Distribución por tipos.
  const distTipos = distribuirNumeroPorTipos(params.numEjercicios, params.tipos);
  const maxTokensSalida = args.maxTokensSalida ?? MAX_TOKENS_SALIDA_DEFECTO;
  // Selección de chunks por tema. Pedimos margen extra para poder
  // rellenar un slot con otro fragmento si el LLM falla o el validador
  // rechaza el primer intento por baja calidad.
  const chunksTotal = seleccionarChunksPorTema(
    args.chunks,
    params.distribucionPorTema,
    params.numEjercicios * MAX_CHUNKS_ALTERNATIVOS_POR_SLOT,
  );

  // Iteración: por cada slot, asignar tipo (round-robin sobre cuotas).
  const slots: ReadonlyArray<TipoEjercicio> = expandirSlots(distTipos, params.tipos);
  const generados: Ejercicio[] = [];
  const motivosFallos: string[] = [];
  const idsUsados = new Set<string>();
  const indicesPorTipo = new Map<TipoEjercicio, number>();

  for (let i = 0; i < params.numEjercicios; i++) {
    const tipo = slots[i];
    if (tipo === undefined) continue;
    const indiceTipo = indicesPorTipo.get(tipo) ?? 0;
    indicesPorTipo.set(tipo, indiceTipo + 1);
    const dificultad = dificultadUniversitariaParaSlot({
      indice: indiceTipo,
      total: distTipos[tipo] ?? params.numEjercicios,
      min: params.dificultadMin,
      max: params.dificultadMax,
    });
    const ejercicioId = ensureIdUnico(
      `ej-${tipo.slice(0, 4)}-${String(i + 1).padStart(3, '0')}`,
      idsUsados,
    );
    let resultado: IntentoEjercicio | undefined;
    let chunkResultado: ChunkEntrada | undefined;
    const chunksProbados = new Set<string>();
    for (let alternativa = 0; alternativa < MAX_CHUNKS_ALTERNATIVOS_POR_SLOT; alternativa++) {
      const chunk =
        chunksTotal[i + alternativa * params.numEjercicios] ??
        chunksTotal[(i + alternativa) % chunksTotal.length] ??
        args.chunks[(i + alternativa) % args.chunks.length];
      if (chunk === undefined || chunksProbados.has(chunk.id)) continue;
      chunksProbados.add(chunk.id);
      args.onProgress?.({
        tipo: 'inicio',
        indice: i + 1,
        total: params.numEjercicios,
        ejercicioTipo: tipo,
        chunkId: chunk.id,
        fuente: referenciaExactaChunk(chunk),
      });
      resultado = await generarUnEjercicio({
        tipo,
        chunk,
        driverLlm: args.driverLlm,
        modelo: args.modelo,
        ejercicioId,
        dificultad,
        temperatura: args.temperatura ?? 0.4,
        maxTokensSalida,
        ...(args.timeoutMsPorEjercicio !== undefined
          ? { timeoutMsPorEjercicio: args.timeoutMsPorEjercicio }
          : {}),
        ...(args.idiomaSalida !== undefined ? { idiomaSalida: args.idiomaSalida } : {}),
      });
      chunkResultado = chunk;
      if (resultado.ok) break;
    }
    const chunk = chunkResultado;
    if (resultado === undefined || chunk === undefined) continue;
    if (resultado.ok && resultado.ejercicio !== undefined) {
      generados.push(resultado.ejercicio);
      const t = resultado.ejercicio.telemetria;
      args.onProgress?.({
        tipo: 'ok',
        indice: i + 1,
        total: params.numEjercicios,
        ejercicioTipo: tipo,
        chunkId: chunk.id,
        fuente: referenciaExactaChunk(chunk),
        tokensEntrada: t?.tokensEntrada ?? 0,
        tokensSalida: t?.tokensSalida ?? 0,
        duracionMs: t?.duracionMs ?? 0,
      });
    } else if (resultado.motivo !== undefined) {
      motivosFallos.push(resultado.motivo);
      args.onProgress?.({
        tipo: 'fallo',
        indice: i + 1,
        total: params.numEjercicios,
        ejercicioTipo: tipo,
        chunkId: chunk.id,
        fuente: referenciaExactaChunk(chunk),
        motivo: resultado.motivo,
      });
    }
  }

  const ratio = params.numEjercicios > 0 ? generados.length / params.numEjercicios : 0;
  if (ratio < RATIO_MINIMO_EXITO) {
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.GEN_INSUFICIENTES_EJERCICIOS,
      mensaje: `Solo se han generado ${String(generados.length)} ejercicios de ${String(params.numEjercicios)} pedidos.`,
      metadatos: {
        pedidos: params.numEjercicios,
        generados: generados.length,
        motivos: motivosFallos,
      },
    });
  }

  return generados;
}

export function generarEjerciciosDeterministas(args: {
  readonly chunks: ReadonlyArray<ChunkEntrada>;
  readonly parametros: ParametrosGeneracion;
  readonly modelo: string;
  readonly motivoDegradado?: string;
}): ReadonlyArray<Ejercicio> {
  const params = parsearParametrosGeneracion(args.parametros);
  if (args.chunks.length === 0) {
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.GEN_CHUNKS_VACIOS,
      mensaje: 'No hay chunks de temario para generar ejercicios.',
      metadatos: { asignaturaId: params.asignaturaId },
    });
  }
  const distTipos = distribuirNumeroPorTipos(params.numEjercicios, params.tipos);
  const slots = expandirSlots(distTipos, params.tipos);
  const chunksTotal = seleccionarChunksPorTema(
    args.chunks,
    params.distribucionPorTema,
    params.numEjercicios,
  );
  const idsUsados = new Set<string>();
  const ejercicios: Ejercicio[] = [];
  const indicesPorTipo = new Map<TipoEjercicio, number>();
  for (let i = 0; i < params.numEjercicios; i++) {
    const tipo = slots[i];
    const chunk = chunksTotal[i] ?? args.chunks[i % args.chunks.length];
    if (tipo === undefined || chunk === undefined) continue;
    const indiceTipo = indicesPorTipo.get(tipo) ?? 0;
    indicesPorTipo.set(tipo, indiceTipo + 1);
    const dificultad = dificultadUniversitariaParaSlot({
      indice: indiceTipo,
      total: distTipos[tipo] ?? params.numEjercicios,
      min: params.dificultadMin,
      max: params.dificultadMax,
    });
    const id = ensureIdUnico(`ej-${tipo.slice(0, 4)}-${String(i + 1).padStart(3, '0')}`, idsUsados);
    ejercicios.push(
      ejercicioDeterminista({
        id,
        tipo,
        chunk,
        dificultad,
        modelo: args.modelo,
        ...(args.motivoDegradado !== undefined ? { motivoDegradado: args.motivoDegradado } : {}),
      }),
    );
  }
  return ejercicios;
}

function ejercicioDeterminista(args: {
  readonly id: string;
  readonly tipo: TipoEjercicio;
  readonly chunk: ChunkEntrada;
  readonly dificultad: Dificultad;
  readonly modelo: string;
  readonly motivoDegradado?: string;
}): Ejercicio {
  const fragmento = fragmentoLiteralDeterminista(args.chunk.texto);
  const concepto = conceptoDesdeChunk(args.chunk, fragmento);
  const fuente = referenciaExactaChunk(args.chunk);
  const telemetria = telemetriaDeterminista(args.modelo, fragmento, args.motivoDegradado);
  const variante = varianteDesdeId(args.id);
  const base = {
    id: args.id,
    tipo: args.tipo,
    cita: {
      chunkId: args.chunk.id,
      fragmentoLiteral: fragmento,
      fuente,
    },
    dificultad: args.dificultad,
    ...(args.chunk.temaSugerido !== undefined ? { temaSugerido: args.chunk.temaSugerido } : {}),
    telemetria,
  };
  switch (args.tipo) {
    case 'test_opcion_multiple': {
      const test = testOpcionMultipleDeterminista({
        fragmento,
        concepto,
        fuente,
        variante,
      });
      return {
        ...base,
        tipo: 'test_opcion_multiple',
        enunciado: test.enunciado,
        opciones: test.opciones,
      };
    }
    case 'pregunta_abierta':
      return {
        ...base,
        tipo: 'pregunta_abierta',
        ...preguntaAbiertaDeterminista({
          concepto,
          fragmento,
          fuente,
          variante,
          dificultad: args.dificultad,
        }),
      };
    case 'problema_calculo':
      return {
        ...problemaCalculoDeterminista({
          concepto,
          fragmento,
          variante,
        }),
        ...base,
        tipo: 'problema_calculo',
      };
    case 'ejercicio_codigo': {
      const ejercicioCodigo = ejercicioCodigoDeterminista({
        id: args.id,
        concepto,
        fragmento,
        chunk: args.chunk,
      });
      return {
        ...base,
        tipo: 'ejercicio_codigo',
        ...ejercicioCodigo,
      };
    }
  }
}

function preguntaAbiertaDeterminista(args: {
  readonly concepto: string;
  readonly fragmento: string;
  readonly fuente: string;
  readonly variante: number;
  readonly dificultad: Dificultad;
}): Pick<
  Extract<Ejercicio, { readonly tipo: 'pregunta_abierta' }>,
  'enunciado' | 'respuestaModelo' | 'puntosClave'
> {
  const caso = casoCotidianoParaConcepto(args.concepto);
  const pista = frasePrincipal(args.fragmento);
  const pistaVisible = esFraseNoDocente(pista) ? undefined : pista;
  const plantillasFaciles = [
    {
      enunciado: `Explica ${args.concepto} en 8-10 líneas usando el caso "${caso}". Debes identificar datos de entrada, resultado esperado, criterio de éxito y una limitación razonable.`,
      respuestaModelo: `Una respuesta adecuada presenta ${args.concepto} como una idea operativa, no como una etiqueta memorizada. En el caso propuesto debe separar qué se observa, qué se decide o predice y cómo se comprobaría si la decisión funciona. Debe cerrar con la localización ${args.fuente}.`,
      puntosClave: [
        'Distingue datos de entrada, salida o decisión y criterio de éxito.',
        'Usa vocabulario del tema sin copiar literalmente el fragmento.',
        'Añade una limitación concreta del caso.',
        'Incluye PDF/Tema, página y párrafo/bloque.',
      ],
    },
    {
      enunciado: `Un compañero propone aplicar ${args.concepto} al caso "${caso}" sin justificar qué información necesita. Corrige su propuesta: qué falta, qué decisión sí sería defendible y qué parte del temario usarías para sostenerlo.`,
      respuestaModelo: `La corrección debe señalar una ausencia técnica, reformular la propuesta con una decisión defendible y conectar esa decisión con el fragmento citado. La localización mínima esperada es ${args.fuente}.`,
      puntosClave: [
        'Detecta al menos una información necesaria que no aparece en el caso.',
        'Reformula la propuesta con una decisión técnica comprobable.',
        'Usa el fragmento como evidencia, no como adorno.',
        'Da la localización exacta en el temario.',
      ],
    },
    {
      enunciado: `Construye un ejemplo y un contraejemplo de ${args.concepto} a partir del caso "${caso}". Después escribe una comprobación breve que permita saber si el alumno distingue ambos.`,
      respuestaModelo: `El ejemplo debe cumplir las condiciones técnicas de ${args.concepto}; el contraejemplo debe fallar por una razón explícita, no por ser absurdo. La comprobación breve debe poder corregirse usando ${args.fuente}.`,
      puntosClave: [
        'El ejemplo aplica el concepto y no solo cambia nombres.',
        'El contraejemplo muestra un límite técnico.',
        'La comprobación breve permite corregir una confusión habitual.',
        'La respuesta cita PDF, página y párrafo/bloque.',
      ],
    },
  ] as const;
  const plantillasMedias = [
    {
      enunciado: `Diseña un procedimiento de cuatro pasos para aplicar ${args.concepto} al caso "${caso}". En cada paso indica qué decisión toma el alumno y qué evidencia del temario permite justificarla.`,
      respuestaModelo: `El procedimiento debe avanzar desde la formulación del problema hasta una comprobación final. Cada paso debe tener una acción concreta, un criterio técnico y una referencia. Una solución completa localiza el apoyo principal en ${args.fuente}.`,
      puntosClave: [
        'Ordena los pasos de forma ejecutable.',
        'Cada paso tiene una decisión observable.',
        'La evidencia del temario sostiene la decisión indicada.',
        'Incluye al menos una comprobación o caso límite.',
      ],
    },
    {
      enunciado: `Compara dos enfoques razonables para resolver el caso "${caso}" con ${args.concepto}. Elige uno, descarta el otro y explica qué dato cambiaría tu decisión.`,
      respuestaModelo: `La comparación debe presentar dos alternativas plausibles, no una caricatura. La elección debe apoyarse en el significado técnico del concepto y la respuesta debe reconocer un dato que podría alterar la decisión. La referencia base es ${args.fuente}.`,
      puntosClave: [
        'Las dos alternativas son técnicamente posibles.',
        'La elección se justifica con el concepto del tema.',
        'Identifica un dato que podría cambiar la conclusión.',
        'Referencia exacta con PDF/Tema, página y párrafo/bloque.',
      ],
    },
    {
      enunciado: `Redacta una respuesta a un alumno que confunde ${args.concepto} con una solución genérica. Usa el caso "${caso}" y termina con una regla práctica para no repetir la confusión.`,
      respuestaModelo: `La respuesta debe corregir la confusión sin limitarse a negar. Debe explicar qué rasgo del concepto sí importa, aplicarlo al caso y cerrar con una regla práctica verificable en ${args.fuente}.`,
      puntosClave: [
        'Nombra la confusión técnica principal.',
        'Explica el rasgo que permite distinguir el concepto.',
        'Aplica la regla al caso cotidiano.',
        'La localización citada permite revisar la corrección.',
      ],
    },
  ] as const;
  const plantillasDificiles = [
    {
      enunciado: `Evalúa críticamente una propuesta de proyecto basada en ${args.concepto} para el caso "${caso}". Debes incluir objetivo, supuesto principal, riesgo técnico, forma de validación y decisión final.`,
      respuestaModelo: `Una respuesta excelente convierte ${args.concepto} en una decisión de diseño: define objetivo, declara un supuesto, anticipa un riesgo y propone cómo validarlo. Debe defender la decisión final con ${args.fuente}.`,
      puntosClave: [
        'El objetivo es evaluable y no una intención vaga.',
        'El supuesto y el riesgo son técnicos.',
        'La validación permitiría detectar un fallo real.',
        'La decisión final queda apoyada en una referencia exacta.',
      ],
    },
    {
      enunciado:
        pistaVisible === undefined
          ? `A partir del fragmento citado, plantea una discusión de aula sobre ${args.concepto}. Incluye una tesis, una objeción fuerte, una respuesta a la objeción y una actividad breve de cierre.`
          : `A partir de la idea del fragmento ("${pistaVisible}"), plantea una discusión de aula sobre ${args.concepto}. Incluye una tesis, una objeción fuerte, una respuesta a la objeción y una actividad breve de cierre.`,
      respuestaModelo: `La discusión debe usar el fragmento como punto de partida y no como cita decorativa. La objeción debe ser razonable, la respuesta debe matizar el concepto y la actividad de cierre debe comprobar aprendizaje. La evidencia principal se localiza en ${args.fuente}.`,
      puntosClave: [
        'La tesis conecta con el fragmento citado.',
        'La objeción es plausible para un alumno universitario.',
        'La respuesta matiza sin salirse del temario.',
        'La actividad de cierre es corregible.',
      ],
    },
    {
      enunciado: `Formula una mini-rúbrica de 4 criterios para evaluar una entrega sobre ${args.concepto} aplicada al caso "${caso}". Cada criterio debe ser observable y tener un ejemplo de evidencia aceptable.`,
      respuestaModelo: `La rúbrica debe evaluar dominio conceptual, aplicación al caso, evidencia del temario y claridad de la decisión. Cada criterio debe poder marcarse como cumplido o no cumplido con evidencias visibles. La base teórica debe citar ${args.fuente}.`,
      puntosClave: [
        'Los criterios son observables y no opiniones genéricas.',
        'Cada criterio incluye una evidencia aceptable.',
        'La rúbrica cubre concepto, aplicación, evidencia y comunicación.',
        'La referencia sostiene el contenido evaluado.',
      ],
    },
    {
      enunciado: `Defiende si ${args.concepto} basta para resolver el caso "${caso}" o si falta otra pieza técnica. La respuesta debe incluir una postura, un contraargumento, una evidencia del temario y una conclusión matizada.`,
      respuestaModelo: `La defensa debe tomar postura, pero reconocer un límite. El contraargumento debe mostrar qué parte no resuelve por sí sola el concepto, y la conclusión debe separar lo que el temario permite afirmar de lo que habría que comprobar con datos. La cita base es ${args.fuente}.`,
      puntosClave: [
        'La postura inicial es clara.',
        'El contraargumento no es trivial.',
        'La conclusión distingue evidencia del temario y comprobación externa.',
        'Incluye localización exacta del fragmento usado.',
      ],
    },
  ] as const;
  const plantillas =
    args.dificultad <= 2
      ? plantillasFaciles
      : args.dificultad === 3
        ? plantillasMedias
        : plantillasDificiles;
  return plantillas[args.variante % plantillas.length] ?? plantillas[0];
}

function ejercicioCodigoDeterminista(args: {
  readonly id: string;
  readonly concepto: string;
  readonly fragmento: string;
  readonly chunk: ChunkEntrada;
}): Pick<
  Extract<Ejercicio, { readonly tipo: 'ejercicio_codigo' }>,
  'lenguaje' | 'enunciado' | 'codigoInicial' | 'solucion' | 'casosPrueba'
> {
  const tema = numeroTemaDesdeChunkEntrada(args.chunk);
  const variante = varianteDesdeId(args.id);
  const lower = limpiarTextoDocente(args.fragmento).toLocaleLowerCase('es');
  if (
    lower.includes('búsqueda') ||
    lower.includes('busqueda') ||
    lower.includes('frontera') ||
    lower.includes('coste de las acciones') ||
    lower.includes('heurística') ||
    lower.includes('heuristica') ||
    /\ba\*/iu.test(lower)
  ) {
    return {
      lenguaje: 'python',
      enunciado:
        'Implementa una utilidad para calcular el coste de un camino en un grafo ponderado. Debe devolver el coste total o lanzar ValueError si alguna arista no existe.',
      codigoInicial:
        'def coste_camino(grafo: dict[str, dict[str, int]], camino: list[str]) -> int:\n    raise NotImplementedError',
      solucion: [
        'def coste_camino(grafo: dict[str, dict[str, int]], camino: list[str]) -> int:',
        '    total = 0',
        '    for origen, destino in zip(camino, camino[1:]):',
        '        if origen not in grafo or destino not in grafo[origen]:',
        '            raise ValueError(f"arista inexistente: {origen}->{destino}")',
        '        total += grafo[origen][destino]',
        '    return total',
      ].join('\n'),
      casosPrueba: [
        {
          entrada:
            'coste_camino({"S": {"A": 2, "B": 5}, "A": {"G": 4}, "B": {"G": 1}}, ["S", "B", "G"])',
          salida: '6',
        },
        {
          entrada: 'coste_camino({"S": {"A": 2}, "A": {}}, ["S", "A"])',
          salida: '2',
        },
      ],
    };
  }

  if (lower.includes('entropía') || lower.includes('entropia')) {
    return {
      lenguaje: 'python',
      enunciado:
        'Implementa la entropía binaria H(p) usada para razonar sobre divisiones en árboles de decisión. Si p es 0 o 1, la entropía debe ser 0.',
      codigoInicial: 'def entropia_binaria(p: float) -> float:\n    raise NotImplementedError',
      solucion: [
        'import math',
        '',
        'def entropia_binaria(p: float) -> float:',
        '    if p < 0 or p > 1:',
        '        raise ValueError("p debe estar entre 0 y 1")',
        '    if p == 0 or p == 1:',
        '        return 0.0',
        '    return -(p * math.log2(p) + (1 - p) * math.log2(1 - p))',
      ].join('\n'),
      casosPrueba: [
        { entrada: 'round(entropia_binaria(0.5), 3)', salida: '1.0' },
        { entrada: 'entropia_binaria(1.0)', salida: '0.0' },
      ],
    };
  }

  if (
    (lower.includes('error') || lower.includes('errores')) &&
    tema !== 8 &&
    !lower.includes('linear regression') &&
    !lower.includes('linear_regression') &&
    !lower.includes('regresión') &&
    !lower.includes('regresion')
  ) {
    return elegirPlantillaCodigo(
      [
        plantillaCodigo(
          'Implementa el error absoluto medio para comparar predicciones y valores reales en una tarea supervisada.',
          'def error_absoluto_medio(reales: list[float], predichos: list[float]) -> float:\n    raise NotImplementedError',
          [
            'def error_absoluto_medio(reales: list[float], predichos: list[float]) -> float:',
            '    if len(reales) != len(predichos) or not reales:',
            '        raise ValueError("listas incompatibles")',
            '    return sum(abs(r - p) for r, p in zip(reales, predichos)) / len(reales)',
          ],
          [
            ['round(error_absoluto_medio([3, 5, 10], [2, 5, 7]), 2)', '1.33'],
            ['error_absoluto_medio([1, 2], [1, 2])', '0.0'],
          ],
        ),
        plantillaCodigo(
          'Calcula el error cuadrático medio para comparar una lista de salidas reales y predichas.',
          'def error_cuadratico_medio(reales: list[float], predichos: list[float]) -> float:\n    raise NotImplementedError',
          [
            'def error_cuadratico_medio(reales: list[float], predichos: list[float]) -> float:',
            '    if len(reales) != len(predichos) or not reales:',
            '        raise ValueError("listas incompatibles")',
            '    return sum((r - p) ** 2 for r, p in zip(reales, predichos)) / len(reales)',
          ],
          [['round(error_cuadratico_medio([1, 3], [1, 1]), 2)', '2.0']],
        ),
      ],
      variante,
    );
  }

  if (lower.includes('aprendizaje automático') || lower.includes('aprendizaje automatico')) {
    return {
      lenguaje: 'python',
      enunciado:
        'Implementa una función para separar un conjunto de ejemplos en entrenamiento y test preservando el orden. Recibe la lista de ejemplos y cuántos ejemplos deben ir al test.',
      codigoInicial:
        'def separar_entrenamiento_test(ejemplos: list, n_test: int) -> tuple[list, list]:\n    raise NotImplementedError',
      solucion: [
        'def separar_entrenamiento_test(ejemplos: list, n_test: int) -> tuple[list, list]:',
        '    if n_test < 0 or n_test > len(ejemplos):',
        '        raise ValueError("n_test fuera de rango")',
        '    if n_test == 0:',
        '        return ejemplos[:], []',
        '    return ejemplos[:-n_test], ejemplos[-n_test:]',
      ].join('\n'),
      casosPrueba: [
        {
          entrada: 'separar_entrenamiento_test([1, 2, 3, 4, 5], 2)',
          salida: '([1, 2, 3], [4, 5])',
        },
        { entrada: 'separar_entrenamiento_test(["a", "b"], 0)', salida: "(['a', 'b'], [])" },
      ],
    };
  }

  if (lower.includes('clasificación') || lower.includes('clasificacion')) {
    return {
      lenguaje: 'python',
      enunciado:
        'Implementa un clasificador binario sencillo. Dado un score entre 0 y 1, devuelve "positiva" si el score es mayor o igual que 0.5 y "negativa" en caso contrario.',
      codigoInicial:
        'def clasificar_score(score: float) -> str:\n    # Devuelve una etiqueta discreta.\n    raise NotImplementedError',
      solucion: [
        'def clasificar_score(score: float) -> str:',
        '    return "positiva" if score >= 0.5 else "negativa"',
      ].join('\n'),
      casosPrueba: [
        { entrada: 'clasificar_score(0.7)', salida: "'positiva'" },
        { entrada: 'clasificar_score(0.2)', salida: "'negativa'" },
      ],
    };
  }

  if (
    lower.includes('regresión') ||
    lower.includes('regresion') ||
    lower.includes('linear regression') ||
    lower.includes('linear_regression')
  ) {
    return {
      lenguaje: 'python',
      enunciado:
        'Implementa una predicción de regresión lineal simple: y = pendiente * x + intercepto.',
      codigoInicial:
        'def predecir_lineal(x: float, pendiente: float, intercepto: float) -> float:\n    raise NotImplementedError',
      solucion: [
        'def predecir_lineal(x: float, pendiente: float, intercepto: float) -> float:',
        '    return pendiente * x + intercepto',
      ].join('\n'),
      casosPrueba: [
        { entrada: 'predecir_lineal(3, 2, 1)', salida: '7' },
        { entrada: 'predecir_lineal(10, 0.5, -1)', salida: '4.0' },
      ],
    };
  }

  if (
    lower.includes('satisfacibilidad booleana') ||
    /\bsat\b/iu.test(lower) ||
    lower.includes('fórmula booleana') ||
    lower.includes('formula booleana')
  ) {
    return elegirPlantillaCodigo(
      [
        plantillaCodigo(
          'Implementa la evaluación de la fórmula SAT (A or B) and ((not A) or B) and (A or (not B)).',
          'def satisface_formula(a: bool, b: bool) -> bool:\n    raise NotImplementedError',
          [
            'def satisface_formula(a: bool, b: bool) -> bool:',
            '    return (a or b) and ((not a) or b) and (a or (not b))',
          ],
          [
            ['satisface_formula(True, True)', 'True'],
            ['satisface_formula(False, False)', 'False'],
          ],
        ),
        plantillaCodigo(
          'Cuenta cuántas asignaciones de verdad satisfacen una fórmula booleana sencilla.',
          'def contar_modelos() -> int:\n    raise NotImplementedError',
          [
            'def contar_modelos() -> int:',
            '    total = 0',
            '    for a in [False, True]:',
            '        for b in [False, True]:',
            '            if (a or b) and ((not a) or b):',
            '                total += 1',
            '    return total',
          ],
          [['contar_modelos()', '2']],
        ),
      ],
      variante,
    );
  }

  if (
    lower.includes('restricciones') ||
    lower.includes('csp') ||
    lower.includes('satisfacción de restricciones') ||
    lower.includes('satisfaccion de restricciones')
  ) {
    return {
      lenguaje: 'python',
      enunciado:
        'Implementa una función que devuelva todas las parejas (x, y) con x e y en {1,2,3} que cumplen la restricción x < y.',
      codigoInicial:
        'def parejas_validas() -> list[tuple[int, int]]:\n    raise NotImplementedError',
      solucion: [
        'def parejas_validas() -> list[tuple[int, int]]:',
        '    dominio = [1, 2, 3]',
        '    return [(x, y) for x in dominio for y in dominio if x < y]',
      ].join('\n'),
      casosPrueba: [{ entrada: 'parejas_validas()', salida: '[(1, 2), (1, 3), (2, 3)]' }],
    };
  }

  if (
    lower.includes('planificación') ||
    lower.includes('planificacion') ||
    lower.includes('pddl')
  ) {
    return {
      lenguaje: 'python',
      enunciado:
        'Implementa una función que devuelva el plan mínimo para abrir una puerta inicialmente bloqueada y cerrada.',
      codigoInicial:
        'def plan_abrir_puerta(bloqueada: bool, cerrada: bool) -> list[str]:\n    raise NotImplementedError',
      solucion: [
        'def plan_abrir_puerta(bloqueada: bool, cerrada: bool) -> list[str]:',
        '    acciones: list[str] = []',
        '    if bloqueada:',
        '        acciones.append("desbloquear")',
        '        bloqueada = False',
        '    if cerrada and not bloqueada:',
        '        acciones.append("abrir")',
        '    return acciones',
      ].join('\n'),
      casosPrueba: [
        { entrada: 'plan_abrir_puerta(True, True)', salida: "['desbloquear', 'abrir']" },
        { entrada: 'plan_abrir_puerta(False, True)', salida: "['abrir']" },
      ],
    };
  }

  if (lower.includes('minimax') || lower.includes('alfa-beta') || lower.includes('alpha-beta')) {
    return {
      lenguaje: 'python',
      enunciado:
        'Implementa el cálculo minimax de dos ramas: cada rama contiene dos utilidades de un nodo MIN y MAX elige la rama con mayor valor MIN.',
      codigoInicial:
        'def elegir_rama_minimax(ramas: list[list[int]]) -> tuple[int, int]:\n    # Devuelve (indice_rama, valor_minimax)\n    raise NotImplementedError',
      solucion: [
        'def elegir_rama_minimax(ramas: list[list[int]]) -> tuple[int, int]:',
        '    valores = [min(rama) for rama in ramas]',
        '    mejor_indice = max(range(len(valores)), key=lambda i: valores[i])',
        '    return mejor_indice, valores[mejor_indice]',
      ].join('\n'),
      casosPrueba: [{ entrada: 'elegir_rama_minimax([[3, 5], [2, 9]])', salida: '(0, 3)' }],
    };
  }

  if (
    lower.includes('k-medias') ||
    lower.includes('k medias') ||
    lower.includes('k-means') ||
    lower.includes('agrupamiento')
  ) {
    return {
      lenguaje: 'python',
      enunciado:
        'Implementa la asignación 1D de puntos al centroide más cercano para una iteración de k-medias.',
      codigoInicial:
        'def asignar_centroides(puntos: list[float], centroides: list[float]) -> list[int]:\n    raise NotImplementedError',
      solucion: [
        'def asignar_centroides(puntos: list[float], centroides: list[float]) -> list[int]:',
        '    return [min(range(len(centroides)), key=lambda i: abs(p - centroides[i])) for p in puntos]',
      ].join('\n'),
      casosPrueba: [
        { entrada: 'asignar_centroides([1, 2, 8, 9], [1, 9])', salida: '[0, 0, 1, 1]' },
      ],
    };
  }

  if (
    lower.includes('rdf') ||
    lower.includes('web semántica') ||
    lower.includes('web semantica') ||
    lower.includes('ontología') ||
    lower.includes('ontologia')
  ) {
    if (tema === 9) {
      const plantilla = ejercicioCodigoPorTema(9, variante) ?? ejercicioCodigoPorTema(9, 0);
      if (plantilla !== undefined) return plantilla;
    }
    return {
      lenguaje: 'python',
      enunciado:
        'Implementa una función que construya triples RDF simples para expresar que un alumno cursa una asignatura.',
      codigoInicial:
        'def triples_cursa(alumno: str, asignatura: str) -> list[tuple[str, str, str]]:\n    raise NotImplementedError',
      solucion: [
        'def triples_cursa(alumno: str, asignatura: str) -> list[tuple[str, str, str]]:',
        '    return [(alumno, "cursa", asignatura), (asignatura, "tipo", "Asignatura")]',
      ].join('\n'),
      casosPrueba: [
        {
          entrada: 'triples_cursa("Ana", "IA")',
          salida: '[("Ana", "cursa", "IA"), ("IA", "tipo", "Asignatura")]',
        },
      ],
    };
  }

  if (
    lower.includes('redes de neuronas') ||
    lower.includes('neurona') ||
    lower.includes('perceptrón') ||
    lower.includes('perceptron')
  ) {
    if (tema === 8) {
      const plantilla = ejercicioCodigoPorTema(8, variante) ?? ejercicioCodigoPorTema(8, 0);
      if (plantilla !== undefined) return plantilla;
    }
    return {
      lenguaje: 'python',
      enunciado:
        'Implementa una neurona con función escalón: suma pesos*entradas más sesgo y devuelve 1 si el resultado es mayor o igual que 0.',
      codigoInicial:
        'def neurona_escalon(entradas: list[float], pesos: list[float], sesgo: float) -> int:\n    raise NotImplementedError',
      solucion: [
        'def neurona_escalon(entradas: list[float], pesos: list[float], sesgo: float) -> int:',
        '    z = sum(x * w for x, w in zip(entradas, pesos)) + sesgo',
        '    return 1 if z >= 0 else 0',
      ].join('\n'),
      casosPrueba: [
        { entrada: 'neurona_escalon([1, 0], [0.8, -0.3], 0.2)', salida: '1' },
        { entrada: 'neurona_escalon([0, 1], [0.2, -0.9], 0.1)', salida: '0' },
      ],
    };
  }

  const plantillaPorTema = tema !== undefined ? ejercicioCodigoPorTema(tema, variante) : undefined;
  if (plantillaPorTema !== undefined) return plantillaPorTema;

  const claves = palabrasClave(args.fragmento);
  const lista = claves.map((p) => `'${p}'`).join(', ');
  return {
    lenguaje: 'python',
    enunciado: `Implementa un detector de términos del tema ${args.concepto}: debe contar cuántas palabras clave del fragmento aparecen en una frase de respuesta.`,
    codigoInicial:
      'def contar_terminos_tema(texto: str) -> int:\n    # Cuenta coincidencias de vocabulario del tema.\n    raise NotImplementedError',
    solucion: [
      'def contar_terminos_tema(texto: str) -> int:',
      '    normalizado = texto.lower()',
      `    claves = [${lista}]`,
      '    return sum(1 for clave in claves if clave in normalizado)',
    ].join('\n'),
    casosPrueba: [
      {
        entrada: `contar_terminos_tema("${claves.slice(0, 2).join(' ')}")`,
        salida: '2',
      },
      {
        entrada: 'contar_terminos_tema("respuesta sin vocabulario específico")',
        salida: '0',
      },
    ],
  };
}

type PlantillaCodigo = Pick<
  Extract<Ejercicio, { readonly tipo: 'ejercicio_codigo' }>,
  'lenguaje' | 'enunciado' | 'codigoInicial' | 'solucion' | 'casosPrueba'
>;

function ejercicioCodigoPorTema(tema: number, variante: number): PlantillaCodigo | undefined {
  const elegir = (plantillas: readonly PlantillaCodigo[]): PlantillaCodigo =>
    elegirPlantillaCodigo(plantillas, variante);

  if (tema === 1) {
    return elegir([
      plantillaCodigo(
        'Clasifica un caso como "agente", "sistema IA" o "sistema no autonomo" usando percepciones, acciones y autonomía.',
        'def clasificar_sistema(percepciones: int, acciones: int, autonomo: bool) -> str:\n    raise NotImplementedError',
        [
          'def clasificar_sistema(percepciones: int, acciones: int, autonomo: bool) -> str:',
          '    if percepciones > 0 and acciones > 0 and autonomo:',
          '        return "agente"',
          '    if percepciones > 0 or acciones > 0:',
          '        return "sistema IA"',
          '    return "sistema no autonomo"',
        ],
        [
          ['clasificar_sistema(2, 1, True)', "'agente'"],
          ['clasificar_sistema(1, 0, False)', "'sistema IA'"],
        ],
      ),
      plantillaCodigo(
        'Calcula una puntuación simple de rendimiento para comparar dos agentes a partir de aciertos, errores y coste.',
        'def rendimiento(aciertos: int, errores: int, coste: int) -> int:\n    raise NotImplementedError',
        [
          'def rendimiento(aciertos: int, errores: int, coste: int) -> int:',
          '    return aciertos * 10 - errores * 5 - coste',
        ],
        [
          ['rendimiento(8, 1, 12)', '63'],
          ['rendimiento(5, 3, 5)', '30'],
        ],
      ),
      plantillaCodigo(
        'Comprueba si una descripción mínima contiene los tres elementos de un agente: percepción, acción y objetivo.',
        'def es_agente(descripcion: dict[str, bool]) -> bool:\n    raise NotImplementedError',
        [
          'def es_agente(descripcion: dict[str, bool]) -> bool:',
          '    return all(descripcion.get(clave, False) for clave in ["percepcion", "accion", "objetivo"])',
        ],
        [
          ['es_agente({"percepcion": True, "accion": True, "objetivo": True})', 'True'],
          ['es_agente({"percepcion": True, "accion": False, "objetivo": True})', 'False'],
        ],
      ),
    ]);
  }

  if (tema === 2) {
    return elegir([
      plantillaCodigo(
        'Calcula el coste total de un camino en un grafo ponderado y falla si una arista no existe.',
        'def coste_camino(grafo: dict[str, dict[str, int]], camino: list[str]) -> int:\n    raise NotImplementedError',
        [
          'def coste_camino(grafo: dict[str, dict[str, int]], camino: list[str]) -> int:',
          '    total = 0',
          '    for origen, destino in zip(camino, camino[1:]):',
          '        if origen not in grafo or destino not in grafo[origen]:',
          '            raise ValueError(f"arista inexistente: {origen}->{destino}")',
          '        total += grafo[origen][destino]',
          '    return total',
        ],
        [
          ['coste_camino({"S": {"A": 2}, "A": {"G": 4}}, ["S", "A", "G"])', '6'],
          ['coste_camino({"S": {"A": 2}}, ["S", "A"])', '2'],
        ],
      ),
      plantillaCodigo(
        'Reconstruye un camino solución desde un diccionario de padres producido por una búsqueda.',
        'def reconstruir_camino(padres: dict[str, str | None], meta: str) -> list[str]:\n    raise NotImplementedError',
        [
          'def reconstruir_camino(padres: dict[str, str | None], meta: str) -> list[str]:',
          '    camino: list[str] = []',
          '    actual: str | None = meta',
          '    while actual is not None:',
          '        camino.append(actual)',
          '        actual = padres.get(actual)',
          '    return list(reversed(camino))',
        ],
        [
          ['reconstruir_camino({"S": None, "A": "S", "G": "A"}, "G")', "['S', 'A', 'G']"],
          ['reconstruir_camino({"S": None}, "S")', "['S']"],
        ],
      ),
      plantillaCodigo(
        'Ordena la frontera de A* por f(n)=g(n)+h(n), manteniendo primero el nodo más prometedor.',
        'def ordenar_frontera(nodos: list[tuple[str, int, int]]) -> list[str]:\n    raise NotImplementedError',
        [
          'def ordenar_frontera(nodos: list[tuple[str, int, int]]) -> list[str]:',
          '    ordenados = sorted(nodos, key=lambda item: item[1] + item[2])',
          '    return [nombre for nombre, _g, _h in ordenados]',
        ],
        [['ordenar_frontera([("A", 3, 4), ("B", 5, 1), ("C", 2, 2)])', "['C', 'B', 'A']"]],
      ),
    ]);
  }

  if (tema === 3) {
    return elegir([
      plantillaCodigo(
        'Evalúa la fórmula SAT (A or B) and ((not A) or B) and (A or (not B)).',
        'def satisface_formula(a: bool, b: bool) -> bool:\n    raise NotImplementedError',
        [
          'def satisface_formula(a: bool, b: bool) -> bool:',
          '    return (a or b) and ((not a) or b) and (a or (not b))',
        ],
        [
          ['satisface_formula(True, True)', 'True'],
          ['satisface_formula(False, False)', 'False'],
        ],
      ),
      plantillaCodigo(
        'Genera todas las parejas (x, y) con dominio {1,2,3} que cumplen la restricción x < y.',
        'def parejas_validas() -> list[tuple[int, int]]:\n    raise NotImplementedError',
        [
          'def parejas_validas() -> list[tuple[int, int]]:',
          '    dominio = [1, 2, 3]',
          '    return [(x, y) for x in dominio for y in dominio if x < y]',
        ],
        [['parejas_validas()', '[(1, 2), (1, 3), (2, 3)]']],
      ),
      plantillaCodigo(
        'Comprueba si una coloración de grafo respeta que dos nodos vecinos no tengan el mismo color.',
        'def coloreado_valido(aristas: list[tuple[str, str]], colores: dict[str, str]) -> bool:\n    raise NotImplementedError',
        [
          'def coloreado_valido(aristas: list[tuple[str, str]], colores: dict[str, str]) -> bool:',
          '    return all(colores.get(a) != colores.get(b) for a, b in aristas)',
        ],
        [
          ['coloreado_valido([("A", "B")], {"A": "rojo", "B": "azul"})', 'True'],
          ['coloreado_valido([("A", "B")], {"A": "rojo", "B": "rojo"})', 'False'],
        ],
      ),
    ]);
  }

  if (tema === 4) {
    return elegir([
      plantillaCodigo(
        'Devuelve el plan mínimo para abrir una puerta inicialmente bloqueada y cerrada.',
        'def plan_abrir_puerta(bloqueada: bool, cerrada: bool) -> list[str]:\n    raise NotImplementedError',
        [
          'def plan_abrir_puerta(bloqueada: bool, cerrada: bool) -> list[str]:',
          '    acciones: list[str] = []',
          '    if bloqueada:',
          '        acciones.append("desbloquear")',
          '        bloqueada = False',
          '    if cerrada and not bloqueada:',
          '        acciones.append("abrir")',
          '    return acciones',
        ],
        [
          ['plan_abrir_puerta(True, True)', "['desbloquear', 'abrir']"],
          ['plan_abrir_puerta(False, True)', "['abrir']"],
        ],
      ),
      plantillaCodigo(
        'Verifica si una acción PDDL simplificada puede ejecutarse con los hechos disponibles.',
        'def precondiciones_cumplidas(hechos: set[str], precondiciones: set[str]) -> bool:\n    raise NotImplementedError',
        [
          'def precondiciones_cumplidas(hechos: set[str], precondiciones: set[str]) -> bool:',
          '    return precondiciones.issubset(hechos)',
        ],
        [
          ['precondiciones_cumplidas({"libre A", "sobre A mesa"}, {"libre A"})', 'True'],
          ['precondiciones_cumplidas({"libre A"}, {"libre B"})', 'False'],
        ],
      ),
      plantillaCodigo(
        'Aplica efectos positivos y negativos de una acción a un estado representado como conjunto de hechos.',
        'def aplicar_accion(estado: set[str], anade: set[str], elimina: set[str]) -> set[str]:\n    raise NotImplementedError',
        [
          'def aplicar_accion(estado: set[str], anade: set[str], elimina: set[str]) -> set[str]:',
          '    return (estado - elimina) | anade',
        ],
        [
          [
            'aplicar_accion({"cerrada", "desbloqueada"}, {"abierta"}, {"cerrada"})',
            "{'abierta', 'desbloqueada'}",
          ],
        ],
      ),
    ]);
  }

  if (tema === 5) {
    return elegir([
      plantillaCodigo(
        'Calcula minimax de dos niveles: cada rama contiene utilidades de un nodo MIN y MAX elige la mejor rama.',
        'def elegir_rama_minimax(ramas: list[list[int]]) -> tuple[int, int]:\n    raise NotImplementedError',
        [
          'def elegir_rama_minimax(ramas: list[list[int]]) -> tuple[int, int]:',
          '    valores = [min(rama) for rama in ramas]',
          '    mejor = max(range(len(valores)), key=lambda i: valores[i])',
          '    return mejor, valores[mejor]',
        ],
        [['elegir_rama_minimax([[3, 5], [2, 9]])', '(0, 3)']],
      ),
      plantillaCodigo(
        'Decide si una posición de Nim de una pila es ganadora cuando cada jugador puede retirar 1, 2 o 3 fichas.',
        'def nim_ganadora(fichas: int) -> bool:\n    raise NotImplementedError',
        ['def nim_ganadora(fichas: int) -> bool:', '    return fichas % 4 != 0'],
        [
          ['nim_ganadora(7)', 'True'],
          ['nim_ganadora(8)', 'False'],
        ],
      ),
      plantillaCodigo(
        'Elige primero la rama con mejor cota heurística para favorecer la poda alfa-beta.',
        'def ordenar_por_promesa(ramas: dict[str, int]) -> list[str]:\n    raise NotImplementedError',
        [
          'def ordenar_por_promesa(ramas: dict[str, int]) -> list[str]:',
          '    return sorted(ramas, key=lambda nombre: ramas[nombre], reverse=True)',
        ],
        [['ordenar_por_promesa({"A": 3, "B": 8, "C": 5})', "['B', 'C', 'A']"]],
      ),
    ]);
  }

  if (tema === 6) {
    return elegir([
      plantillaCodigo(
        'Calcula la entropía binaria H(p) usada para valorar divisiones en árboles de decisión.',
        'def entropia_binaria(p: float) -> float:\n    raise NotImplementedError',
        [
          'import math',
          '',
          'def entropia_binaria(p: float) -> float:',
          '    if p < 0 or p > 1:',
          '        raise ValueError("p debe estar entre 0 y 1")',
          '    if p == 0 or p == 1:',
          '        return 0.0',
          '    return -(p * math.log2(p) + (1 - p) * math.log2(1 - p))',
        ],
        [
          ['round(entropia_binaria(0.5), 3)', '1.0'],
          ['entropia_binaria(1.0)', '0.0'],
        ],
      ),
      plantillaCodigo(
        'Separa ejemplos en entrenamiento y test preservando el orden para evitar fuga de datos.',
        'def separar_entrenamiento_test(ejemplos: list, n_test: int) -> tuple[list, list]:\n    raise NotImplementedError',
        [
          'def separar_entrenamiento_test(ejemplos: list, n_test: int) -> tuple[list, list]:',
          '    if n_test < 0 or n_test > len(ejemplos):',
          '        raise ValueError("n_test fuera de rango")',
          '    if n_test == 0:',
          '        return ejemplos[:], []',
          '    return ejemplos[:-n_test], ejemplos[-n_test:]',
        ],
        [
          ['separar_entrenamiento_test([1, 2, 3, 4, 5], 2)', '([1, 2, 3], [4, 5])'],
          ['separar_entrenamiento_test(["a", "b"], 0)', "(['a', 'b'], [])"],
        ],
      ),
      plantillaCodigo(
        'Implementa una predicción de regresión lineal simple y=pendiente*x+intercepto.',
        'def predecir_lineal(x: float, pendiente: float, intercepto: float) -> float:\n    raise NotImplementedError',
        [
          'def predecir_lineal(x: float, pendiente: float, intercepto: float) -> float:',
          '    return pendiente * x + intercepto',
        ],
        [
          ['predecir_lineal(3, 2, 1)', '7'],
          ['predecir_lineal(10, 0.5, -1)', '4.0'],
        ],
      ),
    ]);
  }

  if (tema === 7) {
    return elegir([
      plantillaCodigo(
        'Asigna puntos 1D al centroide más cercano para una iteración de k-medias.',
        'def asignar_centroides(puntos: list[float], centroides: list[float]) -> list[int]:\n    raise NotImplementedError',
        [
          'def asignar_centroides(puntos: list[float], centroides: list[float]) -> list[int]:',
          '    return [min(range(len(centroides)), key=lambda i: abs(p - centroides[i])) for p in puntos]',
        ],
        [['asignar_centroides([1, 2, 8, 9], [1, 9])', '[0, 0, 1, 1]']],
      ),
      plantillaCodigo(
        'Recalcula un centroide 1D como media de los puntos asignados.',
        'def recalcular_centroide(puntos: list[float]) -> float:\n    raise NotImplementedError',
        [
          'def recalcular_centroide(puntos: list[float]) -> float:',
          '    if not puntos:',
          '        raise ValueError("centroide sin puntos")',
          '    return sum(puntos) / len(puntos)',
        ],
        [
          ['recalcular_centroide([1, 2, 3])', '2.0'],
          ['recalcular_centroide([10])', '10.0'],
        ],
      ),
      plantillaCodigo(
        'Calcula la inercia 1D sumando distancias cuadráticas al centroide asignado.',
        'def inercia_1d(puntos: list[float], centroides: list[float], asignaciones: list[int]) -> float:\n    raise NotImplementedError',
        [
          'def inercia_1d(puntos: list[float], centroides: list[float], asignaciones: list[int]) -> float:',
          '    return sum((p - centroides[i]) ** 2 for p, i in zip(puntos, asignaciones))',
        ],
        [['inercia_1d([1, 2, 8], [1, 9], [0, 0, 1])', '2']],
      ),
    ]);
  }

  if (tema === 8) {
    return elegir([
      plantillaCodigo(
        'Implementa una neurona con función escalón.',
        'def neurona_escalon(entradas: list[float], pesos: list[float], sesgo: float) -> int:\n    raise NotImplementedError',
        [
          'def neurona_escalon(entradas: list[float], pesos: list[float], sesgo: float) -> int:',
          '    z = sum(x * w for x, w in zip(entradas, pesos)) + sesgo',
          '    return 1 if z >= 0 else 0',
        ],
        [
          ['neurona_escalon([1, 0], [0.8, -0.3], 0.2)', '1'],
          ['neurona_escalon([0, 1], [0.2, -0.9], 0.1)', '0'],
        ],
      ),
      plantillaCodigo(
        'Calcula la salida sigmoide de una neurona a partir de su activación z.',
        'def sigmoide(z: float) -> float:\n    raise NotImplementedError',
        [
          'import math',
          '',
          'def sigmoide(z: float) -> float:',
          '    return 1 / (1 + math.exp(-z))',
        ],
        [
          ['round(sigmoide(0), 3)', '0.5'],
          ['round(sigmoide(2), 3)', '0.881'],
        ],
      ),
      plantillaCodigo(
        'Calcula el error cuadrático medio entre salidas esperadas y salidas de una red.',
        'def error_cuadratico_medio(esperadas: list[float], salidas: list[float]) -> float:\n    raise NotImplementedError',
        [
          'def error_cuadratico_medio(esperadas: list[float], salidas: list[float]) -> float:',
          '    if len(esperadas) != len(salidas) or not esperadas:',
          '        raise ValueError("listas incompatibles")',
          '    return sum((y - p) ** 2 for y, p in zip(esperadas, salidas)) / len(esperadas)',
        ],
        [['round(error_cuadratico_medio([1, 0], [0.8, 0.1]), 3)', '0.025']],
      ),
    ]);
  }

  if (tema === 9) {
    return elegir([
      plantillaCodigo(
        'Construye triples RDF simples para expresar que un alumno cursa una asignatura.',
        'def triples_cursa(alumno: str, asignatura: str) -> list[tuple[str, str, str]]:\n    raise NotImplementedError',
        [
          'def triples_cursa(alumno: str, asignatura: str) -> list[tuple[str, str, str]]:',
          '    return [(alumno, "cursa", asignatura), (asignatura, "tipo", "Asignatura")]',
        ],
        [['triples_cursa("Ana", "IA")', '[("Ana", "cursa", "IA"), ("IA", "tipo", "Asignatura")]']],
      ),
      plantillaCodigo(
        'Valida una URI mínima: debe tener esquema http/https y no contener espacios.',
        'def uri_valida(uri: str) -> bool:\n    raise NotImplementedError',
        [
          'def uri_valida(uri: str) -> bool:',
          '    return uri.startswith(("http://", "https://")) and " " not in uri',
        ],
        [
          ['uri_valida("https://example.org/recurso")', 'True'],
          ['uri_valida("persona 1")', 'False'],
        ],
      ),
      plantillaCodigo(
        'Serializa un triple sencillo en una línea Turtle con punto final.',
        'def triple_turtle(sujeto: str, predicado: str, objeto: str) -> str:\n    raise NotImplementedError',
        [
          'def triple_turtle(sujeto: str, predicado: str, objeto: str) -> str:',
          '    return f"{sujeto} {predicado} {objeto} ."',
        ],
        [['triple_turtle(":Ana", ":cursa", ":IA")', "':Ana :cursa :IA .'"]],
      ),
    ]);
  }

  if (tema === 10) {
    return elegir([
      plantillaCodigo(
        'Aplica encadenamiento directo simple: añade conclusiones de reglas cuyas premisas estén en los hechos.',
        'def encadenamiento_directo(hechos: set[str], reglas: list[tuple[set[str], str]]) -> set[str]:\n    raise NotImplementedError',
        [
          'def encadenamiento_directo(hechos: set[str], reglas: list[tuple[set[str], str]]) -> set[str]:',
          '    nuevos = set(hechos)',
          '    cambio = True',
          '    while cambio:',
          '        cambio = False',
          '        for premisas, conclusion in reglas:',
          '            if premisas.issubset(nuevos) and conclusion not in nuevos:',
          '                nuevos.add(conclusion)',
          '                cambio = True',
          '    return nuevos',
        ],
        [
          [
            'encadenamiento_directo({"fiebre"}, [({"fiebre"}, "posible_gripe")])',
            "{'fiebre', 'posible_gripe'}",
          ],
        ],
      ),
      plantillaCodigo(
        'Combina dos factores de certeza positivos usando la regla cf=a+b*(1-a).',
        'def combinar_certeza(a: float, b: float) -> float:\n    raise NotImplementedError',
        ['def combinar_certeza(a: float, b: float) -> float:', '    return a + b * (1 - a)'],
        [
          ['round(combinar_certeza(0.6, 0.5), 2)', '0.8'],
          ['round(combinar_certeza(0.2, 0.3), 2)', '0.44'],
        ],
      ),
      plantillaCodigo(
        'Devuelve las reglas activadas por un conjunto de hechos para poder explicar una recomendación.',
        'def reglas_activadas(hechos: set[str], reglas: dict[str, set[str]]) -> list[str]:\n    raise NotImplementedError',
        [
          'def reglas_activadas(hechos: set[str], reglas: dict[str, set[str]]) -> list[str]:',
          '    return [nombre for nombre, premisas in reglas.items() if premisas.issubset(hechos)]',
        ],
        [['reglas_activadas({"tos", "fiebre"}, {"r1": {"tos"}, "r2": {"dolor"}})', "['r1']"]],
      ),
    ]);
  }

  return undefined;
}

function elegirPlantillaCodigo(
  plantillas: readonly PlantillaCodigo[],
  variante: number,
): PlantillaCodigo {
  const elegida = plantillas[variante % plantillas.length] ?? plantillas[0];
  if (elegida === undefined) {
    throw new Error('No hay plantillas de código disponibles para este tema.');
  }
  return elegida;
}

function plantillaCodigo(
  enunciado: string,
  codigoInicial: string,
  solucion: ReadonlyArray<string>,
  casos: ReadonlyArray<readonly [entrada: string, salida: string]>,
): PlantillaCodigo {
  return {
    lenguaje: 'python',
    enunciado,
    codigoInicial,
    solucion: solucion.join('\n'),
    casosPrueba: casos.map(([entrada, salida]) => ({ entrada, salida })),
  };
}

function numeroTemaDesdeChunkEntrada(chunk: ChunkEntrada): number | undefined {
  const texto = [chunk.temaVinculado, chunk.temaSugerido, chunk.fuenteTitulo, chunk.fuenteRuta]
    .filter((v): v is string => v !== undefined)
    .join(' ');
  const match = texto.match(/\btema\s*(\d{1,2})\b/iu);
  if (match?.[1] === undefined) return undefined;
  const numero = Number(match[1]);
  return Number.isFinite(numero) ? numero : undefined;
}

function varianteDesdeId(id: string): number {
  const match = id.match(/(\d+)$/u);
  if (match?.[1] !== undefined) return Math.max(0, Number(match[1]) - 1);
  let total = 0;
  for (const char of id) total += char.codePointAt(0) ?? 0;
  return total;
}

function problemaCalculoDeterminista(args: {
  readonly concepto: string;
  readonly fragmento: string;
  readonly variante: number;
}): Extract<Ejercicio, { readonly tipo: 'problema_calculo' }> {
  const lower = limpiarTextoDocente(args.fragmento).toLocaleLowerCase('es');
  const conceptoLower = args.concepto.toLocaleLowerCase('es');
  const base = {
    id: 'PLACEHOLDER',
    tipo: 'problema_calculo' as const,
    cita: {
      chunkId: 'PLACEHOLDER',
      fragmentoLiteral: fragmentoLiteralDeterminista(args.fragmento),
      fuente: 'Temario de la asignatura',
    },
    dificultad: 2 as Dificultad,
  };

  if (
    conceptoLower.includes('juegos') ||
    lower.includes('monte carlo') ||
    lower.includes('mcts') ||
    lower.includes('recompensa') ||
    lower.includes('nodo hoja')
  ) {
    const plantillas = [
      {
        enunciado:
          'En un árbol minimax de dos niveles, MAX elige entre dos nodos MIN. El primer MIN tiene hojas 3 y 5; el segundo MIN tiene hojas 2 y 9. Calcula el valor minimax y qué rama debe elegir MAX.',
        enunciadoFormal:
          'MIN toma el mínimo de sus hojas; MAX toma el máximo entre los valores de MIN.',
        solucion: 'El valor minimax es 3 y MAX debe elegir la primera rama.',
        pasos: [
          'Primer nodo MIN: min(3, 5) = 3.',
          'Segundo nodo MIN: min(2, 9) = 2.',
          'MAX compara 3 y 2.',
          'MAX elige la primera rama y el valor minimax es 3.',
        ],
      },
      {
        enunciado:
          'En una simulación MCTS de un juego, una acción A tiene 8 victorias en 20 visitas y una acción B tiene 5 victorias en 10 visitas. Calcula la tasa de victoria de cada acción y decide cuál parece mejor si solo miras explotación.',
        enunciadoFormal: 'tasa = victorias / visitas.',
        solucion: 'A tiene tasa 0.40 y B tiene tasa 0.50; por explotación pura elegiríamos B.',
        pasos: [
          'Tasa de A = 8 / 20 = 0.40.',
          'Tasa de B = 5 / 10 = 0.50.',
          'Si solo se considera explotación, se prefiere la tasa mayor.',
          'Resultado final: B parece mejor por explotación pura.',
        ],
      },
      {
        enunciado:
          'En una poda alfa-beta, MAX ya tiene alpha=6. En un nodo MIN se evalúa una primera hoja con valor 4. Decide si puede podarse el resto de ese nodo MIN y justifica la comparación.',
        enunciadoFormal: 'En un nodo MIN se poda si beta <= alpha.',
        solucion: 'Sí puede podarse: beta pasa a 4 y 4 <= 6.',
        pasos: [
          'MAX conserva alpha=6 como mejor alternativa ya garantizada.',
          'Al evaluar la hoja de valor 4 en MIN, beta=4.',
          'Como beta <= alpha, ese nodo MIN no podrá mejorar la opción de MAX.',
          'Resultado final: se puede podar el resto del nodo MIN.',
        ],
      },
    ] as const;
    return { ...base, ...(plantillas[args.variante % plantillas.length] ?? plantillas[0]) };
  }

  if (
    lower.includes('coste de las acciones') ||
    lower.includes('coste uniforme') ||
    lower.includes('búsqueda uniforme') ||
    lower.includes('busqueda uniforme')
  ) {
    return {
      ...base,
      enunciado:
        'En un grafo de búsqueda, S-A cuesta 2, S-B cuesta 5, A-G cuesta 6 y B-G cuesta 1. Calcula el coste de los dos caminos candidatos S-A-G y S-B-G, y decide cuál debe preferir coste uniforme.',
      enunciadoFormal: 'coste(camino)=suma de costes de sus acciones.',
      solucion: 'S-B-G cuesta 6 y es el camino preferible frente a S-A-G, que cuesta 8.',
      pasos: [
        'Coste de S-A-G = coste(S,A) + coste(A,G) = 2 + 6 = 8.',
        'Coste de S-B-G = coste(S,B) + coste(B,G) = 5 + 1 = 6.',
        'Coste uniforme compara coste acumulado, no número de aristas.',
        'Resultado final: S-B-G cuesta 6 y es el camino preferible frente a S-A-G, que cuesta 8.',
      ],
    };
  }

  if (
    lower.includes('b=') ||
    lower.includes('profundidad') ||
    lower.includes('generar todos los estados') ||
    lower.includes('iteración')
  ) {
    return {
      ...base,
      enunciado:
        'Supón un árbol de búsqueda con factor de ramificación b=3 y profundidad objetivo d=4. Calcula cuántos nodos genera una búsqueda en anchura en el peor caso hasta esa profundidad.',
      enunciadoFormal: 'N = 1 + b + b^2 + b^3 + b^4, con b=3.',
      solucion: 'N = 121 nodos.',
      pasos: [
        'Nivel 0: 1 nodo.',
        'Nivel 1: 3 nodos.',
        'Nivel 2: 3^2 = 9 nodos.',
        'Nivel 3: 3^3 = 27 nodos.',
        'Nivel 4: 3^4 = 81 nodos.',
        'Resultado final: N = 1 + 3 + 9 + 27 + 81 = 121 nodos.',
      ],
    };
  }

  if (
    lower.includes('heurística') ||
    lower.includes('heuristica') ||
    lower.includes('a*') ||
    lower.includes('optimalidad') ||
    lower.includes('versión relajada') ||
    lower.includes('version relajada')
  ) {
    return {
      ...base,
      enunciado:
        'Para una búsqueda A*, un nodo N tiene coste acumulado g(N)=7 y heurística admisible h(N)=4. Otro nodo M tiene g(M)=9 y h(M)=1. Calcula f=g+h y decide cuál se extrae primero si se ordena por menor f.',
      enunciadoFormal: 'f(n)=g(n)+h(n). Se extrae primero el nodo con menor f.',
      solucion: 'N tiene f=11, M tiene f=10; se extrae primero M.',
      pasos: [
        'Para N: f(N)=g(N)+h(N)=7+4=11.',
        'Para M: f(M)=g(M)+h(M)=9+1=10.',
        'A* prioriza el menor valor f cuando usa la regla f=g+h.',
        'Resultado final: N tiene f=11, M tiene f=10; se extrae primero M.',
      ],
    };
  }

  if (lower.includes('clasificación') || lower.includes('clasificacion')) {
    return {
      ...base,
      enunciado:
        'En un clasificador binario de correo no deseado se evalúan 8 mensajes: 3 spam reales y 5 no spam. El modelo acierta los 3 spam y 4 de los 5 no spam. Calcula la exactitud y di si el resultado es una salida discreta o continua.',
      enunciadoFormal: 'exactitud = aciertos / total; salida de clasificación = etiqueta discreta.',
      solucion: '7/8 = 0.875 = 87.5%; la salida es discreta.',
      pasos: [
        'Aciertos: 3 spam correctos + 4 no spam correctos = 7.',
        'Total de mensajes evaluados: 8.',
        'Exactitud = 7/8 = 0.875 = 87.5%.',
        'Como el modelo decide entre etiquetas, la salida es discreta.',
      ],
    };
  }

  if (
    lower.includes('regresión') ||
    lower.includes('regresion') ||
    lower.includes('linear regression') ||
    lower.includes('linear_regression')
  ) {
    return {
      ...base,
      enunciado:
        'Un modelo de regresión predice los valores 2, 5 y 7 para tres casos cuyos valores reales son 3, 5 y 10. Calcula el error absoluto medio e indica por qué no es una tarea de clasificación.',
      enunciadoFormal: 'MAE = (|2-3| + |5-5| + |7-10|) / 3.',
      solucion: 'MAE = 4/3 = 1.33; es regresión porque predice valores numéricos continuos.',
      pasos: [
        'Errores absolutos: |2-3| = 1, |5-5| = 0 y |7-10| = 3.',
        'Suma de errores: 1 + 0 + 3 = 4.',
        'Error absoluto medio: 4/3 = 1.33.',
        'No es clasificación porque no devuelve una etiqueta discreta.',
      ],
    };
  }

  if (lower.includes('error') || lower.includes('errores')) {
    return {
      ...base,
      enunciado:
        'Un modelo supervisado predice 2, 5, 7 y 9 para valores reales 3, 5, 10 y 8. Calcula el error absoluto medio e identifica qué caso aporta más error.',
      enunciadoFormal: 'MAE = (|2-3| + |5-5| + |7-10| + |9-8|) / 4.',
      solucion: 'MAE = 1.25; el mayor error lo aporta el tercer caso.',
      pasos: [
        'Errores absolutos: |2-3|=1, |5-5|=0, |7-10|=3 y |9-8|=1.',
        'Suma de errores: 1 + 0 + 3 + 1 = 5.',
        'MAE = 5/4 = 1.25.',
        'El mayor error individual es 3, correspondiente al tercer caso.',
        'Resultado final: MAE = 1.25; el mayor error lo aporta el tercer caso.',
      ],
    };
  }

  if (
    lower.includes('satisfacibilidad booleana') ||
    /\bsat\b/iu.test(lower) ||
    lower.includes('fórmula booleana') ||
    lower.includes('formula booleana')
  ) {
    return {
      ...base,
      enunciado:
        'Para la fórmula (A ∨ B) ∧ (¬A ∨ B) ∧ (A ∨ ¬B), evalúa las cuatro asignaciones posibles de A y B y cuenta cuántas satisfacen la fórmula.',
      enunciadoFormal:
        'Dom(A)=Dom(B)={verdadero,falso}. Una asignación satisface la fórmula si todas las cláusulas son verdaderas.',
      solucion: 'Solo 1 asignación satisface la fórmula: A=verdadero y B=verdadero.',
      pasos: [
        'A=V, B=V: las tres cláusulas son verdaderas.',
        'A=V, B=F: falla la cláusula ¬A ∨ B.',
        'A=F, B=V: falla la cláusula A ∨ ¬B.',
        'A=F, B=F: falla la cláusula A ∨ B.',
        'Total de asignaciones satisfactorias: 1.',
      ],
    };
  }

  if (
    lower.includes('restricciones') ||
    lower.includes('csp') ||
    lower.includes('satisfacción de restricciones') ||
    lower.includes('satisfaccion de restricciones')
  ) {
    return {
      ...base,
      enunciado:
        'En un problema de satisfacción de restricciones, X e Y tienen dominio {1,2,3} y la única restricción es X < Y. Enumera las parejas válidas y calcula cuántas soluciones hay.',
      enunciadoFormal: 'Dom(X)=Dom(Y)={1,2,3}; restricción: X < Y.',
      solucion: 'Hay 3 soluciones: (1,2), (1,3) y (2,3).',
      pasos: [
        'Si X=1, Y puede ser 2 o 3: dos soluciones.',
        'Si X=2, Y solo puede ser 3: una solución.',
        'Si X=3, no existe Y mayor dentro del dominio.',
        'Total: 2 + 1 + 0 = 3 soluciones.',
      ],
    };
  }

  if (
    lower.includes('planificación') ||
    lower.includes('planificacion') ||
    lower.includes('pddl')
  ) {
    return {
      ...base,
      enunciado:
        'Un dominio de planificación tiene estado inicial puerta cerrada y objetivo puerta abierta. Acciones: desbloquear cambia cerradura bloqueada a desbloqueada; abrir requiere cerradura desbloqueada y deja puerta abierta. Calcula el plan mínimo.',
      enunciadoFormal:
        'Estado inicial: bloqueada y cerrada. Objetivo: abierta. Acciones aplicables: desbloquear, abrir.',
      solucion: 'El plan mínimo tiene 2 acciones: desbloquear y abrir.',
      pasos: [
        'No se puede abrir primero porque la acción abrir requiere la cerradura desbloqueada.',
        'Aplicar desbloquear satisface la precondición de abrir.',
        'Aplicar abrir alcanza el objetivo puerta abierta.',
        'Longitud mínima del plan: 2 acciones.',
      ],
    };
  }

  if (lower.includes('minimax') || lower.includes('alfa-beta') || lower.includes('alpha-beta')) {
    return {
      ...base,
      enunciado:
        'En un árbol minimax de dos niveles, MAX elige entre dos nodos MIN. El primer MIN tiene hojas 3 y 5; el segundo MIN tiene hojas 2 y 9. Calcula el valor minimax y qué rama debe elegir MAX.',
      enunciadoFormal:
        'MIN toma el mínimo de sus hojas; MAX toma el máximo entre los valores de MIN.',
      solucion: 'El valor minimax es 3 y MAX debe elegir la primera rama.',
      pasos: [
        'Primer nodo MIN: min(3, 5) = 3.',
        'Segundo nodo MIN: min(2, 9) = 2.',
        'MAX compara 3 y 2.',
        'MAX elige la primera rama y el valor minimax es 3.',
      ],
    };
  }

  if (
    lower.includes('k-medias') ||
    lower.includes('k medias') ||
    lower.includes('k-means') ||
    lower.includes('agrupamiento')
  ) {
    return {
      ...base,
      enunciado:
        'En una iteración de k-medias 1D, los puntos son 1, 2, 8 y 9, con centroides iniciales C1=1 y C2=9. Asigna cada punto al centroide más cercano y calcula la suma de errores cuadrados.',
      enunciadoFormal: 'SSE = suma de distancias cuadradas al centroide asignado.',
      solucion: 'C1 recibe 1 y 2; C2 recibe 8 y 9; SSE = 2.',
      pasos: [
        'El punto 1 va a C1 con distancia cuadrada 0.',
        'El punto 2 va a C1 con distancia cuadrada 1.',
        'El punto 8 va a C2 con distancia cuadrada 1.',
        'El punto 9 va a C2 con distancia cuadrada 0.',
        'SSE = 0 + 1 + 1 + 0 = 2.',
      ],
    };
  }

  if (
    lower.includes('rdf') ||
    lower.includes('web semántica') ||
    lower.includes('web semantica') ||
    lower.includes('ontología') ||
    lower.includes('ontologia')
  ) {
    return {
      ...base,
      enunciado:
        'Modela el hecho "Ana cursa IA" y "IA es una asignatura" como triples RDF. Después cuenta cuántos sujetos, predicados y objetos distintos aparecen.',
      enunciadoFormal:
        'Triple RDF = (sujeto, predicado, objeto). Usa dos triples: (Ana, cursa, IA) e (IA, esTipo, Asignatura).',
      solucion:
        'Hay 2 triples; sujetos distintos: 2; predicados distintos: 2; objetos distintos: 2.',
      pasos: [
        'Primer triple: (Ana, cursa, IA).',
        'Segundo triple: (IA, esTipo, Asignatura).',
        'Sujetos distintos: Ana e IA = 2.',
        'Predicados distintos: cursa y esTipo = 2.',
        'Objetos distintos: IA y Asignatura = 2.',
      ],
    };
  }

  if (
    lower.includes('redes de neuronas') ||
    lower.includes('neurona') ||
    lower.includes('perceptrón') ||
    lower.includes('perceptron')
  ) {
    return {
      ...base,
      enunciado:
        'Una neurona artificial recibe x1=1 y x2=0, con pesos w1=0.8 y w2=-0.3 y sesgo b=0.2. Calcula la entrada neta y la salida con función escalón que devuelve 1 si la entrada neta es mayor o igual que 0.',
      enunciadoFormal: 'z = w1*x1 + w2*x2 + b; salida = 1 si z >= 0, si no 0.',
      solucion: 'z = 1.0 y la salida es 1.',
      pasos: [
        'Producto de la primera entrada: 0.8 * 1 = 0.8.',
        'Producto de la segunda entrada: -0.3 * 0 = 0.',
        'Entrada neta: 0.8 + 0 + 0.2 = 1.0.',
        'Como 1.0 >= 0, la salida de la neurona es 1.',
      ],
    };
  }

  if (lower.includes('entropía') || lower.includes('entropia')) {
    return {
      ...base,
      enunciado:
        'En un nodo de decisión hay 10 ejemplos: 6 positivos y 4 negativos. Calcula la proporción positiva p y la entropía binaria aproximada H(p) usando log2. Redondea a tres decimales.',
      enunciadoFormal: 'p=6/10; H(p)=-(p log2 p + (1-p) log2(1-p)).',
      solucion: 'p = 0.6 y H(p) ≈ 0.971.',
      pasos: [
        'La proporción positiva es p = 6/10 = 0.6.',
        'La proporción negativa es 1-p = 0.4.',
        'H(p)=-(0.6 log2 0.6 + 0.4 log2 0.4).',
        'Resultado final: p = 0.6 y H(p) ≈ 0.971.',
      ],
    };
  }

  const caso = casoCotidianoParaConcepto(args.concepto);
  const plantillas = [
    {
      enunciado: `En el caso "${caso}", tres equipos proponen aplicar ${args.concepto}. R1 identifica el objetivo pero no los datos de entrada; R2 identifica datos de entrada y salida esperada pero no el criterio de éxito; R3 identifica entrada, salida esperada y criterio de éxito. Asigna 0, 1, 2 o 3 puntos según cuántos elementos técnicos imprescindibles aparecen.`,
      enunciadoFormal:
        'Puntuación = objetivo identificado (0/1) + datos de entrada/salida (0/1) + criterio de éxito o límite (0/1).',
      solucion: 'R1=1, R2=2, R3=3; total=6 puntos.',
      pasos: [
        'R1 identifica el objetivo, pero no concreta los datos: 1 punto.',
        'R2 concreta datos de entrada y salida esperada, pero omite criterio de éxito: 2 puntos.',
        'R3 incluye entrada, salida y criterio de éxito o límite: 3 puntos.',
        'Resultado final: R1=1, R2=2, R3=3; total=6 puntos.',
      ],
    },
    {
      enunciado: `Para aplicar ${args.concepto} al caso "${caso}", un grupo lista cuatro decisiones: definir el objetivo, elegir datos observables, fijar una métrica y declarar un límite. Cada decisión vale 0.5 puntos si está concretada y 0 si queda vaga. Calcula la nota sobre 2 si objetivo y métrica están concretados, pero datos y límite quedan vagos.`,
      enunciadoFormal:
        'Nota = 0.5*(objetivo concreto) + 0.5*(datos concretos) + 0.5*(métrica concreta) + 0.5*(límite concreto).',
      solucion: 'La nota es 1.0/2.',
      pasos: [
        'Objetivo concretado: 0.5 puntos.',
        'Datos observables vagos: 0 puntos.',
        'Métrica concretada: 0.5 puntos.',
        'Límite vago: 0 puntos.',
        'Resultado final: 0.5 + 0 + 0.5 + 0 = 1.0/2.',
      ],
    },
    {
      enunciado: `En una revisión de ${args.concepto} para el caso "${caso}", se detectan cuatro afirmaciones: dos son técnicamente correctas, una confunde objetivo con método y otra ignora el límite del caso. Si cada afirmación correcta suma 2 puntos y cada error grave resta 1 punto, calcula la puntuación total sobre un máximo de 8.`,
      enunciadoFormal:
        'Puntuación = 2*(afirmaciones correctas) - 1*(errores graves), con máximo 8 y mínimo 0.',
      solucion: 'La puntuación total es 2/8.',
      pasos: [
        'Dos afirmaciones correctas suman 2*2 = 4 puntos.',
        'Dos errores graves restan 2*1 = 2 puntos.',
        'Puntuación total = 4 - 2 = 2.',
        'El máximo posible era 8 porque había cuatro afirmaciones.',
        'Resultado final: 2/8.',
      ],
    },
  ] as const;
  return { ...base, ...(plantillas[args.variante % plantillas.length] ?? plantillas[0]) };
}

function fragmentoLiteralDeterminista(texto: string): string {
  const limpio = limpiarTextoDocente(texto);
  const candidato = frasesCandidatasDocentes(limpio)[0];
  if (candidato !== undefined) return recortarFragmentoDocente(candidato);
  if (limpio.length <= 280) return limpio;
  return recortarFragmentoDocente(limpio);
}

function recortarFragmentoDocente(texto: string): string {
  const limpio = limpiarTextoDocente(texto);
  if (limpio.length <= 280) return limpio;
  const ventana = limpio.slice(0, 280);
  const corteOracion = Math.max(ventana.lastIndexOf('.'), ventana.lastIndexOf(';'));
  if (corteOracion >= 120) return ventana.slice(0, corteOracion + 1);
  const corteEspacio = ventana.lastIndexOf(' ');
  return ventana.slice(0, corteEspacio >= 120 ? corteEspacio : 280).trim();
}

function conceptoDesdeChunk(chunk: ChunkEntrada, fragmento: string): string {
  const tema = chunk.temaSugerido?.trim();
  if (tema !== undefined && tema.length > 0 && !esEtiquetaTemaGenerica(tema)) {
    return limpiarTituloConcepto(tema);
  }
  const candidato = extraerConceptoDocente(fragmento);
  if (candidato !== undefined) return candidato;
  const temaFuente =
    conceptoDesdeTituloFuente(chunk.fuenteTitulo) ?? conceptoDesdeTituloFuente(chunk.fuenteRuta);
  if (temaFuente !== undefined) return temaFuente;
  const candidatoChunk = extraerConceptoDocente(limpiarRuidoDeChunkParaConceptos(chunk.texto));
  if (candidatoChunk !== undefined) return candidatoChunk;
  return 'la idea técnica citada';
}

function esEtiquetaTemaGenerica(tema: string): boolean {
  const normalizado = tema
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLocaleLowerCase('es')
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return /^tema\s+\d+[a-z]?$/u.test(normalizado);
}

function conceptoDesdeTituloFuente(titulo: string | undefined): string | undefined {
  if (titulo === undefined) return undefined;
  const limpio = titulo
    .replace(/[_-]+/g, ' ')
    .replace(/\.(pdf|md|txt|docx?)$/iu, '')
    .replace(/\s+/g, ' ')
    .trim();
  const matchTema = limpio.match(/\btema\s*\d+\s*[.:]\s*(.+)$/iu);
  const conceptoExtraido = extraerConceptoDocente(matchTema?.[1] ?? limpio);
  if (conceptoExtraido !== undefined) return conceptoExtraido;
  const candidato = limpiarTituloConcepto(matchTema?.[1] ?? limpio);
  if (candidato.length < 8 || esTituloAdministrativo(candidato)) return undefined;
  return candidato;
}

function limpiarRuidoDeChunkParaConceptos(texto: string): string {
  return limpiarTextoDocente(texto)
    .replace(
      /\bIdeas clave\s+Inteligencia artificial e ingeniería del conocimiento\s+Tema\s+\d+\.?\s+Ideas clave\s+\d+\b/giu,
      ' ',
    )
    .replace(
      /\bInteligencia artificial e ingeniería del conocimiento\s+Tema\s+\d+\.?\s+Ideas clave\s+\d+\b/giu,
      ' ',
    )
    .replace(
      /\b(?:Ideas clave|Entrenamientos|Laboratorios|Soluciones)?\s*Inteligencia artificial e ingeniería del conocimiento\s+Tema\s+\d+\.?(?:\s+(?:Ideas clave|Entrenamientos|Laboratorios|Soluciones))?\s*\d*\b/giu,
      ' ',
    )
    .replace(/\s+/g, ' ')
    .trim();
}

function limpiarTituloConcepto(texto: string): string {
  return texto
    .replace(/^\d+(?:\.\d+)*\.\s*/u, '')
    .replace(/^Tema\s+\d+\s*[.:]\s*/iu, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function extraerConceptoDocente(fragmento: string): string | undefined {
  const limpio = limpiarRuidoDeChunkParaConceptos(fragmento);
  const lower = limpio.toLocaleLowerCase('es');
  const reglas: ReadonlyArray<readonly [RegExp, string]> = [
    [
      /\bhitos?\b.*\b(?:inteligencia artificial|ia)\b|\b(?:inteligencia artificial|ia)\b.*\bhitos?\b/iu,
      'hitos de la Inteligencia Artificial',
    ],
    [/\binteligencia emergente\b|\bcomportamiento inteligente surge\b/iu, 'inteligencia emergente'],
    [
      /\bia se ha dividido\b|\b[aá]reas definidas\b|\bramas fundamentales\b/iu,
      'áreas de la Inteligencia Artificial',
    ],
    [
      /\binteligencia artificial\b.*\bingenier[ií]a del conocimiento\b|\bingenier[ií]a del conocimiento\b.*\binteligencia artificial\b/iu,
      'Inteligencia Artificial e Ingeniería del Conocimiento',
    ],
    [/\bingenier[ií]a del conocimiento\b/iu, 'Ingeniería del Conocimiento'],
    [/\binteligencia artificial\b/iu, 'Inteligencia Artificial'],
    [/\bclasificaci[oó]n\b/iu, 'clasificación'],
    [/\bregresi[oó]n\b/iu, 'regresión'],
    [/\baprendizaje supervisado\b/iu, 'aprendizaje supervisado'],
    [/\baprendizaje no supervisado\b/iu, 'aprendizaje no supervisado'],
    [/\baprendizaje autom[aá]tico\b/iu, 'aprendizaje automático'],
    [/\b(?:entrop[ií]a|ganancia\s+de\s+informaci[oó]n)\b/iu, 'entropía y ganancia de información'],
    [
      /\berror(?:es)?\s+de\s+(?:test|validaci[oó]n|entrenamiento)\b/iu,
      'errores de entrenamiento y test',
    ],
    [
      /\bm[ií]nimos\s+cuadrados\b|\bminimizar\s+el\s+error\b|\bespacio\s+de\s+par[aá]metros\b/iu,
      'mínimos cuadrados para ajustar parámetros',
    ],
    [
      /\bambos\s+errores\s+bajan\b|\bfunci[oó]n\s+progresivamente\s+m[aá]s\s+compleja\b/iu,
      'evolución de errores y complejidad del modelo',
    ],
    [/\berrores?\b/iu, 'evolución del error'],
    [/\bmatriz\s+de\s+confusi[oó]n\b|\bverdaderos\s+positivos\b/iu, 'matriz de confusión'],
    [
      /\bsalida\s+esperada\b|\bla\s+clase\b/iu,
      'salida esperada y clase en aprendizaje supervisado',
    ],
    [/\bfunci[oó]n\s+para\s+predecir\b|\bpredecir\s+y\b/iu, 'función de predicción'],
    [/(?:[aá]rbol(?:es)?|arbol(?:es)?)\s+de\s+decisi[oó]n/iu, 'árboles de decisión'],
    [/\bminer[ií]a de datos\b/iu, 'minería de datos'],
    [
      /\bk-?\s*medias\b|\bcentroide(?:s)?\b|\bning[uú]n\s+punto\s+cambiara?\s+de\s+cluster\b/iu,
      'k-medias y centroides',
    ],
    [
      /\bagrupaci[oó]n\s+jer[aá]rquica\b|\bagrupaci[oó]n\s+plana\b/iu,
      'agrupación plana y jerárquica',
    ],
    [/\bclustering\b|\bcluster(?:s)?\b|\bagrupaci[oó]n\b/iu, 'agrupación de datos'],
    [
      /\bred(?:es)? de neuronas\b|\bperceptr[oó]n\b|\bneurona\b|\bcapa de salida\b|\bsalida de la red\b/iu,
      'redes de neuronas artificiales',
    ],
    [/\bsatisfacibilidad\b|\bSAT\b/u, 'satisfacibilidad booleana'],
    [/\brestricciones\b|\bCSP\b/u, 'problemas de satisfacción de restricciones'],
    [/\bplanificaci[oó]n\b|\bPDDL\b/u, 'planificación automática'],
    [/\bminimax\b|\bpoda alfa\b|\bjuegos\b/iu, 'IA aplicada a juegos'],
    [/\bRDF\b|\bOWL\b|\bontolog[ií]a\b|\bweb sem[aá]ntica\b/u, 'Web Semántica'],
    [/\bsistema experto\b|\bDSS\b|\bsoporte a la decisi[oó]n\b/iu, 'sistemas expertos y DSS'],
    [
      /\bmotor(?:es)?\s+de\s+inferencia\b|\bencadenamiento\s+hacia\s+(?:adelante|atr[aá]s)\b/iu,
      'motores de inferencia',
    ],
    [
      /\bbase\s+de\s+conocimiento\b|\bhechos?\b.*\breglas?\b|\breglas?\b.*\bhechos?\b/iu,
      'base de conocimiento y reglas',
    ],
    [/\bheur[ií]stica\b|\bA\*\b|\bfrontera\b/iu, 'búsqueda heurística'],
    [/\bcoste uniforme\b|\bcoste de las acciones\b/iu, 'búsqueda de coste uniforme'],
  ];
  for (const [patron, concepto] of reglas) {
    if (patron.test(limpio)) return concepto;
  }
  const seccion = limpio.match(/\b\d+\.\d+\.\s*([^.;:]{8,80})/u)?.[1];
  if (seccion !== undefined) {
    const candidato = limpiarTituloConcepto(seccion);
    if (!esTituloAdministrativo(candidato)) return candidato;
  }
  const frase = frasesCandidatasDocentes(limpio)[0];
  let candidato = frase
    ?.split(/[.;:]/u)[0]
    ?.replace(/^(se|los|las|el|la)\s+/iu, '')
    .trim();
  if (candidato !== undefined && candidato.length > 90) {
    candidato = candidato
      .slice(0, 76)
      .replace(/\s+\S*$/u, '')
      .trim();
  }
  if (
    candidato !== undefined &&
    candidato.length >= 12 &&
    candidato.length <= 90 &&
    !esTituloAdministrativo(candidato) &&
    !esConceptoDocenteDebil(candidato) &&
    !lower.includes('para estudiar este tema')
  ) {
    return candidato;
  }
  return undefined;
}

function esTituloAdministrativo(texto: string): boolean {
  const lower = texto.toLocaleLowerCase('es');
  return (
    lower.length === 0 ||
    lower.includes('introducción y objetivos') ||
    lower.includes('introduccion y objetivos') ||
    lower.includes('ideas clave') ||
    lower.includes('bibliografía') ||
    lower.includes('bibliografia') ||
    lower.includes('videoclase') ||
    lower.includes('índice') ||
    lower.includes('indice') ||
    lower.includes('esquema') ||
    lower.startsWith('este capítulo') ||
    lower.startsWith('este capitulo') ||
    lower.startsWith('estos hitos') ||
    lower.startsWith('otro aspecto relacionado')
  );
}

function esConceptoDocenteDebil(texto: string): boolean {
  const limpio = limpiarTextoDocente(texto);
  const lower = limpio.toLocaleLowerCase('es');
  if (limpio.length === 0) return true;
  if (
    /^(inteligencia artificial|ingenier[ií]a del conocimiento|aprendizaje|clasificaci[oó]n|regresi[oó]n|satisfacibilidad|planificaci[oó]n|web sem[aá]ntica|sistemas expertos|motores de inferencia|base de conocimiento|b[uú]squeda|hitos|[aá]reas|inteligencia emergente)\b/iu.test(
      limpio,
    )
  ) {
    return false;
  }
  if (
    /^(otro aspecto relacionado|estos hitos|este cap[ií]tulo|seg[uú]n se ha comprendido|con base en estos resultados|en funci[oó]n del resultado|los siguientes|las siguientes|dentro del|tenemos nuevamente|un claro ejemplo|al final tendremos)\b/iu.test(
      limpio,
    )
  ) {
    return true;
  }
  if (/[,:;]/u.test(limpio)) return true;
  const palabras = lower.split(/\s+/u).filter(Boolean);
  const ultima = palabras[palabras.length - 1] ?? '';
  if (['de', 'del', 'que', 'un', 'una', 'el', 'la', 'los', 'las', 'para'].includes(ultima)) {
    return true;
  }
  return palabras.length > 8;
}

interface TestOpcionMultipleDeterminista {
  readonly enunciado: string;
  readonly opciones: ReadonlyArray<{
    readonly id: 'A' | 'B' | 'C' | 'D';
    readonly texto: string;
    readonly correcta: boolean;
    readonly explicacion?: string;
  }>;
}

function testOpcionMultipleDeterminista(args: {
  readonly fragmento: string;
  readonly concepto: string;
  readonly fuente: string;
  readonly variante: number;
}): TestOpcionMultipleDeterminista {
  const texto = limpiarTextoDocente(args.fragmento);
  const lower = texto.toLocaleLowerCase('es');
  const conReferencia = (explicacion: string) => `${explicacion} Referencia: ${args.fuente}.`;
  if (
    lower.includes('inteligencia artificial') &&
    lower.includes('ingeniería del conocimiento') &&
    lower.includes('bases del temario')
  ) {
    return {
      enunciado:
        'Según la introducción del tema, ¿qué dos áreas se presentan como bases de la asignatura?',
      opciones: [
        {
          id: 'A',
          texto: 'La Inteligencia Artificial y la Ingeniería del Conocimiento.',
          correcta: true,
          explicacion: conReferencia(
            'El fragmento indica que la IA y la IC son las bases del temario.',
          ),
        },
        {
          id: 'B',
          texto: 'La robótica industrial y la programación web.',
          correcta: false,
          explicacion: 'Son áreas informáticas posibles, pero no las que el fragmento presenta.',
        },
        {
          id: 'C',
          texto: 'La minería de datos y la visualización de información.',
          correcta: false,
          explicacion: 'No aparecen como bases del tema introductorio en el fragmento citado.',
        },
        {
          id: 'D',
          texto: 'La ciberseguridad y la administración de sistemas.',
          correcta: false,
          explicacion: 'No corresponden al foco conceptual indicado por el tema.',
        },
      ],
    };
  }
  if (lower.includes('la ia es un área') || lower.includes('la ia es un area')) {
    return {
      enunciado: 'Según el tema, ¿cómo se caracteriza la Inteligencia Artificial?',
      opciones: [
        {
          id: 'A',
          texto:
            'Como un área de investigación que engloba expresiones de inteligencia por parte de una máquina.',
          correcta: true,
          explicacion: conReferencia(
            'El fragmento define la IA como área de investigación sobre inteligencia en máquinas.',
          ),
        },
        {
          id: 'B',
          texto: 'Como una técnica exclusiva para programar interfaces gráficas.',
          correcta: false,
          explicacion: 'Reduce indebidamente la IA a una tarea de programación de interfaces.',
        },
        {
          id: 'C',
          texto: 'Como una colección de reglas administrativas sin relación con máquinas.',
          correcta: false,
          explicacion: 'Contradice la referencia a inteligencia por parte de una máquina.',
        },
        {
          id: 'D',
          texto: 'Como un método único de cálculo numérico sin variantes.',
          correcta: false,
          explicacion: 'El fragmento habla de un área amplia, no de un único método.',
        },
      ],
    };
  }
  if (lower.includes('aprendizaje automático') || lower.includes('aprendizaje automatico')) {
    return {
      enunciado: '¿Qué describe mejor el aprendizaje automático según el fragmento?',
      opciones: [
        {
          id: 'A',
          texto: 'Algoritmos que infieren conocimiento útil para una tarea a partir de datos.',
          correcta: true,
          explicacion: conReferencia(
            'El fragmento vincula aprendizaje automático con inferir conocimiento desde datos empíricos.',
          ),
        },
        {
          id: 'B',
          texto: 'Algoritmos que solo ejecutan reglas escritas manualmente caso por caso.',
          correcta: false,
          explicacion: 'Eso elimina la idea de aprendizaje a partir de datos.',
        },
        {
          id: 'C',
          texto: 'Un sistema de almacenamiento de PDFs sin análisis de datos.',
          correcta: false,
          explicacion: 'No describe una tarea de aprendizaje automático.',
        },
        {
          id: 'D',
          texto: 'Una técnica que no admite evaluación mediante ejemplos.',
          correcta: false,
          explicacion: 'La evaluación con datos o ejemplos es habitual en aprendizaje automático.',
        },
      ],
    };
  }
  if (lower.includes('procesado de lenguaje natural')) {
    return {
      enunciado: '¿Cuál es la tarea central del procesado de lenguaje natural?',
      opciones: [
        {
          id: 'A',
          texto: 'Procesar y comprender información expresada en una lengua humana.',
          correcta: true,
          explicacion: conReferencia(
            'El fragmento define el PLN como procesamiento y comprensión de lengua humana.',
          ),
        },
        {
          id: 'B',
          texto: 'Optimizar rutas físicas de robots sin usar texto ni habla.',
          correcta: false,
          explicacion: 'Eso corresponde a otro tipo de problema, no al PLN.',
        },
        {
          id: 'C',
          texto: 'Codificar únicamente números binarios sin significado lingüístico.',
          correcta: false,
          explicacion: 'No incluye el componente de lengua humana.',
        },
        {
          id: 'D',
          texto: 'Diseñar hardware de sensores para locomoción autónoma.',
          correcta: false,
          explicacion: 'La locomoción y sensores físicos no son la tarea central definida.',
        },
      ],
    };
  }
  if (
    lower.includes('problema de búsqueda') ||
    lower.includes('problema de busqueda') ||
    lower.includes('estado inicial') ||
    lower.includes('camino') ||
    lower.includes('acciones')
  ) {
    return testConceptual({
      enunciado: 'Al modelar un problema como búsqueda, ¿qué debe representar la solución?',
      correcta: 'Un camino desde un estado inicial hasta un estado que cumple el objetivo.',
      explicacionCorrecta:
        'La búsqueda se formaliza con estados, acciones y caminos hacia una meta.',
      fuente: args.fuente,
      distractores: [
        {
          texto: 'Una lista de palabras clave sin estados ni acciones.',
          explicacion: 'Eso no permite reconstruir un camino de solución.',
        },
        {
          texto: 'Una etiqueta de clasificación independiente del estado inicial.',
          explicacion: 'La clasificación no modela una secuencia de acciones.',
        },
        {
          texto: 'Una cita bibliográfica externa elegida sin resolver el problema.',
          explicacion: 'No describe la solución como camino en el espacio de estados.',
        },
      ],
    });
  }
  if (lower.includes('búsqueda no informada') || lower.includes('busqueda no informada')) {
    return testConceptual({
      enunciado: '¿Qué caracteriza a la búsqueda no informada o a ciegas?',
      correcta: 'Explora sin usar conocimiento heurístico específico sobre la cercanía a la meta.',
      explicacionCorrecta:
        'El rasgo clave es que no dispone de información adicional para priorizar por promesa de solución.',
      fuente: args.fuente,
      distractores: [
        {
          texto: 'Ordena siempre los nodos con una heurística estimada hacia el objetivo.',
          explicacion: 'Eso corresponde a búsqueda informada.',
        },
        {
          texto: 'Elimina la necesidad de definir estados y acciones.',
          explicacion: 'También necesita una formalización del problema.',
        },
        {
          texto: 'Solo se aplica a aprendizaje supervisado con etiquetas.',
          explicacion: 'No es una tarea de aprendizaje supervisado.',
        },
      ],
    });
  }
  if (
    lower.includes('búsqueda informada') ||
    lower.includes('busqueda informada') ||
    lower.includes('heurística') ||
    lower.includes('heuristica') ||
    /\ba\*/iu.test(lower)
  ) {
    return testConceptual({
      enunciado: '¿Qué aporta una heurística en el algoritmo A* y la búsqueda informada?',
      correcta: 'Una estimación que ayuda a priorizar nodos prometedores hacia la meta.',
      explicacionCorrecta:
        'La heurística guía la exploración para reducir trabajo frente a una búsqueda ciega.',
      fuente: args.fuente,
      distractores: [
        {
          texto: 'Una garantía de que nunca hay que comprobar costes acumulados.',
          explicacion: 'En A* el coste acumulado sigue siendo parte del criterio f=g+h.',
        },
        {
          texto: 'Una forma de convertir cualquier problema en regresión lineal.',
          explicacion: 'No tiene relación con predecir valores continuos.',
        },
        {
          texto: 'Una regla para ignorar el estado objetivo.',
          explicacion: 'La búsqueda sigue necesitando una meta o condición objetivo.',
        },
      ],
    });
  }
  if (lower.includes('búsqueda y optimización') || lower.includes('busqueda y optimizacion')) {
    return {
      enunciado: 'En el tema, ¿qué idea resume la búsqueda y optimización?',
      opciones: [
        {
          id: 'A',
          texto: 'Buscar de forma inteligente entre posibles soluciones del problema.',
          correcta: true,
          explicacion: conReferencia(
            'El fragmento presenta la búsqueda como exploración inteligente de soluciones posibles.',
          ),
        },
        {
          id: 'B',
          texto: 'Evitar comparar soluciones para elegir siempre la primera opción.',
          correcta: false,
          explicacion: 'Eso contradice la idea de buscar entre alternativas.',
        },
        {
          id: 'C',
          texto: 'Convertir cualquier problema en una lista sin criterio de elección.',
          correcta: false,
          explicacion: 'Falta el criterio inteligente u optimizador.',
        },
        {
          id: 'D',
          texto: 'Describir solo la historia de la IA sin resolver problemas.',
          correcta: false,
          explicacion: 'El fragmento habla de una forma de resolver problemas.',
        },
      ],
    };
  }
  if (lower.includes('clasificación') || lower.includes('clasificacion')) {
    return testConceptual({
      enunciado: 'En aprendizaje supervisado, ¿qué caracteriza a una tarea de clasificación?',
      correcta: 'El modelo aprende a asignar cada entrada a una categoría o etiqueta discreta.',
      explicacionCorrecta:
        'La clasificación se distingue por producir clases, no valores continuos.',
      fuente: args.fuente,
      distractores: [
        {
          texto: 'El modelo siempre predice un número real continuo sin etiquetas.',
          explicacion: 'Eso describe mejor una tarea de regresión.',
        },
        {
          texto: 'El sistema agrupa datos sin usar ejemplos etiquetados.',
          explicacion: 'Eso corresponde a aprendizaje no supervisado.',
        },
        {
          texto: 'El objetivo principal es ordenar acciones para alcanzar una meta.',
          explicacion: 'Eso pertenece a planificación automática.',
        },
      ],
    });
  }
  if (lower.includes('regresión') || lower.includes('regresion')) {
    return testConceptual({
      enunciado: '¿Qué diferencia una tarea de regresión de una de clasificación?',
      correcta: 'La regresión predice valores numéricos, normalmente continuos.',
      explicacionCorrecta:
        'La clave es que la salida esperada es una magnitud numérica y no una clase.',
      fuente: args.fuente,
      distractores: [
        {
          texto: 'La regresión asigna exclusivamente etiquetas discretas como spam/no spam.',
          explicacion: 'Eso describe una tarea de clasificación.',
        },
        {
          texto: 'La regresión elimina la fase de entrenamiento con ejemplos.',
          explicacion: 'Sigue siendo una técnica de aprendizaje supervisado.',
        },
        {
          texto: 'La regresión solo se usa para construir ontologías.',
          explicacion: 'Las ontologías pertenecen a representación del conocimiento.',
        },
      ],
    });
  }
  if (
    lower.includes('satisfacibilidad booleana') ||
    /\bsat\b/iu.test(lower) ||
    lower.includes('fórmula booleana') ||
    lower.includes('formula booleana')
  ) {
    return testConceptual({
      enunciado: '¿Qué se busca resolver en un problema de satisfacibilidad booleana?',
      correcta:
        'Encontrar una asignación de valores de verdad que haga verdadera una fórmula booleana.',
      explicacionCorrecta:
        'SAT pregunta si existe al menos una interpretación que satisfaga la fórmula.',
      fuente: args.fuente,
      distractores: [
        {
          texto: 'Calcular una distancia euclídea entre puntos de un conjunto de datos.',
          explicacion: 'Eso es propio de problemas numéricos o de agrupamiento.',
        },
        {
          texto: 'Elegir una acción física para un robot sin fórmula lógica.',
          explicacion: 'No captura la estructura de variables y cláusulas booleanas.',
        },
        {
          texto: 'Traducir automáticamente cualquier texto a lenguaje natural.',
          explicacion: 'Eso corresponde al procesado de lenguaje natural.',
        },
      ],
    });
  }
  if (
    lower.includes('restricciones') ||
    lower.includes('csp') ||
    lower.includes('satisfacción de restricciones') ||
    lower.includes('satisfaccion de restricciones')
  ) {
    return testConceptual({
      enunciado: '¿Qué elementos son esenciales en un problema de restricciones?',
      correcta: 'Variables, dominios de valores y restricciones que limitan combinaciones válidas.',
      explicacionCorrecta:
        'Un CSP se formula con variables, dominios y condiciones que deben cumplirse.',
      fuente: args.fuente,
      distractores: [
        {
          texto: 'Solo una lista de ejemplos etiquetados para ajustar una función.',
          explicacion: 'Eso apunta a aprendizaje supervisado, no a CSP.',
        },
        {
          texto: 'Únicamente un conjunto de páginas web enlazadas.',
          explicacion: 'No define variables, dominios ni restricciones.',
        },
        {
          texto: 'Una métrica de rendimiento sin condiciones sobre valores.',
          explicacion: 'La métrica puede evaluar, pero no formula el CSP.',
        },
      ],
    });
  }
  if (
    lower.includes('planificación') ||
    lower.includes('planificacion') ||
    lower.includes('pddl')
  ) {
    return testConceptual({
      enunciado: 'En planificación automática, ¿qué representa un plan?',
      correcta:
        'Una secuencia de acciones aplicables que transforma el estado inicial en un estado objetivo.',
      explicacionCorrecta:
        'La planificación razona sobre estados, precondiciones, efectos y metas.',
      fuente: args.fuente,
      distractores: [
        {
          texto: 'Una etiqueta de clasificación asignada a un ejemplo aislado.',
          explicacion: 'Eso no describe una secuencia de acciones.',
        },
        {
          texto: 'Un vector de características sin estados ni metas.',
          explicacion: 'Faltan las acciones y el objetivo del problema.',
        },
        {
          texto: 'Una bibliografía externa sin relación con acciones.',
          explicacion: 'No es un artefacto de planificación.',
        },
      ],
    });
  }
  if (lower.includes('minimax') || lower.includes('alfa-beta') || lower.includes('alpha-beta')) {
    return testConceptual({
      enunciado: '¿Para qué se usa minimax en juegos de dos jugadores?',
      correcta:
        'Para elegir la jugada que maximiza el resultado propio suponiendo respuesta óptima del rival.',
      explicacionCorrecta: 'Minimax alterna niveles MAX y MIN para modelar decisiones adversarias.',
      fuente: args.fuente,
      distractores: [
        {
          texto: 'Para agrupar ejemplos sin adversario ni turnos.',
          explicacion: 'Eso se parece más a aprendizaje no supervisado.',
        },
        {
          texto: 'Para comprobar si una fórmula booleana es satisfacible.',
          explicacion: 'Eso corresponde a SAT.',
        },
        {
          texto: 'Para convertir audio en texto.',
          explicacion: 'Eso es transcripción, no búsqueda adversarial.',
        },
      ],
    });
  }
  if (
    lower.includes('k-medias') ||
    lower.includes('k medias') ||
    lower.includes('k-means') ||
    lower.includes('agrupamiento')
  ) {
    return testConceptual({
      enunciado: '¿Qué hace k-medias en aprendizaje no supervisado?',
      correcta:
        'Asigna ejemplos a grupos según su cercanía a centroides y actualiza esos centroides.',
      explicacionCorrecta:
        'La idea central es formar clusters por proximidad sin etiquetas de clase previas.',
      fuente: args.fuente,
      distractores: [
        {
          texto: 'Predice una etiqueta supervisada proporcionada para cada ejemplo.',
          explicacion: 'Eso describe clasificación supervisada.',
        },
        {
          texto: 'Busca un plan de acciones con precondiciones y efectos.',
          explicacion: 'Eso corresponde a planificación.',
        },
        {
          texto: 'Verifica cláusulas booleanas con valores verdadero/falso.',
          explicacion: 'Eso corresponde a satisfacibilidad booleana.',
        },
      ],
    });
  }
  if (lower.includes('linked data') || lower.includes('datos enlazados')) {
    return testConceptual({
      enunciado: '¿Qué idea central persigue Linked Data dentro de la Web Semántica?',
      correcta:
        'Publicar y conectar datos mediante identificadores y enlaces para que puedan reutilizarse.',
      explicacionCorrecta:
        'Linked Data se apoya en la interconexión de recursos y datos publicados en la web.',
      fuente: args.fuente,
      distractores: [
        {
          texto: 'Entrenar un clasificador supervisado con etiquetas de spam.',
          explicacion: 'Eso pertenece al aprendizaje supervisado.',
        },
        {
          texto: 'Elegir una jugada con poda alfa-beta.',
          explicacion: 'Eso corresponde a juegos adversariales.',
        },
        {
          texto: 'Calcular únicamente el error cuadrático medio de una regresión.',
          explicacion: 'Eso es una métrica numérica, no datos enlazados.',
        },
      ],
    });
  }
  if (lower.includes('ontología') || lower.includes('ontologia')) {
    return testConceptual({
      enunciado: '¿Qué papel cumplen las ontologías en representación del conocimiento?',
      correcta:
        'Organizan conceptos y relaciones de un dominio para hacer explícito el conocimiento compartido.',
      explicacionCorrecta:
        'El fragmento presenta las ontologías como sistemas de representación del conocimiento.',
      fuente: args.fuente,
      distractores: [
        {
          texto: 'Sustituyen cualquier relación semántica por pesos de una red neuronal.',
          explicacion: 'Eso confunde representación simbólica con aprendizaje neuronal.',
        },
        {
          texto: 'Eliminan la necesidad de definir conceptos del dominio.',
          explicacion: 'Justamente ayudan a estructurar conceptos y relaciones.',
        },
        {
          texto: 'Solo sirven para medir error continuo en una regresión.',
          explicacion: 'No son una métrica de predicción numérica.',
        },
      ],
    });
  }
  if (lower.includes('inferencia') || lower.includes('razonamiento')) {
    return testConceptual({
      enunciado: 'En representación del conocimiento, ¿qué busca la inferencia o razonamiento?',
      correcta: 'Obtener conclusiones nuevas o implícitas a partir del conocimiento representado.',
      explicacionCorrecta:
        'Inferir implica derivar información apoyándose en relaciones, reglas o conocimiento existente.',
      fuente: args.fuente,
      distractores: [
        {
          texto: 'Copiar títulos del apartado sin derivar ninguna conclusión.',
          explicacion: 'Eso no realiza razonamiento.',
        },
        {
          texto: 'Dividir datos en entrenamiento y test.',
          explicacion: 'Eso pertenece a evaluación de aprendizaje automático.',
        },
        {
          texto: 'Seleccionar una jugada adversarial con minimax.',
          explicacion: 'Es otro tipo de razonamiento, pero no el foco semántico del fragmento.',
        },
      ],
    });
  }
  if (lower.includes('rdfs') || lower.includes('owl')) {
    return testConceptual({
      enunciado: '¿Por qué RDF, RDFS y OWL se tratan como especificaciones básicas?',
      correcta:
        'Porque proporcionan vocabularios y estructuras estándar para representar datos y conocimiento.',
      explicacionCorrecta:
        'El fragmento las vincula con los estándares sobre los que se trabaja en Web Semántica.',
      fuente: args.fuente,
      distractores: [
        {
          texto: 'Porque sustituyen por completo la necesidad de enlazar recursos.',
          explicacion: 'No eliminan la conexión entre recursos; la formalizan.',
        },
        {
          texto: 'Porque son algoritmos de clustering no supervisado.',
          explicacion: 'No son métodos de agrupamiento.',
        },
        {
          texto: 'Porque calculan el coste de un camino en un grafo de búsqueda.',
          explicacion: 'Eso corresponde a búsqueda, no a especificaciones semánticas.',
        },
      ],
    });
  }
  if (lower.includes('rdf')) {
    return testConceptual({
      enunciado: 'En Web Semántica, ¿qué aporta RDF al representar conocimiento?',
      correcta: 'Permite expresar información como triples de sujeto, predicado y objeto.',
      explicacionCorrecta: 'RDF estructura hechos como relaciones explícitas entre recursos.',
      fuente: args.fuente,
      distractores: [
        {
          texto: 'Entrena una red neuronal ajustando pesos mediante ejemplos.',
          explicacion: 'Eso pertenece al aprendizaje neuronal.',
        },
        {
          texto: 'Elige la jugada óptima en un árbol minimax.',
          explicacion: 'Eso corresponde a juegos adversariales.',
        },
        {
          texto: 'Calcula exclusivamente una métrica de error continuo.',
          explicacion: 'Eso sería una tarea numérica, no representación semántica.',
        },
      ],
    });
  }
  if (lower.includes('web semántica') || lower.includes('web semantica')) {
    return testConceptual({
      enunciado: '¿Cuál es el objetivo general de la Web Semántica según el tema?',
      correcta:
        'Dotar a la web de significado para que los datos puedan interpretarse y relacionarse mejor.',
      explicacionCorrecta:
        'La idea central del fragmento es enriquecer la web con significado explícito.',
      fuente: args.fuente,
      distractores: [
        {
          texto: 'Reducir todos los contenidos web a una lista de enlaces sin significado.',
          explicacion: 'Contradice la idea de semántica.',
        },
        {
          texto: 'Resolver juegos multijugador mediante minimax.',
          explicacion: 'Eso corresponde a IA en juegos.',
        },
        {
          texto: 'Ajustar pesos neuronales para clasificar imágenes.',
          explicacion: 'Eso pertenece al aprendizaje con redes neuronales.',
        },
      ],
    });
  }
  if (
    lower.includes('redes de neuronas') ||
    lower.includes('neurona') ||
    lower.includes('perceptrón') ||
    lower.includes('perceptron')
  ) {
    return testConceptual({
      enunciado: '¿Qué idea básica comparten las redes de neuronas artificiales?',
      correcta:
        'Combinan entradas mediante pesos y funciones de activación para producir una salida.',
      explicacionCorrecta:
        'La noción de pesos, entrada y activación es central en el modelo neuronal.',
      fuente: args.fuente,
      distractores: [
        {
          texto: 'Representan siempre conocimiento como triples RDF.',
          explicacion: 'Eso corresponde a Web Semántica.',
        },
        {
          texto: 'Enumeran todas las asignaciones booleanas de una fórmula.',
          explicacion: 'Eso corresponde a SAT.',
        },
        {
          texto: 'Solo ordenan una lista de lecturas sin aprendizaje.',
          explicacion: 'No captura pesos ni ajuste del modelo.',
        },
      ],
    });
  }
  return testGenericoDesdeFragmento({
    fragmento: texto,
    concepto: args.concepto,
    fuente: args.fuente,
    variante: args.variante,
  });
}

function testConceptual(args: {
  readonly enunciado: string;
  readonly correcta: string;
  readonly explicacionCorrecta: string;
  readonly fuente: string;
  readonly distractores: ReadonlyArray<{ readonly texto: string; readonly explicacion: string }>;
}): TestOpcionMultipleDeterminista {
  const [b, c, d] = args.distractores;
  return {
    enunciado: args.enunciado,
    opciones: [
      {
        id: 'A',
        texto: args.correcta,
        correcta: true,
        explicacion: `${args.explicacionCorrecta} Referencia: ${args.fuente}.`,
      },
      {
        id: 'B',
        texto: b?.texto ?? 'Opción no relacionada con el contenido del tema.',
        correcta: false,
        explicacion: b?.explicacion ?? 'No encaja con el concepto evaluado.',
      },
      {
        id: 'C',
        texto: c?.texto ?? 'Opción no relacionada con el contenido del tema.',
        correcta: false,
        explicacion: c?.explicacion ?? 'No encaja con el concepto evaluado.',
      },
      {
        id: 'D',
        texto: d?.texto ?? 'Opción no relacionada con el contenido del tema.',
        correcta: false,
        explicacion: d?.explicacion ?? 'No encaja con el concepto evaluado.',
      },
    ],
  };
}

function testGenericoDesdeFragmento(args: {
  readonly fragmento: string;
  readonly concepto: string;
  readonly fuente: string;
  readonly variante: number;
}): TestOpcionMultipleDeterminista {
  const frase = frasePrincipal(args.fragmento);
  const concepto =
    args.concepto !== 'la idea técnica citada' && !esConceptoDocenteDebil(args.concepto)
      ? args.concepto
      : (extraerConceptoDocente(frase) ?? 'el criterio descrito en el fragmento');
  const variante = args.variante % 3;
  const afirmacion = afirmacionDocenteAplicada(concepto, frase, variante);
  const caso = casoCotidianoParaConcepto(concepto);
  const enunciados = [
    `En el caso "${caso}", ¿qué decisión sería más defendible al aplicar ${concepto}?`,
    `Un grupo usa "${caso}" como ejemplo en clase. ¿Qué respuesta muestra mejor que entiende ${concepto}?`,
    `Si tuvieras que corregir una entrega sobre "${caso}", ¿qué criterio evaluaría mejor ${concepto}?`,
  ] as const;
  const distractores = distractoresGenericos(concepto, variante);
  return {
    enunciado: enunciados[variante] ?? enunciados[0],
    opciones: [
      {
        id: 'A',
        texto: afirmacion,
        correcta: true,
        explicacion: `Es la opción que convierte la idea del fragmento en un criterio operativo y debe localizarse en ${args.fuente}.`,
      },
      {
        id: 'B',
        texto:
          distractores[0]?.texto ??
          `Aplicar ${concepto} solo porque aparece el término, sin comprobar datos, objetivo ni restricciones del caso.`,
        correcta: false,
        explicacion:
          distractores[0]?.explicacion ??
          'Una decisión técnica necesita criterios verificables, no solo una etiqueta del tema.',
      },
      {
        id: 'C',
        texto:
          distractores[1]?.texto ??
          'Usar una regla fija igual para todos los casos aunque cambien los datos, los recursos o la meta.',
        correcta: false,
        explicacion:
          distractores[1]?.explicacion ??
          'Los conceptos técnicos del tema exigen distinguir contexto, procedimiento y límites.',
      },
      {
        id: 'D',
        texto:
          distractores[2]?.texto ??
          'Justificar la decisión solo por intuición del grupo, sin conectarla con la evidencia del temario.',
        correcta: false,
        explicacion:
          distractores[2]?.explicacion ??
          'La intuición puede orientar, pero la evaluación exige una justificación trazable al contenido.',
      },
    ],
  };
}

function frasePrincipal(fragmento: string): string {
  const frases = frasesCandidatasDocentes(fragmento);
  return frases[0] ?? limpiarTextoDocente(fragmento);
}

function afirmacionDocenteAplicada(concepto: string, frase: string, variante: number): string {
  const lowerConcepto = concepto.toLocaleLowerCase('es');
  const lowerFrase = frase.toLocaleLowerCase('es');
  const genericas = [
    `Aplicar ${concepto} como criterio operativo: identificar qué información aporta el caso, qué decisión permite tomar y qué límite técnico debe explicarse.`,
    `Usar ${concepto} para convertir el caso en una decisión revisable: datos de entrada, criterio de salida y evidencia del temario que la sostiene.`,
    `Evaluar ${concepto} comprobando procedimiento, supuesto principal y error habitual, no solo si aparece vocabulario parecido en la entrega.`,
  ] as const;
  if (
    lowerConcepto.includes('aprendizaje supervisado') ||
    (lowerFrase.includes('entrada') && lowerFrase.includes('salida esperada'))
  ) {
    const opciones = [
      'Tratarlo como aprendizaje supervisado solo si hay ejemplos con entrada y salida conocida, y evaluar después si la función aprendida generaliza a casos nuevos.',
      'Comprobar que cada ejemplo de entrenamiento tiene datos de entrada y una salida esperada antes de hablar de aprendizaje supervisado.',
      'Penalizar una solución que entrena con datos etiquetados pero no separa evaluación, porque no permite comprobar generalización.',
    ] as const;
    return opciones[variante] ?? opciones[0];
  }
  if (lowerConcepto.includes('entropía') || lowerConcepto.includes('entropia')) {
    const opciones = [
      'Usar la entropía como heurística para valorar divisiones, explicando que se prefiere por su comportamiento medio, rapidez de cálculo y robustez ante ruido.',
      'Comparar divisiones con una medida de entropía y justificar que la elección es heurística, no una garantía absoluta de mejor modelo.',
      'Penalizar una solución que usa entropía como fórmula aislada sin explicar qué división evalúa ni por qué se considera una buena heurística.',
    ] as const;
    return opciones[variante] ?? opciones[0];
  }
  if (lowerConcepto.includes('errores de entrenamiento') || lowerConcepto.includes('error')) {
    const opciones = [
      'Comparar error de entrenamiento y error de test antes de concluir que aumentar la complejidad mejora realmente el modelo.',
      'Comprobar cómo evolucionan los errores al cambiar la complejidad, porque una bajada aislada no basta para defender generalización.',
      'Penalizar una entrega que solo muestra un error de entrenamiento bajo y no revisa si el comportamiento se mantiene en test.',
    ] as const;
    return opciones[variante] ?? opciones[0];
  }
  if (lowerConcepto.includes('matriz de confusión')) {
    const opciones = [
      'Leer la matriz de confusión por clases y calcular métricas como verdaderos positivos antes de valorar la bondad del modelo.',
      'Distinguir aciertos y errores por clase para no resumir todo el rendimiento en una impresión global poco verificable.',
      'Penalizar una interpretación que habla de buen modelo sin calcular las tasas pedidas a partir de la matriz.',
    ] as const;
    return opciones[variante] ?? opciones[0];
  }
  if (lowerConcepto.includes('mínimos cuadrados') || lowerConcepto.includes('minimos cuadrados')) {
    const opciones = [
      'Formular el ajuste como búsqueda de parámetros que minimizan el error, y no como elección arbitraria de una recta.',
      'Comprobar que los parámetros elegidos reducen el error definido antes de defender el modelo de regresión.',
      'Penalizar una solución que da pendiente e intercepto sin explicar qué error intenta minimizar.',
    ] as const;
    return opciones[variante] ?? opciones[0];
  }
  if (lowerConcepto.includes('salida esperada') || lowerConcepto.includes('clase')) {
    const opciones = [
      'Identificar qué columna actúa como salida esperada o clase antes de entrenar o evaluar el modelo.',
      'Separar atributos de entrada y clase objetivo para no entrenar con una definición ambigua del problema.',
      'Penalizar una entrega que mezcla variables explicativas y salida esperada sin justificar la tarea supervisada.',
    ] as const;
    return opciones[variante] ?? opciones[0];
  }
  if (
    lowerConcepto.includes('función de predicción') ||
    lowerConcepto.includes('funcion de prediccion')
  ) {
    const opciones = [
      'Expresar la predicción como una función que recibe una entrada x y produce una salida y interpretable.',
      'Comprobar qué variable entra en la función y qué valor predice antes de evaluar el modelo.',
      'Penalizar una explicación que dibuja una función pero no identifica entrada, salida y propósito predictivo.',
    ] as const;
    return opciones[variante] ?? opciones[0];
  }
  if (
    lowerConcepto.includes('árboles de decisión') ||
    lowerConcepto.includes('arboles de decision')
  ) {
    const opciones = [
      'Elegir atributos de división de forma justificada y construir el árbol como una secuencia de decisiones verificables.',
      'Comprobar en cada nodo qué pregunta separa mejor los ejemplos antes de avanzar a la siguiente rama.',
      'Penalizar una solución que enumera pasos del árbol sin explicar qué criterio decide cada división.',
    ] as const;
    return opciones[variante] ?? opciones[0];
  }
  if (lowerConcepto.includes('minería de datos') || lowerConcepto.includes('mineria de datos')) {
    const opciones = [
      'Usarlo para descubrir patrones útiles en datos reales, separando exploración, criterio de calidad y límites antes de tomar una decisión.',
      'Exigir que el patrón encontrado se conecte con una pregunta concreta y no se presente como verdad automática.',
      'Distinguir la exploración de datos de la validación posterior para no confundir hallazgos sugerentes con conclusiones firmes.',
    ] as const;
    return opciones[variante] ?? opciones[0];
  }
  if (
    lowerConcepto.includes('agrupación') ||
    lowerConcepto.includes('agrupacion') ||
    lowerConcepto.includes('clustering')
  ) {
    const opciones = [
      'Agrupar ejemplos por similitud sin usar etiquetas previas, explicando qué criterio de distancia o semejanza justifica cada grupo.',
      'Distinguir agrupación plana y jerárquica cuando el proceso crea grupos de una sola vez o como una estructura de niveles.',
      'Penalizar una solución que llama cluster a cualquier conjunto sin explicar similitud, criterio de asignación ni límite del método.',
    ] as const;
    return opciones[variante] ?? opciones[0];
  }
  if (lowerConcepto.includes('k-medias') || lowerConcepto.includes('centroide')) {
    const opciones = [
      'Actualizar asignaciones y centroides iterativamente hasta que los puntos dejen de cambiar de cluster o se cumpla un criterio de parada.',
      'Comprobar qué centroide queda más cerca de cada punto antes de recalcular los centros del siguiente paso.',
      'Penalizar una solución que fija clusters finales sin mostrar asignación, actualización de centroides y condición de parada.',
    ] as const;
    return opciones[variante] ?? opciones[0];
  }
  if (lowerConcepto.includes('ingeniería del conocimiento')) {
    const opciones = [
      'Modelar explícitamente el problema y el conocimiento experto antes de elegir reglas, datos o algoritmos de apoyo.',
      'Separar adquisición, estructuración y validación del conocimiento para que el sistema pueda revisarse con expertos.',
      'Evaluar si la solución representa decisiones justificables, no solo si automatiza una respuesta final.',
    ] as const;
    return opciones[variante] ?? opciones[0];
  }
  if (lowerConcepto.includes('representación') || lowerConcepto.includes('representacion')) {
    const opciones = [
      'Elegir una representación que haga explícitos conceptos y relaciones, de modo que las conclusiones puedan revisarse y justificarse.',
      'Comprobar que las relaciones representadas permiten responder a la pregunta del caso sin ocultar supuestos importantes.',
      'Valorar si el modelo diferencia entidades, propiedades y relaciones en vez de mezclar todo como texto libre.',
    ] as const;
    return opciones[variante] ?? opciones[0];
  }
  if (lowerConcepto.includes('sistema experto')) {
    const opciones = [
      'Separar reglas, hechos y mecanismo de inferencia para que la recomendación final pueda explicarse y auditarse.',
      'Comprobar que cada conclusión del sistema experto se deriva de hechos disponibles y reglas explícitas.',
      'Evaluar la explicación de la recomendación, no solo si el sistema devuelve una respuesta aparentemente razonable.',
    ] as const;
    return opciones[variante] ?? opciones[0];
  }
  return genericas[variante] ?? genericas[0];
}

function distractoresGenericos(
  concepto: string,
  variante: number,
): ReadonlyArray<{ readonly texto: string; readonly explicacion: string }> {
  const opciones = [
    [
      {
        texto: `Aplicar ${concepto} solo porque aparece el término, sin comprobar datos, objetivo ni restricciones del caso.`,
        explicacion:
          'Una decisión técnica necesita criterios verificables, no solo una etiqueta del tema.',
      },
      {
        texto:
          'Usar una regla fija igual para todos los casos aunque cambien los datos, los recursos o la meta.',
        explicacion:
          'Los conceptos técnicos del tema exigen distinguir contexto, procedimiento y límites.',
      },
      {
        texto:
          'Justificar la decisión solo por intuición del grupo, sin conectarla con la evidencia del temario.',
        explicacion:
          'La intuición puede orientar, pero la evaluación exige una justificación trazable al contenido.',
      },
    ],
    [
      {
        texto: 'Copiar una frase del PDF sin explicar cómo se aplica al caso propuesto.',
        explicacion: 'La cita localiza la evidencia, pero la respuesta debe interpretarla.',
      },
      {
        texto: 'Resolver el caso con conocimiento externo aunque contradiga el fragmento citado.',
        explicacion: 'El ejercicio evalúa el temario, no una respuesta genérica de internet.',
      },
      {
        texto: 'Omitir el límite o supuesto principal porque la conclusión parece evidente.',
        explicacion: 'En contexto universitario se espera explicitar condiciones de validez.',
      },
    ],
    [
      {
        texto:
          'Dar máxima puntuación si la entrega usa muchas palabras técnicas, aunque no haya procedimiento.',
        explicacion: 'El vocabulario técnico no sustituye al razonamiento evaluable.',
      },
      {
        texto:
          'Aceptar cualquier solución que llegue a una conclusión parecida, aunque no sea reproducible.',
        explicacion: 'La evaluación debe permitir reconstruir cómo se llegó a la respuesta.',
      },
      {
        texto: 'Ignorar la localización PDF, página y párrafo porque el concepto parece conocido.',
        explicacion: 'La trazabilidad es parte del criterio de corrección.',
      },
    ],
  ] as const;
  return opciones[variante] ?? opciones[0];
}

function limpiarTextoDocente(texto: string): string {
  return texto.replace(/\s+/g, ' ').trim();
}

function frasesCandidatasDocentes(texto: string): ReadonlyArray<string> {
  return limpiarTextoDocente(texto)
    .split(/(?<=[.!?])\s+/u)
    .map((frase) => frase.trim())
    .filter((frase) => frase.length >= 40 && !esFraseNoDocente(frase));
}

function esFraseNoDocente(frase: string): boolean {
  const lower = frase.toLocaleLowerCase('es');
  return (
    /^[a-záéíóúñ]/u.test(frase) ||
    /[¿?]/u.test(frase) ||
    /^(ideas clave|tema \d+|videoclase|índice|indice|esquema|bibliograf[ií]a)\b/iu.test(frase) ||
    /^(otro aspecto relacionado|estos hitos|este cap[ií]tulo|seg[uú]n se ha comprendido|con base en estos resultados|en funci[oó]n del resultado|los siguientes|las siguientes|dentro del aprendizaje|tenemos nuevamente|un claro ejemplo|al final tendremos)\b/iu.test(
      frase,
    ) ||
    lower.includes('a fondo') ||
    lower.includes('introducción y objetivos') ||
    lower.includes('introduccion y objetivos') ||
    lower.includes('para estudiar este tema') ||
    lower.includes('debes completarlo con') ||
    lower.includes('disponibles en el aula virtual') ||
    lower.includes('bajo licencia cedro') ||
    lower.includes('referencias bibliográficas') ||
    lower.includes('referencias bibliograficas') ||
    lower.includes('respuesta a la pregunta') ||
    /^pregunta\s+\d+\b/iu.test(frase) ||
    lower.startsWith('pasos para construir') ||
    lower.includes('desarrollo paso a paso') ||
    lower.includes('respuesta del ejercicio') ||
    lower.includes('solución del ejercicio') ||
    lower.includes('solucion del ejercicio') ||
    lower.includes('http://') ||
    lower.includes('https://') ||
    lower.includes('wikipedia') ||
    lower.includes('coursera') ||
    lower.includes('forbes') ||
    /\bisbn\b/iu.test(frase) ||
    /\bcedro\b/iu.test(frase) ||
    (/^figura\s+\d+\b/iu.test(frase) && frase.length < 120)
  );
}

function casoCotidianoParaConcepto(concepto: string): string {
  const lower = concepto.toLocaleLowerCase('es');
  if (lower.includes('búsqueda') || lower.includes('busqueda')) {
    return 'elegir la ruta más razonable para llegar a clase combinando tiempo, transbordos y coste';
  }
  if (lower.includes('restric') || lower.includes('satisfac')) {
    return 'organizar horarios de prácticas sin solapar grupos, aulas ni disponibilidad del profesorado';
  }
  if (lower.includes('planificación') || lower.includes('planificacion')) {
    return 'planificar las tareas de una mudanza universitaria respetando dependencias y recursos limitados';
  }
  if (lower.includes('juego') || lower.includes('minimax')) {
    return 'decidir una jugada en un juego de mesa anticipando la respuesta del rival';
  }
  if (
    lower.includes('supervisado') ||
    lower.includes('clasificación') ||
    lower.includes('regresión')
  ) {
    return 'clasificar avisos de una app de transporte como urgentes o no urgentes a partir de ejemplos etiquetados';
  }
  if (lower.includes('salida esperada') || lower.includes('clase')) {
    return 'preparar una tabla de entrenamiento para clasificar solicitudes de revisión académica';
  }
  if (lower.includes('función de predicción') || lower.includes('funcion de prediccion')) {
    return 'predecir el tiempo de espera de una reserva de biblioteca a partir de una variable sencilla';
  }
  if (lower.includes('mínimos cuadrados') || lower.includes('minimos cuadrados')) {
    return 'ajustar una recta para estimar horas de estudio a partir de entregas realizadas';
  }
  if (lower.includes('árboles de decisión') || lower.includes('arboles de decision')) {
    return 'elegir la primera pregunta de un árbol que clasifica solicitudes de tutoría';
  }
  if (lower.includes('entropía') || lower.includes('entropia')) {
    return 'elegir qué pregunta divide mejor una encuesta de clase para construir un árbol de decisión sencillo';
  }
  if (lower.includes('error')) {
    return 'comparar dos modelos que predicen notas finales y decidir si uno generaliza mejor al grupo de test';
  }
  if (lower.includes('matriz de confusión')) {
    return 'revisar una matriz de aciertos y errores de un clasificador de solicitudes de beca';
  }
  if (lower.includes('no supervisado') || lower.includes('clustering')) {
    return 'agrupar hábitos de estudio de una clase sin conocer de antemano las categorías';
  }
  if (lower.includes('agrupación') || lower.includes('agrupacion') || lower.includes('cluster')) {
    return 'agrupar hábitos de estudio de una clase sin etiquetas previas y justificar por qué cada grupo es coherente';
  }
  if (lower.includes('k-medias') || lower.includes('centroide')) {
    return 'agrupar tiempos de desplazamiento al campus recalculando centroides de forma iterativa';
  }
  if (lower.includes('neurona') || lower.includes('redes')) {
    return 'predecir si una reserva de biblioteca se completará usando varias señales de entrada ponderadas';
  }
  if (lower.includes('semántica') || lower.includes('semantica') || lower.includes('rdf')) {
    return 'describir con triples que una estudiante cursa una asignatura y que esa asignatura pertenece a un grado';
  }
  if (lower.includes('experto') || lower.includes('dss') || lower.includes('decisión')) {
    return 'explicar una recomendación de tutoría académica a partir de reglas y evidencias';
  }
  return 'decidir una recomendación razonada en una situación universitaria con datos incompletos';
}

function palabrasClave(fragmento: string): ReadonlyArray<string> {
  const stop = new Set([
    'sobre',
    'entre',
    'desde',
    'hasta',
    'porque',
    'para',
    'como',
    'este',
    'esta',
    'estos',
    'estas',
    'tema',
    'puede',
    'debe',
    'donde',
    'cuando',
    'tambien',
    'también',
    'forma',
  ]);
  const candidatas = Array.from(fragmento.matchAll(/[\p{L}]{5,}/gu), (m) =>
    (m[0] ?? '').toLocaleLowerCase('es'),
  ).filter((p) => !stop.has(p));
  const unicas = [...new Set(candidatas)].slice(0, 4);
  return unicas.length >= 2 ? unicas : ['temario', 'referencia'];
}

function telemetriaDeterminista(
  modelo: string,
  fragmento: string,
  motivoDegradado: string | undefined,
): TelemetriaGeneracionEjercicio {
  const motivo = motivoDegradado ?? 'fallback determinista';
  return {
    tokensEntrada: Math.max(256, Math.ceil(fragmento.length / 3) + motivo.length),
    tokensSalida: 900,
    modeloUsado: `${modelo} (determinista)`,
    proveedor: 'teacher',
    intentos: 0,
    duracionMs: 0,
  };
}

function expandirSlots(
  distTipos: Readonly<Record<TipoEjercicio, number>>,
  tipos: ReadonlyArray<TipoEjercicio>,
): ReadonlyArray<TipoEjercicio> {
  // Aplana el mapa de cuotas en una lista (preservando orden de `tipos`).
  const out: TipoEjercicio[] = [];
  for (const tipo of tipos) {
    const cuota = distTipos[tipo] ?? 0;
    for (let i = 0; i < cuota; i++) out.push(tipo);
  }
  return out;
}

function ensureIdUnico(base: string, usados: Set<string>): string {
  if (!usados.has(base)) {
    usados.add(base);
    return base;
  }
  let n = 2;
  while (usados.has(`${base}-${String(n)}`)) n++;
  const generado = `${base}-${String(n)}`;
  usados.add(generado);
  return generado;
}
