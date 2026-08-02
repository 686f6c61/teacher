#!/usr/bin/env bash
# scripts/check-doc-refs.sh
#
# La superficie pública de producto no debe apuntar a documentación interna
# retirada (docs/project, ADRs, dependabot, threat models de proceso).
#
# Escanea solo README, docs de producto y metadatos de GitHub/soporte.
# No exige reescribir comentarios históricos del código fuente.
#
# Uso: ./scripts/check-doc-refs.sh

set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "${ROOT_DIR}"

mapfile -t archivos < <(
  {
    printf '%s\n' \
      README.md \
      README.en.md \
      SECURITY.md \
      SUPPORT.md \
      CONTRIBUTING.md \
      CODE_OF_CONDUCT.md \
      CHANGELOG.md \
      package.json
    find docs -type f -name '*.md' 2>/dev/null || true
    find .github -type f \( -name '*.yml' -o -name '*.yaml' -o -name '*.md' \) 2>/dev/null || true
  } | sort -u
)

patrones=(
  'docs/project/'
  'docs/project'
  'dependabot\.yml'
  'oss-checklist'
  'threat-model-'
  'architecture-fase'
  'architecture-hu'
  # Solo documentación/ADR como artefacto de proceso, no menciones técnicas en código
  'docs/.*/ADR-'
  'decisions/ADR-'
)

fallos=0
for archivo in "${archivos[@]}"; do
  [[ -f "$archivo" ]] || continue
  # CHANGELOG puede mencionar historia; no bloquear.
  if [[ "$archivo" == 'CHANGELOG.md' ]]; then
    continue
  fi
  for patron in "${patrones[@]}"; do
    if grep -En "$patron" "$archivo" >/dev/null 2>&1; then
      echo "[FALLO] $archivo referencia material interno: $patron" >&2
      grep -En "$patron" "$archivo" | head -8 >&2 || true
      fallos=$((fallos + 1))
      break
    fi
  done
done

if [[ -d docs/project ]]; then
  echo "[FALLO] el directorio docs/project/ sigue presente" >&2
  fallos=$((fallos + 1))
fi
if [[ -f .github/dependabot.yml ]]; then
  echo "[FALLO] .github/dependabot.yml sigue presente" >&2
  fallos=$((fallos + 1))
fi

if [[ "$fallos" -gt 0 ]]; then
  echo "[check-doc-refs] $fallos incidencia(s)." >&2
  exit 1
fi

echo "[OK] Superficie de producto sin docs internas ni dependabot."
