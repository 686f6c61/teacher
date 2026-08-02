/**
 * Tests de los mensajes accionables de instalación de LibreOffice
 * por sistema operativo (HU-32, TM2-18).
 */

import { describe, expect, it } from 'vitest';
import { hintInstalacionLibreOffice } from './hints-instalacion.js';

describe('hintInstalacionLibreOffice', () => {
  it('devuelve hint para Linux con tres gestores de paquetes habituales', () => {
    const hint = hintInstalacionLibreOffice('linux');
    expect(hint).toContain('apt install libreoffice');
    expect(hint).toContain('dnf install libreoffice');
    expect(hint).toContain('pacman -S libreoffice');
  });

  it('devuelve hint para macOS con Homebrew cask', () => {
    const hint = hintInstalacionLibreOffice('darwin');
    expect(hint).toContain('brew install --cask libreoffice');
  });

  it('devuelve hint para Windows con la URL oficial de descarga', () => {
    const hint = hintInstalacionLibreOffice('win32');
    expect(hint).toContain('https://www.libreoffice.org/download/download-libreoffice/');
  });

  it('cualquier plataforma desconocida cae al hint genérico con la URL oficial', () => {
    const hint = hintInstalacionLibreOffice('freebsd');
    expect(hint).toContain('https://www.libreoffice.org/');
  });
});
