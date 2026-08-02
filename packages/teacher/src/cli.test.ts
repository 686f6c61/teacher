/**
 * Tests del dispatcher CLI directo.
 */

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  dispatch,
  formatearAyudaCli,
  formatearCatalogoGuiado,
  formatearConfiguradorMateriales,
  formatearMenuAuditoriaGuiado,
  formatearMenuCalendarioGuiado,
  formatearMenuCuracionTemasGuiado,
  formatearMenuEjerciciosGuiado,
  formatearMenuExportacionGuiado,
  formatearMenuGrafosGuiado,
  formatearMenuGuiado,
  formatearMenuRubricasGuiado,
  formatearSubmenuMaterialesGuiado,
  inferirAsignaturaTemaDesdeTexto,
  listarCarpetasCandidatasTemario,
} from './cli.js';
import { ExitCode } from './lib/exit-codes.js';
import { NOMBRES_COMANDO_VALIDOS } from './lib/workflows-schema.js';

let stdoutCapturado = '';
let stderrCapturado = '';

beforeEach(() => {
  stdoutCapturado = '';
  stderrCapturado = '';
  vi.spyOn(process.stdout, 'write').mockImplementation((chunk: string | Uint8Array) => {
    stdoutCapturado += String(chunk);
    return true;
  });
  vi.spyOn(process.stderr, 'write').mockImplementation((chunk: string | Uint8Array) => {
    stderrCapturado += String(chunk);
    return true;
  });
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('dispatch (CLI)', () => {
  it('muestra ayuda si no hay comando en modo no interactivo', async () => {
    const code = await dispatch([]);
    expect(code).toBe(ExitCode.OK);
    expect(stdoutCapturado).toContain('686f6c61 / teacher-cli');
    expect(stdoutCapturado).toContain('v0.6.0');
    expect(stdoutCapturado).toContain('Convierte temarios en materiales docentes verificables.');
    expect(stdoutCapturado).toContain('teacher <comando>');
  });

  it('muestra ayuda global con --help', async () => {
    const code = await dispatch(['--help']);
    expect(code).toBe(ExitCode.OK);
    expect(stdoutCapturado).toContain('Comandos principales');
  });

  it('muestra la versión con --version', async () => {
    const code = await dispatch(['--version']);
    expect(code).toBe(ExitCode.OK);
    expect(stdoutCapturado).toContain('686f6c61/teacher-cli v0.6.0');
  });

  it('expone un menú guiado simple para el modo interactivo (auditoría UX)', () => {
    const menu = formatearMenuGuiado();
    expect(menu).toContain('Siguiente recomendado');
    expect(menu).toContain('Pulsa Enter');
    expect(menu).toContain('[1] Mi asignatura y temario');
    expect(menu).toContain('[2] Crear materiales de clase');
    expect(menu).toContain('[3] Ejercicios y evaluación');
    expect(menu).toContain('[4] Preguntar al temario');
    expect(menu).toContain('[5] Exportar y revisar');
    expect(menu).toContain('[8] Ver más opciones');
    expect(menu).toContain('[9] Ajustes');
    expect(menu).toContain('[0] Salir');
    // La lista de 14 atajos corridos desaparece del menú principal.
    expect(menu).not.toContain('Atajos humanos:');
    expect(menu).toContain('ayuda');
    // Sin términos técnicos crudos en la pantalla principal.
    expect(menu).not.toContain('store.db');
  });

  it('recomienda un primer paso de preparación si falta configuración local', () => {
    const menu = formatearMenuGuiado({
      asignaturaId: 'SIN-INDICE-TEST',
      asignaturaNombre: 'Asignatura sin índice',
    });
    expect(menu).toContain('Asignatura actual: SIN-INDICE-TEST');
    expect(menu).toContain('Temario: todavía sin índice conectado');
    // La recomendación depende del estado real de la máquina: sin
    // proveedor configurado (CI) apunta a ajustes; con proveedor pero
    // sin course.config.yml apunta a crear la asignatura.
    expect(menu).toMatch(/Crear o seleccionar una asignatura|Configurar proveedor y modelo/u);
  });

  it('detecta carpetas locales de temario para la ingesta guiada', () => {
    const dir = mkdtempSync(join(tmpdir(), 'teacher-cli-temario-'));
    try {
      const temario = join(dir, 'Temario-Curso');
      const salida = join(dir, 'out');
      mkdirSync(temario, { recursive: true });
      mkdirSync(salida, { recursive: true });
      writeFileSync(join(temario, 'Tema_1.pdf'), '%PDF-1.4\n');
      writeFileSync(join(temario, 'Tema_2.html'), '<h1>Tema 2</h1>');
      writeFileSync(join(temario, 'no-soportado.docx'), 'PK');
      writeFileSync(join(salida, 'artefacto.md'), '# No debe priorizarse\n');

      const candidatos = listarCarpetasCandidatasTemario(dir);

      expect(candidatos[0]?.nombre).toBe('Temario-Curso');
      expect(candidatos[0]?.archivosSoportados).toBe(2);
      expect(candidatos.map((c) => c.nombre)).not.toContain('out');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('el catálogo guiado agrupa materiales sin comandos técnicos (auditoría UX)', () => {
    const catalogo = formatearCatalogoGuiado({
      asignaturaId: 'CURSO-DEMO',
      asignaturaNombre: 'Asignatura Demo',
    });
    expect(catalogo).toContain('Catálogo de materiales');
    expect(catalogo).toContain('Para preparar la clase');
    expect(catalogo).toContain('Para evaluar y repasar');
    expect(catalogo).toContain('Guion docente');
    expect(catalogo).toContain('aquí no se genera nada');
    // Sin comandos técnicos con flags en la pantalla del docente.
    expect(catalogo).not.toContain('--output-dir');
    expect(catalogo).not.toContain('--html');
  });

  it('separa el submenú de materiales del catálogo largo', () => {
    const submenu = formatearSubmenuMaterialesGuiado({
      asignaturaId: 'CURSO-DEMO',
      asignaturaNombre: 'Asignatura Demo',
    });
    expect(submenu).toContain('Materiales docentes');
    expect(submenu).toContain('Ruta: Menú principal > [2]');
    expect(submenu).toContain('[1] Configurador guiado');
    expect(submenu).toContain('Ver catálogo de materiales');
    expect(submenu).toContain('[0] Volver al menú principal');
    expect(submenu).toContain('No genero nada hasta que entres en un asistente');
    expect(submenu).not.toContain('preparar-tema "Tema 1"');
  });

  it('mantiene submenús navegables con ruta y salida clara', () => {
    const estado = { asignaturaId: 'CURSO-DEMO', asignaturaNombre: 'Asignatura Demo' };
    const menuExportacion = formatearMenuExportacionGuiado(estado);
    const submenus = [
      formatearSubmenuMaterialesGuiado(estado),
      formatearMenuRubricasGuiado(),
      formatearMenuCuracionTemasGuiado(),
      formatearMenuCalendarioGuiado(),
      formatearMenuGrafosGuiado(),
      formatearMenuEjerciciosGuiado(estado),
      menuExportacion,
      formatearMenuAuditoriaGuiado(estado),
    ];

    for (const submenu of submenus) {
      expect(submenu).toContain('Ruta: Menú principal');
      expect(submenu).toContain('Navegación: [0] Volver');
      expect(submenu).toMatch(/\[0\] Volver/u);
      expect(submenu).not.toContain('ID de asignatura');
      expect(submenu).not.toContain('Qué quieres hacer (');
    }

    expect(menuExportacion).toContain('Ver índice del temario en navegador');
    expect(menuExportacion).toContain('al terminar puedo abrirlo por ti');
  });

  it('el configurador decide primero el paquete y deja lo manual para después (auditoría UX)', () => {
    const configurador = formatearConfiguradorMateriales();
    expect(configurador).toContain('Configurador de materiales');
    expect(configurador).toContain('Selección manual');
    expect(configurador).toContain('[0] Volver sin generar');
    // Los 18 artefactos ya no se vuelcan en la primera pantalla.
    expect(configurador).not.toContain('Guion docente');
  });

  it('infiere etiqueta humana de asignatura y tema desde portada de PDF', () => {
    expect(
      inferirAsignaturaTemaDesdeTexto(
        'Tema 6  Inteligencia artificial e ingeniería del conocimiento  Tema 6. Aprendizaje supervisado',
      ),
    ).toEqual({
      asignatura: 'Inteligencia artificial e ingeniería del conocimiento',
      tema: 'Tema 6. Aprendizaje supervisado',
    });
  });

  it('la ayuda global lista todos los comandos registrados', () => {
    const ayuda = formatearAyudaCli();
    for (const nombre of NOMBRES_COMANDO_VALIDOS) {
      expect(ayuda).toContain(nombre.replace(/^teacher:/u, ''));
    }
    expect(ayuda).not.toContain('pendiente');
  });

  it('muestra ayuda de un comando', async () => {
    const code = await dispatch(['help', 'generar-practica']);
    expect(code).toBe(ExitCode.OK);
    expect(stdoutCapturado).toContain('teacher generar-practica');
    expect(stdoutCapturado).toContain('--asignatura-id');
    expect(stdoutCapturado).toContain('Crea un pack con índice');
  });

  it('muestra ayuda del configurador de materiales', async () => {
    const code = await dispatch(['help', 'configurador']);
    expect(code).toBe(ExitCode.OK);
    expect(stdoutCapturado).toContain('teacher configurador');
    expect(stdoutCapturado).toContain('selector de paquetes');
    expect(stdoutCapturado).toContain('1-5,8,12');
  });

  it('muestra ayuda de comando con --help sin ejecutar handler', async () => {
    const code = await dispatch(['status', '--help']);
    expect(code).toBe(ExitCode.OK);
    expect(stdoutCapturado).toContain('teacher status');
    expect(stdoutCapturado).not.toContain('"paquetes"');
  });

  it('ejecuta teacher:status', async () => {
    delete process.env['ANTHROPIC_API_KEY'];
    delete process.env['OPENAI_API_KEY'];
    delete process.env['GOOGLE_API_KEY'];
    // B5 (TD-CRED-01): GEMINI_API_KEY se borra también como defensa
    // porque algún profesor puede tenerla en el entorno como nombre legacy.
    delete process.env['GEMINI_API_KEY'];
    delete process.env['VOYAGE_API_KEY'];
    delete process.env['OLLAMA_HOST'];
    delete process.env['OLLAMA_API_KEY'];
    const code = await dispatch(['teacher:status']);
    // ollama por defecto, sin OLLAMA_API_KEY → TYPED_ERROR (2)
    expect([ExitCode.OK, ExitCode.TYPED_ERROR]).toContain(code);
    expect(stdoutCapturado).toContain('Estado:');
    expect(stdoutCapturado).toContain('Paquetes instalados');
    expect(stdoutCapturado).not.toContain('"paquetes"');
  });

  it('permite salida JSON explícita para automatización', async () => {
    const code = await dispatch(['teacher:status', '--json']);
    expect([ExitCode.OK, ExitCode.TYPED_ERROR]).toContain(code);
    expect(stdoutCapturado).toContain('"paquetes"');
  });

  it('acepta también la forma corta sin prefijo', async () => {
    const code = await dispatch(['status']);
    expect([ExitCode.OK, ExitCode.TYPED_ERROR]).toContain(code);
  });

  it('status resuelve asignatura e índice desde --base-dir', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'teacher-status-base-'));
    try {
      writeFileSync(
        join(dir, 'course.config.yml'),
        "schemaVersion: '1'\nasignatura:\n  id: curso-x\n  nombre: Curso X\nperfil: nan\n",
        'utf8',
      );
      const storeDir = join(dir, 'data', 'asignaturas', 'curso-x');
      mkdirSync(storeDir, { recursive: true });
      const storePath = join(storeDir, 'store.db');
      writeFileSync(storePath, '', 'utf8');

      const code = await dispatch([
        'status',
        '--base-dir',
        dir,
        '--asignatura-id',
        'curso-x',
        '--perfil',
        'nan',
      ]);

      expect([ExitCode.OK, ExitCode.TYPED_ERROR]).toContain(code);
      expect(stdoutCapturado).toContain('Asignatura consultada: curso-x');
      expect(stdoutCapturado).toContain(`Índice: ${storePath}`);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('acepta slash command y alias de terminal', async () => {
    const codeSlash = await dispatch(['/teacher:status']);
    const codeAlias = await dispatch(['estado']);
    expect([ExitCode.OK, ExitCode.TYPED_ERROR]).toContain(codeSlash);
    expect([ExitCode.OK, ExitCode.TYPED_ERROR]).toContain(codeAlias);
  });

  it('tolera que se pegue el comando completo dentro de la consola', async () => {
    const code = await dispatch(['teacher', 'help', 'status']);
    expect(code).toBe(ExitCode.OK);
    expect(stdoutCapturado).toContain('teacher status');
  });

  it('teacher configurador orienta al selector cuando no hay TTY interactiva', async () => {
    const code = await dispatch(['configurador']);
    expect(code).toBe(ExitCode.OK);
    expect(stdoutCapturado).toContain('Catálogo de materiales');
    expect(stdoutCapturado).toContain('Para usar el selector paso a paso');
  });

  it('teacher idioma orienta al cambio guiado cuando no hay TTY interactiva', async () => {
    const code = await dispatch(['idioma']);
    expect(code).toBe(ExitCode.OK);
    expect(stdoutCapturado).toContain('Para cambiar el idioma paso a paso');
    expect(stdoutCapturado).toContain('teacher config --clave idioma-salida --valor en');
  });

  it('explica qué falta antes de validar con mensajes genéricos', async () => {
    const code = await dispatch(['generar-practica']);
    expect(code).toBe(ExitCode.TYPED_ERROR);
    expect(stderrCapturado).toContain('Faltan la asignatura y uno o varios temas');
    expect(stderrCapturado).toContain('teacher generar-practica --asignatura-id');
  });

  it('ejecuta cost como comando operativo', async () => {
    const code = await dispatch(['cost']);
    expect(code).toBe(ExitCode.OK);
    expect(stdoutCapturado).toContain('Informe de consumo local');
    expect(stdoutCapturado).not.toContain('pendiente');
  });

  it('cost acepta una carpeta explícita de artefactos', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'teacher-cost-'));
    try {
      writeFileSync(
        join(dir, 'artefacto.json'),
        JSON.stringify({
          telemetria: { tokensEntrada: 123, tokensSalida: 45, modeloUsado: 'nan-test' },
        }),
        'utf8',
      );
      const code = await dispatch(['cost', dir]);
      expect(code).toBe(ExitCode.OK);
      expect(stdoutCapturado).toContain(`Rutas revisadas: ${dir}`);
      expect(stdoutCapturado).toContain('Archivos revisados: 1');
      expect(stdoutCapturado).toContain('Archivos con telemetría: 1');
      expect(stdoutCapturado).toContain('Tokens de entrada detectados: 123');
      expect(stdoutCapturado).toContain('Tokens de salida detectados: 45');
      expect(stdoutCapturado).toContain('Modelos detectados: nan-test (1)');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('da ejemplos específicos para acciones de rúbrica incompletas', async () => {
    const code = await dispatch([
      'rubrica',
      '--accion',
      'generar-asistida',
      '--asignatura-id',
      'CURSO-UNIVERSIDAD',
    ]);
    expect(code).toBe(ExitCode.TYPED_ERROR);
    expect(stderrCapturado).toContain('faltan el id y la descripción');
    expect(stderrCapturado).toContain('--id actividad-01');
  });

  it('normaliza teacher config --set clave valor desde terminal', async () => {
    const code = await dispatch(['config', '--set', 'perfil']);
    expect(code).toBe(ExitCode.TYPED_ERROR);
    expect(stderrCapturado).toContain('Falta qué clave cambiar y qué valor poner');
    expect(stderrCapturado).toContain('teacher config --clave institucion');
  });

  it('salir devuelve OK en terminal', async () => {
    const code = await dispatch(['salir']);
    expect(code).toBe(ExitCode.OK);
  });

  it('rechaza un comando desconocido con TYPED_ERROR', async () => {
    const code = await dispatch(['teacher:malicioso']);
    expect(code).toBe(ExitCode.TYPED_ERROR);
    expect(stderrCapturado).toContain('El comando solicitado no existe');
  });
});
