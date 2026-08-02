/**
 * @module @uni-686f6c61/teacher/commands/dominio-materiales
 *
 * Dominio de materiales docentes por tema: guion, vocabulario, caso
 * docente y los once artefactos con especificación (introductor,
 * diapositivas, ficha, dinamización, simulador, errores, ejemplos,
 * ticket, analogías, matriz). Paso 2 del troceo de
 * dependencias-prod.ts (C6): funciones movidas tal cual.
 */

import { resolve } from 'node:path';
import {
  aplicarMigracion007,
  formatearApa,
  verificarReferencia,
} from '@uni-686f6c61/teacher-bibliography';
import type { ChunkParaGeneracion } from '@uni-686f6c61/teacher-kb';
import '../lib/calidad-reglas.js';
import type { ChatArgs, DriverLLM, RespuestaLLM } from '@uni-686f6c61/teacher-llm-router';
import { evaluarYAnotarCalidad } from '../lib/calidad.js';
import {
  type abrirStoreAsignatura,
  cargarChunksAsignatura,
  extractoLiteral,
  filtrarChunksPorTema,
  leerAuditoriaDocenteVisibleCurso,
  referenciaExactaChunk,
  resolverAsignaturaId,
  slugArchivo,
} from '../lib/course-runtime.js';
import { conFallbackMaterial } from '../lib/fallback-material.js';
import { type IdiomaSalida, instruccionIdiomaSalida } from '../lib/idioma-salida.js';
import { crearDriverLlmDesdePerfil } from '../lib/llm-runtime.js';
import {
  esChunkCaptionFigura,
  generarGuionDocenteDeterminista,
  generarGuionDocenteTema,
  generarVocabularioDeterminista,
  generarVocabularioTema,
  linajeDesdeChunks,
  registrarTelemetriaMaterial,
} from '../lib/materiales-docentes.js';
import { obtenerRutaPerfil } from '../lib/profile.js';
import { seccionCriteriosCalidad } from '../lib/rubricas.js';
import type { ResumenEjecucion } from './dependencias.js';
import { leerNumero, leerString } from './helpers-args.js';
import {
  conStore,
  deduplicarAutoresMetadata,
  escaparMermaid,
  esRuidoConceptual,
  etiquetaProveedor,
  extraerConceptosBibliografia,
  extraerReferenciasDelTemario,
  leerIdiomaSalidaEjecucion,
  lookupLegible,
  normalizarTema,
  type ReferenciaBibliograficaCandidata,
  resolverTopicId,
  seleccionarBibliografiaExterna,
  seleccionarChunksGrafo,
  TIMEOUT_LAB_CLI_DEFECTO_MS,
} from './helpers-curso.js';
import { conProgresoMaterial, materialGenerado, opcionesFallback } from './helpers-salida.js';

export async function prepararTemaReal(
  args: Readonly<Record<string, unknown>>,
): Promise<ResumenEjecucion> {
  const cwd = resolve(leerString(args, 'baseDir') ?? process.cwd());
  const tema = leerString(args, 'tema') ?? '';
  const asignaturaId = resolverAsignaturaId(args, cwd);
  const chunks = filtrarChunksPorTema(await cargarChunksAsignatura(asignaturaId, { cwd }), tema);
  const llm = crearDriverLlmDesdePerfil({ rutaPerfil: obtenerRutaPerfil() });
  const idiomaSalida = leerIdiomaSalidaEjecucion(args);
  const maxTokensSalida = leerNumero(args, 'maxTokensSalida');
  const timeoutMs = leerNumero(args, 'timeoutMs') ?? TIMEOUT_LAB_CLI_DEFECTO_MS;
  console.error(`[progreso] preparando guión docente ${tema}`);
  const md = await conFallbackMaterial(
    () =>
      conProgresoMaterial(
        `guión docente ${tema}`,
        generarGuionDocenteTema({
          tema,
          asignaturaId,
          chunks,
          driver: llm.driver,
          modelo: llm.modelo,
          idiomaSalida,
          ...(maxTokensSalida !== undefined ? { maxTokensSalida } : {}),
          timeoutMs,
        }),
      ),
    (motivo) =>
      generarGuionDocenteDeterminista({
        tema,
        asignaturaId,
        chunks,
        motivoDegradado: motivo,
      }),
    opcionesFallback(args, 'guion docente'),
  );
  return materialGenerado(md, args, `guion-docente-${slugArchivo(tema)}.md`, {
    indiceHtml: true,
    subtituloHtml: 'Guiones docentes renderizados para revisión en navegador.',
  });
}

export async function generarVocabularioReal(
  args: Readonly<Record<string, unknown>>,
): Promise<ResumenEjecucion> {
  const cwd = resolve(leerString(args, 'baseDir') ?? process.cwd());
  const tema = leerString(args, 'tema') ?? '';
  const asignaturaId = resolverAsignaturaId(args, cwd);
  const chunks = filtrarChunksPorTema(await cargarChunksAsignatura(asignaturaId, { cwd }), tema);
  const llm = crearDriverLlmDesdePerfil({ rutaPerfil: obtenerRutaPerfil() });
  const idiomaSalida = leerIdiomaSalidaEjecucion(args);
  const maxTokensSalida = leerNumero(args, 'maxTokensSalida');
  const timeoutMs = leerNumero(args, 'timeoutMs') ?? TIMEOUT_LAB_CLI_DEFECTO_MS;
  console.error(`[progreso] generando vocabulario ${tema}`);
  const md = await conFallbackMaterial(
    () =>
      conProgresoMaterial(
        `vocabulario ${tema}`,
        generarVocabularioTema({
          tema,
          asignaturaId,
          chunks,
          driver: llm.driver,
          modelo: llm.modelo,
          idiomaSalida,
          ...(maxTokensSalida !== undefined ? { maxTokensSalida } : {}),
          ...(timeoutMs !== undefined ? { timeoutMs } : {}),
        }),
      ),
    (motivo) =>
      generarVocabularioDeterminista({
        tema,
        asignaturaId,
        chunks,
        motivoDegradado: motivo,
      }),
    opcionesFallback(args, 'vocabulario'),
  );
  return materialGenerado(md, args, `vocabulario-${slugArchivo(tema)}.md`, {
    indiceHtml: true,
    subtituloHtml: 'Vocabulario docente renderizado para revisión en navegador.',
  });
}

export interface ReferenciaCasoDocente {
  readonly citaApa: string;
  readonly tipo: string;
  readonly relevancia: string;
  readonly verificacion: string;
}

export interface LecturaAutoridadTema {
  readonly titulo: string;
  readonly fuente: string;
  readonly tipo: string;
  readonly autoridad: string;
  readonly utilidad: string;
  readonly url?: string;
}

export async function generarCasoReal(
  args: Readonly<Record<string, unknown>>,
): Promise<ResumenEjecucion> {
  const cwd = resolve(leerString(args, 'baseDir') ?? process.cwd());
  const tema = leerString(args, 'tema') ?? '';
  const asignaturaId = resolverAsignaturaId(args, cwd);
  const idiomaSalida = leerIdiomaSalidaEjecucion(args);
  const chunksTema = filtrarChunksPorTema(
    await cargarChunksAsignatura(asignaturaId, { cwd }),
    tema,
  );
  const chunks = seleccionarChunksParaEvidencias(chunksTema, 24);
  const maxTokensSalida = leerNumero(args, 'maxTokensSalida') ?? 65_536;
  const timeoutMs = leerNumero(args, 'timeoutMs') ?? 180_000;
  const incluirAuditoria = leerAuditoriaDocenteVisibleCurso(cwd);
  console.error(`[progreso] caso docente ${tema}`);
  return conStore(
    asignaturaId,
    async (ctx) => {
      aplicarMigracion007(ctx.store);
      const referencias = await seleccionarReferenciasCasoDocente(ctx.store, tema, chunks);
      const md = await conFallbackMaterial(
        async () => {
          const llm = crearDriverLlmDesdePerfil({ rutaPerfil: obtenerRutaPerfil() });
          return conProgresoMaterial(
            `caso docente ${tema}`,
            generarCasoDocenteConLlm({
              tema,
              asignaturaId,
              chunks,
              referencias,
              driver: llm.driver,
              modelo: llm.modelo,
              idiomaSalida,
              maxTokensSalida,
              timeoutMs,
              incluirAuditoria,
            }),
          );
        },
        (motivo) =>
          generarCasoDocenteDeterminista({
            tema,
            asignaturaId,
            chunks,
            referencias,
            motivoDegradado: motivo,
            incluirAuditoria,
          }),
        opcionesFallback(args, 'caso docente'),
      );
      return materialGenerado(md, args, `caso-${slugArchivo(tema)}.md`, {
        indiceHtml: true,
        subtituloHtml: 'Casos docentes renderizados para reflexión y discusión en clase.',
      });
    },
    cwd,
  );
}

export async function seleccionarReferenciasCasoDocente(
  store: ReturnType<typeof abrirStoreAsignatura>['store'],
  tema: string,
  chunks: ReadonlyArray<ChunkParaGeneracion>,
): Promise<ReadonlyArray<ReferenciaCasoDocente>> {
  const topicId = resolverTopicId(store, tema) ?? `caso:${slugArchivo(tema)}`;
  const perfil = perfilCasoDocente(tema, chunks);
  // Tipo A primero (plan referencias 2026-06): las citas que el PROPIO
  // temario contiene son las de máximo criterio docente; el catálogo
  // curado complementa hasta un mínimo de 3 cuando existe material.
  const delTemario = extraerReferenciasDelTemario(chunks, 5);
  const idsTemario = new Set(delTemario.map((r) => r.id));
  const delCatalogo = depurarCandidatosCasoDocente(
    perfil,
    seleccionarBibliografiaExterna(tema, chunks, 8),
  ).filter((r) => !idsTemario.has(r.id));
  const candidatos = [...delTemario, ...delCatalogo].slice(0, Math.max(5, 3));
  const referencias: ReferenciaCasoDocente[] = [];
  for (const candidato of candidatos) {
    try {
      const resultado = await verificarReferencia(candidato.entrada, {
        store,
        temaId: topicId,
        permitirCacheVencida: true,
      });
      referencias.push({
        citaApa:
          resultado.encontrada && resultado.metadata !== undefined
            ? formatearApa(deduplicarAutoresMetadata(resultado.metadata))
            : formatearApa(candidato.metadataCurada),
        tipo: candidato.tipoDocente,
        relevancia: candidato.relevancia,
        verificacion:
          resultado.encontrada && resultado.citaApa !== undefined
            ? `${etiquetaProveedor(resultado.fuente)} (${lookupLegible(candidato.entrada)})`
            : `pendiente de verificación automática: ${resultado.motivo ?? 'sin coincidencia exacta'}`,
      });
    } catch (err) {
      referencias.push({
        citaApa: formatearApa(candidato.metadataCurada),
        tipo: candidato.tipoDocente,
        relevancia: candidato.relevancia,
        verificacion:
          err instanceof Error
            ? `pendiente de verificación automática: ${err.message}`
            : 'pendiente de verificación automática',
      });
    }
  }
  return referencias.slice(0, 5);
}

export function seleccionarLecturasAutoridadTema(
  _tema: string,
  chunks: ReadonlyArray<ChunkParaGeneracion>,
  referencias: ReadonlyArray<ReferenciaCasoDocente>,
): ReadonlyArray<LecturaAutoridadTema> {
  const lecturas: LecturaAutoridadTema[] = [];
  const add = (lectura: LecturaAutoridadTema) => {
    const clave = normalizarTema(`${lectura.titulo} ${lectura.fuente}`);
    if (
      lecturas.some(
        (existente) => normalizarTema(`${existente.titulo} ${existente.fuente}`) === clave,
      )
    ) {
      return;
    }
    lecturas.push(lectura);
  };
  for (const lectura of extraerLecturasAutoridadDesdeTemario(chunks)) {
    if (lecturas.length >= 5) break;
    add(lectura);
  }
  for (const ref of referencias) {
    if (lecturas.length >= 5) break;
    add({
      titulo: ref.citaApa,
      fuente: ref.tipo,
      tipo: 'Referencia bibliográfica curada',
      autoridad: ref.verificacion,
      utilidad: ref.relevancia,
    });
  }
  return lecturas.slice(0, 5);
}

export function extraerLecturasAutoridadDesdeTemario(
  chunks: ReadonlyArray<ChunkParaGeneracion>,
): ReadonlyArray<LecturaAutoridadTema> {
  const lecturas: LecturaAutoridadTema[] = [];
  const vistas = new Set<string>();
  const add = (lectura: LecturaAutoridadTema) => {
    const clave = normalizarTema(`${lectura.titulo} ${lectura.url ?? ''}`);
    if (clave.length < 8 || vistas.has(clave)) return;
    vistas.add(clave);
    lecturas.push(lectura);
  };
  for (const chunk of chunks.slice(0, 24)) {
    const texto = chunk.texto.replace(/\s+/gu, ' ').trim();
    for (const match of texto.matchAll(/https?:\/\/[^\s),;]+/giu)) {
      const url = match[0].replace(/[.,;:!?]+$/u, '');
      if (!esUrlLecturaAutoridad(url)) continue;
      add({
        titulo: tituloLecturaDesdeUrl(url),
        fuente: 'Enlace citado en el temario',
        tipo: 'Recurso externo literal del material de la asignatura',
        url,
        autoridad: `Aparece literalmente en ${referenciaExactaChunk(chunk)}.`,
        utilidad: 'Profundizar con una fuente externa ya incluida en el material docente.',
      });
      if (lecturas.length >= 5) return lecturas;
    }
    if (/\b(?:bibliograf[ií]a|lecturas?|referencias?|para estudiar|profundizar)\b/iu.test(texto)) {
      const candidatos = texto
        .split(/(?:\.\s+|;\s+|\n)/u)
        .map((linea) => linea.trim())
        .filter((linea) => /\b(?:19|20)\d{2}\b/u.test(linea) || /\bISBN\b/iu.test(linea))
        .slice(0, 3);
      for (const candidato of candidatos) {
        add({
          titulo: extractoLiteral(candidato, 160),
          fuente: 'Referencia localizada en el temario',
          tipo: 'Lectura recomendada por el material de la asignatura',
          autoridad: `Aparece literalmente en ${referenciaExactaChunk(chunk)}.`,
          utilidad:
            'Ampliar el tema desde una lectura recomendada o citada por la propia asignatura.',
        });
        if (lecturas.length >= 5) return lecturas;
      }
    }
  }
  return lecturas;
}

export function esUrlLecturaAutoridad(url: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  const host = parsed.hostname.toLocaleLowerCase('es').replace(/^www\./u, '');
  const path = parsed.pathname.toLocaleLowerCase('es');
  if (/\.(?:png|jpe?g|gif|svg|webp|bmp|ico)(?:$|\?)/iu.test(path)) return false;
  if (host === 'upload.wikimedia.org' || host.endsWith('.wikipedia.org')) return false;
  return (
    host.endsWith('.edu') ||
    host.includes('.edu.') ||
    host.endsWith('.gov') ||
    host.includes('.gov.') ||
    host.endsWith('.gob.es') ||
    host.endsWith('.gob.mx') ||
    host.endsWith('.gob.ar') ||
    host.endsWith('.gob.cl') ||
    host.endsWith('.edu.mx') ||
    host.endsWith('.edu.ar') ||
    host.endsWith('.edu.co') ||
    host.endsWith('.ac.uk') ||
    host.endsWith('.europa.eu') ||
    host.endsWith('.who.int') ||
    host.endsWith('.un.org') ||
    host.endsWith('.oecd.org') ||
    host.endsWith('.worldbank.org') ||
    host.endsWith('.nature.com') ||
    host.endsWith('.science.org') ||
    host.endsWith('.springer.com') ||
    host.endsWith('.sciencedirect.com') ||
    host.endsWith('.jstor.org') ||
    host.endsWith('.plato.stanford.edu')
  );
}

export function tituloLecturaDesdeUrl(url: string): string {
  try {
    const parsed = new URL(url);
    return parsed.hostname.replace(/^www\./u, '');
  } catch {
    return url;
  }
}

export function renderizarLecturasAutoridadPrompt(
  lecturas: ReadonlyArray<LecturaAutoridadTema>,
): string {
  if (lecturas.length === 0) {
    return '- No hay lecturas externas verificadas. Recomienda solo repasar el temario y no inventes enlaces.';
  }
  return lecturas
    .map((lectura, indice) =>
      [
        `${String(indice + 1)}. ${lectura.titulo}`,
        `   - Fuente: ${lectura.fuente}.`,
        `   - Tipo: ${lectura.tipo}.`,
        ...(lectura.url !== undefined ? [`   - URL verificada: ${lectura.url}.`] : []),
        `   - Por qué es fiable: ${lectura.autoridad}`,
        `   - Para qué leerla: ${lectura.utilidad}`,
      ].join('\n'),
    )
    .join('\n');
}

export function renderizarLecturasAutoridadMarkdown(
  lecturas: ReadonlyArray<LecturaAutoridadTema>,
): string {
  const refs = lecturas.slice(0, 5);
  if (refs.length === 0) {
    return [
      '| Lectura | Fuente | Por qué es fiable | Para qué sirve |',
      '| --- | --- | --- | --- |',
      '| Repaso del temario | Material oficial de la asignatura | Fuente interna verificable con PDF/Tema, página y párrafo/bloque | Preparar la primera lectura antes de buscar ampliación externa |',
    ].join('\n');
  }
  return [
    '| Lectura | Fuente | Por qué es fiable | Para qué sirve |',
    '| --- | --- | --- | --- |',
    ...refs.map((lectura) => {
      const titulo =
        lectura.url !== undefined ? `[${lectura.titulo}](${lectura.url})` : lectura.titulo;
      return `| ${titulo} | ${lectura.fuente} (${lectura.tipo}) | ${lectura.autoridad} | ${lectura.utilidad} |`;
    }),
  ].join('\n');
}

export function urlsPermitidasLecturas(
  lecturas: ReadonlyArray<LecturaAutoridadTema>,
): ReadonlySet<string> {
  return new Set(
    lecturas.map((lectura) => lectura.url).filter((url): url is string => url !== undefined),
  );
}

export function extraerUrlsMarkdown(markdown: string): ReadonlyArray<string> {
  const urls: string[] = [];
  for (const match of markdown.matchAll(/https?:\/\/[^\s)<>"']+/giu)) {
    urls.push(match[0].replace(/[.,;:!?]+$/u, ''));
  }
  return urls;
}

export function depurarCandidatosCasoDocente(
  perfilCaso: string,
  candidatos: ReadonlyArray<ReferenciaBibliograficaCandidata>,
): ReadonlyArray<ReferenciaBibliograficaCandidata> {
  const perfilNormalizado = normalizarTema(perfilCaso);
  const aceptados = candidatos.filter((candidato) =>
    referenciaCoincideConPerfil(perfilNormalizado, candidato),
  );
  if (aceptados.length >= 5) return aceptados;
  const ids = new Set(aceptados.map((candidato) => candidato.id));
  const rellenoPrioritario = candidatos
    .filter(
      (candidato) =>
        !ids.has(candidato.id) && referenciaCoincideConPerfil(perfilNormalizado, candidato),
    )
    .sort((a, b) => b.prioridad - a.prioridad || a.id.localeCompare(b.id, 'es'));
  const idsRelleno = new Set([...ids, ...rellenoPrioritario.map((candidato) => candidato.id)]);
  return [
    ...aceptados,
    ...rellenoPrioritario,
    ...candidatos.filter(
      (candidato) =>
        !idsRelleno.has(candidato.id) && referenciaCoincideConPerfil(perfilNormalizado, candidato),
    ),
  ];
}

export function referenciaCoincideConPerfil(
  perfilNormalizado: string,
  candidato: ReferenciaBibliograficaCandidata,
): boolean {
  return candidato.palabrasClave.some((palabra) => {
    const clave = normalizarTema(palabra);
    return clave.length >= 4 && perfilNormalizado.includes(clave);
  });
}

export function perfilCasoDocente(
  tema: string,
  chunks: ReadonlyArray<ChunkParaGeneracion>,
): string {
  return [
    tema,
    ...extraerConceptosBibliografia(chunks).slice(0, 10),
    ...seleccionarChunksParaEvidencias(chunks, 6).map((chunk) => extractoLiteral(chunk.texto, 500)),
  ].join('\n');
}

export async function generarCasoDocenteConLlm(args: {
  readonly tema: string;
  readonly asignaturaId: string;
  readonly chunks: ReadonlyArray<ChunkParaGeneracion>;
  readonly referencias: ReadonlyArray<ReferenciaCasoDocente>;
  readonly driver: DriverLLM;
  readonly modelo: string;
  readonly idiomaSalida: IdiomaSalida;
  readonly maxTokensSalida: number;
  readonly timeoutMs: number;
  readonly incluirAuditoria?: boolean;
}): Promise<string> {
  const contexto = contextoCasoDocente(args.chunks);
  const conceptos = extraerConceptosBibliografia(args.chunks).slice(0, 10);
  const construirChat = (correccion?: string) => ({
    modelo: args.modelo,
    temperatura: 0.35,
    maxTokens: args.maxTokensSalida,
    mensajes: [
      {
        rol: 'system' as const,
        contenido:
          'Eres un profesor universitario experto en método del caso. Escribes íntegramente en español claro, con actualidad, rigor y sin solución única. No usas caracteres de otros alfabetos salvo nombres propios necesarios. No inventas citas ni referencias.',
      },
      {
        rol: 'user' as const,
        contenido: [
          ...(correccion !== undefined
            ? [
                `CORRECCIÓN OBLIGATORIA: tu respuesta anterior se rechazó porque ${correccion} Corrige ese defecto manteniendo el resto de requisitos.`,
                '',
              ]
            : []),
          `Crea un caso docente para "${args.tema}" de la asignatura "${args.asignaturaId}".`,
          '',
          'Objetivo: que el alumnado piense, discuta y conecte el tema con una situación actual. No es un test ni un problema cerrado.',
          '',
          'Extensión: unas 900-1300 palabras, aproximadamente una página y media.',
          'Preguntas: exactamente entre 4 y 6 preguntas abiertas, numeradas "1." a "6." como máximo. Si se te ocurren más, elige solo las 4-6 mejores: una respuesta con 7 o más preguntas se rechaza. No incluyas respuesta final única.',
          'Tono: universitario, concreto, con dilema y actores; nada de plantilla.',
          'Actualidad: plantea una situación contemporánea y verosímil. Si no puedes verificar un hecho actual, formúlalo como escenario docente plausible, no como noticia factual.',
          'Fidelidad al temario: no conviertas una propiedad que el temario afirma en una carencia normal del concepto. Si el caso necesita mostrar una carencia, preséntala como fallo de implementación, mala configuración, tensión organizativa o excepción que el alumnado debe detectar.',
          'Ejemplo de regla general: si el tema dice que una técnica debe explicar su razonamiento, un caso puede mostrar un sistema que no explica, pero debe decir que eso es precisamente un defecto de implantación que contradice el ideal del tema.',
          '',
          seccionCriteriosCalidad('caso'),
          '',
          'Estructura obligatoria:',
          `# Caso docente: ${args.tema}`,
          '## Ficha del caso',
          '## Situación',
          '## Evidencias para discutir',
          '## Dilema',
          '## Preguntas abiertas',
          '## Notas para el profesor',
          '',
          'Reglas de trazabilidad:',
          '- No escribas citas internas completas en el cuerpo. Si necesitas aludir al temario, usa "evidencia del tema" o "fragmento del tema".',
          '- Teacher añadirá después una sección controlada con PDF/Tema, página y párrafo/bloque.',
          '- No muestres ids técnicos de chunk.',
          '- No añadas una sección de referencias APA; teacher la añadirá con fuentes verificadas.',
          '- No inventes URLs, DOIs ni papers.',
          '',
          `Conceptos sugeridos: ${conceptos.join(', ') || args.tema}.`,
          '',
          'Referencias APA disponibles para apoyar el caso. Puedes mencionarlas por autor/año, pero no inventes otras:',
          args.referencias.map((ref, i) => `${String(i + 1)}. ${ref.citaApa}`).join('\n'),
          '',
          'Contexto del temario:',
          contexto,
        ].join('\n'),
      },
    ],
  });
  // Reintento correctivo único (backlog auditoría 2026-06): algunos
  // modelos se exceden de los límites cuantitativos del spec; se les da
  // una oportunidad de corregir con el motivo antes de degradar.
  let respuesta = await chatCasoConTimeout(args.driver, construirChat(), args.timeoutMs);
  try {
    validarCasoLlm(respuesta.texto);
  } catch (e: unknown) {
    const motivo = e instanceof Error ? e.message : String(e);
    console.error(`[aviso] Caso rechazado (${motivo}); reintento con corrección.`);
    // Los modelos pequeños responden mejor a un número exacto que a un
    // rango (qwen3.6 devolvía 7 incluso tras la corrección por rango).
    const correccion = /preguntas/u.test(motivo)
      ? `${motivo} Escribe EXACTAMENTE 5 preguntas numeradas 1. a 5., ni una más.`
      : motivo;
    respuesta = await chatCasoConTimeout(args.driver, construirChat(correccion), args.timeoutMs);
    validarCasoLlm(respuesta.texto);
  }
  registrarTelemetriaMaterial({
    tokensEntrada: respuesta.tokensEntrada ?? 0,
    tokensSalida: respuesta.tokensSalida ?? 0,
    modelo: respuesta.modeloUsado ?? args.modelo,
    generadoEn: new Date().toISOString(),
    linaje: linajeDesdeChunks(args.chunks),
  });
  return evaluarYAnotarCalidad({
    tipo: 'caso',
    markdown: normalizarCasoLlm({
      tema: args.tema,
      chunks: args.chunks,
      referencias: args.referencias,
      texto: respuesta.texto,
      modelo: respuesta.modeloUsado ?? args.modelo,
      tokensEntrada: respuesta.tokensEntrada,
      tokensSalida: respuesta.tokensSalida,
      limiteSalida: args.maxTokensSalida,
      incluirAuditoria: args.incluirAuditoria ?? true,
    }),
    driver: args.driver,
    modelo: args.modelo,
    timeoutMs: args.timeoutMs,
  });
}

export function validarCasoLlm(markdown: string): void {
  const preguntas = contarPreguntasAbiertasCaso(markdown);
  if (preguntas < 4 || preguntas > 6) {
    throw new Error(
      `El caso debe incluir 4-6 preguntas abiertas; el modelo devolvió ${String(preguntas)}.`,
    );
  }
  if (/src_[a-f0-9]|chunk|c\d{4,}/iu.test(markdown)) {
    throw new Error('El caso muestra ids técnicos de chunk en lugar de referencias docentes.');
  }
  if (/[\u3400-\u9FFF]/u.test(markdown)) {
    throw new Error('El caso contiene caracteres CJK ajenos al español.');
  }
  if (
    /sistemas?\s+expert[oa]s?[\s\S]{0,900}(?:caja negra|no proporciona una explicaci[oó]n clara|sin explicabilidad)/iu.test(
      markdown,
    ) &&
    !/(fallo de implementaci[oó]n|mala configuraci[oó]n|contradice|deber[ií]a explicar|defecto de implantaci[oó]n)/iu.test(
      markdown,
    )
  ) {
    throw new Error(
      'Si un sistema experto aparece como caja negra o sin explicación, debe quedar claro que es un fallo de implementación, no una propiedad normal del concepto.',
    );
  }
}

export function normalizarCasoLlm(args: {
  readonly tema: string;
  readonly chunks: ReadonlyArray<ChunkParaGeneracion>;
  readonly referencias: ReadonlyArray<ReferenciaCasoDocente>;
  readonly texto: string;
  readonly modelo: string;
  readonly tokensEntrada?: number;
  readonly tokensSalida?: number;
  readonly limiteSalida: number;
  readonly incluirAuditoria?: boolean;
}): string {
  const cuerpo = sanearCitasInternasCaso(quitarSeccionesTecnicasCaso(args.texto))
    .replace(/^#\s+.*$/mu, `# Caso docente: ${args.tema}`)
    .trim();
  return [
    cuerpo.startsWith('# ') ? cuerpo : `# Caso docente: ${args.tema}\n\n${cuerpo}`,
    '',
    renderizarEvidenciasTemarioCaso(args.chunks, 5),
    '',
    renderizarReferenciasCaso(args.referencias),
    '',
    renderizarAuditoriaCaso({
      chunks: args.chunks,
      referencias: args.referencias,
      modelo: args.modelo,
      ...(args.tokensEntrada !== undefined ? { tokensEntrada: args.tokensEntrada } : {}),
      ...(args.tokensSalida !== undefined ? { tokensSalida: args.tokensSalida } : {}),
      limiteSalida: args.limiteSalida,
      visible: args.incluirAuditoria ?? true,
    }),
  ].join('\n');
}

export function sanearCitasInternasCaso(markdown: string): string {
  return markdown
    .replace(/\s*\((?:Videoclase\s*\d+,?\s*)?PDF\/Tema:[^)]+\)/giu, '')
    .replace(/\s*\(Videoclase\s*\d+\)/giu, '')
    .replace(/\bVideoclase\s+\d+\b/giu, 'el material del tema')
    .replace(/\n{3,}/gu, '\n\n');
}

export function depurarConceptosCasoDocente(
  tema: string,
  _chunks: ReadonlyArray<ChunkParaGeneracion>,
  conceptos: ReadonlyArray<string>,
): ReadonlyArray<string> {
  const vistos = new Set<string>();
  const out: string[] = [];
  for (const concepto of conceptos) {
    const clave = normalizarTema(concepto);
    if (
      clave.length < 4 ||
      vistos.has(clave) ||
      esRuidoConceptual(clave) ||
      esConceptoDocenteIncompleto(clave)
    ) {
      continue;
    }
    vistos.add(clave);
    out.push(concepto);
  }
  return out.length > 0 ? out : [tema];
}

export function esConceptoDocenteIncompleto(clave: string): boolean {
  return (
    /\b(?:de|del|la|las|el|los|y|en|con|para|por|a)$/u.test(clave) ||
    /^(?:modelar|elegir|parametrizar|evaluar|imaginemos|respecto|veamos|calculemos)\b/u.test(clave)
  );
}

export function quitarSeccionesTecnicasCaso(markdown: string): string {
  return (
    markdown
      .split(/\n##\s+Referencias APA\b/iu)[0]
      ?.split(/(?:^|\n)#{2,6}\s+Criterios no aplicables\b/iu)[0]
      ?.split(/\n##\s+Auditor/iu)[0]
      ?.trim() ?? markdown.trim()
  );
}

export function generarCasoDocenteDeterminista(args: {
  readonly tema: string;
  readonly asignaturaId: string;
  readonly chunks: ReadonlyArray<ChunkParaGeneracion>;
  readonly referencias: ReadonlyArray<ReferenciaCasoDocente>;
  readonly motivoDegradado?: string;
  readonly incluirAuditoria?: boolean;
}): string {
  const conceptos = depurarConceptosCasoDocente(
    args.tema,
    args.chunks,
    extraerConceptosBibliografia(args.chunks),
  ).slice(0, 8);
  const refsInternas = referenciasInternasCaso(args.chunks, 4);
  const escenario = escenarioCasoDocente(args.tema, conceptos);
  const referenciaBase =
    refsInternas[0] ?? 'Temario de la asignatura, referencia pendiente de localizar.';
  const fragmento = args.chunks[0] !== undefined ? extractoLiteral(args.chunks[0].texto, 260) : '';
  return [
    `# Caso docente: ${args.tema}`,
    '',
    '## Ficha del caso',
    '',
    `- Asignatura: ${args.asignaturaId}.`,
    `- Tema: ${args.tema}.`,
    '- Método: caso de discusión, sin solución única.',
    '- Duración sugerida: 45-60 minutos de trabajo y puesta en común.',
    `- Conceptos a activar: ${conceptos.slice(0, 6).join(', ') || args.tema}.`,
    '',
    '## Situación',
    '',
    `${escenario.organizacion} está revisando una decisión importante relacionada con ${conceptos[0] ?? args.tema}. El equipo directivo quiere aprovechar técnicas del tema para mejorar la calidad de sus decisiones, pero el contexto no es limpio: hay presión de tiempo, datos incompletos, restricciones legales, personas afectadas y métricas que pueden empujar en direcciones distintas.`,
    '',
    `${escenario.contexto} La propuesta inicial parece técnicamente atractiva porque permite ordenar alternativas, automatizar parte del análisis y justificar decisiones con criterios explícitos. Sin embargo, varias personas del equipo docente/técnico advierten que una solución formal puede dar una falsa sensación de objetividad si no se entiende bien qué representa cada variable, qué se deja fuera y qué tipo de error se considera aceptable.`,
    '',
    `El material del tema permite abrir la discusión desde una base común. Una referencia interna de partida es ${referenciaBase}. El fragmento que conviene proyectar al inicio es: "${fragmento || 'selecciona un fragmento del tema con definición, procedimiento o límite técnico'}". A partir de ahí, el caso no busca que el alumnado encuentre “la respuesta correcta”, sino que aprenda a separar problema, modelo, supuestos, evidencia y consecuencias.`,
    '',
    '## Evidencias para discutir',
    '',
    `- Evidencia del temario: ${refsInternas[0] ?? 'sin referencia localizada'}.`,
    `- Segunda evidencia interna: ${refsInternas[1] ?? refsInternas[0] ?? 'sin segunda referencia localizada'}.`,
    `- Lectura externa de apoyo: ${args.referencias[0]?.citaApa ?? 'referencia externa pendiente'}`,
    `- Riesgo docente: confundir una técnica del tema con una garantía automática de buena decisión.`,
    `- Tensión principal: rendimiento, interpretabilidad, responsabilidad y consecuencias para personas reales.`,
    '',
    '## Dilema',
    '',
    `${escenario.organizacion} debe decidir si adopta la propuesta, si la limita a un piloto controlado o si la rediseña antes de usarla. La decisión no depende solo de que la técnica “funcione”, sino de qué se entiende por funcionar: precisión, coste, equidad, explicabilidad, robustez, trazabilidad o aprendizaje del equipo. El alumnado debe argumentar qué información falta, qué supuestos aceptaría y qué condiciones mínimas exigiría antes de recomendar una actuación.`,
    '',
    '## Preguntas abiertas',
    '',
    `1. ¿Qué conceptos de ${args.tema} son imprescindibles para entender el caso y cuáles serían solo ruido técnico?`,
    '2. ¿Qué supuestos habría que declarar antes de aceptar el modelo o procedimiento propuesto?',
    '3. ¿Qué evidencia del temario permite defender una decisión prudente y qué evidencia externa la complementa?',
    '4. ¿Qué actores soportan el riesgo si la decisión sale mal y cómo debería cambiar eso el diseño de la solución?',
    '5. ¿Qué recomendarías: adoptar, pilotar, rediseñar o rechazar la propuesta? Justifica la respuesta sin plantearla como solución única.',
    '',
    '## Notas para el profesor',
    '',
    '- Empezar pidiendo al alumnado que separe hechos, supuestos y juicios de valor.',
    '- Obligar a que al menos una intervención cite PDF/Tema, página y párrafo/bloque.',
    '- Penalizar respuestas que conviertan el caso en una receta técnica sin analizar consecuencias.',
    '- Cerrar con dos respuestas razonables distintas para mostrar que el método del caso admite deliberación argumentada.',
    '',
    renderizarEvidenciasTemarioCaso(args.chunks, 5),
    '',
    renderizarReferenciasCaso(args.referencias),
    '',
    renderizarAuditoriaCaso({
      chunks: args.chunks,
      referencias: args.referencias,
      modelo: 'determinista',
      limiteSalida: 0,
      ...(args.motivoDegradado !== undefined ? { motivoDegradado: args.motivoDegradado } : {}),
      visible: args.incluirAuditoria ?? true,
    }),
  ].join('\n');
}

export function escenarioCasoDocente(
  _tema: string,
  conceptos: ReadonlyArray<string>,
): { organizacion: string; contexto: string } {
  const foco = conceptos[0] ?? 'el concepto central del tema';
  return {
    organizacion: 'Una institución pública o privada',
    contexto: `El equipo debe decidir cómo aplicar ${foco} a una situación real sin perder trazabilidad, responsabilidad ni criterio humano.`,
  };
}

export function contextoCasoDocente(chunks: ReadonlyArray<ChunkParaGeneracion>): string {
  return chunks
    .slice(0, 10)
    .map((chunk, indice) =>
      [
        `Fragmento ${String(indice + 1)}.`,
        `Referencia: ${referenciaExactaChunk(chunk)}.`,
        `Texto: ${extractoLiteral(chunk.texto, 700)}`,
      ].join('\n'),
    )
    .join('\n\n');
}

export function referenciasInternasCaso(
  chunks: ReadonlyArray<ChunkParaGeneracion>,
  max: number,
): ReadonlyArray<string> {
  const vistas = new Set<string>();
  const refs: string[] = [];
  for (const chunk of seleccionarChunksParaEvidencias(chunks, Math.max(max * 3, max))) {
    const ref = referenciaExactaChunk(chunk);
    if (vistas.has(ref)) continue;
    vistas.add(ref);
    refs.push(ref);
    if (refs.length >= max) break;
  }
  return refs;
}

export function renderizarEvidenciasTemarioCaso(
  chunks: ReadonlyArray<ChunkParaGeneracion>,
  max: number,
): string {
  const evidencias = seleccionarChunksEvidenciaCaso(chunks, max);
  if (evidencias.length === 0) {
    return [
      '## Evidencias verificables del temario',
      '',
      '- No se han localizado todavía referencias internas suficientes para este tema.',
    ].join('\n');
  }
  const lineas = ['## Evidencias verificables del temario', ''];
  evidencias.forEach((chunk, indice) => {
    const referencia = referenciaExactaChunk(chunk);
    const fragmento = extractoLiteral(chunk.texto, 240);
    lineas.push(`- **E${String(indice + 1)}.** ${referencia}. Fragmento de apoyo: "${fragmento}"`);
  });
  return lineas.join('\n');
}

export function seleccionarChunksEvidenciaCaso(
  chunks: ReadonlyArray<ChunkParaGeneracion>,
  max: number,
): ReadonlyArray<ChunkParaGeneracion> {
  const vistas = new Set<string>();
  const out: ChunkParaGeneracion[] = [];
  for (const chunk of seleccionarChunksParaEvidencias(chunks, Math.max(max * 3, max))) {
    const ref = referenciaExactaChunk(chunk);
    if (vistas.has(ref)) continue;
    vistas.add(ref);
    out.push(chunk);
    if (out.length >= max) break;
  }
  return out;
}

/**
 * Selección de chunks para EVIDENCIAS visibles del docente: excluye los
 * captions técnicos de figuras ("Zona visual: x=...") cuando hay texto
 * docente suficiente. Hallazgo de la auditoría de packs T7/T8: los
 * captions puntúan alto en temas con muchas figuras y acababan citados
 * como fragmento de apoyo (auditoría 2026-06).
 */
export function seleccionarChunksParaEvidencias(
  chunks: ReadonlyArray<ChunkParaGeneracion>,
  maxChunks: number,
): ReadonlyArray<ChunkParaGeneracion> {
  const sinCaptions = chunks.filter((c) => !esChunkCaptionFigura(c));
  const candidatos = sinCaptions.length >= 3 ? sinCaptions : chunks;
  return seleccionarChunksCasoDocente(candidatos, maxChunks);
}

export function seleccionarChunksCasoDocente<T extends { readonly texto: string }>(
  chunks: ReadonlyArray<T>,
  maxChunks: number,
): ReadonlyArray<T> {
  return seleccionarChunksGrafo(chunks, maxChunks);
}

export function renderizarReferenciasCaso(
  referencias: ReadonlyArray<ReferenciaCasoDocente>,
): string {
  const refs = referencias.slice(0, 5);
  return [
    '## Referencias APA 7',
    '',
    ...(refs.length > 0
      ? refs.map((ref, indice) => `${String(indice + 1)}. ${ref.citaApa}`)
      : [
          '1. El temario de este tema no contiene citas bibliográficas localizables; añade fuentes con teacher bibliografia si las necesitas.',
        ]),
  ].join('\n');
}

export function renderizarAuditoriaCaso(args: {
  readonly chunks: ReadonlyArray<ChunkParaGeneracion>;
  readonly referencias: ReadonlyArray<ReferenciaCasoDocente>;
  readonly modelo: string;
  readonly tokensEntrada?: number;
  readonly tokensSalida?: number;
  readonly limiteSalida: number;
  readonly motivoDegradado?: string;
  readonly visible?: boolean;
}): string {
  if (args.visible === false) return '';
  void args.modelo;
  return [
    '## Auditoría docente',
    '',
    ...(args.limiteSalida > 0
      ? [`- Límite de salida solicitado: ${String(args.limiteSalida)} tokens.`]
      : []),
    ...(args.tokensEntrada !== undefined || args.tokensSalida !== undefined
      ? [
          `- Tokens LLM: entrada ${String(args.tokensEntrada ?? 0)}, salida ${String(args.tokensSalida ?? 0)}.`,
        ]
      : []),
    ...(args.motivoDegradado !== undefined
      ? [`- Modo determinista activado: ${args.motivoDegradado}.`]
      : []),
    '- Referencias internas usadas:',
    ...referenciasInternasCaso(args.chunks, 5).map((ref) => `  - ${ref}.`),
    '- Referencias externas:',
    ...args.referencias
      .slice(0, 5)
      .map((ref) => `  - ${ref.tipo}: ${ref.verificacion}. ${ref.relevancia}`),
  ].join('\n');
}

export function contarPreguntasAbiertasCaso(markdown: string): number {
  const despuesTitulo = markdown.split(/\n##\s+Preguntas abiertas\b/iu)[1] ?? markdown;
  const bloque = despuesTitulo.split(/\n##\s+/u)[0] ?? despuesTitulo;
  const lineasConPregunta = bloque
    .split(/\r?\n/u)
    .filter((linea) => /^\s*(?:[-*]|\d+[.)])\s+/.test(linea))
    .filter((linea) => /[?¿]/u.test(linea)).length;
  if (lineasConPregunta > 0) return lineasConPregunta;
  // Fallback solo cuando no hay lista numerada: contar cierres infla
  // las preguntas compuestas ('¿...? ¿...?' en una línea contaba doble
  // y rechazaba casos correctos — ciclo E2E Procesos 2026-06).
  return bloque.match(/\?/gu)?.length ?? 0;
}

export async function chatCasoConTimeout(
  driver: DriverLLM,
  args: ChatArgs,
  timeoutMs: number,
): Promise<RespuestaLLM> {
  if (timeoutMs <= 0) throw new Error(`Timeout generando caso tras ${String(timeoutMs)} ms`);
  const abortController = new AbortController();
  let timeout: ReturnType<typeof setTimeout> | undefined;
  const llamada = driver.chat({ ...args, señalAbort: abortController.signal });
  const limite = new Promise<never>((_resolve, reject) => {
    timeout = setTimeout(() => {
      abortController.abort();
      reject(new Error(`Timeout generando caso tras ${String(timeoutMs)} ms`));
    }, timeoutMs);
  });
  if (typeof timeout === 'object' && timeout !== null && 'unref' in timeout) timeout.unref();
  try {
    return await Promise.race([llamada, limite]);
  } finally {
    if (timeout !== undefined) clearTimeout(timeout);
  }
}

type TipoArtefactoTema =
  | 'introductor-tema'
  | 'diapositivas'
  | 'ficha-actividad'
  | 'preguntas-dinamizar'
  | 'simulador'
  | 'errores-frecuentes'
  | 'ejemplos-contraejemplos'
  | 'ticket-salida'
  | 'banco-analogias'
  | 'matriz-competencias';

export interface EspecificacionArtefactoTema {
  readonly tipo: TipoArtefactoTema;
  readonly titulo: string;
  readonly etiqueta: string;
  readonly nombreArchivo: string;
  readonly subtituloHtml: string;
  readonly instrucciones: ReadonlyArray<string>;
  readonly estructura: ReadonlyArray<string>;
}

export const ESPEC_INTRODUCTOR_TEMA: EspecificacionArtefactoTema = {
  tipo: 'introductor-tema',
  titulo: 'Introductor al tema',
  etiqueta: 'introductor al tema',
  nombreArchivo: 'introductor-tema',
  subtituloHtml: 'Introducción previa al tema con caso cotidiano y lecturas de autoridad.',
  instrucciones: [
    'Crea un artefacto breve para leer antes de empezar el tema.',
    'Explica de qué va el tema con lenguaje claro, universitario y no infantil.',
    'La sección “Por qué importa hoy” debe ser profunda: 3-5 párrafos o una combinación de párrafos y bullets, con impacto actual, decisiones reales, riesgos, consecuencias y preguntas que abren pensamiento.',
    'No escribas un “importa porque se usa mucho”; concreta qué cambia en la vida profesional, social o académica cuando este tema se entiende bien o se aplica mal.',
    'Incluye un caso práctico cercano al día a día del alumnado: universidad, móvil, salud, banco, transporte, comercio, trabajo o servicios digitales.',
    'El caso debe explicar situación, decisión, datos observables, consecuencia y pregunta crítica.',
    'Incluye entre 1 y 5 lecturas para profundizar.',
    'Usa solo lecturas sugeridas por teacher o referencias externas disponibles; no inventes URLs, DOIs, autores ni títulos.',
    'Cada lectura debe decir por qué es una fuente fiable y para qué sirve leerla.',
  ],
  estructura: [
    '## De qué va este tema',
    '## Por qué importa hoy',
    '## Caso práctico del día a día',
    '## Qué deberías observar mientras estudias',
    '## Lecturas para profundizar',
  ],
};

export const ESPEC_DIAPOSITIVAS: EspecificacionArtefactoTema = {
  tipo: 'diapositivas',
  titulo: 'Diapositivas de clase',
  etiqueta: 'diapositivas',
  nombreArchivo: 'diapositivas',
  subtituloHtml: 'Diapositivas docentes renderizadas para revisión en navegador.',
  instrucciones: [
    'Crea una secuencia de 10-12 diapositivas para impartir el tema en clase.',
    'Cada diapositiva debe tener título, idea principal, 2-4 bullets y una nota breve para el docente.',
    'Incluye ejemplos y casos cercanos al día a día del alumnado universitario, no solo ejemplos genéricos.',
    'Al menos 4 diapositivas deben incluir un bloque marcado como “Caso cercano”, “Ejemplo cotidiano” o “Situación de aula”.',
    'Los casos deben sonar actuales y reconocibles: banco, móvil, universidad, hospital, transporte, comercio, redes sociales, trabajo o servicios digitales.',
    'Cada caso debe decir qué decide alguien, qué datos mira, qué consecuencia tiene y qué duda crítica debería hacerse el alumno.',
    'Si el temario contiene fórmulas, tablas, pseudocódigo, algoritmos, figuras, diagramas o esquemas, incorpóralos como recursos de diapositiva.',
    'Las fórmulas deben incluir significado de variables y uso docente; las tablas deben ser Markdown; los procesos pueden ir como pasos o pseudocódigo.',
    'La última diapositiva debe ser un esquema de síntesis del tema, preferiblemente en Mermaid si encaja.',
    'Evita tono de marketing y evita diapositivas decorativas sin contenido docente.',
  ],
  estructura: [
    '## Objetivo de la sesión',
    '## Diapositiva 1',
    '## Diapositiva 2',
    '## Diapositiva 3',
    '## Diapositiva 4',
    '## Diapositiva 5',
    '## Diapositiva 6',
    '## Diapositiva 7',
    '## Diapositiva 8',
    '## Diapositiva final. Esquema de síntesis',
    '## Cierre',
  ],
};

export const ESPEC_FICHA_ACTIVIDAD: EspecificacionArtefactoTema = {
  tipo: 'ficha-actividad',
  titulo: 'Ficha de actividad para alumnado',
  etiqueta: 'ficha de actividad',
  nombreArchivo: 'ficha-actividad',
  subtituloHtml: 'Ficha breve de actividad para entregar al alumnado.',
  instrucciones: [
    'Crea una ficha corta para el alumnado, más ligera que un laboratorio.',
    'Debe caber conceptualmente en una página: qué hay que hacer, cómo, con qué entregable y cómo se evalúa.',
    'Usa lenguaje directo para estudiantes universitarios; no escribas una guía para el profesor.',
    'Incluye un ejemplo cotidiano o profesional actual conectado con el tema.',
    'La ficha debe ser autocontenida: si la actividad necesita datos, casos, tabla, roles, fragmentos o materiales, inclúyelos inline.',
    'No escribas “se proporciona una tabla”, “el docente dará los datos” ni referencias a materiales externos ausentes.',
  ],
  estructura: [
    '## Propósito',
    '## Contexto breve',
    '## Materiales incluidos',
    '## Instrucciones para el alumnado',
    '## Entregable',
    '## Criterios de evaluación',
    '## Tiempo sugerido',
  ],
};

export const ESPEC_PREGUNTAS_DINAMIZAR: EspecificacionArtefactoTema = {
  tipo: 'preguntas-dinamizar',
  titulo: 'Preguntas para dinamizar la clase',
  etiqueta: 'preguntas de dinamización',
  nombreArchivo: 'preguntas-dinamizar',
  subtituloHtml: 'Preguntas de aula para activar conversación y comprobar comprensión.',
  instrucciones: [
    'Crea preguntas del profesor al alumnado para dinamizar la clase sobre el temario.',
    'Deben sonar naturales: “¿Alguien me diría para qué sirve esto en un caso real?”.',
    'Siempre en plano actual: ejemplos de calle, industria, universidad, servicios digitales o decisiones cotidianas.',
    'Organiza por inicio, durante la explicación, aplicación y cierre.',
    'No son preguntas de examen: buscan conversación, diagnóstico de comprensión y participación.',
  ],
  estructura: [
    '## Cómo usarlas en clase',
    '## Arranque',
    '## Durante la explicación',
    '## Aplicación actual',
    '## Cierre',
  ],
};

export const ESPEC_SIMULADOR: EspecificacionArtefactoTema = {
  tipo: 'simulador',
  titulo: 'Simulador de comprensión',
  etiqueta: 'simulador',
  nombreArchivo: 'simulador',
  subtituloHtml: 'Simulador de 10 preguntas que el alumnado debería saber contestar tras el tema.',
  instrucciones: [
    'Crea exactamente 10 preguntas que una persona debería saber contestar después de estudiar el tema.',
    'Escribe las 10 preguntas como lista numerada del 1 al 10 ("1." a "10."), una pregunta por número, dentro de la sección "## 10 preguntas que deberías saber contestar".',
    'No lo llames examen. Es un simulador de comprensión y repaso.',
    'Mezcla definición, aplicación, comparación, razonamiento y detección de errores.',
    'Añade guía breve de respuesta esperada y referencia al temario para cada pregunta.',
  ],
  estructura: [
    '## Cómo usar este simulador',
    '## 10 preguntas que deberías saber contestar',
    '## Guía de respuesta esperada',
    '## Criterios de autoevaluación',
  ],
};

export const ESPEC_ERRORES_FRECUENTES: EspecificacionArtefactoTema = {
  tipo: 'errores-frecuentes',
  titulo: 'Errores frecuentes y malentendidos',
  etiqueta: 'errores frecuentes',
  nombreArchivo: 'errores-frecuentes',
  subtituloHtml: 'Errores frecuentes, señales de detección y correcciones docentes.',
  instrucciones: [
    'Crea un artefacto para el profesor con errores frecuentes del alumnado sobre el tema.',
    'Incluye malentendido, cómo detectarlo, explicación correctiva, ejemplo breve y referencia al temario.',
    'Prioriza errores conceptuales, errores de aplicación y confusiones de vocabulario.',
    'Debe ayudar a corregir en clase, tutoría o evaluación.',
  ],
  estructura: [
    '## Uso docente',
    '## Errores frecuentes',
    '## Señales de alerta en respuestas del alumnado',
    '## Intervenciones rápidas del profesor',
  ],
};

export const ESPEC_EJEMPLOS_CONTRAEJEMPLOS: EspecificacionArtefactoTema = {
  tipo: 'ejemplos-contraejemplos',
  titulo: 'Banco de ejemplos y contraejemplos',
  etiqueta: 'banco de ejemplos y contraejemplos',
  nombreArchivo: 'ejemplos-contraejemplos',
  subtituloHtml: 'Ejemplos correctos, contraejemplos y casos límite para enseñar el tema.',
  instrucciones: [
    'Crea un banco docente de ejemplos, contraejemplos y casos límite por concepto importante.',
    'Para cada concepto incluye ejemplo correcto, contraejemplo, caso límite, por qué confunde y pregunta de comprobación.',
    'Los ejemplos deben ser universitarios, actuales y cercanos al alumnado, sin infantilizar.',
    'Debe ayudar a explicar en clase, corregir respuestas y detectar comprensión superficial.',
    'No inventes páginas ni citas: usa referencias internas genéricas E1/E2 si necesitas aludir al temario.',
  ],
  estructura: [
    '## Cómo usar este banco',
    '## Ejemplos y contraejemplos por concepto',
    '## Casos límite',
    '## Preguntas de comprobación',
    '## Criterios de corrección',
  ],
};

export const ESPEC_TICKET_SALIDA: EspecificacionArtefactoTema = {
  tipo: 'ticket-salida',
  titulo: 'Ticket de salida',
  etiqueta: 'ticket de salida',
  nombreArchivo: 'ticket-salida',
  subtituloHtml: 'Preguntas rápidas de cierre para comprobar comprensión al final de clase.',
  instrucciones: [
    'Crea un ticket de salida para los últimos 5-10 minutos de clase.',
    'Incluye entre 3 y 5 preguntas breves, con objetivo, respuesta esperada, señal OK/KO e intervención rápida.',
    'Debe permitir al profesor decidir si avanzar, repasar o proponer refuerzo.',
    'Las preguntas no son un examen largo: son diagnóstico rápido, verificable y accionable.',
    'Incluye una forma de lectura docente en 2-3 minutos.',
  ],
  estructura: [
    '## Cuándo usarlo',
    '## Ticket para el alumnado',
    '## Qué debería responder una buena entrega',
    '## Lectura docente rápida',
    '## Siguiente acción según resultados',
  ],
};

export const ESPEC_BANCO_ANALOGIAS: EspecificacionArtefactoTema = {
  tipo: 'banco-analogias',
  titulo: 'Banco de analogías docentes',
  etiqueta: 'banco de analogías',
  nombreArchivo: 'banco-analogias',
  subtituloHtml: 'Analogías útiles, analogías peligrosas y límites de uso para explicar conceptos.',
  instrucciones: [
    'Crea analogías docentes para conceptos abstractos o difíciles del tema.',
    'Cada analogía debe decir qué ilumina, qué NO debe extrapolarse y cómo usarla en clase.',
    'Incluye también analogías peligrosas o incompletas para evitar deformar el concepto.',
    'Las analogías deben ser cercanas al día a día universitario, profesional o social.',
    'Debe servir al profesor para explicar sin simplificar en exceso.',
  ],
  estructura: [
    '## Cómo usar las analogías',
    '## Analogías recomendadas',
    '## Analogías peligrosas o incompletas',
    '## Límites que debe explicitar el docente',
    '## Preguntas para comprobar que no se ha deformado el concepto',
  ],
};

export const ESPEC_MATRIZ_COMPETENCIAS: EspecificacionArtefactoTema = {
  tipo: 'matriz-competencias',
  titulo: 'Matriz de competencias',
  etiqueta: 'matriz de competencias',
  nombreArchivo: 'matriz-competencias',
  subtituloHtml:
    'Alineación entre resultados de aprendizaje, actividades, evidencias y evaluación.',
  instrucciones: [
    'Crea una matriz docente para planificar y auditar el tema.',
    'Relaciona resultado de aprendizaje, concepto, actividad, evidencia observable, criterio de evaluación, instrumento y nivel.',
    'Los criterios deben ser observables y evaluables, no opiniones vagas.',
    'Incluye mínimos exigibles, evidencias de logro y riesgos de cobertura.',
    'Debe ayudar a revisar si lo enseñado, lo practicado y lo evaluado están alineados.',
  ],
  estructura: [
    '## Uso de la matriz',
    '## Matriz de competencias del tema',
    '## Evidencias observables',
    '## Alineación con evaluación',
    '## Huecos o riesgos de cobertura',
  ],
};

export async function generarIntroductorTemaReal(
  args: Readonly<Record<string, unknown>>,
): Promise<ResumenEjecucion> {
  return generarArtefactoTemaReal(args, ESPEC_INTRODUCTOR_TEMA);
}

export async function generarDiapositivasReal(
  args: Readonly<Record<string, unknown>>,
): Promise<ResumenEjecucion> {
  return generarArtefactoTemaReal(args, ESPEC_DIAPOSITIVAS);
}

export async function generarFichaActividadReal(
  args: Readonly<Record<string, unknown>>,
): Promise<ResumenEjecucion> {
  return generarArtefactoTemaReal(args, ESPEC_FICHA_ACTIVIDAD);
}

export async function generarPreguntasDinamizarReal(
  args: Readonly<Record<string, unknown>>,
): Promise<ResumenEjecucion> {
  return generarArtefactoTemaReal(args, ESPEC_PREGUNTAS_DINAMIZAR);
}

export async function generarSimuladorReal(
  args: Readonly<Record<string, unknown>>,
): Promise<ResumenEjecucion> {
  return generarArtefactoTemaReal(args, ESPEC_SIMULADOR);
}

export async function generarErroresFrecuentesReal(
  args: Readonly<Record<string, unknown>>,
): Promise<ResumenEjecucion> {
  return generarArtefactoTemaReal(args, ESPEC_ERRORES_FRECUENTES);
}

export async function generarEjemplosContraejemplosReal(
  args: Readonly<Record<string, unknown>>,
): Promise<ResumenEjecucion> {
  return generarArtefactoTemaReal(args, ESPEC_EJEMPLOS_CONTRAEJEMPLOS);
}

export async function generarTicketSalidaReal(
  args: Readonly<Record<string, unknown>>,
): Promise<ResumenEjecucion> {
  return generarArtefactoTemaReal(args, ESPEC_TICKET_SALIDA);
}

export async function generarBancoAnalogiasReal(
  args: Readonly<Record<string, unknown>>,
): Promise<ResumenEjecucion> {
  return generarArtefactoTemaReal(args, ESPEC_BANCO_ANALOGIAS);
}

export async function generarMatrizCompetenciasReal(
  args: Readonly<Record<string, unknown>>,
): Promise<ResumenEjecucion> {
  return generarArtefactoTemaReal(args, ESPEC_MATRIZ_COMPETENCIAS);
}

export async function generarArtefactoTemaReal(
  args: Readonly<Record<string, unknown>>,
  spec: EspecificacionArtefactoTema,
): Promise<ResumenEjecucion> {
  const cwd = resolve(leerString(args, 'baseDir') ?? process.cwd());
  const tema = leerString(args, 'tema') ?? '';
  const asignaturaId = resolverAsignaturaId(args, cwd);
  const chunksTema = filtrarChunksPorTema(
    await cargarChunksAsignatura(asignaturaId, { cwd }),
    tema,
  );
  const chunks = seleccionarChunksParaEvidencias(chunksTema, 28);
  const maxTokensSalida = leerNumero(args, 'maxTokensSalida') ?? 65_536;
  const timeoutMs = leerNumero(args, 'timeoutMs') ?? 180_000;
  const idiomaSalida = leerIdiomaSalidaEjecucion(args);
  const incluirAuditoria = leerAuditoriaDocenteVisibleCurso(cwd);
  console.error(`[progreso] ${spec.etiqueta} ${tema}`);
  return conStore(
    asignaturaId,
    async (ctx) => {
      aplicarMigracion007(ctx.store);
      const referencias = await seleccionarReferenciasCasoDocente(ctx.store, tema, chunks);
      const md = await conFallbackMaterial(
        async () => {
          const llm = crearDriverLlmDesdePerfil({ rutaPerfil: obtenerRutaPerfil() });
          return conProgresoMaterial(
            `${spec.etiqueta} ${tema}`,
            generarArtefactoTemaConLlm({
              spec,
              tema,
              asignaturaId,
              chunks,
              referencias,
              driver: llm.driver,
              modelo: llm.modelo,
              idiomaSalida,
              maxTokensSalida,
              timeoutMs,
              incluirAuditoria,
            }),
          );
        },
        (motivo) =>
          generarArtefactoTemaDeterminista({
            spec,
            tema,
            asignaturaId,
            chunks,
            referencias,
            idiomaSalida,
            motivoDegradado: motivoDegradadoArtefactoTema(spec, motivo),
            incluirAuditoria,
          }),
        opcionesFallback(args, spec.etiqueta),
      );
      return materialGenerado(md, args, `${spec.nombreArchivo}-${slugArchivo(tema)}.md`, {
        indiceHtml: true,
        subtituloHtml: spec.subtituloHtml,
      });
    },
    cwd,
  );
}

export function motivoDegradadoArtefactoTema(
  spec: EspecificacionArtefactoTema,
  motivo: string,
): string {
  if (spec.tipo === 'introductor-tema' && /lecturas/iu.test(motivo)) {
    return 'El proveedor LLM propuso lecturas fuera del rango permitido 1-5; teacher usó una versión determinista con fuentes de autoridad verificadas';
  }
  return motivo;
}

export async function generarArtefactoTemaConLlm(args: {
  readonly spec: EspecificacionArtefactoTema;
  readonly tema: string;
  readonly asignaturaId: string;
  readonly chunks: ReadonlyArray<ChunkParaGeneracion>;
  readonly referencias: ReadonlyArray<ReferenciaCasoDocente>;
  readonly driver: DriverLLM;
  readonly modelo: string;
  readonly idiomaSalida: IdiomaSalida;
  readonly maxTokensSalida: number;
  readonly timeoutMs: number;
  readonly incluirAuditoria?: boolean;
}): Promise<string> {
  const conceptos = depurarConceptosCasoDocente(
    args.tema,
    args.chunks,
    extraerConceptosBibliografia(args.chunks),
  ).slice(0, 12);
  const elementosTecnicos = detectarElementosTecnicosTema(args.chunks);
  const lecturasAutoridad =
    args.spec.tipo === 'introductor-tema'
      ? seleccionarLecturasAutoridadTema(args.tema, args.chunks, args.referencias)
      : [];
  const construirChat = (correccion?: string) => ({
    modelo: args.modelo,
    temperatura: temperaturaArtefacto(args.spec.tipo),
    maxTokens: args.maxTokensSalida,
    mensajes: [
      {
        rol: 'system' as const,
        contenido:
          'Eres un profesor universitario experto en diseño didáctico. Escribes de forma clara, actual y útil. No inventas citas, URLs, DOIs, páginas ni referencias. No usas ids técnicos de chunk. No asumes que la asignatura sea de IA ni de ninguna materia concreta: adaptas ejemplos, casos y vocabulario solo al temario aportado. ' +
          instruccionIdiomaSalida(args.idiomaSalida),
      },
      {
        rol: 'user' as const,
        contenido: [
          ...(correccion !== undefined
            ? [
                `CORRECCIÓN OBLIGATORIA: tu respuesta anterior se rechazó porque ${correccion} Corrige ese defecto manteniendo el resto de requisitos.`,
                '',
              ]
            : []),
          `Crea el artefacto "${args.spec.titulo}" para "${args.tema}" de la asignatura "${args.asignaturaId}".`,
          instruccionIdiomaSalida(args.idiomaSalida),
          '',
          'Instrucciones específicas:',
          ...args.spec.instrucciones.map((linea) => `- ${linea}`),
          '',
          seccionCriteriosCalidad(args.spec.tipo),
          '',
          'Estructura obligatoria:',
          `# ${args.spec.titulo}: ${args.tema}`,
          ...args.spec.estructura,
          '',
          'Reglas de formato:',
          '- Si incluyes tablas Markdown, todas las filas deben tener exactamente el mismo número de columnas que la cabecera.',
          '- Si entrecomillas texto del temario, copia el texto exacto del contexto; para resumir, hazlo sin comillas.',
          '',
          'Reglas de trazabilidad:',
          '- No escribas ids técnicos de chunk.',
          '- No escribas citas internas completas en el cuerpo; usa "evidencia del tema" o "E1/E2/..." si necesitas aludir al temario.',
          '- No escribas páginas sueltas como "Tema N, p. 15" dentro del cuerpo.',
          '- Teacher añadirá al final PDF/Tema, página, párrafo/bloque, referencias APA y auditoría.',
          '- No añadas una sección de referencias APA ni auditoría.',
          '',
          `Conceptos sugeridos: ${conceptos.join(', ') || args.tema}.`,
          '',
          'Elementos técnicos detectados en el temario:',
          renderizarElementosTecnicosPrompt(elementosTecnicos),
          '',
          ...(args.spec.tipo === 'introductor-tema'
            ? [
                'Lecturas de autoridad permitidas para "Lecturas para profundizar":',
                renderizarLecturasAutoridadPrompt(lecturasAutoridad),
                '',
                'Reglas adicionales para lecturas:',
                '- Incluye entre 1 y 5 lecturas como máximo. Si tienes más candidatas, elige solo las 5 mejores: una respuesta con 6 o más lecturas se rechaza.',
                '- Escribe la sección como una tabla Markdown de máximo 5 filas de contenido.',
                '- No uses ninguna URL que no aparezca en la lista anterior.',
                '- Si una lectura no tiene URL verificada, cítala sin enlace.',
                '- Si eliges una referencia APA como lectura, cuenta dentro de esas 1-5 lecturas; no añadas otra lista aparte.',
                '',
              ]
            : []),
          'Referencias APA disponibles. Puedes mencionarlas por autor/año, sin inventar otras:',
          args.referencias.map((ref, i) => `${String(i + 1)}. ${ref.citaApa}`).join('\n'),
          '',
          'Contexto del temario:',
          contextoCasoDocente(args.chunks),
        ].join('\n'),
      },
    ],
  });
  // Reintento correctivo único (backlog auditoría 2026-06): los excesos
  // sobre los límites cuantitativos del spec (lecturas, preguntas) se
  // corrigen con el motivo antes de degradar al determinista.
  let respuesta = await chatMaterialDocenteConTimeout(
    args.driver,
    construirChat(),
    args.timeoutMs,
    args.spec.etiqueta,
  );
  let textoTrazable = sanearReferenciasInternasArtefactoTema(respuesta.texto, 5);
  try {
    validarArtefactoTemaLlm(args.spec, textoTrazable, 5, elementosTecnicos, lecturasAutoridad);
  } catch (e: unknown) {
    const motivo = e instanceof Error ? e.message : String(e);
    console.error(`[aviso] ${args.spec.etiqueta} rechazado (${motivo}); reintento con corrección.`);
    respuesta = await chatMaterialDocenteConTimeout(
      args.driver,
      construirChat(motivo),
      args.timeoutMs,
      args.spec.etiqueta,
    );
    textoTrazable = sanearReferenciasInternasArtefactoTema(respuesta.texto, 5);
    validarArtefactoTemaLlm(args.spec, textoTrazable, 5, elementosTecnicos, lecturasAutoridad);
  }
  registrarTelemetriaMaterial({
    tokensEntrada: respuesta.tokensEntrada ?? 0,
    tokensSalida: respuesta.tokensSalida ?? 0,
    modelo: respuesta.modeloUsado ?? args.modelo,
    generadoEn: new Date().toISOString(),
    linaje: linajeDesdeChunks(args.chunks),
  });
  return evaluarYAnotarCalidad({
    tipo: args.spec.tipo,
    markdown: normalizarArtefactoTemaLlm({
      spec: args.spec,
      tema: args.tema,
      chunks: args.chunks,
      referencias: args.referencias,
      texto: textoTrazable,
      modelo: respuesta.modeloUsado ?? args.modelo,
      ...(respuesta.tokensEntrada !== undefined ? { tokensEntrada: respuesta.tokensEntrada } : {}),
      ...(respuesta.tokensSalida !== undefined ? { tokensSalida: respuesta.tokensSalida } : {}),
      limiteSalida: args.maxTokensSalida,
      incluirAuditoria: args.incluirAuditoria ?? true,
    }),
    driver: args.driver,
    modelo: args.modelo,
    timeoutMs: args.timeoutMs,
  });
}

export function sanearReferenciasInternasArtefactoTema(
  markdown: string,
  maxEvidencias: number,
): string {
  return markdown
    .replace(/\bE(\d+)\b/giu, (match, numero: string) =>
      Number(numero) > maxEvidencias ? 'evidencia del tema' : match,
    )
    .replace(/\bFragmento\s+(\d+)\b/giu, (_match, numero: string) => {
      const indice = Number(numero);
      return indice > maxEvidencias ? 'evidencia del tema' : `E${String(indice)}`;
    })
    .replace(/\s*\((?:Tema\s+\d+[^)]{0,80}\bp\.\s*\d+[^)]*)\)/giu, '')
    .replace(/\bTema\s+\d+[^.\n]{0,60}\bp\.\s*\d+/giu, 'evidencia del tema');
}

export interface ElementosTecnicosTema {
  readonly formulas: boolean;
  readonly tablas: boolean;
  readonly esquemas: boolean;
  readonly figuras: boolean;
  readonly algoritmos: boolean;
}

export function detectarElementosTecnicosTema(
  chunks: ReadonlyArray<ChunkParaGeneracion>,
): ElementosTecnicosTema {
  const texto = chunks.map((chunk) => chunk.texto).join('\n');
  return {
    formulas:
      /(?:\\frac|\\sum|\\sqrt|\\log|\\arg|max|min|\$[^$]{2,}\$|[A-Za-z]\([^)]*\)\s*=|[A-Za-z]\s*=\s*[^,\n]{1,60}[+\-*/^])/u.test(
        texto,
      ),
    tablas: /(?:\n\|[^|\n]+\|[^|\n]+\||\btabla\s+\d+|\bcolumnas?\b|\bfilas?\b)/iu.test(texto),
    esquemas: /\b(?:esquema|diagrama|grafo|mapa|arquitectura|flujo|pipeline|árbol)\b/iu.test(texto),
    figuras: /\b(?:figura|imagen|gráfica|gráfico|curva|histograma|captura)\b/iu.test(texto),
    algoritmos:
      /\b(?:algoritmo|pseudocódigo|procedimiento|iteración|paso\s+\d+|heurística)\b/iu.test(texto),
  };
}

export function renderizarElementosTecnicosPrompt(elementos: ElementosTecnicosTema): string {
  const lineas = [
    elementos.formulas
      ? '- Fórmulas detectadas: incluye al menos una fórmula clave con significado de variables y uso en clase.'
      : '- Fórmulas no detectadas de forma clara: no inventes fórmulas si el tema no las necesita.',
    elementos.tablas
      ? '- Tablas o datos detectados: incluye al menos una tabla Markdown útil para comparar, calcular o decidir.'
      : '- Tablas no detectadas de forma clara: usa tabla solo si ayuda didácticamente.',
    elementos.algoritmos
      ? '- Algoritmos/procedimientos detectados: incluye pasos, pseudocódigo o flujo de decisión.'
      : '- Algoritmos no detectados de forma clara.',
    elementos.figuras
      ? '- Figuras/gráficas detectadas: describe qué debe verse en la diapositiva y cómo usarlo en clase.'
      : '- Figuras no detectadas de forma clara.',
    elementos.esquemas
      ? '- Esquemas/diagramas detectados: cierra con un esquema de síntesis conectando conceptos.'
      : '- Aunque no se detecten esquemas, la última diapositiva debe sintetizar el tema visualmente.',
  ];
  return lineas.join('\n');
}

export function temperaturaArtefacto(tipo: TipoArtefactoTema): number {
  if (tipo === 'diapositivas' || tipo === 'preguntas-dinamizar' || tipo === 'banco-analogias')
    return 0.45;
  if (tipo === 'simulador' || tipo === 'ticket-salida') return 0.25;
  return 0.35;
}

export function validarArtefactoTemaLlm(
  spec: EspecificacionArtefactoTema,
  markdown: string,
  maxEvidencias: number,
  elementosTecnicos: ElementosTecnicosTema,
  lecturasAutoridad: ReadonlyArray<LecturaAutoridadTema> = [],
): void {
  if (/src_[a-f0-9]|chunk|c\d{4,}/iu.test(markdown)) {
    throw new Error(`El artefacto ${spec.etiqueta} muestra ids técnicos de chunk.`);
  }
  if (/[\u3400-\u9FFF]/u.test(markdown)) {
    throw new Error(`El artefacto ${spec.etiqueta} contiene caracteres CJK ajenos al español.`);
  }
  if (/\bTema\s+\d+[^.\n]{0,60}\bp\.\s*\d+/iu.test(markdown)) {
    throw new Error(
      `El artefacto ${spec.etiqueta} añade páginas internas no verificadas dentro del cuerpo.`,
    );
  }
  // Tablas con columnas inconsistentes: el verificador posterior las
  // marcaría KO; detectarlas aquí dispara el reintento correctivo con el
  // motivo concreto (auditoría de proveedores 2026-06: qwen3.6 mezclaba
  // cabecera de 7 columnas con cuerpo de 6 en la matriz).
  const motivoTabla = motivoTablaInconsistente(markdown);
  if (motivoTabla !== undefined) {
    throw new Error(`El artefacto ${spec.etiqueta} ${motivoTabla}`);
  }
  for (const match of markdown.matchAll(/\bE(\d+)\b/giu)) {
    const numero = Number(match[1]);
    if (numero > maxEvidencias) {
      throw new Error(
        `El artefacto ${spec.etiqueta} cita E${String(numero)}, pero solo hay E1-E${String(maxEvidencias)}.`,
      );
    }
  }
  if (spec.tipo === 'introductor-tema') {
    const secciones = [
      /##\s+De qué va este tema\b/iu,
      /##\s+Por qué importa hoy\b/iu,
      /##\s+Caso práctico del día a día\b/iu,
      /##\s+Lecturas para profundizar\b/iu,
    ];
    if (!secciones.every((patron) => patron.test(markdown))) {
      throw new Error('El introductor al tema no incluye todas las secciones obligatorias.');
    }
    const seccionImportancia = extraerSeccionMarkdown(markdown, 'Por qué importa hoy');
    if (contarPalabras(seccionImportancia) < 130) {
      throw new Error('La sección “Por qué importa hoy” es demasiado superficial.');
    }
    const totalLecturas = contarLecturasIntroductor(markdown);
    if (totalLecturas < 1 || totalLecturas > 5) {
      throw new Error(
        `El introductor debe incluir entre 1 y 5 lecturas; devolvió ${String(totalLecturas)}.`,
      );
    }
    const permitidas = urlsPermitidasLecturas(lecturasAutoridad);
    const urlsNoPermitidas = extraerUrlsMarkdown(markdown).filter((url) => !permitidas.has(url));
    if (urlsNoPermitidas.length > 0) {
      throw new Error(
        `El introductor incluye URLs no verificadas: ${urlsNoPermitidas.join(', ')}.`,
      );
    }
  }
  if (spec.tipo === 'diapositivas') {
    const total = contarEncabezados(markdown, /^##\s+Diapositiva\b/imu);
    if (total < 8) throw new Error(`Diapositivas insuficientes: ${String(total)}.`);
    if (!/##\s+Diapositiva\s+final\b/iu.test(markdown)) {
      throw new Error('Las diapositivas no incluyen una diapositiva final de esquema.');
    }
    if (
      requiereRecursoTecnicoDiapositivas(elementosTecnicos) &&
      !contieneRecursoTecnico(markdown)
    ) {
      throw new Error('Las diapositivas no incorporan fórmulas, tablas, pseudocódigo o esquemas.');
    }
    const casosCercanos = contarCasosCercanosDiapositivas(markdown);
    if (casosCercanos < 4) {
      throw new Error(`Las diapositivas incluyen pocos casos cercanos: ${String(casosCercanos)}.`);
    }
  }
  if (spec.tipo === 'preguntas-dinamizar') {
    const total = contarPreguntasMarkdown(markdown);
    if (total < 10) throw new Error(`Preguntas de dinamización insuficientes: ${String(total)}.`);
  }
  if (spec.tipo === 'simulador') {
    const total = contarPreguntasSimulador(markdown);
    if (total !== 10)
      throw new Error(`El simulador debe incluir 10 preguntas; devolvió ${String(total)}.`);
  }
  if (spec.tipo === 'errores-frecuentes') {
    const total = contarItemsErrores(markdown);
    if (total < 8) throw new Error(`Errores frecuentes insuficientes: ${String(total)}.`);
  }
}

export function requiereRecursoTecnicoDiapositivas(elementos: ElementosTecnicosTema): boolean {
  return (
    elementos.formulas ||
    elementos.tablas ||
    elementos.esquemas ||
    elementos.figuras ||
    elementos.algoritmos
  );
}

export function contieneRecursoTecnico(markdown: string): boolean {
  return (
    /```(?:mermaid|text|pseudo|python|r|sql)?[\s\S]+?```/iu.test(markdown) ||
    /\n\|[^|\n]+\|[^|\n]+\|\n\|[-:|\s]+\|/u.test(markdown) ||
    /\$[^$\n]{2,}\$/u.test(markdown) ||
    /\\(?:frac|sum|sqrt|log|arg|max|min)\b/u.test(markdown) ||
    /\b(?:fórmula|tabla|pseudocódigo|diagrama|esquema|mermaid|algoritmo)\b/iu.test(markdown)
  );
}

export function contarCasosCercanosDiapositivas(markdown: string): number {
  const coincidencias = markdown.match(
    /\b(?:Caso cercano|Ejemplo cotidiano|Situación de aula|Caso de aula|Microcaso)\b/giu,
  );
  return coincidencias?.length ?? 0;
}

export function normalizarArtefactoTemaLlm(args: {
  readonly spec: EspecificacionArtefactoTema;
  readonly tema: string;
  readonly chunks: ReadonlyArray<ChunkParaGeneracion>;
  readonly referencias: ReadonlyArray<ReferenciaCasoDocente>;
  readonly texto: string;
  readonly modelo: string;
  readonly tokensEntrada?: number;
  readonly tokensSalida?: number;
  readonly limiteSalida: number;
  readonly incluirAuditoria?: boolean;
}): string {
  const cuerpo = sanearCitasInternasCaso(quitarSeccionesFinalesDocentes(args.texto))
    .replace(/^#\s+.*$/mu, `# ${args.spec.titulo}: ${args.tema}`)
    .trim();
  return [
    cuerpo.startsWith('# ') ? cuerpo : `# ${args.spec.titulo}: ${args.tema}\n\n${cuerpo}`,
    '',
    renderizarEvidenciasTemarioCaso(args.chunks, 5),
    '',
    renderizarReferenciasCaso(args.referencias),
    '',
    renderizarAuditoriaCaso({
      chunks: args.chunks,
      referencias: args.referencias,
      modelo: args.modelo,
      ...(args.tokensEntrada !== undefined ? { tokensEntrada: args.tokensEntrada } : {}),
      ...(args.tokensSalida !== undefined ? { tokensSalida: args.tokensSalida } : {}),
      limiteSalida: args.limiteSalida,
      visible: args.incluirAuditoria ?? true,
    }),
  ].join('\n');
}

export function quitarSeccionesFinalesDocentes(markdown: string): string {
  return (
    markdown
      .split(/\n##\s+Evidencias verificables\b/iu)[0]
      ?.split(/\n##\s+Referencias APA\b/iu)[0]
      ?.split(/(?:^|\n)#{2,6}\s+Criterios no aplicables\b/iu)[0]
      ?.split(/\n##\s+Auditor/iu)[0]
      ?.trim() ?? markdown.trim()
  );
}

export function generarArtefactoTemaDeterminista(args: {
  readonly spec: EspecificacionArtefactoTema;
  readonly tema: string;
  readonly asignaturaId: string;
  readonly chunks: ReadonlyArray<ChunkParaGeneracion>;
  readonly referencias: ReadonlyArray<ReferenciaCasoDocente>;
  readonly idiomaSalida?: IdiomaSalida;
  readonly motivoDegradado?: string;
  readonly incluirAuditoria?: boolean;
}): string {
  const conceptos = depurarConceptosCasoDocente(
    args.tema,
    args.chunks,
    extraerConceptosBibliografia(args.chunks),
  ).slice(0, 8);
  const base = [
    `# ${args.spec.titulo}: ${args.tema}`,
    '',
    `Asignatura: ${args.asignaturaId}.`,
    `Tema: ${args.tema}.`,
    `Conceptos de trabajo: ${conceptos.join(', ') || args.tema}.`,
    '',
  ];
  const lecturasAutoridad =
    args.spec.tipo === 'introductor-tema'
      ? seleccionarLecturasAutoridadTema(args.tema, args.chunks, args.referencias)
      : [];
  const cuerpo =
    args.spec.tipo === 'introductor-tema'
      ? introductorTemaDeterminista(args.tema, conceptos, lecturasAutoridad)
      : cuerpoDeterministaArtefacto(args.spec.tipo, args.tema, conceptos);
  return [
    ...base,
    cuerpo,
    '',
    renderizarEvidenciasTemarioCaso(args.chunks, 5),
    '',
    renderizarReferenciasCaso(args.referencias),
    '',
    renderizarAuditoriaCaso({
      chunks: args.chunks,
      referencias: args.referencias,
      modelo: 'determinista',
      limiteSalida: 0,
      ...(args.motivoDegradado !== undefined ? { motivoDegradado: args.motivoDegradado } : {}),
      visible: args.incluirAuditoria ?? true,
    }),
  ].join('\n');
}

export function cuerpoDeterministaArtefacto(
  tipo: TipoArtefactoTema,
  tema: string,
  conceptos: ReadonlyArray<string>,
): string {
  switch (tipo) {
    case 'introductor-tema':
      return introductorTemaDeterminista(tema, conceptos, []);
    case 'diapositivas':
      return diapositivasDeterministas(tema, conceptos);
    case 'ficha-actividad':
      return fichaActividadDeterminista(tema, conceptos);
    case 'preguntas-dinamizar':
      return preguntasDinamizarDeterministas(tema, conceptos);
    case 'simulador':
      return simuladorDeterminista(tema, conceptos);
    case 'errores-frecuentes':
      return erroresFrecuentesDeterministas(tema, conceptos);
    case 'ejemplos-contraejemplos':
      return ejemplosContraejemplosDeterministas(tema, conceptos);
    case 'ticket-salida':
      return ticketSalidaDeterminista(tema, conceptos);
    case 'banco-analogias':
      return bancoAnalogiasDeterminista(tema, conceptos);
    case 'matriz-competencias':
      return matrizCompetenciasDeterminista(tema, conceptos);
  }
}

export function introductorTemaDeterminista(
  tema: string,
  conceptos: ReadonlyArray<string>,
  lecturas: ReadonlyArray<LecturaAutoridadTema>,
): string {
  const foco = conceptos[0] ?? tema;
  const segundo = conceptos[1] ?? 'concepto relacionado';
  const tercero = conceptos[2] ?? 'criterio de aplicación';
  return [
    '## De qué va este tema',
    '',
    `Este tema introduce ${foco} y lo conecta con decisiones que necesitan datos, criterio y comprobación. La idea no es memorizar etiquetas, sino entender qué problema se intenta resolver, qué información se mira, qué salida se espera y qué límites tiene el método.`,
    '',
    `Mientras lo estudias, fíjate en tres capas: el vocabulario básico (${foco}), la relación con conceptos cercanos (${segundo}) y el criterio para saber si una solución está bien aplicada (${tercero}).`,
    '',
    '## Por qué importa hoy',
    '',
    `Importa porque ${foco} ya no vive solo en apuntes o laboratorios: aparece en decisiones que ordenan prioridades, recomiendan acciones, filtran información, detectan patrones y justifican intervenciones. En un entorno universitario o profesional, entenderlo bien permite distinguir una solución razonable de una solución que solo parece sofisticada.`,
    '',
    `La clave actual es que muchas organizaciones tienen datos y herramientas, pero no siempre tienen criterio. Saber aplicar ${foco} ayuda a preguntar qué se está observando, qué salida se quiere obtener, qué ejemplos se han usado, qué personas quedan afectadas y qué error sería aceptable. Esa conversación no es solo técnica: cambia cómo se diseña un servicio, cómo se comunica una decisión y cómo se reparte la responsabilidad si algo falla.`,
    '',
    `También importa por sus riesgos. Una técnica mal entendida puede convertir datos incompletos en decisiones aparentemente objetivas, reforzar sesgos, esconder incertidumbre o confundir rendimiento en ejemplos conocidos con utilidad en casos nuevos. Estudiar ${segundo} y ${tercero} no sirve solo para aprobar: sirve para detectar cuándo una explicación es demasiado simple, cuándo falta evidencia y cuándo una conclusión necesita validación antes de usarse con personas reales.`,
    '',
    `Por eso, al entrar en el tema conviene mantener una pregunta de fondo: ¿qué tendría que ver, medir o comprobar para fiarme de esta solución en una situación real? Si el alumnado sale con esa pregunta, el tema deja de ser una lista de conceptos y se convierte en una herramienta para pensar mejor decisiones actuales.`,
    '',
    '## Caso práctico del día a día',
    '',
    `Imagina una universidad que quiere detectar antes de tiempo qué estudiantes podrían necesitar apoyo en una asignatura. Mira entregas, participación, errores frecuentes y evolución semanal. Con ${foco}, el equipo puede ordenar señales y proponer una intervención temprana, pero debe decidir qué datos son justos, qué errores son aceptables y cómo explicar la decisión a una persona afectada.`,
    '',
    '**Situación:** un equipo docente recibe señales parciales de aprendizaje.',
    '**Decisión:** priorizar tutorías, recursos o ejercicios de refuerzo.',
    '**Datos observables:** entregas, tiempos, errores repetidos, participación y resultados previos.',
    '**Consecuencia:** ayudar antes de que el problema se convierta en suspenso, evitando etiquetar mal a quien solo tuvo una semana complicada.',
    '**Pregunta crítica:** ¿qué evidencia necesitarías antes de confiar en esa recomendación?',
    '',
    '## Qué deberías observar mientras estudias',
    '',
    '- Qué entradas necesita el método y cuáles serían peligrosas o incompletas.',
    '- Qué salida produce: decisión, explicación, comparación, procedimiento, producto, interpretación o medida.',
    '- Qué supuesto hace que la solución sea válida.',
    '- Qué error típico puede aparecer si se aplica de forma mecánica.',
    '- Qué parte del temario permite defender la explicación con una referencia verificable.',
    '',
    '## Lecturas para profundizar',
    '',
    renderizarLecturasAutoridadMarkdown(lecturas),
  ].join('\n');
}

export function diapositivasDeterministas(tema: string, conceptos: ReadonlyArray<string>): string {
  const foco = conceptos[0] ?? tema;
  const segundo = conceptos[1] ?? 'concepto relacionado';
  const tercero = conceptos[2] ?? 'criterio de aplicación';
  const slides = [
    [
      'Arranque',
      `Qué problema real intenta resolver ${foco}.`,
      'Pregunta inicial: ¿dónde lo habéis visto esta semana?',
    ],
    [
      'Mapa del tema',
      `Conceptos base: ${conceptos.slice(0, 4).join(', ') || tema}.`,
      'Conectar vocabulario antes de formalizar.',
    ],
    [
      'Definición operativa',
      `Explicar ${foco} con entrada, proceso, salida y límite.`,
      'Evitar definiciones memorizadas sin uso.',
    ],
    [
      'Ejemplo actual',
      'Aplicación en una decisión cotidiana o profesional cercana al alumnado.',
      'Pedir hipótesis antes de revelar solución.',
    ],
    [
      'Procedimiento',
      'Pasos mínimos para aplicar el concepto sin perder trazabilidad.',
      'Separar datos, supuesto, criterio y conclusión.',
    ],
    [
      'Tabla de aplicación',
      `Comparar cuándo usar ${foco}, qué evidencia mirar y qué riesgo evitar.`,
      'La tabla se puede proyectar y completar con ejemplos del grupo.',
    ],
    [
      'Criterio formal mínimo',
      `Formalizar la decisión como salida = f(entrada, evidencia, supuestos).`,
      'Si el tema trae fórmulas propias, sustituir este criterio por la fórmula exacta del temario.',
    ],
    [
      'Error frecuente',
      'Confundir que algo funciona en un ejemplo con que generaliza.',
      'Forzar contraejemplo en pizarra.',
    ],
    [
      'Actividad corta',
      'Resolver un microcaso en parejas con una evidencia del temario.',
      'Entregable: tres líneas y una referencia.',
    ],
    [
      'Discusión',
      'Qué ganamos, qué perdemos y quién asume el riesgo.',
      'Abrir debate con dos posturas razonables.',
    ],
    [
      'Comprobación',
      'Una pregunta de aplicación y una de límite.',
      'No cerrar hasta que aparezca el límite técnico.',
    ],
    [
      'Cierre',
      'Resumen: concepto, uso, condición de validez y error a evitar.',
      'Pedir al alumnado una frase de salida.',
    ],
  ];
  const casos = [
    `Caso cercano: una app de banco usa ${foco} para decidir si bloquea una operación sospechosa. Datos: importe, comercio, hora y patrón previo. Consecuencia: proteger al usuario sin bloquearle la tarjeta injustamente. Duda crítica: ¿qué pasa si el patrón habitual cambia por un viaje?`,
    `Ejemplo cotidiano: una plataforma de vídeo recomienda una serie tras ver tus últimas búsquedas. Datos: historial, abandono de vídeos y valoraciones. Consecuencia: enganchar o aburrir. Duda crítica: ¿está aprendiendo tus gustos o solo reforzando una burbuja?`,
    `Situación de aula: un profesor detecta qué estudiantes necesitan refuerzo mirando entregas, asistencia y errores repetidos. Consecuencia: intervenir antes del examen. Duda crítica: ¿qué dato puede estar sesgado o incompleto?`,
    `Caso cercano: un hospital prioriza citas según síntomas declarados en una app. Datos: edad, síntomas, antecedentes y tiempo de espera. Consecuencia: ordenar la atención. Duda crítica: ¿qué riesgo hay si el modelo confunde urgencia con frecuencia?`,
  ];
  const cuerpo = slides
    .map(
      ([titulo, idea, nota], i) =>
        `## Diapositiva ${String(i + 1)}. ${titulo}\n\n- ${idea}\n- Conexión con el tema: ${conceptos[i % Math.max(1, conceptos.length)] ?? tema}.\n- ${casos[i % casos.length]}\n\n**Nota docente:** ${nota}.`,
    )
    .join('\n\n');
  return [
    cuerpo,
    '',
    '## Diapositiva de apoyo. Tabla de decisión docente',
    '',
    '| Elemento | Qué debe mirar el alumnado | Riesgo si falta |',
    '| --- | --- | --- |',
    `| ${foco} | Entrada, salida esperada y condición de uso | Definir sin aplicar |`,
    `| ${segundo} | Diferencia con ${foco} y ejemplo propio | Mezclar conceptos cercanos |`,
    `| ${tercero} | Evidencia verificable y límite | Concluir sin trazabilidad |`,
    '',
    '## Diapositiva de apoyo. Microcasos para clase',
    '',
    '| Microcaso | Datos que se miran | Decisión | Duda crítica |',
    '| --- | --- | --- | --- |',
    `| Banco móvil | Importe, hora, comercio, ubicación aproximada | Bloquear o aceptar operación | ¿Es fraude o una compra legítima en viaje? |`,
    `| Universidad | Entregas, participación, errores frecuentes | Proponer refuerzo | ¿Falta capacidad o falta contexto? |`,
    `| Hospital | Síntomas, antecedentes, tiempo de espera | Priorizar cita | ¿Qué dato no puede faltar para no dañar? |`,
    '',
    '## Diapositiva de apoyo. Fórmula o criterio mínimo',
    '',
    '$$salida = f(entrada, evidencia, supuestos)$$',
    '',
    '- **entrada:** datos, caso o situación que recibe el sistema.',
    '- **evidencia:** parte del temario o material que permite justificar la decisión.',
    '- **supuestos:** condiciones bajo las que la explicación sigue siendo válida.',
    '',
    '## Diapositiva final. Esquema de síntesis',
    '',
    '```mermaid',
    'flowchart LR',
    `  A["${escaparMermaid(foco)}"] --> B["Entrada"]`,
    '  B --> C["Proceso / criterio"]',
    '  C --> D["Salida o decisión"]',
    '  D --> E["Validación"]',
    '  E --> F["Límite y error frecuente"]',
    '```',
    '',
    '## Cierre',
    '',
    `El alumnado debe salir pudiendo explicar ${foco}, aplicarlo a un caso pequeño, defenderlo con evidencia y decir cuándo deja de servir.`,
  ].join('\n');
}

export function fichaActividadDeterminista(tema: string, conceptos: ReadonlyArray<string>): string {
  const foco = conceptos[0] ?? tema;
  return [
    '## Propósito',
    '',
    `Comprender ${foco} aplicándolo a una situación actual, justificando cada decisión con evidencia del temario.`,
    '',
    '## Contexto breve',
    '',
    'Una organización debe tomar una decisión apoyada en una técnica del tema. La decisión afecta a personas reales, por lo que no basta con nombrar el concepto: hay que explicar cuándo sirve y cuándo no.',
    '',
    '## Materiales incluidos',
    '',
    '| Caso | Situación | Entrada disponible | Salida o decisión esperada | Riesgo a vigilar |',
    '| --- | --- | --- | --- | --- |',
    `| A | Servicio digital que aplica ${foco} a una decisión cotidiana | 5 observaciones breves descritas por el alumnado | Decisión justificada y trazable | Confundir correlación con explicación |`,
    `| B | Aula universitaria que revisa un ejemplo de ${foco} | Evidencia del temario y un contraejemplo | Regla de uso y límite | Repetir definición sin aplicarla |`,
    `| C | Equipo profesional que debe explicar ${foco} a una persona no técnica | Dos criterios, una duda y una consecuencia | Recomendación comunicable | Ocultar incertidumbre o supuesto crítico |`,
    '',
    '## Instrucciones para el alumnado',
    '',
    '1. Identifica el problema, las entradas, la salida esperada y el criterio de éxito.',
    '2. Señala qué concepto del tema permite abordar el problema.',
    '3. Escribe un ejemplo cotidiano o profesional donde el mismo concepto pueda fallar.',
    '4. Añade una evidencia del temario con PDF/Tema, página y párrafo/bloque.',
    '',
    '## Entregable',
    '',
    'Una ficha de 8-12 líneas con decisión, justificación, límite y referencia.',
    '',
    '## Criterios de evaluación',
    '',
    '- 40% uso correcto del concepto.',
    '- 30% aplicación a un caso actual.',
    '- 20% identificación de límites o riesgos.',
    '- 10% referencia verificable al temario.',
    '',
    '## Tiempo sugerido',
    '',
    '20 minutos de trabajo y 10 minutos de puesta en común.',
  ].join('\n');
}

export function preguntasDinamizarDeterministas(
  tema: string,
  conceptos: ReadonlyArray<string>,
): string {
  const foco = conceptos[0] ?? tema;
  const preguntas = [
    `¿Alguien me diría para qué sirve ${foco} fuera de un examen?`,
    '¿Qué dato, condición o supuesto necesitaríamos antes de usar esto en una empresa real?',
    '¿Dónde habéis visto una decisión parecida en una app, banco, universidad u hospital?',
    '¿Qué parte del tema nos ayuda a defender esta decisión con evidencia y no con intuición?',
    '¿Qué pasaría si el dato de entrada estuviera incompleto o sesgado?',
    '¿Cuál sería un ejemplo donde esta técnica parece funcionar pero en realidad engaña?',
    '¿Qué diferencia hay entre explicar el concepto y aplicarlo correctamente?',
    '¿Quién se beneficia si el sistema acierta y quién soporta el coste si falla?',
    '¿Qué pregunta le haríais al equipo técnico antes de aprobar esta solución?',
    '¿Qué frase del temario usarías para justificar tu respuesta?',
    '¿Qué concepto de hoy conectarías con el tema anterior?',
    '¿Con qué idea te quedarías si mañana tuvieras que explicárselo a alguien no técnico?',
  ];
  return [
    '## Cómo usarlas en clase',
    '',
    'Úsalas oralmente para activar conocimiento previo, detectar confusiones y forzar aplicación actual. No buscan una única respuesta cerrada.',
    '',
    '## Arranque',
    '',
    ...preguntas.slice(0, 3).map((p, i) => `${String(i + 1)}. ${p}`),
    '',
    '## Durante la explicación',
    '',
    ...preguntas.slice(3, 7).map((p, i) => `${String(i + 4)}. ${p}`),
    '',
    '## Aplicación actual',
    '',
    ...preguntas.slice(7, 10).map((p, i) => `${String(i + 8)}. ${p}`),
    '',
    '## Cierre',
    '',
    ...preguntas.slice(10).map((p, i) => `${String(i + 11)}. ${p}`),
  ].join('\n');
}

export function simuladorDeterminista(tema: string, conceptos: ReadonlyArray<string>): string {
  const foco = conceptos[0] ?? tema;
  const segundo = conceptos[1] ?? 'un concepto cercano';
  const tercero = conceptos[2] ?? 'otro concepto cercano';
  const cuarto = conceptos[3] ?? 'conjunto de trabajo';
  const quinto = conceptos[4] ?? 'conjunto de comprobación';
  const preguntas = [
    `Explica qué significa ${foco} identificando entrada, salida esperada, datos necesarios y límite de uso.`,
    `Diferencia ${segundo} y ${tercero} con dos ejemplos actuales que no sean de manual.`,
    `Diseña un caso pequeño de ${foco} para una app, banco, hospital, universidad o comercio: ¿qué observarías y qué decidirías?`,
    `¿Por qué separarías ${cuarto} y ${quinto}? Explica qué riesgo aparece si evalúas con los mismos datos que usas para aprender.`,
    'Describe una situación de sobreajuste: qué verías en entrenamiento, qué verías en validación y qué decisión tomarías.',
    'Construye una regla o árbol de decisión mínimo con tres casos inventados y úsalo para clasificar un cuarto caso.',
    'Propón una métrica o criterio de éxito para saber si la solución funciona en personas o situaciones nuevas.',
    'Explica por qué la legibilidad del modelo puede importar más que ganar un pequeño porcentaje de precisión.',
    'Identifica un supuesto que haría inválida tu solución y cómo lo comprobarías antes de desplegarla.',
    `Resume ${tema} en cinco líneas: concepto central, uso, dato imprescindible, error típico y evidencia del temario.`,
  ];
  const guias = [
    `Debe definir ${foco} como relación aprendida desde datos y no como regla escrita a mano.`,
    `Debe separar ${segundo} y ${tercero} por el tipo de salida, criterio o procedimiento usado.`,
    'Debe concretar datos observables, decisión esperada y consecuencia real.',
    `Debe explicar que ${quinto} estima generalización sobre casos no vistos.`,
    'Debe mencionar divergencia entre error de entrenamiento y error de validación/test.',
    'Debe mostrar pasos revisables y una predicción coherente para el caso nuevo.',
    'Debe proponer una métrica vinculada a uso real, no solo una opinión.',
    'Debe conectar interpretabilidad con auditoría, corrección humana o confianza.',
    'Debe declarar un supuesto y una prueba para comprobarlo.',
    'Debe cerrar con una referencia verificable del temario.',
  ];
  return [
    '## Cómo usar este simulador',
    '',
    'Responde sin mirar apuntes. Después revisa las evidencias del temario y marca en qué preguntas dudas.',
    '',
    '## 10 preguntas que deberías saber contestar',
    '',
    ...preguntas.map((p, i) => `${String(i + 1)}. ${p}`),
    '',
    '## Guía de respuesta esperada',
    '',
    ...guias.map((guia, i) => `${String(i + 1)}. ${guia}`),
    '',
    '## Criterios de autoevaluación',
    '',
    '- 8-10 respuestas sólidas: puedes pasar a práctica o caso.',
    '- 5-7 respuestas parciales: repasa vocabulario y errores frecuentes.',
    '- 0-4 respuestas sólidas: vuelve al guion docente y resuelve una ficha de actividad.',
  ].join('\n');
}

export function erroresFrecuentesDeterministas(
  tema: string,
  conceptos: ReadonlyArray<string>,
): string {
  const foco = conceptos[0] ?? tema;
  const segundo = conceptos[1] ?? 'un concepto cercano';
  const tercero = conceptos[2] ?? 'otro concepto cercano';
  const cuarto = conceptos[3] ?? 'datos de trabajo';
  const quinto = conceptos[4] ?? 'datos de comprobación';
  const errores = [
    [
      `Definir ${foco} sin entrada ni salida`,
      `El alumno repite el nombre del concepto pero no identifica qué datos entran, qué salida se espera ni qué condición permite usarlo.`,
      'Pídele que escriba “entrada -> proceso -> salida” en una sola línea.',
    ],
    [
      `Confundir ${segundo} y ${tercero}`,
      `La respuesta usa ambos términos como si fueran equivalentes y no distingue el tipo de salida o decisión.`,
      'Haz que invente dos salidas: una discreta y otra continua, y que nombre cada caso.',
    ],
    [
      `Mezclar ${cuarto} y ${quinto}`,
      'Evalúa el modelo con los mismos datos con los que lo ha construido o no separa aprendizaje y comprobación.',
      'Pregunta qué ocurriría con un caso nuevo que el sistema no haya visto.',
    ],
    [
      'Tomar un buen resultado en entrenamiento como prueba final',
      'Dice “funciona” porque clasifica bien los ejemplos conocidos, sin mirar generalización.',
      'Pide una prueba con datos no vistos y una métrica mínima de aceptación.',
    ],
    [
      'No detectar sobreajuste',
      'Celebra un modelo muy complejo aunque el error de validación empeore.',
      'Haz que compare error de entrenamiento y error de test y decida dónde parar.',
    ],
    [
      'Usar atributos sin justificar',
      'Añade variables porque están disponibles, no porque sean representativas o éticamente aceptables.',
      'Pide que marque cada atributo como útil, dudoso o prohibido, justificándolo.',
    ],
    [
      'Olvidar la legibilidad del modelo',
      'Propone una solución opaca en un contexto donde alguien debe auditar la decisión.',
      'Pide una regla explicable y pregunta quién tendría que defenderla ante una persona afectada.',
    ],
    [
      'Convertir correlación en causalidad',
      'Afirma que una variable causa la salida solo porque aparece asociada en los datos.',
      'Exige un contraejemplo y una frase separando predicción de explicación causal.',
    ],
    [
      'No citar el temario',
      'La explicación puede sonar correcta, pero no localiza PDF/Tema, página y párrafo/bloque.',
      'Haz que añada una evidencia exacta antes de aceptar la respuesta.',
    ],
    [
      'Generalizar desde internet',
      'Sustituye el contenido de la asignatura por una definición genérica no conectada con el tema.',
      `Pide que reescriba la respuesta usando una evidencia de ${tema} y un ejemplo propio.`,
    ],
  ];
  return [
    '## Uso docente',
    '',
    'Úsalo antes de corregir o durante clase para anticipar confusiones y convertirlas en preguntas.',
    '',
    '## Errores frecuentes',
    '',
    '| Error | Cómo detectarlo | Intervención rápida |',
    '|---|---|---|',
    ...errores.map(
      ([error, deteccion, intervencion]) => `| ${error} | ${deteccion} | ${intervencion} |`,
    ),
    '',
    '## Señales de alerta en respuestas del alumnado',
    '',
    '- Respuestas que no diferencian concepto, procedimiento y límite.',
    '- Uso de ejemplos sin comprobar si encajan con el tema.',
    '- Ausencia de PDF/Tema, página y párrafo/bloque.',
    '',
    '## Intervenciones rápidas del profesor',
    '',
    `- “¿Qué parte de ${tema} te permite defender eso?”.`,
    '- “Ponme un caso donde tu respuesta falle”.',
    '- “Separa dato, criterio, decisión y consecuencia”.',
  ].join('\n');
}

export function ejemplosContraejemplosDeterministas(
  tema: string,
  conceptos: ReadonlyArray<string>,
): string {
  const seleccion = normalizarConceptosParaArtefacto(tema, conceptos, 6);
  return [
    '## Cómo usar este banco',
    '',
    'Úsalo durante la explicación, en tutoría o antes de corregir. Para cada concepto, pide al alumnado que distinga un ejemplo correcto, un contraejemplo y un caso límite. La clave no es acertar una etiqueta: es justificar por qué encaja o no encaja con evidencia del tema.',
    '',
    '## Ejemplos y contraejemplos por concepto',
    '',
    '| Concepto | Ejemplo correcto | Contraejemplo | Caso límite | Qué comprobar |',
    '|---|---|---|---|---|',
    ...seleccion.map((concepto, i) => {
      const contexto = contextoCotidiano(i);
      return `| ${concepto} | ${contexto.correcto} aplicado a ${concepto}, con datos, criterio y consecuencia explícitos. | ${contexto.incorrecto}: se usa la palabra ${concepto}, pero falta condición, evidencia o relación con el problema. | ${contexto.limite}: parece encajar, aunque depende de un supuesto que debe declararse. | Pedir una frase que conecte el caso con el temario y otra que diga cuándo dejaría de ser válido. |`;
    }),
    '',
    '## Casos límite',
    '',
    ...seleccion.slice(0, 4).map((concepto, i) => {
      const contexto = contextoCotidiano(i + 3);
      return `${String(i + 1)}. **${concepto}:** ${contexto.limite}. El alumnado debe decidir si es ejemplo, contraejemplo o caso dudoso, y escribir qué evidencia le faltaría para cerrar la decisión.`;
    }),
    '',
    '## Preguntas de comprobación',
    '',
    `1. ¿Qué rasgo hace que un caso sea realmente ${seleccion[0] ?? tema} y no solo una etiqueta parecida?`,
    '2. ¿Qué dato, fuente, definición, procedimiento o evidencia falta para defender el ejemplo?',
    '3. ¿Qué cambiarías en el contraejemplo para convertirlo en ejemplo válido?',
    '4. ¿Dónde aparece el límite: en el concepto, en la evidencia, en el contexto o en la forma de aplicarlo?',
    '',
    '## Criterios de corrección',
    '',
    '| Criterio | OK | KO |',
    '|---|---|---|',
    '| Concepto | Usa el concepto con condición de uso y límite | Repite una definición sin aplicarla |',
    '| Ejemplo | Incluye situación, evidencia y consecuencia | Solo cuenta una anécdota |',
    '| Contraejemplo | Explica por qué no encaja | Niega sin justificar |',
    '| Caso límite | Declara el supuesto que decide el caso | Lo trata como obvio |',
  ].join('\n');
}

export function ticketSalidaDeterminista(tema: string, conceptos: ReadonlyArray<string>): string {
  const seleccion = normalizarConceptosParaArtefacto(tema, conceptos, 4);
  const foco = seleccion[0] ?? tema;
  const segundo = seleccion[1] ?? 'concepto relacionado';
  return [
    '## Cuándo usarlo',
    '',
    'Úsalo en los últimos 5-10 minutos de clase. El objetivo es saber si el grupo puede aplicar el tema con evidencia, no medir memoria larga ni cerrar una nota definitiva.',
    '',
    '## Ticket para el alumnado',
    '',
    `1. Explica ${foco} en una frase y añade una situación real donde sí tendría sentido usarlo.`,
    `2. Escribe un contraejemplo: una situación que se parezca a ${foco}, pero no lo sea.`,
    `3. Diferencia ${foco} de ${segundo} con una pista observable, no con una definición copiada.`,
    '4. Señala qué evidencia del tema usarías para defender tu respuesta.',
    '5. Escribe una duda concreta que todavía te impediría aplicar el tema con seguridad.',
    '',
    '## Qué debería responder una buena entrega',
    '',
    '| Pregunta | Respuesta esperada | Señal OK | Señal KO |',
    '|---|---|---|---|',
    `| 1 | Define ${foco} con condición de uso | Incluye situación y consecuencia | Solo copia una palabra del tema |`,
    `| 2 | Construye un caso que no cumple la condición | Explica qué falta | Niega sin criterio |`,
    `| 3 | Distingue ${foco} y ${segundo} por rasgo observable | Da ejemplo breve | Usa sinónimos |`,
    '| 4 | Cita evidencia localizable del temario | Menciona PDF/Tema, página y bloque si lo tiene | “Lo dijo internet” o no cita |',
    '| 5 | Formula una duda accionable | Permite decidir refuerzo | “No entiendo nada” sin foco |',
    '',
    '## Lectura docente rápida',
    '',
    '- Si fallan 1 y 2: volver a concepto y contraejemplo en pizarra.',
    '- Si fallan 3 y 4: trabajar comparación y evidencia verificable.',
    '- Si fallan 5 o aparecen dudas dispersas: agrupar dudas por concepto antes de avanzar.',
    '',
    '## Siguiente acción según resultados',
    '',
    '| Resultado del grupo | Acción docente |',
    '|---|---|',
    '| 80% o más con respuestas OK | Avanzar y abrir con un problema aplicado |',
    '| 50-79% con respuestas OK | Repasar 10 minutos con dos casos límite |',
    '| Menos del 50% con respuestas OK | Rehacer mapa de conceptos y pedir un ejemplo guiado |',
  ].join('\n');
}

export function bancoAnalogiasDeterminista(tema: string, conceptos: ReadonlyArray<string>): string {
  const seleccion = normalizarConceptosParaArtefacto(tema, conceptos, 5);
  return [
    '## Cómo usar las analogías',
    '',
    'Úsalas como puente, no como sustituto del concepto. Cada analogía debe acabar con su límite: qué ayuda a entender y qué deformaría si se toma demasiado literalmente.',
    '',
    '## Analogías recomendadas',
    '',
    '| Concepto | Analogía útil | Qué ilumina | Límite que debes decir en voz alta |',
    '|---|---|---|---|',
    ...seleccion.map((concepto, i) => {
      const analogia = analogiaDocente(i);
      return `| ${concepto} | ${analogia.imagen} | ${analogia.ilumina} aplicado a ${concepto}. | ${analogia.limite} |`;
    }),
    '',
    '## Analogías peligrosas o incompletas',
    '',
    '| Analogía | Por qué puede confundir | Cómo corregirla |',
    '|---|---|---|',
    '| “Es exactamente como una receta” | Hace pensar que siempre hay pasos cerrados y resultado garantizado | Añadir incertidumbre, contexto y criterio de validación |',
    '| “Es sentido común” | Oculta definiciones, evidencia y límites | Pedir una regla observable y una referencia del tema |',
    '| “Es una caja donde metes datos y sale la respuesta” | Borra el razonamiento y la responsabilidad docente | Separar entrada, proceso, salida, supuesto y consecuencia |',
    '',
    '## Límites que debe explicitar el docente',
    '',
    '- Una analogía no prueba que una respuesta sea correcta.',
    '- Si dos estudiantes entienden cosas distintas con la analogía, hay que volver al concepto formal.',
    '- El ejemplo cotidiano debe terminar en una condición verificable del temario.',
    '',
    '## Preguntas para comprobar que no se ha deformado el concepto',
    '',
    `1. ¿Qué parte de la analogía sí corresponde a ${seleccion[0] ?? tema}?`,
    '2. ¿Qué parte de la analogía rompería el concepto si la extrapolamos?',
    '3. ¿Qué evidencia del temario reemplaza a la analogía cuando hay que corregir?',
  ].join('\n');
}

export function matrizCompetenciasDeterminista(
  tema: string,
  conceptos: ReadonlyArray<string>,
): string {
  const seleccion = normalizarConceptosParaArtefacto(tema, conceptos, 6);
  return [
    '## Uso de la matriz',
    '',
    'Esta matriz ayuda a comprobar que lo explicado, lo practicado y lo evaluado están alineados. Cada fila debe convertirse en una evidencia observable: algo que el alumnado puede entregar, defender o demostrar.',
    '',
    '## Matriz de competencias del tema',
    '',
    '| Resultado de aprendizaje | Concepto del tema | Actividad sugerida | Evidencia observable | Criterio de evaluación | Instrumento | Nivel |',
    '|---|---|---|---|---|---|---|',
    ...seleccion.map((concepto, i) => {
      const nivel = i < 2 ? 'Básico universitario' : i < 4 ? 'Intermedio' : 'Avanzado';
      return `| Explicar y aplicar ${concepto} en una situación nueva | ${concepto} | Resolver un microcaso con evidencia del temario | Respuesta con decisión, justificación, límite y referencia | Identifica condición de uso, evita confusión y localiza evidencia | Ficha, ticket o pregunta abierta | ${nivel} |`;
    }),
    '',
    '## Evidencias observables',
    '',
    '- Definición operativa con entrada, proceso, salida, condición o límite.',
    '- Ejemplo y contraejemplo defendidos con criterio.',
    '- Referencia localizable al temario cuando el material de origen lo permite.',
    '- Entregable breve que permita distinguir comprensión real de repetición.',
    '',
    '## Alineación con evaluación',
    '',
    '| Lo que se enseña | Lo que se practica | Lo que se evalúa | Riesgo si no se alinea |',
    '|---|---|---|---|',
    `| Conceptos de ${tema} | Casos, ejemplos y preguntas | Criterios observables y trazables | Evaluar memoria cuando se quería aplicación |`,
    '| Vocabulario | Contraejemplos y analogías | Uso preciso del término | Aceptar palabras correctas con razonamiento débil |',
    '| Procedimiento o razonamiento | Problema guiado | Pasos revisables | Puntuar una conclusión sin ver el camino |',
    '',
    '## Huecos o riesgos de cobertura',
    '',
    '- Si no hay actividad aplicada, añadir ficha o laboratorio.',
    '- Si no hay evidencia rápida de cierre, añadir ticket de salida.',
    '- Si el concepto es abstracto, añadir analogía con límite explícito.',
    '- Si la evaluación depende de opinión, convertirla en criterio observable.',
  ].join('\n');
}

export function normalizarConceptosParaArtefacto(
  tema: string,
  conceptos: ReadonlyArray<string>,
  max: number,
): string[] {
  const limpios = conceptos
    .map((concepto) => concepto.trim())
    .filter((concepto) => concepto.length > 0)
    .filter((concepto, index, array) => array.indexOf(concepto) === index)
    .slice(0, max);
  while (limpios.length < max) limpios.push(`${tema}: concepto ${String(limpios.length + 1)}`);
  return limpios;
}

export function contextoCotidiano(indice: number): {
  readonly correcto: string;
  readonly incorrecto: string;
  readonly limite: string;
} {
  const contextos = [
    {
      correcto: 'Un departamento universitario revisa entregas y decide qué explicación reforzar',
      incorrecto: 'Una conversación informal sin evidencia localizable',
      limite: 'Una respuesta plausible basada en una sola fuente parcial',
    },
    {
      correcto: 'Un equipo profesional compara dos decisiones con criterios explícitos',
      incorrecto: 'Una recomendación hecha solo por costumbre',
      limite: 'Un caso donde el criterio funciona salvo si cambia el contexto',
    },
    {
      correcto: 'Una administración prioriza recursos justificando datos y consecuencias',
      incorrecto: 'Una decisión rápida sin declarar supuestos',
      limite: 'Una situación urgente con información incompleta pero verificable después',
    },
    {
      correcto: 'Un grupo de estudiantes defiende una solución ante una objeción razonable',
      incorrecto: 'Una exposición que enumera términos sin aplicarlos',
      limite: 'Un ejemplo que encaja si se acepta una definición más amplia',
    },
  ];
  return (
    contextos[indice % contextos.length] ?? {
      correcto: 'Una situación docente con evidencia, criterio y consecuencia explícitos',
      incorrecto: 'Una respuesta que usa el término sin justificarlo',
      limite: 'Un caso dudoso que exige declarar el supuesto de aplicación',
    }
  );
}

export function analogiaDocente(indice: number): {
  readonly imagen: string;
  readonly ilumina: string;
  readonly limite: string;
} {
  const analogias = [
    {
      imagen: 'Un mapa de transporte que ayuda a decidir una ruta',
      ilumina: 'relación entre elementos, decisión y restricciones',
      limite: 'el mapa no sustituye al territorio ni captura todos los cambios',
    },
    {
      imagen: 'Una receta que indica pasos, ingredientes y punto de control',
      ilumina: 'secuencia, condición y comprobación',
      limite: 'no todos los problemas tienen receta cerrada ni resultado garantizado',
    },
    {
      imagen: 'Un contrato con cláusulas, excepciones y responsabilidades',
      ilumina: 'definición, límite y consecuencia',
      limite: 'la analogía jurídica puede sonar demasiado rígida si el tema es exploratorio',
    },
    {
      imagen: 'Una revisión médica que combina síntomas, pruebas y decisión',
      ilumina: 'evidencia, incertidumbre y criterio profesional',
      limite: 'la analogía no convierte toda decisión en diagnóstico clínico',
    },
    {
      imagen: 'Una rúbrica que separa niveles de logro',
      ilumina: 'criterios observables y evaluación consistente',
      limite: 'la rúbrica no agota el juicio experto ni el contexto',
    },
  ];
  return (
    analogias[indice % analogias.length] ?? {
      imagen: 'Un mapa que orienta, pero no sustituye el territorio',
      ilumina: 'relación entre concepto, uso y límite',
      limite: 'la analogía debe volver siempre a la evidencia del tema',
    }
  );
}

export function contarEncabezados(markdown: string, patron: RegExp): number {
  return markdown.split(/\r?\n/u).filter((linea) => patron.test(linea)).length;
}

export function contarPreguntasMarkdown(markdown: string): number {
  return markdown
    .split(/\r?\n/u)
    .filter((linea) => /^\s*(?:[-*]|\d+[.)])\s+/.test(linea))
    .filter((linea) => /[?¿]/u.test(linea)).length;
}

export function extraerSeccionMarkdown(markdown: string, titulo: string): string {
  const escapado = titulo.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
  const patron = new RegExp(`\\n##\\s+${escapado}\\b`, 'iu');
  return (
    markdown
      .split(patron)[1]
      ?.split(/\n##\s+/u)[0]
      ?.trim() ?? ''
  );
}

export function contarPalabras(texto: string): number {
  return texto
    .replace(/[`*_#[\]()>|:-]/gu, ' ')
    .split(/\s+/u)
    .filter((palabra) => palabra.trim().length > 1).length;
}

export function contarLecturasIntroductor(markdown: string): number {
  const bloque =
    markdown.split(/\n##\s+Lecturas para profundizar\b/iu)[1]?.split(/\n##\s+/u)[0] ?? '';
  const filasTabla = bloque
    .split(/\r?\n/u)
    .filter((linea) => /^\|[^|]+?\|[^|]+?\|/u.test(linea))
    .filter((linea) => !/^\|\s*-+/u.test(linea))
    .filter((linea) => !/^\|\s*Lectura\s*\|/iu.test(linea)).length;
  if (filasTabla > 0) return filasTabla;
  return bloque
    .split(/\r?\n/u)
    .filter((linea) => /^\s*(?:[-*]|\d+[.)])\s+/.test(linea))
    .filter(
      (linea) =>
        !/^\s*[-*]\s+(?:\*\*)?(?:fuente|tipo|url|enlace|por qué|por que|por qué es fiable|por que es fiable|para qué|para que|para qué leerla|para que leerla|autoridad|utilidad|uso|fiabilidad|relevancia)(?:\*\*)?\s*:/iu.test(
          linea,
        ),
    )
    .filter((linea) => linea.trim().length > 15).length;
}

export function contarPreguntasSimulador(markdown: string): number {
  const despuesTitulo =
    markdown.split(/\n##\s+(?:10 preguntas|Preguntas que deberías saber contestar)/iu)[1] ??
    markdown;
  const bloque = despuesTitulo.split(/\n##\s+/u)[0] ?? despuesTitulo;
  // Acepta numeración simple ("1." / "1)"), en negrita ("**1.**") y
  // estilo P-numerado con categoría opcional ("**P1 (Definición).**"),
  // formatos reales observados en distintos modelos (backlog auditoría
  // de proveedores 2026-06).
  const contar = (texto: string) =>
    texto
      .split(/\r?\n/u)
      .filter((linea) =>
        /^\s*(?:\*\*)?(?:P|Pregunta\s*)?\d+\s*(?:\([^)]*\))?\s*[.):](?:\*\*)?\s+/iu.test(linea),
      )
      .filter((linea) => /[?¿]/u.test(linea) || linea.trim().length > 20).length;
  const totalBloque = contar(bloque);
  if (totalBloque > 0) return totalBloque;
  const antesGuia =
    markdown.split(/\n##\s+(?:Guía|Criterios|Evidencias|Referencias|Auditoría)/iu)[0] ?? markdown;
  return contar(antesGuia);
}

export function contarItemsErrores(markdown: string): number {
  const filasTabla = markdown
    .split(/\r?\n/u)
    .filter((linea) => /^\|[^|]+?\|[^|]+?\|/u.test(linea))
    .filter((linea) => !/^\|\s*-+/u.test(linea))
    .filter((linea) => !/^\|\s*Error\s*\|/iu.test(linea)).length;
  const encabezados = contarEncabezados(markdown, /^##\s+Error\b/imu);
  const bloqueErrores =
    markdown.split(/\n##\s+(?:Errores frecuentes|Malentendidos frecuentes|Errores)/iu)[1] ??
    markdown;
  const antesSiguiente = bloqueErrores.split(/\n##\s+/u)[0] ?? bloqueErrores;
  const itemsLista = antesSiguiente
    .split(/\r?\n/u)
    .filter((linea) => /^\s*(?:[-*]|\d+[.)])\s+/.test(linea))
    .filter((linea) => linea.trim().length > 25).length;
  return Math.max(filasTabla, encabezados, itemsLista);
}

export async function chatMaterialDocenteConTimeout(
  driver: DriverLLM,
  args: ChatArgs,
  timeoutMs: number,
  etiqueta: string,
): Promise<RespuestaLLM> {
  if (timeoutMs <= 0) throw new Error(`Timeout generando ${etiqueta} tras ${String(timeoutMs)} ms`);
  const abortController = new AbortController();
  let timeout: ReturnType<typeof setTimeout> | undefined;
  const llamada = driver.chat({ ...args, señalAbort: abortController.signal });
  const limite = new Promise<never>((_resolve, reject) => {
    timeout = setTimeout(() => {
      abortController.abort();
      reject(new Error(`Timeout generando ${etiqueta} tras ${String(timeoutMs)} ms`));
    }, timeoutMs);
  });
  if (typeof timeout === 'object' && timeout !== null && 'unref' in timeout) timeout.unref();
  try {
    return await Promise.race([llamada, limite]);
  } finally {
    if (timeout !== undefined) clearTimeout(timeout);
  }
}

/**
 * Detecta tablas Markdown con número de columnas inconsistente entre
 * cabecera y filas. Devuelve el motivo (apto para el reintento
 * correctivo) o undefined si todas las tablas son consistentes.
 */
export function motivoTablaInconsistente(markdown: string): string | undefined {
  const lineas = markdown.split(/\r?\n/u);
  let columnasCabecera: number | undefined;
  for (const linea of lineas) {
    const esFila = /^\s*\|.*\|\s*$/u.test(linea);
    if (!esFila) {
      columnasCabecera = undefined;
      continue;
    }
    const columnas = linea.trim().slice(1, -1).split('|').length;
    if (columnasCabecera === undefined) {
      columnasCabecera = columnas;
    } else if (columnas !== columnasCabecera) {
      return `incluye una tabla con filas de ${String(columnas)} columnas y cabecera de ${String(columnasCabecera)}; todas las filas deben tener el mismo número de columnas.`;
    }
  }
  return undefined;
}
