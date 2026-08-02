#!/usr/bin/env node

function comprobarNodeSoportado(): boolean {
  const [majorRaw] = process.versions.node.split('.');
  const major = Number(majorRaw);
  return major === 22;
}

if (!comprobarNodeSoportado()) {
  process.stderr.write(
    [
      '[error] teacher necesita Node.js 22.x LTS.',
      `[aviso] Node actual: ${process.versions.node}.`,
      '[aviso] Usa Node 22.x. Ejemplo: nvm install 22 && nvm use 22',
      '[aviso] Si acabas de cambiar de Node, reinstala o reconstruye dependencias nativas.',
      '',
    ].join('\n'),
  );
  process.exitCode = 70;
} else {
  const { dispatch } = await import('./cli.js');
  const exitCode = await dispatch(process.argv.slice(2));
  process.exitCode = exitCode;
}
