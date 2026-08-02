/**
 * Utilidades mínimas para lanzar procesos externos con argv literal.
 *
 * La función centraliza la política `shell:false` para evitar que cada paquete
 * del monorepo tenga que reimplementar spawning seguro.
 */
import { spawn } from 'node:child_process';

export interface OpcionesEjecutarProcesoSinShell {
  readonly cwd?: string;
  readonly env?: NodeJS.ProcessEnv;
  readonly stdio?: 'inherit' | 'pipe';
}

export function ejecutarProcesoSinShell(
  comando: string,
  args: readonly string[],
  opciones: OpcionesEjecutarProcesoSinShell = {},
): Promise<number> {
  validarArgumentoProceso(comando, 'comando');
  for (const [indice, arg] of args.entries()) {
    validarArgumentoProceso(arg, `args[${String(indice)}]`);
  }

  return new Promise((resolve) => {
    const child = spawn(comando, [...args], {
      cwd: opciones.cwd,
      env: opciones.env,
      shell: false,
      stdio: opciones.stdio ?? 'inherit',
    });
    child.on('error', () => resolve(1));
    child.on('close', (code) => resolve(code ?? 1));
  });
}

function validarArgumentoProceso(valor: string, nombre: string): void {
  if (valor.length === 0) {
    throw new Error(`Argumento de proceso vacío: ${nombre}.`);
  }
  if (valor.includes('\0')) {
    throw new Error(`Argumento de proceso con byte nulo: ${nombre}.`);
  }
}
