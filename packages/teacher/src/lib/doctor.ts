/**
 * @module @uni-686f6c61/teacher/lib/doctor
 *
 * Autodiagnóstico del entorno (`teacher doctor`, C1 del plan de mejora
 * 2026-06). Cada check devuelve estado y, si procede, el remedio exacto.
 * Todos los colaboradores externos son inyectables para tests; los
 * reales viven en `crearDependenciasDoctorReales`.
 */
import { accessSync, constants, existsSync, mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { delimiter, join, resolve } from 'node:path';

export interface ResultadoCheck {
  readonly nombre: string;
  readonly estado: 'ok' | 'aviso' | 'fallo';
  readonly detalle: string;
  readonly remedio?: string;
}

export interface ResultadoDoctor {
  /** `false` solo si hay al menos un check en estado `fallo`. */
  readonly ok: boolean;
  readonly checks: ReadonlyArray<ResultadoCheck>;
}

export interface DependenciasDoctor {
  /** Carga los bindings nativos (better-sqlite3 + sqlite-vec). */
  readonly probarNativos: () => { ok: boolean; detalle: string };
  /** Handshake mínimo contra el proveedor del perfil, con latencia. */
  readonly probarProveedor: () => Promise<{
    ok: boolean;
    detalle: string;
    latenciaMs?: number;
  }>;
  /** `which <cmd>` (pandoc, soffice, pdflatex). */
  readonly existeComando: (cmd: string) => boolean;
  /** stdout es una terminal interactiva. */
  readonly esTty: boolean;
  /** ~/.config/teacher-cli es escribible (creándolo si falta). */
  readonly dirConfigEscribible: () => boolean;
  /** Estado del índice de la asignatura del directorio actual. */
  readonly estadoIndice: () => { hayCurso: boolean; ok: boolean; detalle: string };
}

export async function ejecutarDoctor(deps: DependenciasDoctor): Promise<ResultadoDoctor> {
  const checks: ResultadoCheck[] = [];

  const nativos = deps.probarNativos();
  checks.push(
    nativos.ok
      ? { nombre: 'binarios nativos', estado: 'ok', detalle: nativos.detalle }
      : {
          nombre: 'binarios nativos',
          estado: 'fallo',
          detalle: nativos.detalle,
          remedio:
            'Ejecuta pnpm run rebuild:native en la carpeta de instalación (el instalador lo hace automáticamente).',
        },
  );

  const proveedor = await deps.probarProveedor();
  checks.push(
    proveedor.ok
      ? {
          nombre: 'proveedor LLM',
          estado: 'ok',
          detalle:
            proveedor.latenciaMs !== undefined
              ? `${proveedor.detalle} en ${String(proveedor.latenciaMs)} ms`
              : proveedor.detalle,
        }
      : {
          nombre: 'proveedor LLM',
          estado: 'fallo',
          detalle: proveedor.detalle,
          remedio:
            'Ejecuta teacher setup para configurar proveedor y credenciales, y comprueba tu conexión de red.',
        },
  );

  const faltantes = ['pandoc', 'soffice', 'pdflatex'].filter((c) => !deps.existeComando(c));
  checks.push(
    faltantes.length === 0
      ? {
          nombre: 'herramientas de exportaciones',
          estado: 'ok',
          detalle: 'pandoc, soffice y pdflatex disponibles',
        }
      : {
          nombre: 'herramientas de exportaciones',
          estado: 'aviso',
          detalle: `faltan: ${faltantes.join(', ')}. Markdown y HTML funcionan igualmente; ${
            faltantes.includes('pandoc') ? 'export-pdf/export-docx requieren pandoc; ' : ''
          }${faltantes.includes('soffice') ? 'la ingesta PPTX requiere LibreOffice; ' : ''}${
            faltantes.includes('pdflatex') ? 'compilar LaTeX requiere pdflatex; ' : ''
          }`.trim(),
          remedio: 'Instala las herramientas que necesites (apt/brew) solo si usas esos formatos.',
        },
  );

  const indice = deps.estadoIndice();
  checks.push(
    indice.hayCurso && indice.ok
      ? { nombre: 'índice de la asignatura', estado: 'ok', detalle: indice.detalle }
      : {
          nombre: 'índice de la asignatura',
          estado: 'aviso',
          detalle: indice.detalle,
          remedio: indice.hayCurso
            ? 'Ejecuta teacher ingest para crear el índice y teacher reindex para vectorizarlo.'
            : 'Ejecuta teacher onboard para crear la asignatura y teacher ingest para indexar el temario.',
        },
  );

  checks.push(
    deps.esTty
      ? { nombre: 'terminal interactiva', estado: 'ok', detalle: 'stdout es una TTY' }
      : {
          nombre: 'terminal interactiva',
          estado: 'aviso',
          detalle: 'stdout no es una TTY: el menú guiado y el wizard de setup no funcionarán aquí',
          remedio:
            'Para automatizar usa teacher setup --proveedor <id> --modelo <id> y comandos directos.',
        },
  );

  checks.push(
    deps.dirConfigEscribible()
      ? {
          nombre: 'configuración global',
          estado: 'ok',
          detalle: '~/.config/teacher-cli es escribible',
        }
      : {
          nombre: 'configuración global',
          estado: 'fallo',
          detalle: 'no se puede escribir en ~/.config/teacher-cli',
          remedio: 'Revisa permisos: chown -R $USER ~/.config/teacher-cli',
        },
  );

  return { ok: checks.every((c) => c.estado !== 'fallo'), checks };
}

// ---------------------------------------------------------------------------
// Dependencias reales
// ---------------------------------------------------------------------------

export function crearDependenciasDoctorReales(opciones: {
  /** Handshake real contra el proveedor del perfil. */
  readonly probarProveedor: DependenciasDoctor['probarProveedor'];
  /** Estado real del índice (depende de course-runtime). */
  readonly estadoIndice: DependenciasDoctor['estadoIndice'];
  /** Carga real de nativos (depende de teacher-kb). */
  readonly probarNativos: DependenciasDoctor['probarNativos'];
}): DependenciasDoctor {
  return {
    probarNativos: opciones.probarNativos,
    probarProveedor: opciones.probarProveedor,
    // Sin child_process (política TM-SLASH-02 del paquete): se busca el
    // binario directamente en los directorios del PATH.
    existeComando: (cmd: string): boolean => {
      const rutas = (process.env['PATH'] ?? '').split(delimiter);
      for (const dir of rutas) {
        if (dir.length === 0) continue;
        const candidato = join(dir, cmd);
        try {
          accessSync(candidato, constants.X_OK);
          return true;
        } catch {
          // sigue buscando
        }
      }
      return false;
    },
    esTty: process.stdout.isTTY === true,
    dirConfigEscribible: (): boolean => {
      const dir = resolve(join(homedir(), '.config', 'teacher-cli'));
      try {
        if (!existsSync(dir)) mkdirSync(dir, { recursive: true, mode: 0o700 });
        accessSync(dir, constants.W_OK);
        return true;
      } catch {
        return false;
      }
    },
    estadoIndice: opciones.estadoIndice,
  };
}
