/**
 * @module @uni-686f6c61/teacher/cli-ayuda
 *
 * Catálogo de ayuda del CLI directo y formateadores de `teacher help`.
 * Corte del plan C6 (`docs/plan-troceo-monolitos.md`): código movido
 * tal cual desde `cli.ts` sin cambiar comportamiento.
 */
import { formatearMarcaCli } from './lib/branding.js';
import { NOMBRES_COMANDO_VALIDOS } from './lib/workflows-schema.js';

interface AyudaComando {
  readonly nombre: string;
  readonly resumen: string;
  readonly uso: string;
  readonly ejemplo: string;
  readonly grupo:
    | 'inicio'
    | 'curacion'
    | 'materiales'
    | 'bibliografia'
    | 'grafo'
    | 'evaluacion'
    | 'export'
    | 'operativa';
}

export const AYUDA_COMANDOS: ReadonlyArray<AyudaComando> = [
  {
    nombre: 'setup',
    resumen: 'Configura proveedor LLM, modelo y credenciales',
    uso: 'teacher setup',
    ejemplo: 'teacher setup',
    grupo: 'inicio',
  },
  {
    nombre: 'config',
    resumen: 'Edita course.config.yml de forma validada',
    uso: 'teacher config --clave <clave> --valor <valor> | teacher config --check',
    ejemplo: 'teacher config --clave institucion --valor "Universidad Demo"',
    grupo: 'inicio',
  },
  {
    nombre: 'idioma',
    resumen: 'Cambia el idioma de salida de los materiales nuevos',
    uso: 'teacher idioma',
    ejemplo: 'teacher config --clave idioma-salida --valor en',
    grupo: 'inicio',
  },
  {
    nombre: 'onboard',
    resumen: 'Crea la asignatura y su configuración local',
    uso: 'teacher onboard --asignatura-id <id> --asignatura-nombre <nombre> [--institucion <nombre>] [--docente <nombre>] [--materia <nombre>]',
    ejemplo:
      'teacher onboard --asignatura-id curso-101 --asignatura-nombre "Asignatura Demo" --institucion "Universidad Demo"',
    grupo: 'inicio',
  },
  {
    nombre: 'ingest',
    resumen: 'Ingiere PDFs, documentos o carpetas de temario',
    uso: 'teacher ingest --origen <ruta> --asignatura-id <id>',
    ejemplo: 'teacher ingest --origen ~/Temario-Curso --asignatura-id curso-101',
    grupo: 'inicio',
  },
  {
    nombre: 'reindex',
    resumen: 'Vectoriza fragmentos sin embedding sin perder el temario',
    uso: 'teacher reindex --asignatura-id <id> [--batch-size 64]',
    ejemplo: 'teacher reindex --asignatura-id curso-101 --batch-size 64',
    grupo: 'curacion',
  },
  {
    nombre: 'propose-topics',
    resumen: 'Propone una taxonomía inicial del corpus',
    uso: 'teacher propose-topics',
    ejemplo: 'teacher propose-topics',
    grupo: 'curacion',
  },
  {
    nombre: 'review-topics',
    resumen: 'Revisa, renombra o fusiona temas propuestos',
    uso: 'teacher review-topics',
    ejemplo: 'teacher review-topics',
    grupo: 'curacion',
  },
  {
    nombre: 'gaps',
    resumen: 'Detecta huecos de material o prerrequisitos',
    uso: 'teacher gaps',
    ejemplo: 'teacher gaps',
    grupo: 'curacion',
  },
  {
    nombre: 'verify-sources',
    resumen: 'Comprueba fuentes y referencias del corpus',
    uso: 'teacher verify-sources',
    ejemplo: 'teacher verify-sources',
    grupo: 'curacion',
  },
  {
    nombre: 'preparar-tema',
    resumen: 'Genera un guion docente verificado del tema',
    uso: 'teacher preparar-tema <tema> [--html] [--output-dir <dir>]',
    ejemplo: 'teacher preparar-tema "Tema 1" --html --output-dir out/guiones',
    grupo: 'materiales',
  },
  {
    nombre: 'generar-vocabulario',
    resumen: 'Genera glosario con definiciones citadas y visor HTML opcional',
    uso: 'teacher generar-vocabulario <tema> [--html] [--output-dir <dir>]',
    ejemplo: 'teacher generar-vocabulario "Tema 1" --html --output-dir out/vocabulario',
    grupo: 'materiales',
  },
  {
    nombre: 'caso',
    resumen: 'Genera un caso docente de actualidad con preguntas abiertas y referencias',
    uso: 'teacher caso <tema> [--html] [--output-dir <dir>]',
    ejemplo: 'teacher caso "Tema 1" --html --output-dir out/casos',
    grupo: 'materiales',
  },
  {
    nombre: 'configurador-materiales',
    resumen: 'Abre un selector de paquetes y artefactos docentes',
    uso: 'teacher configurador',
    ejemplo: 'teacher configurador',
    grupo: 'materiales',
  },
  {
    nombre: 'introductor-tema',
    resumen: 'Genera una introducción al tema con caso cotidiano y lecturas de autoridad',
    uso: 'teacher introductor-tema <tema> [--html] [--output-dir <dir>]',
    ejemplo: 'teacher introductor-tema "Tema 1" --html --output-dir out/introductores',
    grupo: 'materiales',
  },
  {
    nombre: 'diapositivas',
    resumen: 'Genera una secuencia de diapositivas docentes con notas de clase',
    uso: 'teacher diapositivas <tema> [--html] [--output-dir <dir>]',
    ejemplo: 'teacher diapositivas "Tema 1" --html --output-dir out/diapositivas',
    grupo: 'materiales',
  },
  {
    nombre: 'ficha-actividad',
    resumen: 'Genera una ficha breve de actividad para el alumnado',
    uso: 'teacher ficha-actividad <tema> [--html] [--output-dir <dir>]',
    ejemplo: 'teacher ficha-actividad "Tema 1" --html --output-dir out/fichas',
    grupo: 'materiales',
  },
  {
    nombre: 'preguntas-dinamizar',
    resumen: 'Genera preguntas de aula para dinamizar la explicación del tema',
    uso: 'teacher preguntas-dinamizar <tema> [--html] [--output-dir <dir>]',
    ejemplo: 'teacher preguntas-dinamizar "Tema 1" --html --output-dir out/dinamizacion',
    grupo: 'materiales',
  },
  {
    nombre: 'simulador',
    resumen: 'Genera 10 preguntas que deberías saber contestar tras el tema',
    uso: 'teacher simulador <tema> [--html] [--output-dir <dir>]',
    ejemplo: 'teacher simulador "Tema 1" --html --output-dir out/simuladores',
    grupo: 'materiales',
  },
  {
    nombre: 'errores-frecuentes',
    resumen: 'Genera errores frecuentes del alumnado y cómo corregirlos',
    uso: 'teacher errores-frecuentes <tema> [--html] [--output-dir <dir>]',
    ejemplo: 'teacher errores-frecuentes "Tema 1" --html --output-dir out/errores',
    grupo: 'materiales',
  },
  {
    nombre: 'ejemplos-contraejemplos',
    resumen: 'Genera ejemplos correctos, contraejemplos y casos límite',
    uso: 'teacher ejemplos-contraejemplos <tema> [--html] [--output-dir <dir>]',
    ejemplo: 'teacher ejemplos-contraejemplos "Tema 1" --html --output-dir out/ejemplos',
    grupo: 'materiales',
  },
  {
    nombre: 'ticket-salida',
    resumen: 'Genera un ticket de salida para cerrar clase y detectar comprensión',
    uso: 'teacher ticket-salida <tema> [--html] [--output-dir <dir>]',
    ejemplo: 'teacher ticket-salida "Tema 1" --html --output-dir out/tickets',
    grupo: 'materiales',
  },
  {
    nombre: 'banco-analogias',
    resumen: 'Genera analogías útiles, límites y analogías peligrosas',
    uso: 'teacher banco-analogias <tema> [--html] [--output-dir <dir>]',
    ejemplo: 'teacher banco-analogias "Tema 1" --html --output-dir out/analogias',
    grupo: 'materiales',
  },
  {
    nombre: 'matriz-competencias',
    resumen: 'Genera una matriz de competencias, evidencias y evaluación',
    uso: 'teacher matriz-competencias <tema> [--html] [--output-dir <dir>]',
    ejemplo: 'teacher matriz-competencias "Tema 1" --html --output-dir out/competencias',
    grupo: 'materiales',
  },
  {
    nombre: 'status',
    resumen: 'Muestra estado de paquetes, claves e índice',
    uso: 'teacher status',
    ejemplo: 'teacher status',
    grupo: 'inicio',
  },
  {
    nombre: 'generar',
    resumen: 'Genera ejercicios citados y auditables',
    uso: 'teacher generar --asignatura-id <id> --num-ejercicios <n> [--output-dir <dir>]',
    ejemplo:
      'teacher generar --asignatura-id curso-101 --num-ejercicios 20 --output-dir out/pack-docente',
    grupo: 'materiales',
  },
  {
    nombre: 'generar-practica',
    resumen: 'Crea laboratorios/prácticas por varios temas',
    uso: 'teacher generar-practica --asignatura-id <id> --temas "Tema 1,Tema 2" --output-dir <dir>',
    ejemplo:
      'teacher generar-practica --asignatura-id curso-101 --temas "Tema 1,Tema 2" --output-dir out/labs',
    grupo: 'materiales',
  },
  {
    nombre: 'generar-laboratorio',
    resumen: 'Crea un laboratorio completo de un tema',
    uso: 'teacher generar-laboratorio <tema> --asignatura-id <id> [--output-dir <dir>]',
    ejemplo:
      'teacher generar-laboratorio "Tema 1" --asignatura-id curso-101 --output-dir out/lab-01',
    grupo: 'materiales',
  },
  {
    nombre: 'foro',
    resumen: 'Responde preguntas de alumnos con citas verificables',
    uso: 'teacher foro --asignatura-id <id> --pregunta <texto>',
    ejemplo:
      'teacher foro --asignatura-id curso-101 --pregunta "Qué diferencia hay entre el concepto A y el concepto B?"',
    grupo: 'evaluacion',
  },
  {
    nombre: 'bibliografia',
    resumen: 'Busca bibliografía externa útil y la verifica en APA',
    uso: 'teacher bibliografía <tema>',
    ejemplo: 'teacher bibliografía "Tema 1"',
    grupo: 'bibliografia',
  },
  {
    nombre: 'verificar-refs',
    resumen: 'Detecta citas mal formadas en un fichero',
    uso: 'teacher verificar-refs <archivo>',
    ejemplo: 'teacher verificar-refs out/lab-01.md',
    grupo: 'bibliografia',
  },
  {
    nombre: 'grafos',
    resumen: 'Muestra el asistente y las opciones para crear mapas del tema o del curso',
    uso: 'teacher grafos',
    ejemplo: 'teacher grafos',
    grupo: 'grafo',
  },
  {
    nombre: 'grafo-conceptual',
    resumen:
      'Crea un mapa conceptual del tema con Markdown/Mermaid, HTML estático, HTML interactivo y Gephi opcionales',
    uso: 'teacher grafo-conceptual <tema> [--html] [--interactivo] [--gexf] [--output-dir <dir>]',
    ejemplo:
      'teacher grafo-conceptual "Tema 1" --html --interactivo --gexf --output-dir out/grafos',
    grupo: 'grafo',
  },
  {
    nombre: 'grafo-curso',
    resumen: 'Visualiza el grafo denso del curso con prerrequisitos, contenidos y export Gephi',
    uso: 'teacher grafo-curso [--html] [--interactivo] [--gexf] [--output-dir <dir>]',
    ejemplo: 'teacher grafo-curso --html --interactivo --gexf --output-dir out/grafo-curso',
    grupo: 'grafo',
  },
  {
    nombre: 'bind-calendar',
    resumen: 'Vincula sesiones del calendario a temas',
    uso: 'teacher bind-calendar <calendario.yml|ics>',
    ejemplo: 'teacher bind-calendar calendario.ics',
    grupo: 'export',
  },
  {
    nombre: 'export-calendar',
    resumen: 'Exporta el calendario del curso',
    uso: 'teacher export-calendar',
    ejemplo: 'teacher export-calendar',
    grupo: 'export',
  },
  {
    nombre: 'rubrica',
    resumen: 'Crea, lista o elimina rúbricas',
    uso: 'teacher rúbrica --acción <crear|listar|eliminar|generar-asistida|exportar-md> --asignatura-id <id>',
    ejemplo: 'teacher rúbrica --acción listar --asignatura-id curso-101',
    grupo: 'evaluacion',
  },
  {
    nombre: 'evaluar',
    resumen: 'Genera un informe de valoración de una entrega',
    uso: 'teacher evaluar <carpeta> [--asignatura-id <id>] o teacher evaluar --entrega-path <ruta> --alumno-id <id> --ejercicio-id <id>',
    ejemplo: 'teacher evaluar practicas/ana-lab-01 --asignatura-id curso-101',
    grupo: 'evaluacion',
  },
  {
    nombre: 'export-md',
    resumen: 'Exporta un artefacto a Markdown estable',
    uso: 'teacher export-md <artefacto.json|artefacto.md|id>',
    ejemplo: 'teacher export-md out/labs/lab-01.json --output-dir out/export',
    grupo: 'export',
  },
  {
    nombre: 'export-latex',
    resumen: 'Exporta un artefacto a LaTeX compilable',
    uso: 'teacher export-latex <artefacto.json|artefacto.md|id>',
    ejemplo: 'teacher export-latex out/labs/lab-01.json --output-dir out/export',
    grupo: 'export',
  },
  {
    nombre: 'export-pdf',
    resumen: 'Exporta un artefacto a PDF',
    uso: 'teacher export-pdf <artefacto.json|artefacto.md|id>',
    ejemplo: 'teacher export-pdf out/labs/lab-01.md --output-dir out/export',
    grupo: 'export',
  },
  {
    nombre: 'export-docx',
    resumen: 'Exporta un artefacto a DOCX editable',
    uso: 'teacher export-docx <artefacto.json|artefacto.md|id>',
    ejemplo: 'teacher export-docx out/labs/lab-01.md --output-dir out/export',
    grupo: 'export',
  },
  {
    nombre: 'export-html',
    resumen: 'Exporta un artefacto o carpeta de materiales a HTML navegable',
    uso: 'teacher export-html <artefacto|carpeta|id>',
    ejemplo: 'teacher export-html out --output-path out/index.html',
    grupo: 'export',
  },
  {
    nombre: 'visor-rag',
    resumen: 'Crea un visor HTML del índice RAG, chunks, figuras y vectores',
    uso: 'teacher visor-rag [--asignatura-id <id>] [--output-dir out/visor-rag]',
    ejemplo: 'teacher visor-rag --asignatura-id curso-101 --output-dir out/visor-rag',
    grupo: 'export',
  },
  {
    nombre: 'export-moodle',
    resumen: 'Exporta banco de preguntas a Moodle QTI',
    uso: 'teacher export-moodle <tema>',
    ejemplo: 'teacher export-moodle "Tema 1"',
    grupo: 'export',
  },
  {
    nombre: 'export-ics',
    resumen: 'Exporta un calendario a fichero ICS',
    uso: 'teacher export-ics calendario --output-dir out/export',
    ejemplo: 'teacher export-ics calendario --output-dir out/export',
    grupo: 'export',
  },
  {
    nombre: 'exportar',
    resumen: 'Exporta un artefacto JSON a Markdown o LaTeX',
    uso: 'teacher exportar --artefacto-path <json> --formato <md|latex>',
    ejemplo: 'teacher exportar --artefacto-path out/labs/lab-01.json --formato md',
    grupo: 'export',
  },
  {
    nombre: 'cost',
    resumen: 'Muestra consumo y coste acumulado',
    uso: 'teacher cost [carpeta|artefacto] [--output-dir <dir>] [--include-logs]',
    ejemplo: 'teacher cost out --include-logs',
    grupo: 'operativa',
  },
  {
    nombre: 'doctor',
    resumen: 'Diagnostica el entorno: nativos, proveedor, exportaciones, índice',
    uso: 'teacher doctor [--json]',
    ejemplo: 'teacher doctor',
    grupo: 'operativa',
  },
  {
    nombre: 'update',
    resumen: 'Comprueba si hay una release nueva e instala la actualización',
    uso: 'teacher update [--yes] [--check-only] [--json]',
    ejemplo: 'teacher update --yes',
    grupo: 'operativa',
  },
];

const ALIAS_COMANDOS: Readonly<Record<string, string>> = {
  ayuda: 'help',
  comandos: 'help',
  inicio: 'menu',
  menu: 'menu',
  siguiente: 'siguiente',
  next: 'siguiente',
  continuar: 'siguiente',
  avanzar: 'siguiente',
  estado: 'status',
  configurar: 'setup',
  iniciar: 'setup',
  portada: 'portada',
  idioma: 'idioma',
  language: 'idioma',
  ingles: 'idioma',
  inglés: 'idioma',
  español: 'idioma',
  espanol: 'idioma',
  mas: 'mas-acciones',
  más: 'mas-acciones',
  acciones: 'mas-acciones',
  herramientas: 'mas-acciones',
  presentacion: 'portada',
  presentación: 'portada',
  institucion: 'portada',
  institución: 'portada',
  docente: 'portada',
  materia: 'portada',
  clase: 'clase',
  clases: 'clase',
  configurador: 'configurador-materiales',
  selector: 'configurador-materiales',
  seleccionar: 'configurador-materiales',
  'configurar-materiales': 'configurador-materiales',
  'configurador-materiales': 'configurador-materiales',
  todo: 'pack-completo',
  completo: 'pack-completo',
  pack: 'pack-completo',
  'pack-completo': 'pack-completo',
  'pack-completo-docente': 'pack-completo',
  material: 'materiales',
  materiales: 'materiales',
  artefacto: 'materiales',
  artefactos: 'materiales',
  temas: 'curar-temas',
  topicos: 'curar-temas',
  tópicos: 'curar-temas',
  curar: 'curar-temas',
  'curar-temas': 'curar-temas',
  auditar: 'auditar',
  auditoria: 'auditar',
  auditoría: 'auditar',
  ingestar: 'ingest',
  preparar: 'preparar-tema',
  tema: 'preparar-tema',
  ejercicios: 'generar',
  vocabulario: 'generar-vocabulario',
  glosario: 'generar-vocabulario',
  caso: 'caso',
  casos: 'caso',
  'metodo-caso': 'caso',
  'método-caso': 'caso',
  'metodo del caso': 'caso',
  'método del caso': 'caso',
  intro: 'introductor-tema',
  introductor: 'introductor-tema',
  introduccion: 'introductor-tema',
  introducción: 'introductor-tema',
  'introductor-tema': 'introductor-tema',
  diapositiva: 'diapositivas',
  diapositivas: 'diapositivas',
  slides: 'diapositivas',
  actividad: 'ficha-actividad',
  'ficha-actividad': 'ficha-actividad',
  ficha: 'ficha-actividad',
  dinamizar: 'preguntas-dinamizar',
  dinamizacion: 'preguntas-dinamizar',
  dinamización: 'preguntas-dinamizar',
  'preguntas-dinamizar': 'preguntas-dinamizar',
  simulador: 'simulador',
  repaso: 'simulador',
  errores: 'errores-frecuentes',
  'errores-frecuentes': 'errores-frecuentes',
  malentendidos: 'errores-frecuentes',
  ejemplos: 'ejemplos-contraejemplos',
  contraejemplos: 'ejemplos-contraejemplos',
  'ejemplos-contraejemplos': 'ejemplos-contraejemplos',
  ticket: 'ticket-salida',
  'ticket-salida': 'ticket-salida',
  salida: 'ticket-salida',
  analogias: 'banco-analogias',
  analogías: 'banco-analogias',
  'banco-analogias': 'banco-analogias',
  'banco-analogías': 'banco-analogias',
  competencias: 'matriz-competencias',
  matriz: 'matriz-competencias',
  'matriz-competencias': 'matriz-competencias',
  practica: 'generar-practica',
  practicas: 'generar-practica',
  práctica: 'generar-practica',
  prácticas: 'generar-practica',
  lab: 'generar-laboratorio',
  laboratorio: 'generar-laboratorio',
  preguntar: 'foro',
  foro: 'foro',
  biblio: 'bibliografia',
  bibliografia: 'bibliografia',
  bibliografía: 'bibliografia',
  grafo: 'grafo-conceptual',
  grafos: 'grafos',
  mapa: 'grafos',
  mapas: 'grafos',
  calendario: 'calendario',
  calendar: 'calendario',
  rubricas: 'rubrica',
  rubrica: 'rubrica',
  rúbricas: 'rubrica',
  rúbrica: 'rubrica',
  correccion: 'evaluar',
  corrección: 'evaluar',
  corregir: 'evaluar',
  'teacher:corregir': 'teacher:evaluar',
  evaluar: 'evaluar',
  'teacher:evaluar': 'teacher:evaluar',
  evaluacion: 'evaluar',
  evaluación: 'evaluar',
  valoracion: 'evaluar',
  valoración: 'evaluar',
  valorar: 'evaluar',
  exportar: 'exportar',
  visor: 'visor-rag',
  rag: 'visor-rag',
  embeddings: 'visor-rag',
  embedding: 'visor-rag',
  'visor-rag': 'visor-rag',
  'visor-embeddings': 'visor-rag',
  costes: 'cost',
  coste: 'cost',
  update: 'update',
  actualizar: 'update',
  actualizacion: 'update',
  actualización: 'update',
  salir: 'exit',
};

const GRUPOS_AYUDA: ReadonlyArray<readonly [AyudaComando['grupo'], string]> = [
  ['inicio', 'Primeros pasos'],
  ['curacion', 'Curación del temario'],
  ['materiales', 'Materiales docentes'],
  ['bibliografia', 'Bibliografía y citas'],
  ['grafo', 'Mapas conceptuales'],
  ['evaluacion', 'Evaluación'],
  ['export', 'Exportación y calendario'],
  ['operativa', 'Operativa'],
];

export function normalizarTokenAyuda(token: string): string {
  const limpio = token.trim().replace(/^\//u, '').toLocaleLowerCase('es');
  return ALIAS_COMANDOS[limpio] ?? limpio;
}

export function normalizarAliasComando(comando: string): string {
  const sinSlash = comando.trim().replace(/^\//u, '');
  return ALIAS_COMANDOS[sinSlash.toLocaleLowerCase('es')] ?? sinSlash;
}

export function normalizarNombreComando(nombreCorto: string): string {
  const sinSlash = nombreCorto.replace(/^\//u, '');
  return sinSlash.startsWith('teacher:') ? sinSlash : `teacher:${sinSlash}`;
}

export function nombreCortoComando(nombre: string): string {
  return nombre.replace(/^\/?teacher:/u, '');
}

export function nombreVisibleComando(nombre: string): string {
  if (nombre === 'configurador-materiales') return 'configurador';
  if (nombre === 'bibliografia') return 'bibliografía';
  if (nombre === 'rubrica') return 'rúbrica';
  return nombre;
}

export function formatearAyudaCli(): string {
  const lineas = [
    formatearMarcaCli(),
    '',
    'Uso:',
    '  teacher                 abre el menú guiado',
    '  teacher <comando>       ejecuta un comando',
    '  teacher help <comando>  muestra ayuda de un comando',
    '  teacher --version       muestra la versión instalada',
    '',
    'Comandos principales:',
  ];

  for (const [grupo, titulo] of GRUPOS_AYUDA) {
    const comandos = AYUDA_COMANDOS.filter((c) => c.grupo === grupo);
    if (comandos.length === 0) continue;
    lineas.push('', `  ${titulo}`);
    for (const comando of comandos) {
      lineas.push(`    ${nombreVisibleComando(comando.nombre).padEnd(26)} ${comando.resumen}`);
    }
  }

  lineas.push(
    '',
    'Atajos:',
    '  estado=status, configurar=setup, idioma=cambiar idioma de salida, lab=generar-laboratorio,',
    '  prácticas=generar-practica, ejercicios=generar, preguntar=foro,',
    '  preparar=preparar-tema, vocabulario=generar-vocabulario, biblio=bibliografía,',
    '  caso=caso docente, intro=introductor al tema, slides=diapositivas, actividad=ficha breve,',
    '  dinamizar=preguntas de aula, repaso=simulador, errores=malentendidos frecuentes,',
    '  ejemplos=ejemplos/contraejemplos, ticket=ticket de salida, analogías=banco de analogías,',
    '  competencias=matriz de competencias,',
    '  grafos=asistente de mapas conceptuales y grafo global',
    '',
    'Ejemplos:',
    '  teacher status',
    '  teacher setup',
    '  teacher preparar-tema "Tema 1"',
    '  teacher caso "Tema 1" --html --output-dir out/casos',
    '  teacher introductor-tema "Tema 1" --html --output-dir out/introductores',
    '  teacher diapositivas "Tema 1" --html --output-dir out/diapositivas',
    '  teacher simulador "Tema 1" --html --output-dir out/simuladores',
    '  teacher ejemplos-contraejemplos "Tema 1" --html --output-dir out/ejemplos',
    '  teacher ticket-salida "Tema 1" --html --output-dir out/tickets',
    '  teacher generar --asignatura-id curso-101 --num-ejercicios 20 --output-dir out/ejercicios',
    '  teacher generar-practica --asignatura-id curso-101 --temas "Tema 1,Tema 2" --output-dir out/labs',
    '',
    'Nota de estado:',
    '  El menú guiado muestra los artefactos listos y ejemplos copiables.',
    '  Abre teacher y elige [6] para preparar materiales sin adivinar comandos.',
    '',
    ...lineasComandosRegistrados(),
  );

  return lineas.join('\n');
}

function lineasComandosRegistrados(): readonly string[] {
  const nombres = NOMBRES_COMANDO_VALIDOS.map(nombreCortoComando);
  const lineas = ['Comandos registrados (identificadores técnicos):'];
  for (let i = 0; i < nombres.length; i += 6) {
    lineas.push(`  ${nombres.slice(i, i + 6).join(', ')}`);
  }
  return lineas;
}

export function formatearAyudaComando(nombreUsuario: string): string {
  const nombre = nombreCortoComando(normalizarNombreComando(normalizarAliasComando(nombreUsuario)));
  const ayuda = AYUDA_COMANDOS.find((c) => c.nombre === nombre);
  if (ayuda === undefined) {
    return [
      `No tengo ayuda detallada para "${nombreUsuario}".`,
      '',
      'Puedes ver todos los comandos con:',
      '  teacher help',
      '',
      ...lineasComandosRegistrados(),
    ].join('\n');
  }
  return [
    `teacher ${nombreVisibleComando(ayuda.nombre)}`,
    '',
    ayuda.resumen,
    '',
    'Uso:',
    `  ${ayuda.uso}`,
    '',
    'Ejemplo:',
    `  ${ayuda.ejemplo}`,
    '',
    'Notas:',
    ...lineasNotasAyudaComando(ayuda),
  ].join('\n');
}

function lineasNotasAyudaComando(ayuda: AyudaComando): readonly string[] {
  const notas: string[] = [];
  if (ayuda.nombre === 'status') {
    notas.push('  Por defecto muestra una salida humana. Añade --json para automatizar.');
  } else if (ayuda.nombre === 'generar') {
    notas.push('  Si no indicas --tipos, teacher reparte entre test, abiertas, cálculo y código.');
    notas.push('  Usa --tema-filtro "Tema 1" para acotar los fragmentos antes de generar.');
    notas.push('  Por defecto usa hasta 65536 tokens de salida por llamada LLM.');
  } else if (ayuda.nombre === 'generar-practica') {
    notas.push(
      '  Crea un pack con índice, laboratorios por tema y auditoría si usas --output-dir.',
    );
    notas.push('  Por defecto usa hasta 65536 tokens de salida por tema.');
    notas.push('  Si el proveedor no responde en 60s por tema, usa fallback determinista citado.');
  } else if (ayuda.nombre === 'generar-laboratorio') {
    notas.push('  Para elegir desde el menú guiado, abre teacher y escribe lab.');
    notas.push('  Por defecto usa hasta 65536 tokens de salida.');
    notas.push('  Si el proveedor no responde en 60s, usa fallback determinista citado.');
  } else if (ayuda.nombre === 'caso') {
    notas.push('  Genera un caso de método del caso: reflexión, dilema y 4-6 preguntas abiertas.');
    notas.push('  Añade referencias internas del temario y 5 referencias APA 7 externas.');
    notas.push('  Usa --html para revisar el caso en navegador.');
  } else if (ayuda.nombre === 'configurador-materiales') {
    notas.push('  En el menú guiado abre el selector paso a paso.');
    notas.push(
      '  Permite elegir paquetes completos o artefactos concretos con rangos como 1-5,8,12.',
    );
  } else if (ayuda.nombre === 'introductor-tema') {
    notas.push('  Explica de qué va el tema antes de entrar en materia.');
    notas.push('  Incluye un caso cotidiano y 1-5 lecturas de autoridad.');
    notas.push('  No acepta URLs inventadas: usa lecturas sugeridas o referencias verificadas.');
  } else if (ayuda.nombre === 'diapositivas') {
    notas.push('  Genera 10-12 diapositivas con bullets, ejemplo actual y notas docentes.');
    notas.push('  Usa --html para revisar el deck como página navegable.');
  } else if (ayuda.nombre === 'ficha-actividad') {
    notas.push('  Genera una ficha breve para el alumnado: instrucciones, entregable y criterios.');
    notas.push('  Es más corta que un laboratorio y sirve para aula o tarea rápida.');
  } else if (ayuda.nombre === 'preguntas-dinamizar') {
    notas.push('  Genera preguntas orales para abrir, sostener y cerrar la clase.');
    notas.push('  Busca conversación actual, no respuestas de examen.');
  } else if (ayuda.nombre === 'simulador') {
    notas.push('  Genera exactamente 10 preguntas de repaso que deberías saber contestar.');
    notas.push('  No es un examen: es autoevaluación con guía y referencias.');
  } else if (ayuda.nombre === 'errores-frecuentes') {
    notas.push('  Lista malentendidos típicos, señales de detección e intervención docente.');
    notas.push('  Útil antes de corregir o para preparar tutorías.');
  } else if (ayuda.nombre === 'ejemplos-contraejemplos') {
    notas.push('  Genera ejemplos correctos, contraejemplos y casos límite por concepto.');
    notas.push('  Útil para explicar, corregir y detectar comprensión superficial.');
  } else if (ayuda.nombre === 'ticket-salida') {
    notas.push('  Genera 3-5 preguntas rápidas para cerrar clase con lectura docente.');
    notas.push('  Sirve para decidir si avanzar, repasar o proponer refuerzo.');
  } else if (ayuda.nombre === 'banco-analogias') {
    notas.push('  Genera analogías útiles y también analogías peligrosas que conviene evitar.');
    notas.push('  Cada analogía incluye límites para no deformar el concepto.');
  } else if (ayuda.nombre === 'matriz-competencias') {
    notas.push('  Alinea resultados de aprendizaje, actividades, evidencias y evaluación.');
    notas.push('  Convierte criterios vagos en evidencias observables.');
  } else if (ayuda.nombre === 'config') {
    notas.push('  También puedes escribir: teacher config perfil ollama.');
    notas.push('  Idioma de salida: teacher config --clave idioma-salida --valor en  # o es');
  } else if (ayuda.nombre === 'idioma') {
    notas.push('  En modo guiado, abre teacher y escribe idioma.');
    notas.push('  Los materiales nuevos se generan en español o inglés según el curso.');
    notas.push('  Las citas literales nunca se traducen: así siguen verificando contra el PDF.');
  } else if (ayuda.nombre.startsWith('export-')) {
    notas.push(
      '  Puedes pasar una ruta real de .json/.md o un id de artefacto que exista en out/.',
    );
    notas.push('  Usa --output-dir o --output-path para guardar el resultado.');
  } else if (ayuda.nombre === 'visor-rag') {
    notas.push('  No llama al LLM: lee el índice local store.db y las figuras ya extraídas.');
    notas.push('  Úsalo para auditar chunks, páginas, bloques, vectores y figuras.');
    notas.push('  En el menú guiado está en Exportar y revisar > Exportar materiales.');
    notas.push('  En el menú guiado pregunta si quieres abrir el index.html al terminar.');
    notas.push('  En comando directo no se abre solo, para que puedas usarlo en scripts.');
  } else if (ayuda.nombre === 'onboard') {
    notas.push('  En modo guiado, abre teacher y elige [3].');
  } else if (ayuda.nombre === 'setup') {
    notas.push(
      '  En modo guiado, abre teacher y elige [2]. Nunca pegues claves en course.config.yml.',
    );
  } else if (ayuda.nombre === 'update') {
    notas.push('  Al abrir teacher se comprueba una vez cada 12 horas si hay release nueva.');
    notas.push('  La instalación descarga el instalador oficial y usa la última tag publicada.');
    notas.push('  Tras actualizar, reinicia el CLI para cargar el código nuevo.');
  } else {
    notas.push('  Si no sabes el siguiente paso, abre teacher para usar el menú guiado.');
  }
  if (ayuda.nombre === 'bibliografia') {
    notas.push('  Alias técnico ASCII: teacher bibliografia');
  }
  if (ayuda.nombre === 'rubrica') {
    notas.push('  Alias técnico ASCII: teacher rubrica --accion ...');
    notas.push('  También se aceptan --acción, --descripción y --rúbrica-path.');
  }
  if (ayuda.nombre === 'configurador-materiales') {
    notas.push(
      '  En Pi usa los slash commands concretos; el selector paso a paso vive en teacher.',
    );
  } else {
    notas.push('  En Pi el mismo comando se invoca como /teacher:<comando>.');
  }
  return notas;
}
