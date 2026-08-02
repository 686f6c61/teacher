/**
 * @module @uni-686f6c61/teacher/lib/completions
 *
 * Autocompletado de shell (`teacher completions bash|zsh`, C3 del plan
 * de mejora 2026-06). Genera el script desde el catálogo real de
 * comandos, así nunca se desincroniza de la whitelist.
 *
 * Instalación:
 *   bash: `teacher completions bash >> ~/.bashrc` (o a un fichero de
 *     /etc/bash_completion.d/).
 *   zsh: `teacher completions zsh > ~/.zfunc/_teacher` con `~/.zfunc`
 *     en el `fpath` antes de `compinit`.
 */

export type ShellSoportada = 'bash' | 'zsh';

export function generarCompletions(shell: ShellSoportada, comandos: ReadonlyArray<string>): string {
  const lista = [...comandos, 'help', 'doctor', 'update', 'completions'].filter(
    (c, i, a) => a.indexOf(c) === i,
  );
  if (shell === 'bash') {
    return [
      '# Autocompletado bash para teacher (generado por `teacher completions bash`).',
      '_teacher_completions() {',
      // biome-ignore lint/suspicious/noTemplateCurlyInString: es sintaxis bash literal, no interpolación TS
      '  local cur="${COMP_WORDS[COMP_CWORD]}"',
      '  if [ "$COMP_CWORD" -eq 1 ]; then',
      `    COMPREPLY=($(compgen -W "${lista.join(' ')}" -- "$cur"))`,
      '  fi',
      '}',
      'complete -F _teacher_completions teacher',
      '',
    ].join('\n');
  }
  if (shell === 'zsh') {
    return [
      '#compdef teacher',
      '# Autocompletado zsh para teacher (generado por `teacher completions zsh`).',
      '_teacher() {',
      '  local -a comandos',
      `  comandos=(${lista.map((c) => `'${c}'`).join(' ')})`,
      "  _arguments '1: :->cmd' '*::arg:->args'",
      '  case $state in',
      '    cmd) _describe "comando" comandos ;;',
      '  esac',
      '}',
      '_teacher "$@"',
      '',
    ].join('\n');
  }
  throw new RangeError(`shell no soportada: ${String(shell)}; usa bash o zsh`);
}
