/**
 * @module @uni-686f6c61/teacher/lib/setup-summary
 *
 * Formateador del resumen final del wizard `/teacher:setup`
 * (fase 10 B4, cierre TD-UX-RESUMEN-01).
 *
 * Produce un bloque de texto plano monoespaciado con:
 *   - Cabecera "RESUMEN DE CONFIGURACIÓN".
 *   - Tabla de proveedores configurados (proveedor, modelo, env var).
 *   - Estado de carpeta PDFs, cifrado, credenciales, verificación.
 *
 * El handler `commands/setup.ts` puede imprimirlo a stdout al final
 * del flujo interactivo (solo si `resultado.perfilEscrito === true`).
 */

import type { ResultadoSetup } from './setup.js';

const LINEA = '─'.repeat(60);

function padDerecha(s: string, ancho: number): string {
  if (s.length >= ancho) return s;
  return s + ' '.repeat(ancho - s.length);
}

function lineaProveedor(
  proveedor: string,
  modelo: string,
  envVar: string,
  anchos: ReadonlyArray<number>,
): string {
  const a0 = anchos[0] ?? 12;
  const a1 = anchos[1] ?? 24;
  return `  ${padDerecha(proveedor, a0)}${padDerecha(modelo, a1)}${envVar}`;
}

/**
 * Devuelve un bloque de texto listo para imprimir con `console.log`.
 * NO incluye ANSI: el caller puede coloreazarlo si quiere.
 */
export function formatearResumenSetup(resultado: ResultadoSetup): string {
  const lineas: string[] = [];
  lineas.push('');
  lineas.push('RESUMEN DE CONFIGURACIÓN');
  lineas.push(LINEA);
  if (resultado.proveedoresConfigurados.length === 0) {
    lineas.push('  Sin proveedores configurados.');
  } else {
    // Calcula anchos dinámicos por columna (mínimos: 12 proveedor, 24 modelo).
    const anchoProv = Math.max(
      12,
      ...resultado.proveedoresConfigurados.map((p) => p.proveedor.length + 2),
    );
    const anchoModelo = Math.max(
      24,
      ...resultado.proveedoresConfigurados.map((p) => p.modeloDefault.length + 2),
    );
    lineas.push(lineaProveedor('Proveedor', 'Modelo', 'Env var', [anchoProv, anchoModelo]));
    lineas.push(LINEA);
    for (const p of resultado.proveedoresConfigurados) {
      lineas.push(
        lineaProveedor(p.proveedor, p.modeloDefault, p.envVarClave, [anchoProv, anchoModelo]),
      );
    }
    lineas.push(LINEA);
  }
  // Carpeta PDFs.
  if (resultado.rutaPdfsConfigurada && resultado.rutaPdfsResuelta !== undefined) {
    lineas.push(`  Carpeta PDFs:    ${resultado.rutaPdfsResuelta}`);
  } else {
    lineas.push('  Carpeta PDFs:    no configurada');
  }
  // Cifrado.
  lineas.push(`  Cifrado reposo:  ${resultado.cifradoActivado ? 'Activado' : 'Desactivado'}`);
  // Credenciales.
  lineas.push(
    `  Credenciales:    ${
      resultado.credencialesGuardadas ? 'Guardadas en credentials.env' : 'No guardadas'
    }`,
  );
  // Verificación: solo si hay proveedores configurados (si no, la fila no
  // aporta nada — el wizard no ha tenido oportunidad de verificar).
  if (resultado.proveedoresConfigurados.length > 0) {
    if (resultado.handshakeOk) {
      const primer = resultado.proveedoresConfigurados[0];
      const detalle =
        resultado.verificacionModelo !== undefined
          ? 'documento OK, imagen OK'
          : primer !== undefined
            ? `${primer.proveedor} respondió`
            : 'respondió';
      lineas.push(`  Verificación:    OK (${detalle})`);
    } else {
      const v = resultado.verificacionModelo;
      if (v !== undefined) {
        lineas.push(
          `  Verificación:    fallida (documento ${v.documentoOk ? 'OK' : 'KO'}, imagen ${v.imagenOk ? 'OK' : 'KO'})`,
        );
      } else {
        lineas.push('  Verificación:    fallida o no realizada');
      }
    }
  }
  lineas.push(LINEA);
  lineas.push('');
  return lineas.join('\n');
}
