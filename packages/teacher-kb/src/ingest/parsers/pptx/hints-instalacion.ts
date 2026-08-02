/**
 * @module @uni-686f6c61/teacher-kb/ingest/parsers/pptx/hints-instalacion
 *
 * Mensajes accionables de instalación de LibreOffice segmentados por
 * sistema operativo (HU-32, TM2-18). Se exponen como función pura para
 * que los errores tipados puedan adjuntar el hint en `metadatos.hint`.
 *
 */

import type { PlataformaSO } from './tipos.js';

const HINT_LINUX =
  'Instala LibreOffice >=24.8.4 con tu gestor de paquetes: ' +
  '`sudo apt install libreoffice` (Debian/Ubuntu), ' +
  '`sudo dnf install libreoffice` (Fedora/RHEL) o ' +
  '`sudo pacman -S libreoffice` (Arch).';

const HINT_DARWIN =
  'Instala LibreOffice >=24.8.4 con Homebrew: ' + '`brew install --cask libreoffice`.';

const HINT_WIN32 =
  'Descarga e instala LibreOffice >=24.8.4 desde la web oficial: ' +
  'https://www.libreoffice.org/download/download-libreoffice/.';

const HINT_GENERICO =
  'Instala LibreOffice >=24.8.4 desde la web oficial: ' + 'https://www.libreoffice.org/.';

/**
 * Devuelve el mensaje de instalación correspondiente a la plataforma.
 *
 * @param plataforma - Valor compatible con `process.platform` (linux,
 *   darwin, win32) o cualquier otro string (devuelve mensaje genérico).
 */
export function hintInstalacionLibreOffice(plataforma: PlataformaSO): string {
  if (plataforma === 'linux') return HINT_LINUX;
  if (plataforma === 'darwin') return HINT_DARWIN;
  if (plataforma === 'win32') return HINT_WIN32;
  return HINT_GENERICO;
}
