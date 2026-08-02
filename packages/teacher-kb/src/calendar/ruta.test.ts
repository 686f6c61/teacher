/**
 * Tests del helper `validarRutaCalendario` (TM2.1-03).
 *
 * Defensa contra path traversal y symlinks en `importarCalendario`.
 */

import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CODIGOS_ERROR, ErrorTipado } from '@uni-686f6c61/core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { validarRutaCalendario } from './ruta.js';

describe('validarRutaCalendario (TM2.1-03)', () => {
  let basePermitida: string;
  let ficheroValido: string;

  beforeEach(() => {
    basePermitida = mkdtempSync(join(tmpdir(), 'cal-ruta-'));
    ficheroValido = join(basePermitida, 'calendar.yml');
    writeFileSync(ficheroValido, 'sesiones: []\n', 'utf8');
  });

  afterEach(() => {
    rmSync(basePermitida, { recursive: true, force: true });
  });

  it('acepta una ruta válida dentro de la base permitida', () => {
    const r = validarRutaCalendario(ficheroValido, basePermitida);
    expect(r).toBe(ficheroValido);
  });

  it('rechaza una ruta con ".." literal', () => {
    expect(() => validarRutaCalendario('../../etc/passwd', basePermitida)).toThrow(ErrorTipado);
    try {
      validarRutaCalendario('../../etc/passwd', basePermitida);
    } catch (e) {
      const err = e as ErrorTipado;
      expect(err.codigo).toBe(CODIGOS_ERROR.KB_CALENDAR_RUTA_INVALIDA);
    }
  });

  it('rechaza una ruta absoluta fuera de la base permitida', () => {
    expect(() => validarRutaCalendario('/etc/passwd', basePermitida)).toThrow(ErrorTipado);
  });

  it('rechaza un symlink dentro de la base permitida', () => {
    const symlink = join(basePermitida, 'enlace.yml');
    symlinkSync('/etc/passwd', symlink);
    expect(() => validarRutaCalendario(symlink, basePermitida)).toThrow(ErrorTipado);
  });

  it('rechaza una ruta a un fichero inexistente', () => {
    const inexistente = join(basePermitida, 'no-existe.yml');
    expect(() => validarRutaCalendario(inexistente, basePermitida)).toThrow(ErrorTipado);
  });

  it('rechaza una ruta no-string', () => {
    expect(() => validarRutaCalendario('', basePermitida)).toThrow(ErrorTipado);
  });
});
