/**
 * @module @uni-686f6c61/teacher/lib/branding
 *
 * Marca visible del CLI. Mantener sincronizado con CHANGELOG.md.
 */

export const PACKAGE_NAME = '@uni-686f6c61/teacher' as const;
export const CLI_VERSION = '0.6.0' as const;
export const GITHUB_OWNER = '686f6c61' as const;
export const GITHUB_REPO = 'teacher-cli' as const;
export const CLI_TAGLINE =
  'De tu temario a clases, prácticas y evaluaciones listas para usar, con fuentes verificables.' as const;
export const CLI_TAGLINE_CORTA = 'Convierte temarios en materiales docentes verificables.' as const;

const BADGE_ANCHO_INTERIOR = 60;

export const ASCII_OWNER = crearBadgeMarca();

export function formatearMarcaCli(): string {
  return ASCII_OWNER;
}

function crearBadgeMarca(): string {
  return [
    `┌${'─'.repeat(BADGE_ANCHO_INTERIOR)}┐`,
    lineaBadge(`${GITHUB_OWNER} / ${GITHUB_REPO}`, `v${CLI_VERSION}`, 6),
    lineaBadge(CLI_TAGLINE_CORTA),
    `└${'─'.repeat(BADGE_ANCHO_INTERIOR)}┘`,
  ].join('\n');
}

function lineaBadge(izquierda: string, derecha = '', margenDerecho = 0): string {
  const espacioDisponible = BADGE_ANCHO_INTERIOR - 2;
  if (derecha.length === 0) return `│ ${izquierda.padEnd(espacioDisponible, ' ')} │`;
  const margen = Math.max(0, margenDerecho);
  const hueco = Math.max(1, espacioDisponible - izquierda.length - derecha.length - margen);
  return `│ ${izquierda}${' '.repeat(hueco)}${derecha}${' '.repeat(margen)} │`;
}
