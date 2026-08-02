/**
 * Tests de los adaptadores de args en `commands/index.ts`.
 *
 * Cada entrada del Map convierte `Record<string, unknown>` (lo que
 * llega del YAML/CLI) al tipo concreto que espera el handler. Estos
 * tests verifican que las conversiones funcionan para varios casos
 * representativos.
 */
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { dependenciasStub } from './dependencias.js';
import { dependenciasProd } from './dependencias-prod.js';
import {
  normalizarArgsForoDesdeCli,
  normalizarArgsGenerateDesdeCli,
  normalizarArgsRubricDesdeCli,
  obtenerHandler,
} from './index.js';

describe('adaptadores del dispatcher', () => {
  let baseDir: string;
  beforeEach(() => {
    baseDir = realpathSync(mkdtempSync(join(tmpdir(), 'teacher-adapt-')));
  });
  afterEach(() => {
    rmSync(baseDir, { recursive: true, force: true });
  });

  it('teacher:ingest acepta { origen, baseDir }', async () => {
    writeFileSync(join(baseDir, 'x.pdf'), 'pdf');
    const handler = obtenerHandler('teacher:ingest');
    const r = await handler({ origen: 'x.pdf', baseDir }, dependenciasStub());
    expect(r.ok).toBe(true);
  });

  it('teacher:reindex llama sin args', async () => {
    const handler = obtenerHandler('teacher:reindex');
    const r = await handler({}, dependenciasStub());
    expect(r.ok).toBe(true);
  });

  it('teacher:preparar-tema acepta { tema }', async () => {
    const handler = obtenerHandler('teacher:preparar-tema');
    const r = await handler({ tema: 'Búsqueda' }, dependenciasStub());
    expect(r.ok).toBe(true);
  });

  it('teacher:bind-calendar acepta { ruta, baseDir }', async () => {
    writeFileSync(join(baseDir, 'cal.ics'), 'X');
    const handler = obtenerHandler('teacher:bind-calendar');
    const r = await handler({ ruta: 'cal.ics', baseDir }, dependenciasStub());
    expect(r.ok).toBe(true);
  });

  it('teacher:export-md acepta { id }', async () => {
    const handler = obtenerHandler('teacher:export-md');
    const r = await handler({ id: 'tema-x' }, dependenciasStub());
    expect(r.ok).toBe(true);
  });

  it('teacher:export-md acepta { artefactoPath } como ruta de artefacto', async () => {
    const handler = obtenerHandler('teacher:export-md');
    const r = await handler({ artefactoPath: 'out/labs/lab-01.json' }, dependenciasStub());
    expect(r.ok).toBe(true);
  });

  it('teacher:export-html acepta { artefactoPath } como ruta de artefacto', async () => {
    const handler = obtenerHandler('teacher:export-html');
    const r = await handler({ artefactoPath: 'out/grafos' }, dependenciasStub());
    expect(r.ok).toBe(true);
  });

  it('teacher:export-html resuelve entrada y salida relativas a baseDir', async () => {
    const cursoDir = realpathSync(mkdtempSync(join(tmpdir(), 'teacher-export-html-base-')));
    try {
      const artefactosDir = join(cursoDir, 'artefactos');
      mkdirSync(artefactosDir, { recursive: true });
      writeFileSync(join(artefactosDir, 'guion.md'), '# Guion docente\n\nContenido.', 'utf8');

      const handler = obtenerHandler('teacher:export-html');
      const r = await handler(
        { artefactoPath: 'artefactos', outputDir: 'html', baseDir: cursoDir },
        dependenciasProd(),
      );

      expect(r.ok).toBe(true);
      const html = readFileSync(join(cursoDir, 'html', 'index.html'), 'utf8');
      expect(html).toContain('Guion docente');
      expect(html).not.toContain(cursoDir);
    } finally {
      rmSync(cursoDir, { recursive: true, force: true });
    }
  });

  it('teacher:export-md resuelve artefacto y outputDir relativos a baseDir', async () => {
    const cursoDir = realpathSync(mkdtempSync(join(tmpdir(), 'teacher-export-md-base-')));
    try {
      const artefactosDir = join(cursoDir, 'artefactos');
      mkdirSync(artefactosDir, { recursive: true });
      writeFileSync(join(artefactosDir, 'lab.md'), '# Laboratorio\n\nContenido.', 'utf8');

      const handler = obtenerHandler('teacher:export-md');
      const r = await handler(
        { artefactoPath: 'artefactos/lab.md', outputDir: 'export', baseDir: cursoDir },
        dependenciasProd(),
      );

      expect(r.ok).toBe(true);
      expect(readFileSync(join(cursoDir, 'export', 'lab.md'), 'utf8')).toContain('# Laboratorio');
    } finally {
      rmSync(cursoDir, { recursive: true, force: true });
    }
  });

  it('teacher:cost resuelve carpeta y store relativos a baseDir', async () => {
    const cursoDir = realpathSync(mkdtempSync(join(tmpdir(), 'teacher-cost-base-')));
    try {
      const artefactosDir = join(cursoDir, 'artefactos');
      const storeDir = join(cursoDir, 'data', 'asignaturas', 'curso-demo');
      mkdirSync(artefactosDir, { recursive: true });
      mkdirSync(storeDir, { recursive: true });
      writeFileSync(join(storeDir, 'store.db'), '', 'utf8');
      writeFileSync(
        join(artefactosDir, 'uno.telemetria.json'),
        '{"tokensEntrada":10,"tokensSalida":5,"modelo":"demo"}',
        'utf8',
      );

      const handler = obtenerHandler('teacher:cost');
      const r = await handler(
        { artefactoPath: 'artefactos', asignaturaId: 'curso-demo', baseDir: cursoDir },
        dependenciasProd(),
      );

      expect(r.ok).toBe(true);
      const detalle = r.datos?.detalle ?? '';
      expect(detalle).toContain(`Store: ${join(storeDir, 'store.db')}`);
      expect(detalle).toContain('Tokens totales detectados: 15');
    } finally {
      rmSync(cursoDir, { recursive: true, force: true });
    }
  });

  it('teacher:export-html crea un índice navegable con tema y sin duplicar JSON si hay Markdown', async () => {
    const cursoDir = realpathSync(mkdtempSync(join(process.cwd(), '.tmp-teacher-export-html-')));
    try {
      const temaDir = join(cursoDir, '09-ejercicios', 'tema-06');
      mkdirSync(temaDir, { recursive: true });
      writeFileSync(
        join(temaDir, '01-tests-opcion-unica.md'),
        '# Ejercicios — Tests de opción única\n\nContenido docente.\n\n![Flujo docente](../assets/flujo.svg)',
        'utf8',
      );
      writeFileSync(join(temaDir, '01-tests-opcion-unica.json'), '{"ejercicios":[]}', 'utf8');
      const salida = join(cursoDir, 'index.html');

      const handler = obtenerHandler('teacher:export-html');
      const r = await handler({ artefactoPath: cursoDir, outputPath: salida }, dependenciasProd());

      expect(r.ok).toBe(true);
      const html = readFileSync(salida, 'utf8');
      expect(html).toContain('Ejercicios por tema');
      expect(html).toContain('Tema 06');
      expect(html).toContain('Tests de opción única');
      expect(html).toContain('09-ejercicios/tema-06/01-tests-opcion-unica.md');
      expect(html).toContain('09-ejercicios/tema-06/01-tests-opcion-unica.json');
      expect(html).not.toContain('<img src="../assets/flujo.svg" alt="Flujo docente">');
      expect(html).not.toContain('Contenido docente.');
      expect(html.match(/<section id="artefacto-/gu)).toHaveLength(1);
      expect(html).not.toContain('686f6c61/teacher-cli');
      expect(html).not.toContain('@uni-686f6c61/teacher');
      expect(html).not.toContain(cursoDir);
    } finally {
      rmSync(cursoDir, { recursive: true, force: true });
    }
  });

  it('teacher:export-html usa portada docente opcional desde course.config.yml', async () => {
    const cursoDir = realpathSync(mkdtempSync(join(process.cwd(), '.tmp-teacher-export-html-')));
    try {
      writeFileSync(
        join(cursoDir, 'course.config.yml'),
        `schemaVersion: '1'
asignatura:
  id: historia-101
  nombre: Historia
presentacion:
  institucion: Universidad Demo
  docente: Dra. Ada Lovelace
  materia: Historia Contemporánea
idioma: es-ES
perfil: nan
`,
        'utf8',
      );
      const temaDir = join(cursoDir, '01-guion');
      mkdirSync(temaDir, { recursive: true });
      writeFileSync(join(temaDir, 'guion.md'), '# Guion docente\n\nContenido.', 'utf8');
      const salida = join(cursoDir, 'index.html');

      const handler = obtenerHandler('teacher:export-html');
      const r = await handler({ artefactoPath: temaDir, outputPath: salida }, dependenciasProd());

      expect(r.ok).toBe(true);
      const html = readFileSync(salida, 'utf8');
      expect(html).toContain('Universidad Demo');
      expect(html).toContain('Docente: Dra. Ada Lovelace');
      expect(html).toContain('Materia: Historia Contemporánea');
      expect(html).not.toContain('686f6c61/teacher-cli');
    } finally {
      rmSync(cursoDir, { recursive: true, force: true });
    }
  });

  it('teacher:verificar-refs acepta { artefactoPath, baseDir } como ruta', async () => {
    writeFileSync(join(baseDir, 'lab.md'), 'X');
    const handler = obtenerHandler('teacher:verificar-refs');
    const r = await handler({ artefactoPath: 'lab.md', baseDir }, dependenciasStub());
    expect(r.ok).toBe(true);
  });

  it('teacher:generar-practica acepta { temas: [] }', async () => {
    const handler = obtenerHandler('teacher:generar-practica');
    const r = await handler({ temas: ['Búsqueda', 'Genéticos'] }, dependenciasStub());
    expect(r.ok).toBe(true);
  });

  it('teacher:status acepta { perfil }', async () => {
    const handler = obtenerHandler('teacher:status');
    const r = await handler({ perfil: 'ollama' }, dependenciasStub());
    expect(r).toBeDefined();
  });

  it('teacher:onboard acepta opciones completas', async () => {
    const ruta = join(baseDir, 'course.config.yml');
    const handler = obtenerHandler('teacher:onboard');
    const r = await handler(
      { asignaturaId: 'ia', asignaturaNombre: 'IA', perfil: 'ollama', rutaConfig: ruta },
      dependenciasStub(),
    );
    expect(r.ok).toBe(true);
  });

  it('adaptadores devuelven defaults cuando los args faltan o son del tipo equivocado', async () => {
    // teacher:ingest sin origen → resolverá '' (vacío) y falla en KB_PATH_INVALID
    const handler1 = obtenerHandler('teacher:ingest');
    const r1 = await handler1({}, dependenciasStub());
    expect(r1.ok).toBe(false);

    // teacher:preparar-tema con tema undefined → cadena vacía → falla zod
    const handler2 = obtenerHandler('teacher:preparar-tema');
    const r2 = await handler2({}, dependenciasStub());
    expect(r2.ok).toBe(false);

    // teacher:export-md sin id → falla validación de referencia
    const handler3 = obtenerHandler('teacher:export-md');
    const r3 = await handler3({}, dependenciasStub());
    expect(r3.ok).toBe(false);

    // teacher:bind-calendar sin ruta → falla path
    const handler4 = obtenerHandler('teacher:bind-calendar');
    const r4 = await handler4({}, dependenciasStub());
    expect(r4.ok).toBe(false);

    // teacher:generar-practica sin temas → array vacío → ok (sin temas para validar)
    const handler5 = obtenerHandler('teacher:generar-practica');
    const r5 = await handler5({}, dependenciasStub());
    expect(r5).toBeDefined();

    // teacher:status con perfil inválido → cae a 'ollama' por defecto
    const handler6 = obtenerHandler('teacher:status');
    const r6 = await handler6({ perfil: 'mal-perfil' }, dependenciasStub());
    expect(r6).toBeDefined();

    // teacher:onboard sin args → defaults
    const handler7 = obtenerHandler('teacher:onboard');
    const r7 = await handler7({ cancelar: true }, dependenciasStub());
    expect(r7).toBeDefined();
  });

  it('teacher:config acepta { clave, valor, rutaConfig }', async () => {
    const ruta = join(baseDir, 'course.config.yml');
    writeFileSync(
      ruta,
      "schemaVersion: '1'\nasignatura:\n  id: ia\n  nombre: IA\nidioma: es-ES\nperfil: frontier\n",
    );
    const handler = obtenerHandler('teacher:config');
    const r = await handler(
      { clave: 'ANTHROPIC_API_KEY', valor: 'x', rutaConfig: ruta },
      dependenciasStub(),
    );
    // Debería rechazar (CA-16).
    expect(r.ok).toBe(false);
  });

  it('normaliza flags de CLI para teacher:generar', () => {
    const args = normalizarArgsGenerateDesdeCli(
      {
        asignaturaId: 'ia-101',
        numEjercicios: '12',
        tipos: 'test_opcion_multiple,pregunta_abierta',
        dificultadMin: '2',
        dificultadMax: '4',
        maxTokensSalida: '8192',
        timeoutMs: '1500',
        temaFiltro: 'Tema 2',
        formato: 'md',
        outputPath: 'out/ejercicios.md',
        outputDir: 'out/pack',
      },
      baseDir,
    );

    expect(args).toMatchObject({
      asignaturaId: 'ia-101',
      numEjercicios: 12,
      tipos: ['test_opcion_multiple', 'pregunta_abierta'],
      dificultadMin: 2,
      dificultadMax: 4,
      maxTokensSalida: 8192,
      timeoutMsPorEjercicio: 1500,
      temaFiltro: 'Tema 2',
      formato: 'md',
      outputPath: 'out/ejercicios.md',
      outputDir: 'out/pack',
      baseDir,
    });
  });

  it('teacher:generar reparte tipos por defecto si el usuario no los indica', () => {
    const args = normalizarArgsGenerateDesdeCli(
      {
        asignaturaId: 'ia-101',
        numEjercicios: '8',
      },
      baseDir,
    );

    expect(args.tipos).toEqual([
      'test_opcion_multiple',
      'pregunta_abierta',
      'problema_calculo',
      'ejercicio_codigo',
    ]);
  });

  it('normaliza flags de CLI para teacher:foro', () => {
    const args = normalizarArgsForoDesdeCli(
      {
        asignaturaId: 'ia-101',
        pregunta: '¿Qué es A*?',
        maxChunksContexto: '12',
        maxTokensSalida: '4096',
        timeoutMs: '2500',
        formato: 'json',
      },
      baseDir,
    );

    expect(args).toMatchObject({
      asignaturaId: 'ia-101',
      pregunta: '¿Qué es A*?',
      maxChunksContexto: 12,
      maxTokensSalida: 4096,
      timeoutMs: 2500,
      formato: 'json',
      baseDir,
    });
  });

  it('normaliza timeoutMs para teacher:rubrica generar-asistida', () => {
    const args = normalizarArgsRubricDesdeCli(
      {
        accion: 'generar-asistida',
        asignaturaId: 'ia-101',
        id: 'rubrica-lab',
        descripcion: 'Laboratorio de búsqueda.',
        timeoutMs: '2500',
      },
      baseDir,
    );

    expect(args).toMatchObject({
      accion: 'generar-asistida',
      asignaturaId: 'ia-101',
      id: 'rubrica-lab',
      descripcion: 'Laboratorio de búsqueda.',
      timeoutMs: 2500,
      baseDir,
    });
  });
});
