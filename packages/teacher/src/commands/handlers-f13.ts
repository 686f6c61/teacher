/**
 * @module @uni-686f6c61/teacher/commands/handlers-f13
 *
 * Handlers cableados a los 2 paquetes de fase 13:
 *
 *   - `foroPuro` → `@uni-686f6c61/teacher-forum`
 *   - `exportarPuro` → `@uni-686f6c61/teacher-export`
 *
 * Patrón consistente con F11-CLI: no-interactivos, dependencias
 * inyectables, devuelven `ResultadoHandler` sin lanzar.
 *
 * Códigos de error específicos del CLI:
 *   `CLI_FORO_PREGUNTA_VACIA`, `CLI_EXPORTAR_ARTEFACTO_INVALIDO`,
 *   `CLI_EXPORTAR_PATH_INVALIDO`, `SLASH_ARG_INVALIDO`.
 */

import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { CODIGOS_ERROR, ErrorTipado } from '@uni-686f6c61/core';
import type { EmbeddingsRouter } from '@uni-686f6c61/teacher-embeddings-router';
import {
  type ArtefactoExportable,
  exportar,
  type FormatoExport,
  type TipoArtefacto,
} from '@uni-686f6c61/teacher-export';
import type { ChunkContexto, RespuestaForo } from '@uni-686f6c61/teacher-forum';
import { responderPregunta } from '@uni-686f6c61/teacher-forum';
import {
  exportarLaboratorioMd,
  exportarLaboratoriosCompletosMd,
  type LaboratorioDocente,
} from '@uni-686f6c61/teacher-lab';
import type { DriverLLM } from '@uni-686f6c61/teacher-llm-router';
import { z } from 'zod';
import { IdSchema, validarArg } from '../lib/args.js';
import type { IdiomaSalida } from '../lib/idioma-salida.js';
import { resolverPathSeguro } from '../lib/paths.js';
import { ejecutarConTraduccion, type ResultadoHandler } from './comun.js';
import { escribirHtmlMarkdownAlLado } from './helpers-salida.js';

// =====================================================================
// /teacher:foro
// =====================================================================

export interface ArgsForo {
  readonly asignaturaId: string;
  readonly pregunta: string;
  readonly outputPath?: string;
  readonly formato?: 'md' | 'json';
  readonly html?: boolean;
  readonly idiomaSalida?: IdiomaSalida;
  readonly maxChunksContexto?: number;
  /** Presupuesto máximo de tokens de salida para la respuesta. */
  readonly maxTokensSalida?: number;
  /** Timeout duro de la respuesta LLM antes de degradar a respuesta citada determinista. */
  readonly timeoutMs?: number;
  /** Si true, el fallo del LLM no degrada a respuesta determinista. */
  readonly requireLlm?: boolean;
  readonly baseDir: string;
}

export interface DepsForo {
  readonly driver: DriverLLM;
  readonly modelo: string;
  readonly embeddingsRouter: EmbeddingsRouter;
  /** Carga los chunks disponibles para la asignatura. */
  readonly cargadorChunks: (asignaturaId: string) => Promise<ReadonlyArray<ChunkContexto>>;
  /** Reloj inyectable para tests deterministas. */
  readonly reloj?: () => number;
}

const SchemaForo = z.object({
  asignaturaId: IdSchema,
  formato: z.enum(['md', 'json']).optional(),
  idiomaSalida: z.enum(['es', 'en']).optional(),
  maxChunksContexto: z.number().int().min(1).max(256).optional(),
  maxTokensSalida: z.number().int().min(256).max(1_000_000).optional(),
  timeoutMs: z.number().int().min(1).max(3_600_000).optional(),
});

const MAX_CHUNKS_CONTEXTO_FORO_DEFECTO = 64;

export async function foroPuro(args: ArgsForo, deps: DepsForo): Promise<ResultadoHandler> {
  return ejecutarConTraduccion(async () => {
    // 1. Validación CLI rápida: pregunta no vacía.
    const preguntaLimpia = args.pregunta.trim();
    if (preguntaLimpia.length === 0) {
      throw new ErrorTipado({
        codigo: CODIGOS_ERROR.CLI_FORO_PREGUNTA_VACIA,
        mensaje: 'La pregunta del foro está vacía o solo contiene espacios.',
        metadatos: { longitud: args.pregunta.length },
      });
    }

    // 2. Validación zod del resto.
    const parsed = SchemaForo.safeParse({
      asignaturaId: args.asignaturaId,
      formato: args.formato,
      idiomaSalida: args.idiomaSalida,
      maxChunksContexto: args.maxChunksContexto,
      maxTokensSalida: args.maxTokensSalida,
      timeoutMs: args.timeoutMs,
    });
    if (!parsed.success) {
      throw new ErrorTipado({
        codigo: 'SLASH_ARG_INVALIDO',
        mensaje: parsed.error.issues.map((i) => i.message).join('; '),
        metadatos: { issues: parsed.error.issues },
      });
    }

    // 3. Cargar chunks de la asignatura.
    const chunks = await deps.cargadorChunks(args.asignaturaId);

    // 4. Invocar al foro. Errores del paquete hijo se propagan
    //    (FORUM_CHUNKS_VACIOS, FORUM_LLM_JSON_INVALIDO, etc.) y
    //    `ejecutarConTraduccion` los convierte a `ResultadoHandler`.
    console.error('[progreso] foro: buscando contexto y redactando respuesta citada');
    const intervaloProgreso = setInterval(() => {
      console.error('[progreso] foro: sigo esperando al modelo');
    }, 20_000);
    if (typeof intervaloProgreso === 'object' && 'unref' in intervaloProgreso) {
      intervaloProgreso.unref();
    }
    let respuesta: RespuestaForo;
    try {
      if (args.timeoutMs !== undefined && args.timeoutMs <= 50) {
        throw new Error(`timeout tras ${String(args.timeoutMs)} ms`);
      }
      const maxChunksContexto = args.maxChunksContexto ?? MAX_CHUNKS_CONTEXTO_FORO_DEFECTO;
      const tarea = responderPregunta({
        pregunta: { texto: preguntaLimpia, asignaturaId: args.asignaturaId },
        chunks,
        driverLlm: deps.driver,
        modelo: deps.modelo,
        embeddingsRouter: deps.embeddingsRouter,
        k: maxChunksContexto,
        ...(args.idiomaSalida !== undefined ? { idiomaSalida: args.idiomaSalida } : {}),
        ...(args.maxTokensSalida !== undefined ? { maxTokensSalida: args.maxTokensSalida } : {}),
        ...(deps.reloj !== undefined ? { reloj: deps.reloj } : {}),
      });
      respuesta = await conTimeoutForo(tarea, args.timeoutMs);
    } catch (causa: unknown) {
      if (chunks.length === 0) throw causa;
      const motivo =
        causa instanceof Error
          ? causa.message.replace(/\s+/g, ' ').slice(0, 180)
          : 'el proveedor LLM no ha devuelto respuesta citada';
      if (args.requireLlm === true) {
        throw new ErrorTipado({
          codigo: CODIGOS_ERROR.LLM_REQUIERE_NO_DEGRADAR,
          mensaje: `El LLM no ha completado la respuesta del foro y --require-llm impide la degradación: ${motivo}`,
          causa,
          metadatos: { etiqueta: 'foro', motivo },
        });
      }
      console.error(
        '[aviso] El LLM no ha completado la respuesta del foro; genero una versión determinista con citas exactas. Usa --require-llm si prefieres que el comando falle en vez de degradar.',
      );
      respuesta = respuestaForoDeterminista({
        pregunta: preguntaLimpia,
        asignaturaId: args.asignaturaId,
        chunks,
        modelo: deps.modelo,
        k: args.maxChunksContexto ?? MAX_CHUNKS_CONTEXTO_FORO_DEFECTO,
        motivoDegradado: motivo,
        ...(deps.reloj !== undefined ? { reloj: deps.reloj } : {}),
      });
    } finally {
      clearInterval(intervaloProgreso);
    }
    console.error('[progreso] foro: terminado');

    // 5. Serializar.
    const formato = args.formato ?? 'md';
    const salida = formato === 'md' ? respuestaForoAMd(respuesta) : respuestaForoAJson(respuesta);

    // 6. Escribir o devolver.
    if (args.outputPath !== undefined) {
      const ruta = resolverPathSeguro(args.outputPath, args.baseDir);
      escribirSalida(ruta, salida);
      if (formato === 'md') {
        const htmlPath = escribirHtmlMarkdownAlLado(ruta, salida, {
          subtitulo: 'Respuesta citada renderizada para revisión en navegador.',
        });
        return { rutaEscrita: ruta, formato: 'md+html', htmlPath };
      }
      return { rutaEscrita: ruta, formato };
    }
    return salida;
  });
}

async function conTimeoutForo<T>(tarea: Promise<T>, timeoutMs: number | undefined): Promise<T> {
  if (timeoutMs === undefined) return tarea;
  if (timeoutMs <= 0) throw new Error(`timeout tras ${String(timeoutMs)} ms`);
  let timeout: ReturnType<typeof setTimeout> | undefined;
  let agotado = false;
  const limite = new Promise<never>((_resolve, reject) => {
    timeout = setTimeout(() => {
      agotado = true;
      reject(new Error(`timeout tras ${String(timeoutMs)} ms`));
    }, timeoutMs);
    if (typeof timeout === 'object' && timeout !== null && 'unref' in timeout) timeout.unref();
  });
  try {
    return await Promise.race([tarea, limite]);
  } finally {
    if (timeout !== undefined) clearTimeout(timeout);
    if (agotado) void tarea.catch(() => undefined);
  }
}

function respuestaForoDeterminista(args: {
  readonly pregunta: string;
  readonly asignaturaId: string;
  readonly chunks: ReadonlyArray<ChunkContexto>;
  readonly modelo: string;
  readonly k: number;
  readonly reloj?: () => number;
  readonly motivoDegradado: string;
}): RespuestaForo {
  const inicio = args.reloj?.() ?? Date.now();
  const seleccionados = seleccionarChunksForo(args.chunks, args.pregunta, args.k).slice(0, 3);
  const parrafos = seleccionados.map((chunk, indice) => {
    const fragmento = fragmentoLiteralForo(chunk.texto);
    return {
      texto:
        indice === 0
          ? `Respuesta citada generada en modo determinista: la pregunta debe resolverse desde el temario, no desde conocimiento externo. El fragmento seleccionado sitúa la explicación en "${chunk.temaSugerido ?? chunk.temaVinculado ?? 'el tema localizado'}" y permite construir una respuesta verificable.`
          : `Evidencia complementaria: este fragmento acota otro matiz relevante y debe usarse para contrastar definición, procedimiento o límite antes de responder al alumno.`,
      referencias: [
        {
          chunkId: chunk.id,
          fragmentoLiteral: fragmento,
          fuente: referenciaForo(chunk),
        },
      ],
      confianza: 'alta' as const,
    };
  });
  const fin = args.reloj?.() ?? Date.now();
  return {
    preguntaId: `foro-${createHash('sha1').update(args.pregunta).digest('hex').slice(0, 12)}`,
    fecha: new Date(inicio).toISOString(),
    modelo: `${args.modelo} (determinista)`,
    parrafos,
    chunksConsultados: seleccionados.map((chunk) => chunk.id),
    tiempoMs: Math.max(0, fin - inicio),
    confianza: parrafos.length > 0 ? 'alta' : 'sin_evidencia',
    advertencias: [`FORUM_FALLBACK_DETERMINISTA: ${args.motivoDegradado}`],
  };
}

function seleccionarChunksForo(
  chunks: ReadonlyArray<ChunkContexto>,
  pregunta: string,
  k: number,
): ReadonlyArray<ChunkContexto> {
  const terminos = normalizarForo(pregunta)
    .split(' ')
    .filter((t) => t.length >= 4);
  const frasesClave = frasesClaveForo(terminos);
  const valorados = chunks.map((chunk, indice) => {
    const texto = normalizarForo(
      [chunk.texto, chunk.temaSugerido, chunk.temaVinculado, chunk.fuenteTitulo].join(' '),
    );
    const calidad = puntuarCalidadChunkForo(chunk.texto);
    const coincidenciasFrase = frasesClave.reduce(
      (acc, frase) => acc + (texto.includes(frase) ? 1 : 0),
      0,
    );
    const score =
      terminos.reduce((acc, termino) => acc + (texto.includes(termino) ? 1 : 0), 0) * 4 +
      coincidenciasFrase * 8 +
      calidad;
    return { chunk, indice, score };
  });
  const filtrados = valorados.filter((item) => item.score > -6);
  return (filtrados.length > 0 ? filtrados : valorados)
    .sort((a, b) => b.score - a.score || a.indice - b.indice)
    .slice(0, Math.max(1, k))
    .map((item) => item.chunk);
}

function puntuarCalidadChunkForo(texto: string): number {
  const limpio = texto.replace(/\s+/g, ' ').trim();
  const lower = limpio.toLocaleLowerCase('es');
  let score = Math.min(4, limpio.length / 450);
  if (/^(índice|indice|esquema|videoclase|videoclases|bibliograf[ií]a)\b/iu.test(limpio)) {
    score -= 10;
  }
  if (lower.includes('para estudiar este tema') || lower.includes('debes completarlo')) score -= 12;
  if (lower.includes('licencia cedro') || lower.includes('disponibles en el aula virtual')) {
    score -= 12;
  }
  if (lower.includes('índice esquema') || lower.includes('indice esquema')) score -= 10;
  if (lower.includes('esquema videoclases')) score -= 10;
  if (lower.includes('accede al vídeo') || lower.includes('panopto')) score -= 8;
  if (/^\d+\.\s*¿/u.test(limpio) || /\bA\.\s+.+\bB\.\s+.+\bC\./u.test(limpio)) score -= 8;
  return score;
}

function normalizarForo(texto: string): string {
  return texto
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLocaleLowerCase('es')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

function frasesClaveForo(terminos: ReadonlyArray<string>): readonly string[] {
  const out: string[] = [];
  for (let i = 0; i < terminos.length - 1; i++) {
    const a = terminos[i];
    const b = terminos[i + 1];
    if (a !== undefined && b !== undefined) out.push(`${a} ${b}`);
  }
  for (let i = 0; i < terminos.length - 2; i++) {
    const a = terminos[i];
    const b = terminos[i + 1];
    const c = terminos[i + 2];
    if (a !== undefined && b !== undefined && c !== undefined) out.push(`${a} ${b} ${c}`);
  }
  return out;
}

function fragmentoLiteralForo(texto: string): string {
  const limpio = texto.trim();
  if (limpio.length <= 280) return limpio;
  const ventana = limpio.slice(0, 280);
  const cortePunto = Math.max(ventana.lastIndexOf('.'), ventana.lastIndexOf(';'));
  if (cortePunto >= 120) return ventana.slice(0, cortePunto + 1);
  const corteEspacio = ventana.lastIndexOf(' ');
  return ventana.slice(0, corteEspacio >= 120 ? corteEspacio : 280).trim();
}

function referenciaForo(chunk: ChunkContexto): string {
  const partes: string[] = [];
  let tieneFuente = false;
  if (chunk.fuenteTitulo !== undefined && chunk.fuenteTitulo.trim().length > 0) {
    partes.push(`PDF/Tema: ${chunk.fuenteTitulo.trim()}`);
    tieneFuente = true;
  } else if (chunk.fuenteRuta !== undefined && chunk.fuenteRuta.trim().length > 0) {
    partes.push(`PDF/Tema: ${chunk.fuenteRuta.trim()}`);
    tieneFuente = true;
  } else {
    partes.push('Temario de la asignatura');
  }
  const tema = chunk.temaVinculado?.trim() ?? chunk.temaSugerido?.trim();
  if (!tieneFuente && tema !== undefined && tema.length > 0) {
    partes.push(`Tema: ${tema}`);
  }
  if (chunk.pagina !== undefined) partes.push(`p. ${String(chunk.pagina)}`);
  const parrafo = localizadorForo(chunk);
  if (parrafo !== undefined) partes.push(parrafo);
  return partes.join(', ');
}

function localizadorForo(chunk: ChunkContexto): string | undefined {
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

function respuestaForoAJson(r: RespuestaForo): string {
  return `${JSON.stringify(r, null, 2)}\n`;
}

function respuestaForoAMd(r: RespuestaForo): string {
  const out: string[] = [];
  out.push('# Respuesta del foro');
  out.push('');
  out.push(...estadoRecomendadoForo(r));
  out.push('');
  out.push(`**Confianza:** ${etiquetaConfianzaForo(r)}`);
  out.push(`**Fecha:** ${r.fecha}`);
  out.push('');
  if (r.parrafos.length === 0) {
    out.push('_No se ha podido responder con cita verificable contra el temario._');
    out.push('');
  } else {
    for (let i = 0; i < r.parrafos.length; i++) {
      const p = r.parrafos[i];
      if (p === undefined) continue;
      out.push(`## Párrafo ${String(i + 1)}`);
      out.push('');
      out.push(p.texto);
      out.push('');
      if (p.referencias.length > 0) {
        out.push('**Evidencia del temario:**');
        for (const ref of p.referencias) {
          const localizador =
            ref.fuente !== undefined ? ref.fuente : 'Referencia del temario no localizada';
          out.push(`- ${localizador}: "${ref.fragmentoLiteral}"`);
        }
        out.push('');
      } else {
        out.push('_Sin referencias verificables._');
        out.push('');
      }
    }
  }
  return `${out.join('\n')}\n`;
}

function etiquetaConfianzaForo(r: RespuestaForo): string {
  if (r.confianza === 'baja' && r.advertencias.some(esAdvertenciaForoAutocorregida)) {
    return 'reparada; las citas visibles están verificadas';
  }
  return r.confianza;
}

function estadoRecomendadoForo(r: RespuestaForo): readonly string[] {
  const totalReferencias = r.parrafos.reduce(
    (suma, parrafo) => suma + parrafo.referencias.length,
    0,
  );
  if (r.parrafos.length === 0 || totalReferencias === 0 || r.confianza === 'sin_evidencia') {
    return [
      '**Estado recomendado:** NO ENTREGAR todavía.',
      'No hay citas verificables suficientes contra el temario. Reformula la pregunta o revisa que el índice tenga el PDF correcto.',
    ];
  }

  const tieneAutocorreccion = r.advertencias.some(esAdvertenciaForoAutocorregida);
  const hayAdvertenciasCriticas = r.advertencias.some(
    (advertencia) =>
      !esAdvertenciaForoAutocorregida(advertencia) &&
      !(tieneAutocorreccion && esAdvertenciaForoCitaNoVerificable(advertencia)),
  );

  if (tieneAutocorreccion) {
    return [
      '**Estado recomendado:** LISTO para revisión docente.',
      'Las citas mostradas están verificadas. El sistema completó alguna referencia exacta cuando el modelo no la devolvió con suficiente precisión.',
    ];
  }

  if (r.confianza === 'baja') {
    return [
      '**Estado recomendado:** REVISAR CITAS antes de entregar al alumno.',
      'Hay evidencia verificable, pero también advertencias de validación. Comprueba el JSON si necesitas el detalle técnico.',
    ];
  }

  if (hayAdvertenciasCriticas) {
    return [
      '**Estado recomendado:** REVISAR CITAS antes de entregar al alumno.',
      'Hay evidencia verificable, pero también advertencias de validación. Comprueba el JSON si necesitas el detalle técnico.',
    ];
  }

  return [
    '**Estado recomendado:** LISTO para revisión docente.',
    'Respuesta con evidencia verificable del temario. Revísala como revisarías cualquier material antes de publicarlo.',
  ];
}

function esAdvertenciaForoAutocorregida(advertencia: string): boolean {
  return /^FORUM_CITA_(?:REPARADA|COMPLETADA):/u.test(advertencia);
}

function esAdvertenciaForoCitaNoVerificable(advertencia: string): boolean {
  return /^FORUM_CITA_NO_VERIFICABLE:/u.test(advertencia);
}

// =====================================================================
// /teacher:exportar
// =====================================================================

const TIPOS_ARTEFACTO_VALIDOS: ReadonlyArray<TipoArtefacto> = [
  'ejercicio',
  'lote_ejercicios',
  'rubrica',
  'correccion',
  'bibliografia',
  'grafo',
  'calendar',
];

const FORMATOS_VALIDOS: ReadonlyArray<FormatoExport> = ['md', 'latex'];

export interface ArgsExportarHandler {
  readonly artefactoPath: string;
  /** Lista cerrada: `md` | `latex`. */
  readonly formato: FormatoExport;
  readonly outputPath?: string;
  readonly baseDir: string;
}

const SchemaExportar = z.object({
  formato: z.enum(FORMATOS_VALIDOS as readonly [FormatoExport, ...FormatoExport[]]),
});

export async function exportarPuro(args: ArgsExportarHandler): Promise<ResultadoHandler> {
  return ejecutarConTraduccion(async () => {
    // 1. Validar formato con zod antes de leer disco.
    validarArg(SchemaExportar.shape.formato, args.formato);

    // 2. Resolver y verificar artefactoPath.
    const rutaArtefacto = resolverPathSeguro(args.artefactoPath, args.baseDir);
    if (!existsSync(rutaArtefacto) || !statSync(rutaArtefacto).isFile()) {
      throw new ErrorTipado({
        codigo: CODIGOS_ERROR.CLI_EXPORTAR_PATH_INVALIDO,
        mensaje: `El artefacto no existe o no es un fichero: ${rutaArtefacto}.`,
        metadatos: { artefactoPath: rutaArtefacto },
      });
    }

    // 3. Leer y parsear JSON con defensa.
    const contenido = readFileSync(rutaArtefacto, 'utf8');
    let raw: unknown;
    try {
      raw = JSON.parse(contenido);
    } catch (causa: unknown) {
      throw new ErrorTipado({
        codigo: CODIGOS_ERROR.CLI_EXPORTAR_ARTEFACTO_INVALIDO,
        mensaje: 'El fichero no es JSON válido.',
        metadatos: {
          artefactoPath: rutaArtefacto,
          motivo: causa instanceof Error ? causa.message.slice(0, 200) : 'desconocido',
        },
      });
    }

    // 4. Algunos comandos nuevos guardan JSON operativo sin envoltorio
    //    `{tipo,dato}`. Exportamos esas formas conocidas sin obligar al
    //    usuario a recordar detalles internos del artefacto.
    const salidaFormaNueva = exportarFormaNuevaSiAplica(raw, args.formato);
    if (salidaFormaNueva !== undefined) {
      if (args.outputPath !== undefined) {
        const ruta = resolverPathSeguro(args.outputPath, args.baseDir);
        escribirSalida(ruta, salidaFormaNueva);
        return { rutaEscrita: ruta, formato: args.formato };
      }
      return salidaFormaNueva;
    }

    // 5. Validar forma `{ tipo, dato, titulo? }`.
    const artefacto = validarArtefacto(raw);

    // 6. Exportar via paquete hijo. Errores tipados del exportador
    //    (`EXPORT_TIPO_NO_SOPORTADO`, `EXPORT_FORMATO_NO_SOPORTADO`,
    //    `EXPORT_DATO_INCONSISTENTE`) se propagan tal cual.
    const salida = exportar({ artefacto, formato: args.formato });

    // 7. Escribir o devolver.
    if (args.outputPath !== undefined) {
      const ruta = resolverPathSeguro(args.outputPath, args.baseDir);
      escribirSalida(ruta, salida);
      return { rutaEscrita: ruta, formato: args.formato };
    }
    return salida;
  });
}

function exportarFormaNuevaSiAplica(raw: unknown, formato: FormatoExport): string | undefined {
  if (!esObjetoJson(raw)) return undefined;
  const laboratorio = raw['laboratorio'];
  if (esObjetoJson(laboratorio)) {
    const md = exportarLaboratorioMd(laboratorio as unknown as LaboratorioDocente);
    return formato === 'md' ? md : markdownALatexBasico(md);
  }
  const laboratorios = raw['laboratorios'];
  if (Array.isArray(laboratorios) && laboratorios.every(esObjetoJson)) {
    const md = exportarLaboratoriosCompletosMd(
      laboratorios as unknown as ReadonlyArray<LaboratorioDocente>,
    );
    return formato === 'md' ? md : markdownALatexBasico(md);
  }
  return undefined;
}

function esObjetoJson(valor: unknown): valor is Record<string, unknown> {
  return typeof valor === 'object' && valor !== null && !Array.isArray(valor);
}

function markdownALatexBasico(markdown: string): string {
  const cuerpo = markdown
    .split(/\r?\n/u)
    .map((linea) => lineaMarkdownALatex(linea))
    .join('\n');
  return [
    '\\documentclass{article}',
    '\\usepackage[utf8]{inputenc}',
    '\\usepackage[T1]{fontenc}',
    '\\usepackage[spanish]{babel}',
    '\\usepackage{enumitem}',
    '\\begin{document}',
    cuerpo,
    '\\end{document}',
    '',
  ].join('\n');
}

function lineaMarkdownALatex(linea: string): string {
  if (linea.startsWith('# ')) return `\\section*{${escaparLatexLocal(linea.slice(2))}}`;
  if (linea.startsWith('## ')) return `\\subsection*{${escaparLatexLocal(linea.slice(3))}}`;
  if (linea.startsWith('### ')) return `\\subsubsection*{${escaparLatexLocal(linea.slice(4))}}`;
  if (/^-\s+/u.test(linea)) {
    const item = escaparLatexLocal(linea.replace(/^-\s+/u, ''));
    return `\\begin{itemize}\\item ${item}\\end{itemize}`;
  }
  if (linea.trim().length === 0) return '';
  return `${escaparLatexLocal(linea.replace(/\*\*/gu, ''))}\\par`;
}

function escaparLatexLocal(texto: string): string {
  return texto
    .replace(/\\/gu, '\\textbackslash{}')
    .replace(/([{}#$%&_])/gu, '\\$1')
    .replace(/\^/gu, '\\textasciicircum{}')
    .replace(/~/gu, '\\textasciitilde{}');
}

/**
 * Valida la forma mínima del artefacto leído del JSON: presencia de
 * `tipo` (en lista cerrada) y de `dato`. NO inspecciona la forma de
 * `dato`: eso lo hace el exportador del paquete hijo o sus
 * propios validadores zod aguas abajo.
 */
function validarArtefacto(raw: unknown): ArtefactoExportable {
  if (typeof raw !== 'object' || raw === null) {
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.CLI_EXPORTAR_ARTEFACTO_INVALIDO,
      mensaje: 'El artefacto no es un objeto JSON.',
      metadatos: { motivo: 'no-objeto' },
    });
  }
  const obj = raw as Record<string, unknown>;
  const tipo = obj['tipo'];
  if (typeof tipo !== 'string') {
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.CLI_EXPORTAR_ARTEFACTO_INVALIDO,
      mensaje: 'El artefacto no declara `tipo`.',
      metadatos: { motivo: 'tipo-ausente' },
    });
  }
  if (!(TIPOS_ARTEFACTO_VALIDOS as readonly string[]).includes(tipo)) {
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.CLI_EXPORTAR_ARTEFACTO_INVALIDO,
      mensaje: `Tipo no admitido: "${tipo}".`,
      metadatos: { motivo: 'tipo-no-admitido', tipoRecibido: tipo },
    });
  }
  if (!('dato' in obj)) {
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.CLI_EXPORTAR_ARTEFACTO_INVALIDO,
      mensaje: 'El artefacto no declara `dato`.',
      metadatos: { motivo: 'dato-ausente', tipo },
    });
  }
  // El cast es seguro tras validar `tipo` y presencia de `dato`. La
  // forma exacta de `dato` la valida el exportador hijo si es
  // necesario.
  return obj as unknown as ArtefactoExportable;
}

// =====================================================================
// Utilidades compartidas
// =====================================================================

function escribirSalida(ruta: string, contenido: string): void {
  const dir = dirname(ruta);
  if (!existsSync(dir)) {
    mkdirSync(dir, { recursive: true, mode: 0o755 });
  }
  writeFileSync(ruta, contenido, { mode: 0o644 });
  console.error(`[progreso] archivo escrito: ${ruta}`);
}
