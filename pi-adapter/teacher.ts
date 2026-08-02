/**
 * Adaptador Pi del paquete @uni-686f6c61/teacher.
 *
 * Pi descubre este fichero en ~/.pi/agent/extensions/teacher.ts y al cargarlo
 * llama a `default` con su API. Esta factory registra los 32 slash commands
 * /teacher:* leyendo la whitelist y el dispatcher interno del paquete.
 *
 * Cada handler Pi:
 *   1. Parsea args estilo CLI con parsearArgsCli.
 *   2. Invoca el handler interno del paquete con las dependencias reales
 *      (`dependenciasReales`). Los handlers F11/F13 (`/teacher:generar`,
 *      `/teacher:rubrica`, `/teacher:corregir`, `/teacher:foro`,
 *      `/teacher:exportar`) tienen su propio adaptador productivo
 *      interno y funcionan al 100% una vez configurado el perfil global
 *      con `/teacher:setup`.
 *   3. Devuelve mensaje a Pi vía ctx.ui.notify.
 *
 * Las operaciones que aún no tienen API pública en el barrel del paquete
 * correspondiente devuelven un mensaje accionable que indica exactamente
 * qué API debe exponerse. No hay respuestas "simuladas" silenciosas.
 *
 * NOTA OPERATIVA: este adaptador requiere que el paquete esté compilado
 * (`pnpm -r build`). El script `install-local.sh` se encarga.
 */

import { HANDLERS, obtenerHandler } from '__PROJECT_ROOT__/packages/teacher/dist/commands/index.js';
import { NOMBRES_COMANDO_VALIDOS } from '__PROJECT_ROOT__/packages/teacher/dist/lib/workflows-schema.js';

import { dependenciasReales } from './dependencias-reales.js';
import { parsearArgsCli } from './parse-args.js';

interface ExtensionAPI {
  registerCommand(
    nombre: string,
    descriptor: {
      readonly description: string;
      readonly handler: (args: string, ctx: ExtensionCommandContext) => Promise<void> | void;
    },
  ): void;
}

interface ExtensionCommandContext {
  readonly ui: {
    notify(mensaje: string, tipo?: 'info' | 'success' | 'warning' | 'error'): void;
  };
}

const DESCRIPCIONES: Readonly<Record<string, string>> = {
  'teacher:setup': 'Configura proveedor LLM, claves, modelos y cifrado opcional.',
  'teacher:onboard': 'Registra una nueva asignatura.',
  'teacher:status': 'Estado del entorno y de la asignatura activa.',
  'teacher:config': 'Gestiona claves del course.config.yml.',
  'teacher:ingest': 'Ingiere PDFs, Office, slides, código o URLs como temario.',
  'teacher:reindex': 'Reindexa los embeddings de la asignatura.',
  'teacher:propose-topics': 'Propone una taxonomía automática del temario.',
  'teacher:review-topics': 'Validación humana de la taxonomía propuesta.',
  'teacher:bind-calendar': 'Vincula el temario al calendario del curso.',
  'teacher:export-calendar': 'Exporta el calendario a YAML/iCal.',
  'teacher:gaps': 'Detecta huecos en el calendario respecto a los temas.',
  'teacher:verify-sources': 'Verifica las fuentes del temario.',
  'teacher:preparar-tema': 'Prepara los materiales de un tema.',
  'teacher:generar-vocabulario': 'Genera vocabulario clave del tema.',
  'teacher:generar-practica': 'Genera una práctica para los temas indicados.',
  'teacher:generar-laboratorio': 'Genera un laboratorio para un tema.',
  'teacher:bibliografia': 'Genera bibliografía APA verificada para un tema.',
  'teacher:verificar-refs': 'Verifica referencias bibliográficas en un fichero.',
  'teacher:grafo-conceptual': 'Construye el grafo conceptual intra-tema.',
  'teacher:grafo-curso': 'Construye el grafo conceptual del curso completo.',
  'teacher:export-md': 'Exporta un artefacto a Markdown.',
  'teacher:export-latex': 'Exporta un artefacto a LaTeX.',
  'teacher:export-pdf': 'Exporta un artefacto a PDF (requiere pandoc + pdflatex).',
  'teacher:export-docx': 'Exporta un artefacto a DOCX (requiere pandoc o libreoffice).',
  'teacher:export-moodle': 'Exporta a Moodle QTI.',
  'teacher:export-ics': 'Exporta el calendario a formato iCal.',
  'teacher:cost': 'Reporte de coste LLM acumulado.',
  'teacher:generar': 'Genera ejercicios con cita verificable al temario.',
  'teacher:rubrica': 'Crea, lista o elimina rúbricas de evaluación.',
  'teacher:corregir': 'Corrige una entrega contra una rúbrica.',
  'teacher:foro': 'Responde una pregunta del alumno con cita verificable.',
  'teacher:exportar': 'Exporta un artefacto (ejercicio, rúbrica, etc.) a MD o LaTeX.',
};

function descripcion(nombre: string): string {
  return DESCRIPCIONES[nombre] ?? `Comando ${nombre} del paquete teacher.`;
}

export default function adaptadorTeacherPi(pi: ExtensionAPI): void {
  const deps = dependenciasReales();
  for (const nombre of NOMBRES_COMANDO_VALIDOS) {
    if (!HANDLERS.has(nombre)) continue;
    pi.registerCommand(nombre, {
      description: descripcion(nombre),
      handler: async (lineaArgs: string, ctx: ExtensionCommandContext) => {
        try {
          const args = parsearArgsCli(lineaArgs ?? '');
          const handler = obtenerHandler(nombre);
          const resultado = await handler(args, deps as unknown as Parameters<typeof handler>[1]);
          const tipo =
            resultado.exitCode === 0 ? 'success' : resultado.exitCode === 2 ? 'warning' : 'error';
          const mensaje =
            resultado.mensajeUsuario ??
            `${nombre} completado (exit ${String(resultado.exitCode)}).`;
          ctx.ui.notify(mensaje, tipo);
        } catch (err) {
          const detalle = err instanceof Error ? err.message : String(err);
          ctx.ui.notify(`Error en ${nombre}: ${detalle}`, 'error');
        }
      },
    });
  }
}
