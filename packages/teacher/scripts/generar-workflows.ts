/**
 * Script local: genera los 29 ficheros YAML de workflows a partir del
 * catálogo del PRD. Se invoca con `pnpm exec tsx scripts/generar-workflows.ts`.
 * Solo se ejecuta manualmente: los YAML generados se commitean.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as YAML from 'yaml';

const __dirname = dirname(fileURLToPath(import.meta.url));

type Categoria =
  | 'ingesta'
  | 'generacion'
  | 'bibliografia'
  | 'grafo'
  | 'evaluacion'
  | 'export'
  | 'plataforma';
type Modo = 'read' | 'write' | 'interactive';
type Confirmacion = 'prompt' | 'none';

interface Entrada {
  readonly nombre: string;
  readonly exportar: string;
  readonly descripcion: string;
  readonly uso: string;
  readonly categoria: Categoria;
  readonly modo: Modo;
  readonly confirmacion: Confirmacion;
  readonly argsRequeridos: readonly string[];
  readonly argsOpcionales?: readonly string[];
}

const CATALOGO: readonly Entrada[] = [
  {
    nombre: 'teacher:ingest',
    exportar: 'handlers.ingest',
    descripcion:
      'Ingiere un fichero (PDF, MD, IPYNB, etc.) o URL pública en la base de conocimiento.',
    uso: '/teacher:ingest <ruta|url> [--dry-run] [--no-color] [--verbose]',
    categoria: 'ingesta',
    modo: 'write',
    confirmacion: 'prompt',
    argsRequeridos: ['origen'],
  },
  {
    nombre: 'teacher:reindex',
    exportar: 'handlers.reindex',
    descripcion: 'Regenera los embeddings del corpus sin perder los chunks existentes.',
    uso: '/teacher:reindex [--yes]',
    categoria: 'ingesta',
    modo: 'write',
    confirmacion: 'prompt',
    argsRequeridos: [],
  },
  {
    nombre: 'teacher:propose-topics',
    exportar: 'handlers.proposeTopics',
    descripcion: 'Propone una taxonomía inicial de temas a partir del corpus ingerido.',
    uso: '/teacher:propose-topics',
    categoria: 'ingesta',
    modo: 'read',
    confirmacion: 'none',
    argsRequeridos: [],
  },
  {
    nombre: 'teacher:review-topics',
    exportar: 'handlers.reviewTopics',
    descripcion: 'Revisa, renombra o fusiona temas de la taxonomía propuesta.',
    uso: '/teacher:review-topics',
    categoria: 'ingesta',
    modo: 'interactive',
    confirmacion: 'prompt',
    argsRequeridos: [],
  },
  {
    nombre: 'teacher:bind-calendar',
    exportar: 'handlers.bindCalendar',
    descripcion: 'Vincula sesiones del calendario a temas del curso.',
    uso: '/teacher:bind-calendar <calendario.yml|ics>',
    categoria: 'ingesta',
    modo: 'write',
    confirmacion: 'prompt',
    argsRequeridos: ['ruta'],
  },
  {
    nombre: 'teacher:export-calendar',
    exportar: 'handlers.exportCalendar',
    descripcion: 'Exporta el calendario del curso en formato ICS o YAML.',
    uso: '/teacher:export-calendar [--ics|--yml]',
    categoria: 'export',
    modo: 'read',
    confirmacion: 'none',
    argsRequeridos: [],
  },
  {
    nombre: 'teacher:gaps',
    exportar: 'handlers.gaps',
    descripcion: 'Lista temas sin material asociado o sin prerrequisitos cubiertos.',
    uso: '/teacher:gaps',
    categoria: 'ingesta',
    modo: 'read',
    confirmacion: 'none',
    argsRequeridos: [],
  },
  {
    nombre: 'teacher:verify-sources',
    exportar: 'handlers.verifySources',
    descripcion: 'Detecta referencias bibliográficas inválidas o no verificadas.',
    uso: '/teacher:verify-sources',
    categoria: 'bibliografia',
    modo: 'read',
    confirmacion: 'none',
    argsRequeridos: [],
  },
  {
    nombre: 'teacher:preparar-tema',
    exportar: 'handlers.prepararTema',
    descripcion: 'Genera un guión docente para el tema indicado, verificado contra el corpus.',
    uso: '/teacher:preparar-tema "<tema>"',
    categoria: 'generacion',
    modo: 'write',
    confirmacion: 'prompt',
    argsRequeridos: ['tema'],
  },
  {
    nombre: 'teacher:generar-test',
    exportar: 'handlers.generarTest',
    descripcion: 'Produce un test de opción única verificable para el tema indicado.',
    uso: '/teacher:generar-test "<tema>"',
    categoria: 'generacion',
    modo: 'write',
    confirmacion: 'prompt',
    argsRequeridos: ['tema'],
  },
  {
    nombre: 'teacher:generar-vocabulario',
    exportar: 'handlers.generarVocabulario',
    descripcion: 'Genera un glosario del tema con definiciones citadas.',
    uso: '/teacher:generar-vocabulario "<tema>"',
    categoria: 'generacion',
    modo: 'write',
    confirmacion: 'prompt',
    argsRequeridos: ['tema'],
  },
  {
    nombre: 'teacher:generar-practica',
    exportar: 'handlers.generarPractica',
    descripcion: 'Genera una práctica que cruza uno o varios temas.',
    uso: '/teacher:generar-practica "<tema1>" ["<tema2>" ...]',
    categoria: 'generacion',
    modo: 'write',
    confirmacion: 'prompt',
    argsRequeridos: ['temas'],
  },
  {
    nombre: 'teacher:generar-laboratorio',
    exportar: 'handlers.generarLaboratorio',
    descripcion: 'Genera una guía de laboratorio reproducible para el tema.',
    uso: '/teacher:generar-laboratorio "<tema>"',
    categoria: 'generacion',
    modo: 'write',
    confirmacion: 'prompt',
    argsRequeridos: ['tema'],
  },
  {
    nombre: 'teacher:bibliografia',
    exportar: 'handlers.bibliografia',
    descripcion: 'Obtiene referencias APA verificadas del tema.',
    uso: '/teacher:bibliografia "<tema>"',
    categoria: 'bibliografia',
    modo: 'read',
    confirmacion: 'none',
    argsRequeridos: ['tema'],
  },
  {
    nombre: 'teacher:verificar-refs',
    exportar: 'handlers.verificarRefs',
    descripcion: 'Detecta citas mal formadas o no localizables en un fichero.',
    uso: '/teacher:verificar-refs <archivo>',
    categoria: 'bibliografia',
    modo: 'read',
    confirmacion: 'none',
    argsRequeridos: ['ruta'],
  },
  {
    nombre: 'teacher:grafo-conceptual',
    exportar: 'handlers.grafoConceptual',
    descripcion: 'Renderiza el mapa Mermaid de conceptos del tema.',
    uso: '/teacher:grafo-conceptual "<tema>"',
    categoria: 'grafo',
    modo: 'read',
    confirmacion: 'none',
    argsRequeridos: ['tema'],
  },
  {
    nombre: 'teacher:grafo-curso',
    exportar: 'handlers.grafoCurso',
    descripcion: 'Visualiza prerrequisitos entre temas del curso.',
    uso: '/teacher:grafo-curso',
    categoria: 'grafo',
    modo: 'read',
    confirmacion: 'none',
    argsRequeridos: [],
  },
  {
    nombre: 'teacher:rubrica-nueva',
    exportar: 'handlers.rubricaNueva',
    descripcion: 'Crea una rúbrica inicial editable a partir de una práctica.',
    uso: '/teacher:rubrica-nueva <practica.md>',
    categoria: 'evaluacion',
    modo: 'write',
    confirmacion: 'prompt',
    argsRequeridos: ['ruta'],
  },
  {
    nombre: 'teacher:evaluar',
    exportar: 'handlers.evaluar',
    descripcion: 'Genera informes de valoración de entregas con rúbrica y trazabilidad.',
    uso: '/teacher:evaluar <entregas/>',
    categoria: 'evaluacion',
    modo: 'write',
    confirmacion: 'prompt',
    argsRequeridos: ['ruta'],
  },
  {
    nombre: 'teacher:export-md',
    exportar: 'handlers.exportMd',
    descripcion: 'Exporta un artefacto a Markdown estable.',
    uso: '/teacher:export-md <artefacto>',
    categoria: 'export',
    modo: 'write',
    confirmacion: 'prompt',
    argsRequeridos: ['id'],
  },
  {
    nombre: 'teacher:export-latex',
    exportar: 'handlers.exportLatex',
    descripcion: 'Exporta un artefacto a LaTeX compilable.',
    uso: '/teacher:export-latex <artefacto>',
    categoria: 'export',
    modo: 'write',
    confirmacion: 'prompt',
    argsRequeridos: ['id'],
  },
  {
    nombre: 'teacher:export-pdf',
    exportar: 'handlers.exportPdf',
    descripcion: 'Exporta un artefacto a PDF.',
    uso: '/teacher:export-pdf <artefacto>',
    categoria: 'export',
    modo: 'write',
    confirmacion: 'prompt',
    argsRequeridos: ['id'],
  },
  {
    nombre: 'teacher:export-docx',
    exportar: 'handlers.exportDocx',
    descripcion: 'Exporta un artefacto a DOCX editable.',
    uso: '/teacher:export-docx <artefacto>',
    categoria: 'export',
    modo: 'write',
    confirmacion: 'prompt',
    argsRequeridos: ['id'],
  },
  {
    nombre: 'teacher:export-moodle',
    exportar: 'handlers.exportMoodle',
    descripcion: 'Exporta el banco de preguntas de un tema como Moodle QTI 2.1.',
    uso: '/teacher:export-moodle "<tema>"',
    categoria: 'export',
    modo: 'write',
    confirmacion: 'prompt',
    argsRequeridos: ['tema'],
  },
  {
    nombre: 'teacher:export-ics',
    exportar: 'handlers.exportIcs',
    descripcion: 'Exporta el calendario del curso a un fichero ICS.',
    uso: '/teacher:export-ics <calendario>',
    categoria: 'export',
    modo: 'write',
    confirmacion: 'prompt',
    argsRequeridos: ['id'],
  },
  {
    nombre: 'teacher:config',
    exportar: 'handlers.config',
    descripcion: 'Edita course.config.yml de forma asistida y validada.',
    uso: '/teacher:config [--get|--set <clave> <valor>|--schema]',
    categoria: 'plataforma',
    modo: 'write',
    confirmacion: 'prompt',
    argsRequeridos: [],
  },
  {
    nombre: 'teacher:cost',
    exportar: 'handlers.cost',
    descripcion: 'Muestra tokens, llamadas y coste estimado del último periodo.',
    uso: '/teacher:cost',
    categoria: 'plataforma',
    modo: 'read',
    confirmacion: 'none',
    argsRequeridos: [],
  },
  {
    nombre: 'teacher:status',
    exportar: 'handlers.status',
    descripcion: 'Estado consolidado: paquetes hijos, claves de API (sin valores) y corpus.',
    uso: '/teacher:status',
    categoria: 'plataforma',
    modo: 'read',
    confirmacion: 'none',
    argsRequeridos: [],
  },
  {
    nombre: 'teacher:onboard',
    exportar: 'handlers.onboard',
    descripcion: 'Asistente para configurar perfil, claves, primera asignatura y primer PDF.',
    uso: '/teacher:onboard',
    categoria: 'plataforma',
    modo: 'interactive',
    confirmacion: 'prompt',
    argsRequeridos: [],
  },
];

const TIPOS_POR_ARG: Record<string, 'string' | 'array'> = {
  origen: 'string',
  ruta: 'string',
  tema: 'string',
  id: 'string',
  clave: 'string',
  valor: 'string',
  temas: 'array',
};

function workflowComoObjeto(e: Entrada): Record<string, unknown> {
  const properties: Record<string, unknown> = {};
  for (const arg of e.argsRequeridos) {
    properties[arg] = {
      type: TIPOS_POR_ARG[arg] ?? 'string',
      minLength: 1,
      maxLength: arg === 'tema' ? 200 : 4096,
    };
  }
  return {
    schemaVersion: '1',
    name: e.nombre,
    description: e.descripcion,
    usage: e.uso,
    category: e.categoria,
    mode: e.modo,
    confirmation: e.confirmacion,
    input: {
      type: 'object',
      required: [...e.argsRequeridos],
      properties,
    },
    handler: {
      module: '@uni-686f6c61/teacher',
      export: e.exportar,
    },
    exit_codes: {
      '0': 'éxito',
      '1': 'error genérico (validación o E/S)',
      '2': 'error tipado del paquete hijo',
      '64': 'cancelación del usuario',
    },
    examples: [],
  };
}

const destino = resolve(__dirname, '..', 'workflows');
mkdirSync(destino, { recursive: true });
for (const entrada of CATALOGO) {
  const ruta = `${destino}/${entrada.nombre.replace(/:/g, '-')}.yml`;
  const yaml = YAML.stringify(workflowComoObjeto(entrada));
  writeFileSync(ruta, yaml, 'utf-8');
  console.log(`escrito ${ruta}`);
}
console.log(`Total: ${String(CATALOGO.length)} workflows.`);
