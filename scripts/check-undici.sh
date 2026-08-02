#!/usr/bin/env bash
# scripts/check-undici.sh
#
# ADR-013: el monorepo NO permite `undici` como dependencia directa.
# Política HTTP: fetch nativo de Node 22 LTS para todos los clientes
# HTTP del proyecto (Ollama, Voyage, Snowflake, etc.). Las dependencias
# transitorias de undici (vía OpenAI/Anthropic/Google SDKs) son aceptables;
# lo que no se permite es importarlo desde código nuestro.
#
# Este script falla si:
#   1. `undici` aparece en `dependencies` o `devDependencies` de cualquier
#      `package.json` del workspace.
#   2. Cualquier fichero `.ts` en `packages/**/src/` lo importa.
#
# Uso:
#   ./scripts/check-undici.sh
#
# Integrado en CI (.github/workflows/ci.yml, paso "check undici policy").

set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

cd "${ROOT_DIR}"

fallos=0

# 1. Búsqueda en package.json del root y de cada paquete.
echo "[check-undici] revisando package.json…"
while IFS= read -r pj; do
  if grep -E '"undici"\s*:\s*"' "${pj}" >/dev/null 2>&1; then
    echo "  [FALLO] ${pj} declara undici como dependencia directa." >&2
    fallos=$((fallos + 1))
  fi
done < <(find . -type f -name 'package.json' -not -path './node_modules/*')

# 2. Búsqueda en código fuente.
echo "[check-undici] revisando imports en packages/**/src/…"
matches=$(grep -RIn --include='*.ts' -E "from\s+['\"]undici['\"]|require\(\s*['\"]undici['\"]\s*\)" packages/*/src 2>/dev/null || true)
if [ -n "${matches}" ]; then
  echo "  [FALLO] se detectaron imports de undici:" >&2
  echo "${matches}" >&2
  fallos=$((fallos + 1))
fi

if [ "${fallos}" -gt 0 ]; then
  echo
  echo "Política HTTP: ${fallos} violación(es) (sin undici directo en dependencias)." >&2
  exit 1
fi

echo "[check-undici] OK: sin undici directo en código ni en package.json."
